//! 结束本场（`meeting_end`）：停分享 → 保存记录 → 停采集。三步各自成败、互不阻断，
//! 回执逐项如实上报，部分失败不冒充成功。契约见 `spec/ipc/15b-listen-record.md`。

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, State};

use ptt_runtime::pipeline::CaptureStatus;

use crate::ipc::{emit_applied, AppState, Applied, Res};

/// 一步的结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MeetingStep {
    /// 做了并且成功。
    Done,
    /// 本来就没在进行，无事可做。
    Skipped,
    /// 做了但失败；再调一次 `meeting_end` 只重试没完成的步骤。
    Failed,
    /// 已经下令、还没做完（只有停采集会这样）；再调一次确认。
    Pending,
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
    /// 这一场的代号；重试时原样带回。
    pub meeting: u64,
    /// 之后又开始了新的记录、分享或收听翻译：没做的步骤不再做，也不能重试。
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
    /// 结束本场。可重复调用：已完成的步骤记为 `skipped`。
    /// `retry` 带上次回执的 `meeting`：那之后开过新的一场就什么都不动。
    pub fn meeting_end(&self, retry: Option<u64>) -> MeetingEnd {
        let (claim, now) = self.meeting_identity();
        self.pause_point("meeting.identified");
        let meeting = retry.unwrap_or(now);
        self.meeting_end_claimed(claim, meeting)
    }

    pub(crate) fn meeting_end_claimed(
        &self,
        claim: crate::ipc::RecordClaim,
        meeting: u64,
    ) -> MeetingEnd {
        let mut applied = self.dispatch_none();
        let mut keys = Vec::new();

        if self.superseded(meeting) {
            return MeetingEnd {
                receipt: MeetingEndReceiptDto {
                    share: MeetingStep::Skipped,
                    record: MeetingStep::Skipped,
                    record_id: None,
                    count: None,
                    duration_s: None,
                    capture: MeetingStep::Skipped,
                    original_voice: false,
                    meeting,
                    superseded: true,
                },
                applied,
                keys,
            };
        }

        {
            let now = self.services().config.meeting_clock();
            if *now == meeting {
                self.forget_stopped_record();
            }
        }

        self.pause_point("meeting.share");
        let share = if self
            .services()
            .config
            .get()
            .get_bool(ptt_core::cfg_keys::LAN_CAPTIONS_ENABLED)
            .unwrap_or(false)
        {
            match self.write_for_meeting(
                meeting,
                &serde_json::json!({"lan_captions": {"enabled": false}}),
            ) {
                Ok(Some((a, k))) => {
                    merge(&mut applied, a);
                    keys.extend(k);
                    merge(&mut applied, self.lan_captions_apply());
                    MeetingStep::Done
                }
                Ok(None) => MeetingStep::Skipped,
                Err(e) => {
                    tracing::warn!(target: "ptt::app", code = ?e.code, "meeting_end: cannot stop sharing");
                    MeetingStep::Failed
                }
            }
        } else {
            MeetingStep::Skipped
        };

        // 回执只说认下的那一场：期间别处停了它又开了新场，新场不动。
        let (mut record_id, mut count, mut duration_s) = (claim.target, None, None);
        let record = match claim.target {
            None => MeetingStep::Skipped,
            Some(_) => {
                let (a, result) = self.finish_claimed(claim);
                merge(&mut applied, a);
                match result {
                    Ok(r) if r.record_id.is_some() => {
                        (record_id, count, duration_s) = (r.record_id, r.count, r.duration_s);
                        MeetingStep::Done
                    }
                    Ok(_) => {
                        record_id = None;
                        MeetingStep::Skipped
                    }
                    Err(e) => {
                        tracing::warn!(target: "ptt::app", code = ?e.code, "meeting_end: cannot save record");
                        MeetingStep::Failed
                    }
                }
            }
        };

        // 以下每一步都在场次锁里比对代号再写：期间开了新场就写不进去。
        self.pause_point("meeting.override");
        // 本场的临时偏好到此为止，下一场回到长期默认值。
        match self.clear_meeting_overrides_of(meeting) {
            Ok(Some((a, k))) => {
                merge(&mut applied, a);
                keys.extend(k);
            }
            Ok(None) => {}
            Err(e) => {
                tracing::warn!(target: "ptt::app", code = ?e.code, "meeting_end: cannot reset meeting overrides");
            }
        }
        self.pause_point("meeting.run");
        let step = match self.stop_run_of(meeting) {
            Ok(None) => MeetingStep::Skipped,
            Ok(Some((a, k))) => {
                merge(&mut applied, a);
                keys.extend(k);
                MeetingStep::Done
            }
            Err(e) => {
                tracing::warn!(target: "ptt::app", code = ?e.code, "meeting_end: cannot stop capture");
                MeetingStep::Failed
            }
        };
        // 停采集是异步的：没停完不说停了。开了新场之后设备状态归新场，不再拿来评判本场。
        let capture = if !self.superseded(meeting) {
            settled(step, self.capture_status())
        } else if step == MeetingStep::Failed {
            step
        } else {
            MeetingStep::Skipped
        };

        MeetingEnd {
            receipt: MeetingEndReceiptDto {
                share,
                record,
                record_id,
                count,
                duration_s,
                capture,
                original_voice: matches!(
                    self.passthrough_state(),
                    crate::speak::passthrough::PassState::Passing
                ),
                meeting,
                superseded: self.superseded(meeting),
            },
            applied,
            keys,
        }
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

    /// 启动时清掉上次留下的本场覆盖（此时没有别的开场可言）。
    pub(crate) fn clear_meeting_overrides(
        &self,
    ) -> Result<Option<(Applied, Vec<String>)>, ptt_core::AppError> {
        self.clear_meeting_overrides_of(self.meeting_epoch())
    }

    /// 场次仍是 `meeting` 时写入并广播给链路；过期返回 `None`，什么都不改。
    fn write_for_meeting(
        &self,
        meeting: u64,
        patch: &serde_json::Value,
    ) -> Result<Option<(Applied, Vec<String>)>, ptt_core::AppError> {
        let old = self.services().config.get();
        let Some(new) = crate::ipc_settings::set_patch_if_meeting(self.services(), meeting, patch)?
        else {
            return Ok(None);
        };
        let keys = crate::composition::config_svc::changed_keys(old.as_value(), new.as_value());
        Ok(Some((self.config_changed(keys.clone()), keys)))
    }

    /// 清掉只对本场有效的覆盖；没有覆盖 → `None`。
    fn clear_meeting_overrides_of(
        &self,
        meeting: u64,
    ) -> Result<Option<(Applied, Vec<String>)>, ptt_core::AppError> {
        if self
            .services()
            .config
            .get()
            .get_bool(ptt_core::cfg_keys::SPEAK_CONFIRM_MEETING)
            .is_none()
        {
            return Ok(None);
        }
        self.write_for_meeting(
            meeting,
            &serde_json::json!({"speak": {"confirm_meeting": null}}),
        )
    }

    /// 写 `run.enabled=false`；本来就关着 → `None`。
    fn stop_run_of(
        &self,
        meeting: u64,
    ) -> Result<Option<(Applied, Vec<String>)>, ptt_core::AppError> {
        if !self
            .services()
            .config
            .get()
            .get_bool(ptt_core::cfg_keys::RUN_ENABLED)
            .unwrap_or(true)
        {
            return Ok(None);
        }
        self.write_for_meeting(meeting, &serde_json::json!({"run": {"enabled": false}}))
    }
}

/// 停采集是异步的：没停完不说停了，停不掉说失败。
fn settled(step: MeetingStep, status: CaptureStatus) -> MeetingStep {
    match status {
        CaptureStatus::Idle => step,
        CaptureStatus::Busy if step != MeetingStep::Failed => MeetingStep::Pending,
        CaptureStatus::Busy | CaptureStatus::StopFailed => MeetingStep::Failed,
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
pub async fn meeting_end(
    app: AppHandle,
    state: State<'_, AppState>,
    retry: Option<u64>,
) -> Res<MeetingEndReceiptDto> {
    let end = state.meeting_end(retry);
    crate::ipc_settings::emit_config_changed(&app, &end.keys);
    emit_applied(&app, &end.applied);
    let mut receipt = end.receipt;
    // 给采集一小段时间停干净，通常回执里直接是「已停止」。
    for _ in 0..CAPTURE_WAIT_STEPS {
        if receipt.capture != MeetingStep::Pending || state.capture_status() != CaptureStatus::Busy
        {
            break;
        }
        tokio::time::sleep(CAPTURE_WAIT_STEP).await;
    }
    if state.inner().superseded(receipt.meeting) {
        // 等设备期间开了新场：此刻的设备状态是新场的。
        receipt.superseded = true;
        if receipt.capture == MeetingStep::Pending {
            receipt.capture = MeetingStep::Skipped;
        }
    }
    if receipt.capture == MeetingStep::Pending {
        receipt.capture = settled(MeetingStep::Done, state.capture_status());
    }
    Ok(receipt)
}

const CAPTURE_WAIT_STEP: std::time::Duration = std::time::Duration::from_millis(50);
const CAPTURE_WAIT_STEPS: u32 = 40;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_step_never_claims_done_while_a_device_is_open_or_stuck() {
        use CaptureStatus::{Busy, Idle, StopFailed};
        use MeetingStep::{Done, Failed, Pending, Skipped};
        assert_eq!(settled(Done, Idle), Done);
        assert_eq!(settled(Skipped, Busy), Pending);
        assert_eq!(settled(Done, StopFailed), Failed);
        assert_eq!(settled(Failed, Busy), Failed);
    }
}
