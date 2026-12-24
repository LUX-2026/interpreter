//! 旁听朗读的真实后端（T-0056）：译文 → TTS 引擎降级链（固定音色）→ 播放到“自己的耳机”（系统默认输出，**不进虚拟麦**）。
//!
//! - 合成走 `SpeechSynth`（生产 = `TtsHub::synth()`：Kokoro 固定音色 → 系统朗读 → 全失败报错）；会议音频不上云，合成全在本机。
//! - 播放走 `VirtualMicSink` 端口的“耳机实现”（`speak::vmic::PcmSink` + `MacHeadphoneOpener`）：写入端是实时环形缓冲（约 0.5s），
//!   所以这里按 100ms 一块、最多领先 250ms 配速写入，并在句末等到真正播完才返回——队列/积压追赶由旁听 actor 负责，
//!   本类型只保证“一次只播一句、取消立即停（清缓冲）”。
//! - 取消（`StopPlayback` / 暂停 / 会话结束 / `panic_stop`）= 令牌置位：合成中放弃等待；播放中清缓冲并返回 `Ok`（取消不是错误）。
//! - 与演练的关系（spec/state-machine 与 UI设计 §21 的定论）：演练只约束“发往会议”的出口（虚拟麦 → 电平条、MeetingSend → 丢弃）；
//!   旁听朗读的目标恒为 `OutputTarget::OwnHeadphones`，`Rehearsal::gate` 对它恒 `Pass`，所以演练中旁听朗读**不会被误静音**。
//!   这里仍统一过 `decide`，万一以后 gate 语义变化会第一时间体现在此处（并有测试钉住）。
//!
//! - 回声门控（X-06）：仅当旁听采集**不能**排除本进程声音（SelfLoopGuard/耳机场景，`EchoGate::set_listen_self_loop(true)`）时，
//!   出声期间系统声音路径进门控（`begin_listen_playback`/`end_listen_playback`），防止朗读被系统 tap 回采→重识别→再翻译的自环；
//!   能排除时（默认）不门控，否则朗读期间对方说话会被误静音。与发言侧的 `playing` 标志分开计数，互不清掉对方。
//! - 取消淡出（X-16）：取消（一键全停/暂停/会话结束）发生在出声过程中时，先清缓冲，再从当前播放位置补写 20ms 线性淡出尾
//!   （`ptt_core::ptt_ux::panic::OutputGuard`），避免硬切爆音；尾长 20ms，远小于 150ms 归零上限。听感待真机复核。
//!
//! 日志与错误不含译文。真机行为（设备切换、蓝牙延迟）见 README.md「已知限制」。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use ptt_capability::wizard_steps::{GateDecision, OutputTarget};
use ptt_core::ptt_ux::panic::{OutputGuard, PANIC_FADE_MS};
use ptt_core::{AppError, ErrorCode, Lang, VoiceKind};
use ptt_platform::BoxFuture;
use ptt_translate::Clock;
use ptt_tts::stretch::time_stretch_interleaved;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

use super::ports::ListenVoice;
use crate::speak::audio::{Loudness, ProgressiveRenderer};
use crate::speak::gate::EchoGate;
use crate::speak::outputs::{decide, RehearsalState};
use crate::speak::pacing::Pacer;
use crate::speak::ports::{SinkKind, SpeakError, SpeechSynth, SynthReq, VirtualMicSink};

/// 每次写入耳机缓冲的块长。
const BLOCK_MS: u64 = 100;
/// 写入最多领先播放进度多少毫秒（必须小于环形缓冲容量 ≈500ms，否则会丢样本）。
const LEAD_MS: u64 = 250;

pub struct EngineListenVoice {
    synth: Arc<dyn SpeechSynth>,
    sink: Arc<dyn VirtualMicSink>,
    rehearsal: Arc<dyn RehearsalState>,
    notice: Option<NoticeFn>,
    /// 回声门控 + 与 gate 同源的毫秒时钟（X-06；未注入 = 不进门控）。
    gate: Option<(Arc<EchoGate>, Arc<dyn Clock>)>,
    /// 已就“输出设备不合适”提示过（恢复出声后复位，避免每句都弹）。
    warned: Arc<AtomicBool>,
    speed: std::sync::atomic::AtomicU32,
    volume: std::sync::atomic::AtomicU32,
    prefetched: Arc<std::sync::Mutex<std::collections::VecDeque<PrefetchedTts>>>,
}

struct PrefetchedTts {
    text: String,
    lang: Lang,
    rate_bits: u32,
    speed_bits: u32,
    cancel: CancellationToken,
    /// 在途流接收端（`take()` 后由 `speak` 直接消费实时到达的音频块，无需等整句合成结束）。
    rx: tokio::sync::mpsc::UnboundedReceiver<ptt_platform::TtsChunk>,
    done: tokio::sync::oneshot::Receiver<Result<(), SpeakError>>,
}

/// 白话提示出口（生产 = 组合根的错误/横幅事件；参数：错误码、诊断标签）。
pub type NoticeFn = Arc<dyn Fn(ErrorCode, &'static str) + Send + Sync>;

impl EngineListenVoice {
    pub fn new(
        synth: Arc<dyn SpeechSynth>,
        sink: Arc<dyn VirtualMicSink>,
        rehearsal: Arc<dyn RehearsalState>,
    ) -> Self {
        Self {
            synth,
            sink,
            rehearsal,
            notice: None,
            gate: None,
            warned: Arc::new(AtomicBool::new(false)),
            speed: std::sync::atomic::AtomicU32::new(1.0_f32.to_bits()),
            volume: std::sync::atomic::AtomicU32::new(1.0_f32.to_bits()),
            prefetched: Arc::new(std::sync::Mutex::new(std::collections::VecDeque::new())),
        }
    }

    /// 输出设备是虚拟麦/聚合设备（会被会议听到）时发一次 `E_DEVICE_SAME`（“换成耳机”：去系统设置改输出设备）。
    pub fn with_notice(mut self, n: NoticeFn) -> Self {
        self.notice = Some(n);
        self
    }

    /// 接入回声门控（X-06）。`clock` 须与旁听采集门控用的时钟同源（冷却按它计）。
    pub fn with_gate(mut self, gate: Arc<EchoGate>, clock: Arc<dyn Clock>) -> Self {
        self.gate = Some((gate, clock));
        self
    }
}

/// 出声期间登记旁听朗读门控；离开作用域（含取消/出错/future 被丢弃）自动配对结束。
struct ListenGateGuard {
    gate: Arc<EchoGate>,
    clock: Arc<dyn Clock>,
    active: bool,
}

impl ListenGateGuard {
    fn begin(g: Option<&(Arc<EchoGate>, Arc<dyn Clock>)>) -> Option<Self> {
        let (gate, clock) = g?;
        let active = gate.begin_listen_playback();
        Some(Self {
            gate: Arc::clone(gate),
            clock: Arc::clone(clock),
            active,
        })
    }
}

impl Drop for ListenGateGuard {
    fn drop(&mut self) {
        if self.active {
            self.gate.end_listen_playback(self.clock.now_ms());
        }
    }
}

/// 取消时的收尾：清缓冲，再从当前播放位置补一段 20ms 淡出尾并收句（X-16）；写入失败静默（已经在停了）。
pub(crate) fn cut_with_fade(
    sink: &dyn VirtualMicSink,
    samples: &[f32],
    fmt: ptt_platform::OutFormat,
    played_ms: u64,
) {
    sink.clear();
    let ch = usize::from(fmt.channels.max(1));
    let rate = u64::from(fmt.sample_rate.max(1));
    let start = usize::try_from(played_ms * rate / 1000)
        .unwrap_or(usize::MAX)
        .saturating_mul(ch);
    if start >= samples.len() {
        return;
    }
    let fade_len = usize::try_from(rate * u64::from(PANIC_FADE_MS) / 1000)
        .unwrap_or(0)
        .saturating_mul(ch);
    let end = start.saturating_add(fade_len).min(samples.len());
    let mut tail = samples[start..end].to_vec();
    let mut guard = OutputGuard::new();
    guard.panic(0);
    guard.apply(&mut tail, fmt.channels.max(1), fmt.sample_rate, 0);
    if sink.write(&tail).is_ok() {
        sink.end_utterance();
    }
}

fn sink_err(e: &SpeakError) -> AppError {
    match e {
        // 只有“合成”失败才是 E_TTS_FAIL（且不得声称已改用系统声音）；输出设备打不开/断开一律
        // 报设备问题（E_DEVICE_LOST，文案“音频设备已断开，未自动切换设备”），不冒充合成失败。
        SpeakError::Tts(d) => AppError::with_detail(ErrorCode::TtsFail, d.clone()),
        SpeakError::Sink(_, d) => {
            AppError::with_detail(ErrorCode::DeviceLost, format!("headphone: {d}"))
        }
    }
}

impl ListenVoice for EngineListenVoice {
    fn set_audio(&self, speed: f32, volume: f32) {
        self.speed
            .store(speed.clamp(0.7, 1.5).to_bits(), Ordering::Relaxed);
        self.volume
            .store(volume.clamp(0.0, 1.5).to_bits(), Ordering::Relaxed);
    }

    fn prefetch(&self, text: String, lang: Lang, rate: f32) {
        if text.trim().is_empty()
            || decide(self.rehearsal.as_ref(), OutputTarget::OwnHeadphones) != GateDecision::Pass
        {
            return;
        }
        let synth = Arc::clone(&self.synth);
        let prefetched = Arc::clone(&self.prefetched);
        let voice_speed = f32::from_bits(self.speed.load(Ordering::Relaxed));
        let speed_bits = voice_speed.to_bits();
        let rate_bits = rate.to_bits();
        let probe_req = SynthReq {
            text: text.clone(),
            voice: VoiceKind::Fixed,
            lang: lang.clone(),
            speed: Some(voice_speed),
        };
        let is_system =
            synth.pipeline_engine(&probe_req) == Some(ptt_tts::engine::EngineId::System);
        let req_speed = if is_system && rate > 1.005 {
            (voice_speed * rate).clamp(0.5, 2.5)
        } else {
            voice_speed
        };
        let req = SynthReq {
            text: text.clone(),
            voice: VoiceKind::Fixed,
            lang: lang.clone(),
            speed: Some(req_speed),
        };
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<ptt_platform::TtsChunk>();
        let (done_tx, done_rx) = tokio::sync::oneshot::channel();
        {
            let mut q = prefetched
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if !q.iter().any(|p| {
                p.text == text
                    && p.lang == lang
                    && p.rate_bits == rate_bits
                    && p.speed_bits == speed_bits
            }) {
                if q.len() >= 2 {
                    if let Some(evicted) = q.pop_front() {
                        evicted.cancel.cancel();
                    }
                }
                let p_cancel = CancellationToken::new();
                let p_cancel_task = p_cancel.clone();
                q.push_back(PrefetchedTts {
                    text,
                    lang,
                    rate_bits,
                    speed_bits,
                    cancel: p_cancel,
                    rx,
                    done: done_rx,
                });
                tokio::spawn(async move {
                    let r = synth.synth_stream(req, p_cancel_task, tx).await;
                    let _ = done_tx.send(r);
                });
            }
        }
    }

    fn speak(
        &self,
        text: String,
        lang: Lang,
        rate: f32,
        cancel: CancellationToken,
    ) -> BoxFuture<Result<(), AppError>> {
        let synth = Arc::clone(&self.synth);
        let sink = Arc::clone(&self.sink);
        let (notice, warned) = (self.notice.clone(), Arc::clone(&self.warned));
        let gate = self.gate.clone();
        let prefetched = Arc::clone(&self.prefetched);
        let voice_speed = f32::from_bits(self.speed.load(Ordering::Relaxed));
        let voice_volume = f32::from_bits(self.volume.load(Ordering::Relaxed));
        // 旁听朗读的目标恒为自己的耳机；演练中也放行（见模块文档）。
        let allowed =
            decide(self.rehearsal.as_ref(), OutputTarget::OwnHeadphones) == GateDecision::Pass;
        Box::pin(async move {
            if !allowed || cancel.is_cancelled() || text.trim().is_empty() {
                return Ok(());
            }
            let speak_t0 = Instant::now();
            let probe_req = SynthReq {
                text: text.clone(),
                voice: VoiceKind::Fixed,
                lang: lang.clone(),
                speed: Some(voice_speed),
            };
            // 只要是已注册引擎（Melo/Vctk/Kokoro/System），EngineSynth::synth_plan 已统一处理原生倍速或单声道时间拉伸，
            // 并入 SynthReq.speed 即可，避免播放端再逐块跑一次 48kHz 立体声 WSOLA。
            let has_engine = synth.pipeline_engine(&probe_req).is_some();
            let req_speed = if has_engine && rate > 1.005 {
                (voice_speed * rate).clamp(0.5, 2.5)
            } else {
                voice_speed
            };
            let req = SynthReq {
                text: text.clone(),
                voice: VoiceKind::Fixed,
                lang: lang.clone(),
                speed: Some(req_speed),
            };

            let in_flight = {
                let mut q = prefetched
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                q.iter()
                    .position(|p| {
                        p.text == text
                            && p.lang == lang
                            && p.rate_bits == rate.to_bits()
                            && p.speed_bits == voice_speed.to_bits()
                    })
                    .and_then(|idx| q.remove(idx))
                    .map(|p| (p.rx, p.done, p.cancel))
            };

            let cached_hit = in_flight.is_some();
            let _prefetch_guard = in_flight.as_ref().map(|(_, _, c)| c.clone().drop_guard());
            struct AbortOnDrop(Option<tokio::task::JoinHandle<()>>);
            impl Drop for AbortOnDrop {
                fn drop(&mut self) {
                    if let Some(h) = self.0.take() {
                        h.abort();
                    }
                }
            }
            let mut _watch_abort = AbortOnDrop(None);
            let (mut crx, synth_done_rx) = if let Some((rx, done, p_cancel)) = in_flight {
                let c_watch = cancel.clone();
                _watch_abort.0 = Some(tokio::spawn(async move {
                    c_watch.cancelled().await;
                    p_cancel.cancel();
                }));
                (rx, Some(done))
            } else {
                let (ctx, crx) = tokio::sync::mpsc::unbounded_channel::<ptt_platform::TtsChunk>();
                let (res_tx, res_rx) = tokio::sync::oneshot::channel();
                let synth_clone = Arc::clone(&synth);
                let cancel_clone = cancel.clone();
                tokio::spawn(async move {
                    let r = synth_clone.synth_stream(req, cancel_clone, ctx).await;
                    let _ = res_tx.send(r);
                });
                (crx, Some(res_rx))
            };

            let fmt = sink.format();
            let ch = usize::from(fmt.channels.max(1));
            let frames_per_ms = u64::from(fmt.sample_rate) / 1000;
            let block_len = ((frames_per_ms * BLOCK_MS) as usize * ch).max(ch);
            let mut all_samples: Vec<f32> = Vec::new();
            let mut renderer = ProgressiveRenderer::new(fmt, 0, Loudness::default());
            let mut pending_pcm: Vec<f32> = Vec::new();
            let mut pacer: Option<Pacer> = None;
            let mut start: Option<Instant> = None;
            let mut _gate_guard: Option<ListenGateGuard> = None;
            let mut stream_eof = false;
            let played =
                |s: Instant| u64::try_from(s.elapsed().as_millis()).unwrap_or(u64::MAX);

            loop {
                let mut samples = if !stream_eof {
                    let chunk = tokio::select! {
                        biased;
                        () = cancel.cancelled() => {
                            if let Some(s0) = start {
                                cut_with_fade(&*sink, &all_samples, fmt, played(s0));
                            }
                            return Ok(());
                        }
                        c = crx.recv() => c,
                    };
                    match chunk {
                        Some(chunk) => {
                            if cancel.is_cancelled() {
                                if let Some(s0) = start {
                                    cut_with_fade(&*sink, &all_samples, fmt, played(s0));
                                }
                                return Ok(());
                            }
                            renderer.push(&chunk)
                        }
                        None => {
                            stream_eof = true;
                            renderer.finish()
                        }
                    }
                } else {
                    break;
                };

                // 追赶变速（U4b/N-030）：仅当未接入引擎（FakeSynth）时在播放端对块 PCM 做时间拉伸。
                if !has_engine && rate > 1.005 && !samples.is_empty() {
                    let (rate_hz, channels) = (fmt.sample_rate, fmt.channels.max(1));
                    samples = crate::blocking::run_blocking(|| {
                        time_stretch_interleaved(&samples, rate_hz, channels, rate)
                    });
                }
                if (voice_volume - 1.0).abs() > 0.01 {
                    for s in &mut samples {
                        *s = (*s * voice_volume).clamp(-1.0, 1.0);
                    }
                }
                if !samples.is_empty() {
                    all_samples.extend_from_slice(&samples);
                    pending_pcm.extend_from_slice(&samples);
                }

                // 常规只写整块（100ms），避免小分片在设备端产生碎片抖动；仅在流结束时把余量一次写完。
                while pending_pcm.len() >= block_len || (stream_eof && !pending_pcm.is_empty()) {
                    let take = pending_pcm.len().min(block_len);
                    let block: Vec<f32> = pending_pcm.drain(..take).collect();
                    if cancel.is_cancelled() {
                        if let Some(s0) = start {
                            cut_with_fade(&*sink, &all_samples, fmt, played(s0));
                        }
                        return Ok(());
                    }
                    // 首块会同步打开耳机输出（可能很慢）：让出 worker（见 `crate::blocking`）。
                    if let Err(e) = crate::blocking::run_blocking(|| sink.write(&block)) {
                        sink.clear();
                        if matches!(e, SpeakError::Sink(SinkKind::OutputIsVirtual, _)) {
                            if !warned.swap(true, Ordering::SeqCst) {
                                if let Some(n) = &notice {
                                    n(ErrorCode::DeviceSame, "listen_voice_output_virtual");
                                }
                            }
                            return Ok(());
                        }
                        return Err(sink_err(&e));
                    }
                    warned.store(false, Ordering::SeqCst);

                    // 在首次真正写入设备后启动 pacer 与起播计时，避免设备打开耗时挤占领先余量。
                    let s0 = match start {
                        Some(s0) => s0,
                        None => {
                            let s0 = Instant::now();
                            start = Some(s0);
                            _gate_guard = ListenGateGuard::begin(gate.as_ref());
                            tracing::debug!(
                                target: "ptt::latency",
                                stage = "tts_first_audio",
                                source = if cached_hit { "cached" } else { "synth" },
                                ms = u64::try_from(speak_t0.elapsed().as_millis()).unwrap_or(u64::MAX),
                                "latency"
                            );
                            s0
                        }
                    };
                    let block_ms =
                        (block.len() / ch) as u64 * 1000 / u64::from(fmt.sample_rate.max(1));
                    let p = pacer.get_or_insert_with(|| Pacer::new(0, LEAD_MS));
                    let nap = p.after_write(played(s0), block_ms);
                    if nap > 0 {
                        let timed_out = tokio::select! {
                            biased;
                            () = cancel.cancelled() => true,
                            () = tokio::time::sleep(Duration::from_millis(nap)) => false,
                        };
                        if timed_out {
                            cut_with_fade(&*sink, &all_samples, fmt, played(s0));
                            return Ok(());
                        }
                    }
                }

                if stream_eof {
                    break;
                }
            }

            if let Some(rx) = synth_done_rx {
                if let Ok(Err(e)) = rx.await {
                    if cancel.is_cancelled() {
                        return Ok(());
                    }
                    if all_samples.is_empty() {
                        return Err(sink_err(&e));
                    }
                }
            }
            if all_samples.is_empty() {
                return Ok(());
            }
            // `start` 在首个非空块写入设备后设置，故非空 samples 必为 `Some`。
            if let Some(s0) = start {
                sink.end_utterance();
                // 等尾巴播完（句末不能提前返回，否则下一句会叠上来）。
                let rest = pacer.as_mut().map_or(0, |p| p.ahead_ms(played(s0)));
                if rest > 0 {
                    let cancelled = tokio::select! {
                        biased;
                        () = cancel.cancelled() => true,
                        () = tokio::time::sleep(Duration::from_millis(rest)) => false,
                    };
                    if cancelled {
                        cut_with_fade(&*sink, &all_samples, fmt, played(s0));
                    }
                }
            }
            Ok(())
        })
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::speak::fakes::{FakeSynth, WavSink};
    use crate::speak::outputs::NeverRehearsal;
    use ptt_platform::OutFormat;
    use std::sync::atomic::AtomicBool;

    const FMT: OutFormat = OutFormat {
        sample_rate: 24_000,
        channels: 1,
    };

    fn zh() -> Lang {
        Lang::new("zh")
    }

    fn rig(
        synth: FakeSynth,
        rehearsal: Arc<dyn RehearsalState>,
    ) -> (Arc<EngineListenVoice>, Arc<FakeSynth>, Arc<WavSink>) {
        let synth = Arc::new(synth);
        let sink = Arc::new(WavSink::new(FMT));
        let v = Arc::new(EngineListenVoice::new(
            synth.clone(),
            sink.clone(),
            rehearsal,
        ));
        (v, synth, sink)
    }

    #[tokio::test(start_paused = true)]
    async fn speaks_fixed_voice_into_headphone_sink_and_ends_utterance() {
        let (v, synth, sink) = rig(FakeSynth::new(24_000, 1_000), Arc::new(NeverRehearsal));
        v.speak("你好".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap();
        let n = sink.samples().len();
        assert!((23_000..=25_000).contains(&n), "整句 1s 都写入耳机口：{n}");
        assert_eq!(
            synth.voices_used(),
            vec![VoiceKind::Fixed],
            "旁听朗读恒为固定音色"
        );
        assert_eq!(sink.clear_count(), 0, "正常播完不清缓冲");
    }

    /// U4b：追赶倍速 >1 时写入耳机口的 PCM 按 1/rate 缩短（整句 1s → 约 0.8s），rate=1.0 不变。
    #[tokio::test(start_paused = true)]
    async fn catchup_rate_shortens_written_pcm() {
        let (v, _s, sink) = rig(FakeSynth::new(24_000, 1_000), Arc::new(NeverRehearsal));
        v.speak("你好".into(), zh(), 1.25, CancellationToken::new())
            .await
            .unwrap();
        let n = sink.samples().len();
        assert!((18_200..=20_200).contains(&n), "1.25x 应约 19200 样本：{n}");
    }

    #[tokio::test(start_paused = true)]
    async fn writes_are_paced_not_dumped_at_once() {
        let (v, _s, sink) = rig(FakeSynth::new(24_000, 3_000), Arc::new(NeverRehearsal));
        let v2 = Arc::clone(&v);
        let h = tokio::spawn(async move {
            v2.speak("x".into(), zh(), 1.0, CancellationToken::new())
                .await
        });
        tokio::time::sleep(Duration::from_millis(300)).await;
        let n = sink.samples().len();
        assert!(n > 0, "已开始出声");
        // 领先量 ≤ LEAD_MS + 一块（350ms），远小于环形缓冲 500ms；3s 的整句绝不是一次性灌满。
        assert!(n <= 24_000 * 650 / 1000, "300ms 时最多已写 650ms：{n}");
        h.await.unwrap().unwrap();
        assert!(sink.samples().len() >= 70_000);
    }

    #[tokio::test(start_paused = true)]
    async fn cancel_mid_playback_clears_buffer_and_is_not_an_error() {
        let (v, _s, sink) = rig(FakeSynth::new(24_000, 3_000), Arc::new(NeverRehearsal));
        let tok = CancellationToken::new();
        let (v2, t2) = (Arc::clone(&v), tok.clone());
        let h = tokio::spawn(async move { v2.speak("x".into(), zh(), 1.0, t2).await });
        tokio::time::sleep(Duration::from_millis(500)).await;
        tok.cancel();
        h.await.unwrap().unwrap();
        assert_eq!(sink.clear_count(), 1, "取消 = 立即清耳机缓冲");
        assert!(sink.samples().len() < 24_000 * 1000 / 1000);
    }

    #[tokio::test(start_paused = true)]
    async fn cancel_during_synthesis_is_silent_ok() {
        let (v, _s, sink) = rig(
            FakeSynth::new(24_000, 1_000).with_delay(5_000),
            Arc::new(NeverRehearsal),
        );
        let tok = CancellationToken::new();
        let (v2, t2) = (Arc::clone(&v), tok.clone());
        let h = tokio::spawn(async move { v2.speak("x".into(), zh(), 1.0, t2).await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        tok.cancel();
        h.await.unwrap().unwrap();
        assert!(sink.samples().is_empty());
    }

    /// 旁听朗读目标是自己的耳机：演练中 `Rehearsal::gate(OwnHeadphones)` 恒放行，旁听朗读不得被误静音。
    #[tokio::test(start_paused = true)]
    async fn rehearsal_does_not_mute_listen_voice() {
        let flag = Arc::new(AtomicBool::new(true));
        let (v, _s, sink) = rig(FakeSynth::new(24_000, 500), Arc::new(flag));
        v.speak("hi".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap();
        assert!(sink.samples().len() > 10_000, "演练中旁听朗读照常出声");
    }

    #[tokio::test(start_paused = true)]
    async fn synth_failure_maps_to_tts_fail_without_text_in_detail() {
        let (v, _s, sink) = rig(
            FakeSynth::new(24_000, 500).with_failures(vec![true]),
            Arc::new(NeverRehearsal),
        );
        let e = v
            .speak("机密译文".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::TtsFail);
        assert!(!format!("{e:?}").contains("机密译文"));
        assert!(sink.samples().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn sink_device_lost_maps_to_device_lost() {
        let (v, _s, sink) = rig(FakeSynth::new(24_000, 500), Arc::new(NeverRehearsal));
        sink.set_fail_kind(SinkKind::DeviceLost);
        let e = v
            .speak("x".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::DeviceLost);
        assert_eq!(sink.clear_count(), 1);
    }

    /// 票 80（E4）：朗读输出打不开/设备故障一律报设备问题（E_DEVICE_LOST），不得冒充合成失败，
    /// 也不得声称“已改用系统声音”（实际并没有改）。
    #[tokio::test(start_paused = true)]
    async fn output_failure_maps_to_device_lost_and_never_claims_system_voice() {
        for kind in [
            SinkKind::DriverAbsent,
            SinkKind::DriverNotLoaded,
            SinkKind::DeviceLost,
        ] {
            let (v, _s, sink) = rig(FakeSynth::new(24_000, 500), Arc::new(NeverRehearsal));
            sink.set_fail_kind(kind);
            let e = v
                .speak("x".into(), zh(), 1.0, CancellationToken::new())
                .await
                .unwrap_err();
            assert_eq!(e.code, ErrorCode::DeviceLost, "sink {kind:?} 应报设备问题");
            let msg = e.code.default_message();
            assert!(
                !msg.contains("已改用系统声音"),
                "没有改用系统声音就不得声称：{msg}"
            );
            assert!(!msg.contains("合成语音失败"), "不得冒充合成失败：{msg}");
        }
    }

    /// 默认输出是虚拟麦/聚合设备：不出声、不当作合成失败（不触发降级），只发一次白话提示（E_DEVICE_SAME，“换成耳机”）。
    #[tokio::test(start_paused = true)]
    async fn virtual_output_is_silent_with_one_notice_until_it_recovers() {
        let synth = Arc::new(FakeSynth::new(24_000, 500));
        let sink = Arc::new(WavSink::new(FMT));
        let notes: Arc<std::sync::Mutex<Vec<ErrorCode>>> = Arc::default();
        let n2 = Arc::clone(&notes);
        let v = EngineListenVoice::new(synth, sink.clone(), Arc::new(NeverRehearsal))
            .with_notice(Arc::new(move |c, _| n2.lock().unwrap().push(c)));
        sink.set_fail_kind(SinkKind::OutputIsVirtual);
        for _ in 0..3 {
            v.speak("x".into(), zh(), 1.0, CancellationToken::new())
                .await
                .unwrap();
        }
        assert_eq!(
            *notes.lock().unwrap(),
            vec![ErrorCode::DeviceSame],
            "只提示一次"
        );
        // 恢复后成功播放，再次变坏会重新提示
        sink.set_fail(false);
        v.speak("x".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap();
        sink.set_fail_kind(SinkKind::OutputIsVirtual);
        v.speak("x".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(notes.lock().unwrap().len(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn empty_text_is_a_noop() {
        let (v, synth, _sink) = rig(FakeSynth::new(24_000, 500), Arc::new(NeverRehearsal));
        v.speak("  ".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(synth.calls(), 0);
    }

    // ───────────── X-06：回声门控 ─────────────

    #[derive(Default)]
    struct TestClock(std::sync::atomic::AtomicU64);

    impl TestClock {
        fn advance(&self, ms: u64) {
            self.0.fetch_add(ms, std::sync::atomic::Ordering::SeqCst);
        }
    }

    impl ptt_translate::Clock for TestClock {
        fn now_ms(&self) -> u64 {
            self.0.load(std::sync::atomic::Ordering::SeqCst)
        }
    }

    fn gated(risk: bool) -> (Arc<EngineListenVoice>, Arc<EchoGate>, Arc<TestClock>) {
        use crate::speak::gate::GateCfg;
        let gate = Arc::new(EchoGate::new(GateCfg::default()));
        gate.set_listen_self_loop(risk);
        let clock = Arc::new(TestClock::default());
        let v = Arc::new(
            EngineListenVoice::new(
                Arc::new(FakeSynth::new(24_000, 1_000)),
                Arc::new(WavSink::new(FMT)),
                Arc::new(NeverRehearsal),
            )
            .with_gate(gate.clone(), clock.clone()),
        );
        (v, gate, clock)
    }

    /// 自环风险（采集排除不了本进程声音）下：朗读期间系统声音路径被门控，结束后有冷却，且不碰发言侧的 `playing`。
    #[tokio::test(start_paused = true)]
    async fn gate_is_held_during_playback_when_self_loop_risk_and_released_with_cooldown() {
        use crate::speak::gate::GatePath;
        let (v, gate, clock) = gated(true);
        let v2 = Arc::clone(&v);
        let h = tokio::spawn(async move {
            v2.speak("x".into(), zh(), 1.0, CancellationToken::new())
                .await
        });
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(gate.is_listen_playing(), "出声期间 gate 置位");
        assert!(gate.is_muted(GatePath::System, clock.now_ms()));
        assert!(
            !gate.is_muted(GatePath::Mic, clock.now_ms()),
            "麦克风路径不受旁听朗读影响"
        );
        assert!(!gate.is_playing(), "不占用发言侧的 playing 标志");
        h.await.unwrap().unwrap();
        assert!(!gate.is_listen_playing(), "播完即释放");
        clock.advance(100);
        // 冷却内仍静音（尾音不被回采），冷却后放开
        assert!(
            gate.is_muted(GatePath::System, clock.now_ms()),
            "冷却期内仍静音"
        );
        clock.advance(500);
        assert!(!gate.is_muted(GatePath::System, clock.now_ms()));
    }

    /// 默认（tap 能排除本进程声音）：不门控，朗读期间对方说话不会被误静音。
    #[tokio::test(start_paused = true)]
    async fn gate_untouched_when_capture_excludes_self() {
        use crate::speak::gate::GatePath;
        let (v, gate, clock) = gated(false);
        let v2 = Arc::clone(&v);
        let h = tokio::spawn(async move {
            v2.speak("x".into(), zh(), 1.0, CancellationToken::new())
                .await
        });
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!gate.is_listen_playing());
        assert!(!gate.is_muted(GatePath::System, clock.now_ms()));
        h.await.unwrap().unwrap();
        assert!(!gate.is_muted(GatePath::System, clock.now_ms()));
    }

    /// 取消/出错也必须释放门控（guard 的 Drop），不能把系统声音永久静音。
    #[tokio::test(start_paused = true)]
    async fn gate_is_released_when_cancelled_mid_playback() {
        let (v, gate, _clock) = gated(true);
        let tok = CancellationToken::new();
        let (v2, t2) = (Arc::clone(&v), tok.clone());
        let h = tokio::spawn(async move { v2.speak("x".into(), zh(), 1.0, t2).await });
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(gate.is_listen_playing());
        tok.cancel();
        h.await.unwrap().unwrap();
        assert!(!gate.is_listen_playing());
    }

    // ───────────── X-16：取消时 20ms 淡出 ─────────────

    /// 出声中取消：先清缓冲，再补一段 20ms 线性淡出尾（不是硬切）；尾长恰为 20ms，远小于 150ms 归零上限。
    #[tokio::test(start_paused = true)]
    async fn cancel_mid_playback_ends_with_a_20ms_fade_out_tail() {
        let (v, _s, sink) = rig(FakeSynth::new(24_000, 3_000), Arc::new(NeverRehearsal));
        let tok = CancellationToken::new();
        let (v2, t2) = (Arc::clone(&v), tok.clone());
        let h = tokio::spawn(async move { v2.speak("x".into(), zh(), 1.0, t2).await });
        tokio::time::sleep(Duration::from_millis(500)).await;
        let before = sink.samples().len();
        tok.cancel();
        h.await.unwrap().unwrap();
        assert_eq!(sink.clear_count(), 1);
        let all = sink.samples();
        let tail = &all[before..];
        assert_eq!(tail.len(), 480, "20ms @24kHz 的淡出尾");
        let peak = |s: &[f32]| s.iter().fold(0.0_f32, |m, x| m.max(x.abs()));
        assert!(
            peak(&tail[..120]) > 0.05,
            "尾巴从当前播放位置接着出声，不是静音"
        );
        assert!(
            peak(&tail[360..]) < peak(&tail[..120]) * 0.35,
            "包络线性衰减到接近 0：首段 {} 末段 {}",
            peak(&tail[..120]),
            peak(&tail[360..])
        );
        assert!(tail.last().unwrap().abs() < 0.01);
    }

    /// 合成阶段取消：什么都没播过，不写淡出尾。
    #[tokio::test(start_paused = true)]
    async fn cancel_during_synthesis_writes_no_fade_tail() {
        let (v, _s, sink) = rig(
            FakeSynth::new(24_000, 1_000).with_delay(5_000),
            Arc::new(NeverRehearsal),
        );
        let tok = CancellationToken::new();
        let (v2, t2) = (Arc::clone(&v), tok.clone());
        let h = tokio::spawn(async move { v2.speak("x".into(), zh(), 1.0, t2).await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        tok.cancel();
        h.await.unwrap().unwrap();
        assert!(sink.samples().is_empty());
    }

    #[tokio::test]
    async fn prefetch_shares_inflight_stream_without_duplicate_synthesis() {
        let synth = FakeSynth::new(24_000, 480).with_delay(120);
        let (v, _s, sink) = rig(synth, Arc::new(NeverRehearsal));
        v.prefetch("long sentence".into(), zh(), 1.0);
        // 立刻调用 speak（预取仍在途，尚未结束）：应共享在途流，不再发起第二次合成
        v.speak("long sentence".into(), zh(), 1.0, CancellationToken::new())
            .await
            .unwrap();
        assert_eq!(_s.calls(), 1, "prefetch 与 speak 之间只应发起一次合成");
        assert!(!sink.samples().is_empty());
    }
}
