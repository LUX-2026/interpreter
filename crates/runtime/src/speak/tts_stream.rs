//! 共享分块 TTS 流启动原语（speak 与 listen/voice 共用）。

use std::sync::Arc;

use ptt_platform::TtsChunk;
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;

use super::ports::{SpeakError, SpeechSynth, SynthReq};

/// 后台 `synth_stream` 任务的接收端与终局状态。
pub(crate) struct TtsStream {
    pub rx: mpsc::UnboundedReceiver<TtsChunk>,
    pub done: oneshot::Receiver<Result<(), SpeakError>>,
}

/// 在后台 tokio 任务中启动分块 TTS 合成，返回块通道与终局结果通道。
pub(crate) fn spawn_tts_stream(
    tts: Arc<dyn SpeechSynth>,
    req: SynthReq,
    tok: CancellationToken,
) -> TtsStream {
    let (ctx, rx) = mpsc::unbounded_channel::<TtsChunk>();
    let (done_tx, done) = oneshot::channel();
    tokio::spawn(async move {
        let r = tts.synth_stream(req, tok, ctx).await;
        let _ = done_tx.send(r);
    });
    TtsStream { rx, done }
}

impl TtsStream {
    /// 等待首块到达或整句提前结束；若返回 `None`，`done_res` 为终局错误（若有）。
    pub(crate) async fn recv_first(
        &mut self,
    ) -> (Option<TtsChunk>, Option<Result<(), SpeakError>>) {
        let mut done: Option<Result<(), SpeakError>> = None;
        let first = tokio::select! {
            biased;
            c = self.rx.recv() => c,
            r = &mut self.done => {
                done = Some(r.unwrap_or(Ok(())));
                self.rx.try_recv().ok()
            }
        };
        (first, done)
    }
}
