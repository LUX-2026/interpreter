//! Pipeline handle trait shared between `ptt-runtime` actors and `ptt-app` composition root.

use ptt_core::{Action, Chain, Config, UiEvent};

/// Handle to the active speak/listen pipeline. Implementations must be idempotent, non-blocking,
/// and must not re-enter `AppState`'s lock synchronously.
pub trait PipelineHandle: Send + Sync {
    fn run_actions(&self, chain: Chain, actions: &[Action]);
    fn panic_stop(&self);
    fn session_started(&self, session_id: u64);
    fn session_ended(&self, session_id: u64);
    fn live_started(&self) {}
    fn activity_changed(&self, _active: bool) {}
    fn run_ui(&self, _events: &[(Chain, UiEvent)]) {}
    fn configure(&self, _cfg: &Config) {}
    fn system_audio_perm_changed(&self, _granted: bool) {}
    /// 采集设备还没停干净（停止是异步的）；“结束本场”据此区分已停与停止中。
    fn capture_active(&self) -> bool {
        false
    }
}
