//! 旁听/发言实际链路的占位句柄（W1 组合根）。
//!
//! 旁听 actor（采集→VAD→识别→翻译→字幕/朗读）与发言 actor（录音→识别→翻译→确认→合成→虚拟麦）由后续任务实现；
//! 它们实现 [`PipelineHandle`] 后经 `AppState::with_pipeline` 注入。app 层的状态机（`ptt_core::step`）产出的
//! `Action` 全部经这里交给链路执行，所以句柄本身**不含业务判断**，只执行动作。
//! 默认实现 [`NoopPipeline`] 什么都不做（骨架期：状态机与托盘/事件已真实运转，链路尚空）。

use ptt_core::{Action, Chain, Config, UiEvent};

pub use ptt_runtime::pipeline::{CaptureStatus, PipelineHandle};

/// 串行分发队列：状态机每一步产出的链路调用（配置快照、UI 事件、动作、会话起止）必须按**状态机步进的顺序**
/// 交给链路，而不是按各线程抢到 CPU 的顺序（热键线程、命令线程、actor 回灌线程会并发调用 `AppState`）。
///
/// 做法：调用方在持有状态锁时 [`SerialQueue::submit`]（只是入队，不阻塞）→ 释放状态锁 → 等本任务执行完
/// （保持“调用返回时动作已交付”的同步语义）。任务全部在同一个专用线程里按入队顺序执行；
/// 任务内部（链路句柄）若再同步调用 `AppState`（重入），`on_worker()` 为真，调用方就地执行不入队，避免自等死锁。
/// 等待设上限 [`SerialQueue::WAIT_CAP`]：万一某个链路句柄卡死，调用方（热键/命令线程）不会跟着永久挂起。
pub struct SerialQueue {
    tx: std::sync::Mutex<std::sync::mpsc::Sender<Job>>,
    worker: std::sync::Arc<std::sync::OnceLock<std::thread::ThreadId>>,
}

type Job = Box<dyn FnOnce() + Send>;

impl SerialQueue {
    /// 调用方等待任务完成的上限。
    pub const WAIT_CAP: std::time::Duration = std::time::Duration::from_secs(10);

    pub fn new() -> Self {
        let (tx, rx) = std::sync::mpsc::channel::<Job>();
        let worker = std::sync::Arc::new(std::sync::OnceLock::new());
        let w = std::sync::Arc::clone(&worker);
        let spawned = std::thread::Builder::new()
            .name("pipeline-dispatch".into())
            .spawn(move || {
                let _ = w.set(std::thread::current().id());
                // 所有发送端（队列本身）释放后 recv 返回 Err，线程退出。
                while let Ok(job) = rx.recv() {
                    // 任务 panic 不得带死整条队列；完成信号随任务闭包被丢弃而发出（等待方被唤醒）。
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(job));
                }
            });
        if spawned.is_err() {
            tracing::error!(target: "ptt::app", "pipeline dispatch thread spawn failed");
        }
        Self {
            tx: std::sync::Mutex::new(tx),
            worker,
        }
    }

    /// 当前线程就是分发线程（任务内重入）。
    pub fn on_worker(&self) -> bool {
        self.worker.get() == Some(&std::thread::current().id())
    }

    /// 入队（不阻塞）。返回完成信号接收端；入队失败（分发线程不在了）返回 `Err(job)`，由调用方就地执行。
    pub fn submit(
        &self,
        job: impl FnOnce() + Send + 'static,
    ) -> Result<std::sync::mpsc::Receiver<()>, Job> {
        let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
        let wrapped: Job = Box::new(move || {
            job();
            let _ = done_tx.send(());
        });
        let tx = self.tx.lock().unwrap_or_else(|e| e.into_inner());
        match tx.send(wrapped) {
            Ok(()) => Ok(done_rx),
            Err(e) => Err(e.0),
        }
    }

    /// 等待任务完成（有上限；超时只记警告）。
    pub fn wait(done: &std::sync::mpsc::Receiver<()>) {
        match done.recv_timeout(Self::WAIT_CAP) {
            Ok(()) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                tracing::warn!(target: "ptt::app", "pipeline dispatch wait timed out");
            }
        }
    }
}

impl Default for SerialQueue {
    fn default() -> Self {
        Self::new()
    }
}

/// 空实现：骨架期默认值。
#[derive(Debug, Default, Clone, Copy)]
pub struct NoopPipeline;

impl PipelineHandle for NoopPipeline {
    fn run_actions(&self, _chain: Chain, _actions: &[Action]) {}
    fn panic_stop(&self) {}
    fn session_started(&self, _session_id: u64) {}
    fn session_ended(&self, _session_id: u64) {}
}

/// 把所有调用转发给多个句柄（旁听 actor 与发言 actor 各自只处理自己链路的动作，
/// 其余忽略）。顺序即注册顺序；`panic_stop` 对每个句柄都调用。
#[derive(Default)]
pub struct FanOutPipeline {
    handles: Vec<std::sync::Arc<dyn PipelineHandle>>,
}

impl FanOutPipeline {
    pub fn new(handles: Vec<std::sync::Arc<dyn PipelineHandle>>) -> Self {
        Self { handles }
    }
}

impl PipelineHandle for FanOutPipeline {
    fn run_actions(&self, chain: Chain, actions: &[Action]) {
        self.handles
            .iter()
            .for_each(|h| h.run_actions(chain, actions));
    }
    fn panic_stop(&self) {
        self.handles.iter().for_each(|h| h.panic_stop());
    }
    fn session_started(&self, session_id: u64) {
        self.handles
            .iter()
            .for_each(|h| h.session_started(session_id));
    }
    fn session_ended(&self, session_id: u64) {
        self.handles
            .iter()
            .for_each(|h| h.session_ended(session_id));
    }
    fn live_started(&self) {
        self.handles.iter().for_each(|h| h.live_started());
    }
    fn capture_status(&self) -> CaptureStatus {
        self.handles
            .iter()
            .map(|h| h.capture_status())
            .max()
            .unwrap_or_default()
    }
    fn activity_changed(&self, active: bool) {
        self.handles.iter().for_each(|h| h.activity_changed(active));
    }
    fn run_ui(&self, events: &[(Chain, UiEvent)]) {
        self.handles.iter().for_each(|h| h.run_ui(events));
    }
    fn configure(&self, cfg: &Config) {
        self.handles.iter().for_each(|h| h.configure(cfg));
    }
    fn system_audio_perm_changed(&self, granted: bool) {
        self.handles
            .iter()
            .for_each(|h| h.system_audio_perm_changed(granted));
    }
}

#[cfg(test)]
pub mod testing {
    use super::*;
    use std::sync::Mutex;

    /// 调用记录。
    #[derive(Debug, Clone, PartialEq)]
    pub enum Call {
        Actions(Chain, Vec<Action>),
        PanicStop,
        Started(u64),
        Ended(u64),
    }

    /// 记录所有调用的假句柄（测试用）。
    #[derive(Debug, Default)]
    pub struct RecordingPipeline {
        pub calls: Mutex<Vec<Call>>,
        /// 模拟“采集还没停完”。
        pub capture_busy: std::sync::atomic::AtomicBool,
    }

    impl RecordingPipeline {
        pub fn calls(&self) -> Vec<Call> {
            self.calls.lock().map(|g| g.clone()).unwrap_or_default()
        }
        fn push(&self, c: Call) {
            if let Ok(mut g) = self.calls.lock() {
                g.push(c);
            }
        }
    }

    impl PipelineHandle for RecordingPipeline {
        fn capture_status(&self) -> CaptureStatus {
            if self.capture_busy.load(std::sync::atomic::Ordering::SeqCst) {
                CaptureStatus::Busy
            } else {
                CaptureStatus::Idle
            }
        }
        fn run_actions(&self, chain: Chain, actions: &[Action]) {
            self.push(Call::Actions(chain, actions.to_vec()));
        }
        fn panic_stop(&self) {
            self.push(Call::PanicStop);
        }
        fn session_started(&self, id: u64) {
            self.push(Call::Started(id));
        }
        fn session_ended(&self, id: u64) {
            self.push(Call::Ended(id));
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod queue_tests {
    use super::SerialQueue;
    use std::sync::{Arc, Mutex};

    #[test]
    fn jobs_run_in_submit_order_on_one_thread_and_wait_blocks_until_done() {
        let q = SerialQueue::new();
        let log = Arc::new(Mutex::new(Vec::new()));
        let mut dones = Vec::new();
        for i in 0..50u32 {
            let l = Arc::clone(&log);
            dones.push(
                q.submit(move || {
                    // 前面的任务故意更慢：若不是串行按序，后面的会先完成。
                    if i % 7 == 0 {
                        std::thread::sleep(std::time::Duration::from_millis(3));
                    }
                    l.lock().unwrap().push((i, std::thread::current().id()));
                })
                .ok()
                .unwrap(),
            );
        }
        for d in &dones {
            SerialQueue::wait(d);
        }
        let got = log.lock().unwrap().clone();
        assert_eq!(
            got.iter().map(|(i, _)| *i).collect::<Vec<_>>(),
            (0..50).collect::<Vec<_>>()
        );
        assert!(got.iter().all(|(_, t)| *t == got[0].1), "同一个分发线程");
        assert!(!q.on_worker());
    }

    #[test]
    fn panicking_job_does_not_kill_the_queue_and_reentry_is_detected() {
        let q = Arc::new(SerialQueue::new());
        let d = q.submit(|| panic!("boom")).ok().unwrap();
        SerialQueue::wait(&d);
        let q2 = Arc::clone(&q);
        let flag = Arc::new(Mutex::new(false));
        let f2 = Arc::clone(&flag);
        let d = q
            .submit(move || *f2.lock().unwrap() = q2.on_worker())
            .ok()
            .unwrap();
        SerialQueue::wait(&d);
        assert!(*flag.lock().unwrap(), "任务内 on_worker 为真");
    }
}
