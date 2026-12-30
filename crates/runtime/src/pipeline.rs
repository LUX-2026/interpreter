//! Pipeline handle trait shared between `ptt-runtime` actors and `ptt-app` composition root.

use ptt_core::{Action, Chain, Config, UiEvent};

/// 采集收尾状态；按严重程度排序，多条链路取最大值。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum CaptureStatus {
    /// 没有打开着、正在打开或正在关闭的设备。
    #[default]
    Idle,
    /// 还有设备没关，或开关命令还没执行完。
    Busy,
    /// 关设备失败。
    StopFailed,
}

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
    /// 采集设备此刻的收尾状态（开关设备是异步的）；“结束本场”据此区分已停、停止中与停不掉。
    fn capture_status(&self) -> CaptureStatus {
        CaptureStatus::Idle
    }
}
