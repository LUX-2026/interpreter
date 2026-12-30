//! 结束本场（`meeting_end`）：认领当前记录并一次写下停分享、停收听翻译 → 按认领的 id 保存记录；
//! 回执逐项如实上报，部分失败不冒充成功。`meeting_end_retry` 只补存那一场记录，从不停任何东西。
//! 契约见 `spec/ipc/15b-listen-record.md`。

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, State};

use ptt_core::Config;
use ptt_runtime::pipeline::CaptureStatus;

use crate::ipc::{emit_applied, AppState, Applied, Res};
use crate::ipc_events::RecordSetResultDto;

/// 一步的结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MeetingStep {
    /// 做了并且成功。
    Done,
    /// 本来就没在进行，无事可做。
    Skipped,
    /// 没做成：停止没写进去，或记录没存上（记录可用 `meeting_end_retry` 补存）。
    Failed,
    /// 已经下令、还没做完（只有停采集会这样）；再调一次确认。
    Pending,
    /// 要补存的那一场记录已经被删掉了。
    Gone,
    /// 停止已经下达，但采集设备没能关掉；重复停止无效。
    DeviceStuck,
}

/// `meeting_end` 回执。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct MeetingEndReceiptDto {
    pub share: MeetingStep,
    pub record: MeetingStep,
    /// 本场记录的会话 id（保存成功或待重试时给出，供直达这一场）。
    pub record_id: Option<u64>,
    pub count: Option<u32>,
    pub duration_s: Option<u32>,
    pub capture: MeetingStep,
    /// 原声直通此刻仍在送出：结束本场后会议软件仍能经同传箱麦克风听到用户。
    pub original_voice: bool,
    /// 现在还有记录、分享或收听翻译在进行，回执之外的这些没有停、重试也不会停。
    pub superseded: bool,
}

/// [`AppState::meeting_end`] 的全部产出。
pub struct MeetingEnd {
    pub receipt: MeetingEndReceiptDto,
    pub applied: Applied,
    /// 本次改过的配置键（命令层据此广播 `config://changed`）。
    pub keys: Vec<String>,
}

impl AppState {
    /// 结束本场。认领记录和停分享、停收听翻译是同一个临界区里的一次写入：
    /// 之后开始的任何东西都写在它后面，不会被它停掉。记录随后按认领的 id 收尾。
    pub fn meeting_end(&self) -> MeetingEnd {
        let mut applied = self.dispatch_none();
        let (claim, before, written) = {
            let mut exclusive = self.services().config.exclusive();
            let claim = self.record_claim();
            self.forget_stopped_record();
            self.pause_point("meeting.claimed");
            let before = self.services().config.get();
            let written = stop_patch(&before).map(|patch| {
                crate::ipc_settings::set_patch_held_with_hotkey_preflight(
                    self.services(),
                    &mut exclusive,
                    &patch,
                )
            });
            (claim, before, written)
        };
        self.pause_point("meeting.stopped");

        let (sharing, running) = (sharing_on(&before), run_on(&before));
        let mut keys = Vec::new();
        let failed = match written {
            Some(Ok(after)) => {
                keys = crate::composition::config_svc::changed_keys(
                    before.as_value(),
                    after.as_value(),
                );
                merge(&mut applied, self.config_changed(keys.clone()));
                if sharing {
                    merge(&mut applied, self.lan_captions_apply());
                }
                false
            }
            Some(Err(e)) => {
                tracing::warn!(target: "ptt::app", code = ?e.code, "meeting_end: cannot stop sharing and capture");
                true
            }
            None => false,
        };
        let stopped = |was_on: bool| match (was_on, failed) {
            (false, _) => MeetingStep::Skipped,
            (true, false) => MeetingStep::Done,
            (true, true) => MeetingStep::Failed,
        };

        let (target, result) = self.finish_meeting_record(claim);
        merge(&mut applied, result.0);
        let (record, record_id, count, duration_s) = record_step(target, result.1);

        // 停采集是异步的：没停完不说停了。之后又开了收听，设备状态归它，不拿来评判本场。
        let now = self.services().config.get();
        let restarted = !failed && run_on(&now);
        let capture = match stopped(running) {
            MeetingStep::Failed => MeetingStep::Failed,
            _ if restarted => MeetingStep::Skipped,
            step => settled(step, self.capture_status()),
        };
        let other_record = self.live_record_other_than(target);

        MeetingEnd {
            receipt: MeetingEndReceiptDto {
                share: stopped(sharing),
                record,
                record_id,
                count,
                duration_s,
                capture,
                original_voice: self.original_voice(),
                superseded: restarted || other_record || (!failed && sharing_on(&now)),
            },
            applied,
            keys,
        }
    }

    /// 重试一张回执：只把那张回执里的记录存下，并如实读一遍采集状态。
    ///
    /// 不写任何停止项、不起停服务：停分享、停收听翻译没做成时由用户用对应开关，
    /// 因此迟到的重试不可能停掉后来开始的东西。
    pub fn meeting_end_retry(&self, record_id: Option<u64>) -> MeetingEnd {
        let mut applied = self.dispatch_none();
        let (record, record_id, count, duration_s) = match record_id {
            None => (MeetingStep::Skipped, None, None, None),
            Some(id) => {
                let (a, result) = self.retry_record(id);
                merge(&mut applied, a);
                match result {
                    Some(result) => record_step(Some(id), result),
                    None => (MeetingStep::Gone, None, None, None),
                }
            }
        };
        let now = self.services().config.get();
        let other_record = self.live_record_other_than(record_id);
        let superseded = run_on(&now) || sharing_on(&now) || other_record;
        let capture = if run_on(&now) {
            MeetingStep::Skipped
        } else {
            settled(MeetingStep::Done, self.capture_status())
        };
        MeetingEnd {
            receipt: MeetingEndReceiptDto {
                share: MeetingStep::Skipped,
                record,
                record_id,
                count,
                duration_s,
                capture,
                original_voice: self.original_voice(),
                superseded,
            },
            applied,
            keys: Vec::new(),
        }
    }

    fn finish_meeting_record(
        &self,
        claim: crate::ipc::RecordClaim,
    ) -> (
        Option<u64>,
        (Applied, Result<RecordSetResultDto, ptt_core::AppError>),
    ) {
        let target = claim.target();
        // 没有记录可收尾就不去排记录归属：它可能正被排队中的下一场占着。
        let result = if target.is_none() {
            (
                self.dispatch_none(),
                Ok(RecordSetResultDto {
                    record_id: None,
                    count: None,
                    duration_s: None,
                }),
            )
        } else {
            self.finish_claimed(claim)
        };
        (target, result)
    }

    /// 正在记的是不是别的场次（停了还没存上的不算“在进行”）。
    fn live_record_other_than(&self, id: Option<u64>) -> bool {
        self.record_state().on && self.open_record_id() != id
    }

    fn original_voice(&self) -> bool {
        matches!(
            self.passthrough_state(),
            crate::speak::passthrough::PassState::Passing
        )
    }

    /// 采集设备此刻的收尾状态。
    pub(crate) fn capture_status(&self) -> CaptureStatus {
        let svc = self.services();
        let devices = svc.pipeline.capture_status();
        if svc.speak_run.pending() {
            devices.max(CaptureStatus::Busy)
        } else {
            devices
        }
    }

    /// 启动时清掉上次留下的本场覆盖；没有覆盖 → `None`。
    pub(crate) fn clear_meeting_overrides(
        &self,
    ) -> Result<Option<(Applied, Vec<String>)>, ptt_core::AppError> {
        let old = self.services().config.get();
        if old
            .get_bool(ptt_core::cfg_keys::SPEAK_CONFIRM_MEETING)
            .is_none()
        {
            return Ok(None);
        }
        let new = crate::ipc_settings::set_patch_with_hotkey_preflight(
            self.services(),
            &serde_json::json!({"speak": {"confirm_meeting": null}}),
        )?;
        let keys = crate::composition::config_svc::changed_keys(old.as_value(), new.as_value());
        Ok(Some((self.config_changed(keys.clone()), keys)))
    }
}

fn sharing_on(cfg: &Config) -> bool {
    cfg.get_bool(ptt_core::cfg_keys::LAN_CAPTIONS_ENABLED)
        .unwrap_or(false)
}

fn run_on(cfg: &Config) -> bool {
    cfg.get_bool(ptt_core::cfg_keys::RUN_ENABLED)
        .unwrap_or(true)
}

/// 结束本场要写的停止项（停分享、停收听翻译、清本场偏好）；都本来就停着 → `None`。
fn stop_patch(cfg: &Config) -> Option<serde_json::Value> {
    let mut patch = serde_json::Map::new();
    if sharing_on(cfg) {
        patch.insert("lan_captions".into(), serde_json::json!({"enabled": false}));
    }
    if run_on(cfg) {
        patch.insert("run".into(), serde_json::json!({"enabled": false}));
    }
    if cfg
        .get_bool(ptt_core::cfg_keys::SPEAK_CONFIRM_MEETING)
        .is_some()
    {
        patch.insert("speak".into(), serde_json::json!({"confirm_meeting": null}));
    }
    (!patch.is_empty()).then(|| serde_json::Value::Object(patch))
}

/// 记录一步的回执。
fn record_step(
    target: Option<u64>,
    result: Result<RecordSetResultDto, ptt_core::AppError>,
) -> (MeetingStep, Option<u64>, Option<u32>, Option<u32>) {
    match result {
        _ if target.is_none() => (MeetingStep::Skipped, None, None, None),
        Ok(r) if r.record_id.is_some() => (MeetingStep::Done, r.record_id, r.count, r.duration_s),
        Ok(_) => (MeetingStep::Skipped, None, None, None),
        Err(e) => {
            tracing::warn!(target: "ptt::app", code = ?e.code, "meeting_end: cannot save record");
            (MeetingStep::Failed, target, None, None)
        }
    }
}

/// 停采集是异步的：没停完不说停了；设备关不掉单独报（再写一次停止没有用）。
fn settled(step: MeetingStep, status: CaptureStatus) -> MeetingStep {
    match status {
        CaptureStatus::Idle => step,
        CaptureStatus::Busy if step != MeetingStep::Failed => MeetingStep::Pending,
        CaptureStatus::Busy => MeetingStep::Failed,
        CaptureStatus::StopFailed => MeetingStep::DeviceStuck,
    }
}

fn merge(into: &mut Applied, more: Applied) {
    into.events.extend(more.events);
    into.tray = more.tray;
    into.handled |= more.handled;
}

/// 结束本场：停分享、保存记录、停采集，返回逐项回执。
#[tauri::command]
#[specta::specta]
pub async fn meeting_end(app: AppHandle, state: State<'_, AppState>) -> Res<MeetingEndReceiptDto> {
    Ok(deliver(&app, &state, state.meeting_end()).await)
}

/// 重试上一张回执里没做成的记录保存，并再确认一次采集状态。
#[tauri::command]
#[specta::specta]
pub async fn meeting_end_retry(
    app: AppHandle,
    state: State<'_, AppState>,
    record_id: Option<u64>,
) -> Res<MeetingEndReceiptDto> {
    Ok(deliver(&app, &state, state.meeting_end_retry(record_id)).await)
}

/// 广播这次改动，再给采集一小段时间停干净。
async fn deliver(app: &AppHandle, state: &AppState, end: MeetingEnd) -> MeetingEndReceiptDto {
    crate::ipc_settings::emit_config_changed(app, &end.keys);
    emit_applied(app, &end.applied);
    let mut receipt = end.receipt;
    for _ in 0..CAPTURE_WAIT_STEPS {
        if receipt.capture != MeetingStep::Pending || state.capture_status() != CaptureStatus::Busy
        {
            break;
        }
        tokio::time::sleep(CAPTURE_WAIT_STEP).await;
    }
    if receipt.capture == MeetingStep::Pending {
        if run_on(&state.services().config.get()) {
            // 等设备期间又开了收听：此刻的设备状态是它的。
            receipt.capture = MeetingStep::Skipped;
            receipt.superseded = true;
        } else {
            receipt.capture = settled(MeetingStep::Done, state.capture_status());
        }
    }
    receipt
}

const CAPTURE_WAIT_STEP: std::time::Duration = std::time::Duration::from_millis(50);
const CAPTURE_WAIT_STEPS: u32 = 40;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_step_never_claims_done_while_a_device_is_open_or_stuck() {
        use CaptureStatus::{Busy, Idle, StopFailed};
        use MeetingStep::{DeviceStuck, Done, Failed, Pending, Skipped};
        assert_eq!(settled(Done, Idle), Done);
        assert_eq!(settled(Skipped, Busy), Pending);
        assert_eq!(settled(Done, StopFailed), DeviceStuck);
        assert_eq!(settled(Failed, Busy), Failed);
    }
}
