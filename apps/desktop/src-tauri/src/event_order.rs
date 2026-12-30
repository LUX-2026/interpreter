//! 事件按状态应用的先后到达界面。
//!
//! 一个命令算出的事件可能在它做完慢操作（写库、等设备）之后才发出，其间别处已经改过状态、
//! 发过更新的事件。凡是“某样东西现在是什么”的事件，序号比已发出的旧就丢掉；
//! 一次性的事实（字幕、回执、错误、提示）照常送达。

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use crate::ipc::Outbound;
use crate::ipc_events::UiOut;

/// 同一个键上的状态快照互相取代。第二项是主体（链路、权限种类、记录等）。
pub(crate) type Subject = (&'static str, String);

/// 状态快照 → `Some((键, 序号))`；一次性事件 → `None`。
///
/// 穷举匹配、不设通配分支：新增事件类型编译不过，必须在这里表态。
pub(crate) fn snapshot_of_ui(ev: &UiOut) -> Option<(Subject, u64)> {
    let one = |name, seq| Some(((name, String::new()), seq));
    match ev {
        UiOut::PermChanged(e) => Some((("perm", e.data.kind.clone()), e.seq)),
        UiOut::LinkState(e) => Some((("link", e.data.direction.clone()), e.seq)),
        UiOut::LlmStatus(e) => Some((("llm", e.data.task.clone()), e.seq)),
        UiOut::MinutesCount(e) => Some((("minutes_count", e.data.session_id.to_string()), e.seq)),
        UiOut::LanCaptionsState(e) => one("lan_captions", e.seq),
        UiOut::RecordChanged(e) => one("record", e.seq),
        UiOut::SpeakModeState(e) => one("speak_mode", e.seq),
        UiOut::MuteState(e) => one("mute", e.seq),
        UiOut::PassthroughState(e) => one("passthrough", e.seq),
        UiOut::MicReady(e) => one("mic_ready", e.seq),
        UiOut::ConfirmQueue(e) => one("confirm_queue", e.seq),
        UiOut::ListenHealth(e) => one("listen_health", e.seq),
        UiOut::BacklogLevel(e) => one("backlog_level", e.seq),
        UiOut::SubtitleUnread(e) => one("subtitle_unread", e.seq),
        UiOut::OverlayModeChanged(e) => one("overlay_mode", e.seq),
        UiOut::OverlayMinutesMode(e) => one("overlay_minutes", e.seq),
        UiOut::TrayState(e) => one("tray", e.seq),
        UiOut::SystemSnapshot(e) => one("system", e.seq),
        UiOut::DeviceChanged(_)
        | UiOut::TapCaps(_)
        | UiOut::DownloadProgress(_)
        | UiOut::BenchStep(_)
        | UiOut::PhraseCache(_)
        | UiOut::TtsSkipped(_)
        | UiOut::TtsListenFailed(_)
        | UiOut::SpeakFailed(_)
        | UiOut::SpeakMicState(_)
        | UiOut::PlaybackBacklog(_)
        | UiOut::ConfirmRequest(_)
        | UiOut::SpeakOffPrompt(_)
        | UiOut::ConfirmBacktranslation(_)
        | UiOut::UndoWindow(_)
        | UiOut::DisclosureAsk(_)
        | UiOut::AudioLevels(_)
        | UiOut::SelftestProgress(_)
        | UiOut::SelftestDone(_)
        | UiOut::SelftestFix(_)
        | UiOut::MicVoiced(_)
        | UiOut::SysStats(_)
        | UiOut::SubtitleDraft(_)
        | UiOut::SubtitleFinal(_)
        | UiOut::SubtitlePatch(_)
        | UiOut::Degraded(_)
        | UiOut::LinkRecovered(_)
        | UiOut::LangHint(_)
        | UiOut::HotkeyBusy(_)
        | UiOut::Playback(_)
        | UiOut::PipelineStage(_)
        | UiOut::Power(_)
        | UiOut::PerfWarning(_)
        | UiOut::SceneChanged(_) => None,
    }
}

fn snapshot_of(ev: &Outbound) -> Option<(Subject, u64)> {
    match ev {
        Outbound::State(e) => Some((("phase", format!("{:?}", e.chain)), e.seq)),
        Outbound::OutputLock(e) => Some((("output_lock", format!("{:?}", e.chain)), e.seq)),
        Outbound::Ui(e) => snapshot_of_ui(e),
        Outbound::Error(_)
        | Outbound::Usage(_)
        | Outbound::QuickToast(_)
        | Outbound::PresenceNotice { .. }
        | Outbound::ConfigChanged(_) => None,
    }
}

/// 每个键最后一次发出的序号。
#[derive(Debug, Default)]
pub(crate) struct EventOrder {
    last: Mutex<HashMap<Subject, u64>>,
}

impl EventOrder {
    fn send<T>(&self, snapshot: Option<(Subject, u64)>, send: impl FnOnce() -> T) -> Option<T> {
        let Some((subject, seq)) = snapshot else {
            return Some(send());
        };
        // 比对与发出同一把锁：放行的顺序就是到达的顺序。
        let mut last = self.last.lock().unwrap_or_else(PoisonError::into_inner);
        let latest = last.entry(subject).or_insert(0);
        if seq < *latest {
            return None;
        }
        *latest = seq;
        Some(send())
    }

    pub(crate) fn outbound<T>(&self, ev: &Outbound, send: impl FnOnce() -> T) -> Option<T> {
        self.send(snapshot_of(ev), send)
    }

    pub(crate) fn ui<T>(&self, ev: &UiOut, send: impl FnOnce() -> T) -> Option<T> {
        self.send(snapshot_of_ui(ev), send)
    }
}
