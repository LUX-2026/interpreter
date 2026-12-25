//! 分块 TTS 流水线合成、虚拟麦播放与耳机试听控制。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use ptt_core::{Chain, Phase, UtteranceId, VoiceKind};
use ptt_tts::engine::EngineId;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use super::ports::{SpeakError, SpeechSynth, SynthReq};
use super::tts_stream::spawn_tts_stream;
use super::{
    audio, jitter, pacing, preview, Actor, Msg, Notice, PreviewCtx, SecretText, Tag, PLAY_BLOCK_MS,
};

/// 在播这一句的样本缓冲（流水线时随块到达增长）：播放任务写、取消/重播读。
pub(super) type PlayBuf = Arc<std::sync::Mutex<Vec<f32>>>;

/// 在播句的上下文：取消/撤回时据此补 20ms 淡出尾（N-029，同旁听侧 X-16）。
pub(super) struct PlayCtx {
    pub(super) buf: PlayBuf,
    pub(super) started: tokio::time::Instant,
    /// 真实播放头（毫秒，相对 `started`）：最近一次写入后由播放任务更新 = 已写毫秒 − 在途领先量（`pacer.ahead_ms`，T-07）。
    pub(super) played_ms: Arc<std::sync::atomic::AtomicU64>,
    /// `played_ms` 的采样时刻（毫秒，相对 `started`）；取消时按墙钟再推进一步。
    pub(super) played_at_ms: Arc<std::sync::atomic::AtomicU64>,
    /// 已写入出口的总毫秒（播放头的上界；欠载时播放头不会超过它）。
    pub(super) written_ms: Arc<std::sync::atomic::AtomicU64>,
    /// 流水线句：结束时把已渲染的全部块记为“上一句”（重播用）。
    pub(super) pipeline_utt: Option<UtteranceId>,
    /// 是否已经往出口写过第一块：句首预缓冲期间被取消 = 什么都没播出，不补淡出尾（否则会凭空吐出一小段句首音）。
    pub(super) wrote: Arc<AtomicBool>,
}

/// 流水线句的后续块来源（首块之后）。
pub(super) struct TailFeed {
    pub(super) renderer: audio::ProgressiveRenderer,
    pub(super) rx: mpsc::UnboundedReceiver<ptt_platform::TtsChunk>,
    /// 本句语言槽预判的引擎（只用于开播门槛与预缓冲日志，不含文本）。
    pub(super) engine: Option<EngineId>,
    /// 首块就绪后是否仍需等第二块：由 `jitter::needs_second_chunk` 按引擎 RTF 与首块时长算出（N-1148 的
    /// 固定「等两块」只对 Kokoro/系统朗读保留）。
    pub(super) second_chunk: bool,
}

/// 句级流水线合成任务：首块就绪即交给 actor（`Msg::TtsFirst`），其余块继续经通道到达播放任务。
/// 取消：`tok` 取消时 `synth_stream` 自己结束合成并返回，通道关闭；这里不再发任何消息（同整句路径）。
pub(super) async fn run_tts_pipeline(
    tts: Arc<dyn SpeechSynth>,
    req: SynthReq,
    tok: CancellationToken,
    tx: mpsc::UnboundedSender<Msg>,
    tag: Tag,
    first_chunk_deadline: Option<Duration>,
) {
    let utt = tag.utt.0;
    let t0 = tokio::time::Instant::now();
    // 开播门槛的引擎预判（只用于 `jitter::needs_second_chunk`，不触发合成）。
    let engine = tts.pipeline_engine(&req);
    let stream_tok = tok.child_token();
    let mut stream = spawn_tts_stream(tts, req, stream_tok.clone());
    let (first, done) = match first_chunk_deadline {
        Some(limit) => tokio::select! {
            res = stream.recv_first() => res,
            () = tok.cancelled() => return,
            () = tokio::time::sleep(limit) => {
                stream_tok.cancel();
                tracing::warn!(
                    target: "ptt::speak",
                    stage = "live_synth_deadline",
                    utt,
                    "synth deadline"
                );
                let _ = tx.send(Msg::LiveTtsTimeout { tag });
                return;
            }
        },
        None => stream.recv_first().await,
    };
    let ms = |t: tokio::time::Instant| u32::try_from(t.elapsed().as_millis()).unwrap_or(u32::MAX);
    let Some(first) = first else {
        if tok.is_cancelled() {
            return;
        }
        let res = match done {
            Some(Err(e)) => Err(e),
            _ => Err(SpeakError::Tts("empty".into())),
        };
        let _ = tx.send(Msg::TtsDone {
            tag,
            res: res.map(|()| Vec::new()),
        });
        return;
    };
    tracing::info!(target: "ptt::speak", stage = "latency_speak_synth_first_chunk", utt, ms = ms(t0), "latency");
    if tx
        .send(Msg::TtsFirst {
            tag,
            first,
            rest: stream.rx,
            engine,
        })
        .is_err()
    {
        return;
    }
    let r = match done {
        Some(r) => r,
        None => stream.done.await.unwrap_or(Ok(())),
    };
    tracing::info!(target: "ptt::speak", stage = "latency_speak_synth", utt, ms = ms(t0), "latency");
    if r.is_err() && !tok.is_cancelled() {
        // 后续块失败：已播的保留，播放在已有块处结束（audio-pipeline §7.9 ⑥）；只记阶段名。
        tracing::warn!(target: "ptt::speak", stage = "tts_tail_failed", utt, "tts tail failed");
    }
}

impl Actor {
    /// 取消在途试听（新试听、开始录音、正式播放、停止播放、会话结束）。取消不是错误，不报横幅。
    pub(super) fn cancel_preview(&mut self) {
        if let Some(t) = self.preview.take() {
            t.cancel();
            self.deps.preview.clear();
            self.preview_local_listen = false;
            self.preview_seq = self.preview_seq.wrapping_add(1);
            self.notify(Notice::PreviewTtsPaused(false));
        }
    }

    /// 试听（`speak_preview{utt_id}`）：独立合成 + 只写 `deps.preview`（本机耳机），
    /// 不占正式发送队列、不改状态机相位，也绝不写虚拟麦。
    pub(super) fn start_preview(&mut self, ctx: PreviewCtx) {
        self.cancel_preview();
        self.preview_seq = self.preview_seq.wrapping_add(1);
        let seq = self.preview_seq;
        self.preview_local_listen = ctx.chain.is_some();
        let token = self.job.child_token();
        self.preview = Some(token.clone());
        // 旁听朗读让路（Q98）：试听优先，结束后 `PreviewDone` 恢复（含续播被打断/暂存的句子）。
        self.notify(Notice::PreviewTtsPaused(true));
        let (tts, sink, gate, clock, tx) = (
            Arc::clone(&self.deps.tts),
            Arc::clone(&self.deps.preview),
            Arc::clone(&self.deps.gate),
            Arc::clone(&self.deps.clock),
            self.tx.clone(),
        );
        // 行内「听」不带显式语言：按链路取译文语言（listen = 我说的语言 / speak = 对方语言）。
        let lang = match (ctx.lang.clone(), ctx.chain) {
            (Some(l), _) => l,
            (None, Some(Chain::Listen)) => self.cfg.src_lang.clone(),
            _ => self.cfg.dst_lang.clone(),
        };
        // 试听与正式合成同一份数字读法归一化（票 43 / 票 46）：样本里的数字要按语种读出来，
        // 不能把 "3" 按字面交给引擎；归一化只改送合成的文本，不改字幕/配置。
        let text = self.ux.normalize_for_lang(&self.cfg.ux, &lang, &ctx.text.0);
        let source = ctx.source.clone();
        let utt_id = ctx.utt_id;
        tokio::spawn(async move {
            let out = preview::play(
                tts,
                sink,
                gate,
                clock,
                text,
                lang,
                ctx.voice,
                ctx.speed,
                source,
                token.clone(),
                tx.clone(),
                seq,
                utt_id,
            )
            .await;
            let _ = tx.send(Msg::PreviewDone {
                utt_id,
                seq,
                started: out.started,
                code: out.code,
            });
        });
    }

    /// 把“当前可试听的一句”同步给 IPC 校验（`speak_preview` 必须同步返回 `utt_gone`）。
    pub(super) fn publish_previewable(&self) {
        let entry = if self.st.phase == Phase::AwaitConfirm {
            if let (Some(u), Some(p)) = (self.st.utt, self.pending.as_ref()) {
                let (voice, speed) =
                    self.effective_tts(VoiceKind::Cloned, self.utt_override.clone());
                (!p.dst.trim().is_empty()).then(|| PreviewCtx {
                    utt_id: u.0,
                    text: SecretText(p.dst.clone()),
                    voice,
                    speed,
                    lang: None,
                    source: None,
                    chain: None,
                })
            } else {
                // 模式 B 确认窗口：队首是用户面前的 ready。
                self.live_hold.front().map(|h| {
                    let (voice, speed) =
                        self.effective_tts(VoiceKind::Cloned, self.utt_override.clone());
                    PreviewCtx {
                        utt_id: h.tag.utt.0,
                        text: SecretText(h.text.clone()),
                        voice,
                        speed,
                        lang: None,
                        source: None,
                        chain: None,
                    }
                })
            }
        } else {
            None
        };
        *self
            .previewable
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = entry;
    }

    pub(super) fn start_playback(&mut self, tag: Tag, samples: Vec<f32>, tail: Option<TailFeed>) {
        // 正式发送出声时绝不让试听叠在上面。
        self.cancel_preview();
        self.play_seq += 1;
        let seq = self.play_seq;
        self.deps.gate.begin_playback();
        self.fade.store(false, Ordering::SeqCst);
        let tok = CancellationToken::new();
        self.play = Some(tok.clone());
        let buf: PlayBuf = Arc::new(std::sync::Mutex::new(samples));
        let played = Arc::new(std::sync::atomic::AtomicU64::new(0));
        let played_at = Arc::new(std::sync::atomic::AtomicU64::new(0));
        let written = Arc::new(std::sync::atomic::AtomicU64::new(0));
        let wrote = Arc::new(AtomicBool::new(false));
        let t_ctx = tokio::time::Instant::now();
        self.play_ctx = Some(PlayCtx {
            buf: Arc::clone(&buf),
            started: t_ctx,
            played_ms: Arc::clone(&played),
            played_at_ms: Arc::clone(&played_at),
            written_ms: Arc::clone(&written),
            pipeline_utt: tail.is_some().then_some(tag.utt),
            wrote: Arc::clone(&wrote),
        });
        let (sink, tx, fade) = (
            Arc::clone(&self.deps.sink),
            self.tx.clone(),
            Arc::clone(&self.fade),
        );
        let fmt = sink.format();
        let ch = usize::from(fmt.channels.max(1));
        let block_frames = (u64::from(fmt.sample_rate) * PLAY_BLOCK_MS / 1000).max(1) as usize;
        let block_len = block_frames * ch;
        let (lat_t0, utt) = (self.lat_t0, tag.utt.0);
        let jitter = Arc::clone(&self.jitter);
        let wrote_flag = Arc::clone(&wrote);
        let played_head = Arc::clone(&played);
        let played_at_head = Arc::clone(&played_at);
        let written_head = Arc::clone(&written);
        tokio::spawn(async move {
            let mut res = Ok(());
            let mut first = true;
            let mut pos = 0usize;
            let (mut tail, mut tail_done) = match tail {
                Some(t) => (Some(t), false),
                None => (None, true),
            };
            // 句首预缓冲（流水线句）：目标音频 + （仅当引擎 RTF 判断第二块赶不上时才等的）第二块；
            // 整句到齐/等够 500ms 放行（audio-pipeline §7.5，N-1148 + 票 75）。Kokoro/系统朗读仍等第二块；
            // melo/vctk 的 RTF 0.09–0.16 使第二块必能在首块播完前合成好，再硬等纯属空转。
            let second_required = tail.as_ref().is_none_or(|t| t.second_chunk);
            let engine = tail.as_ref().and_then(|t| t.engine);
            let mut chunks: u32 = 1;
            let mut last_arrive = tokio::time::Instant::now();
            if tail.is_some() {
                let w0 = tokio::time::Instant::now();
                let rate_ch = u64::from(fmt.sample_rate.max(1)) * ch as u64;
                loop {
                    let buffered_ms = {
                        let b = buf
                            .lock()
                            .unwrap_or_else(std::sync::PoisonError::into_inner);
                        b.len() as u64 * 1000 / rate_ch
                    };
                    let waited = u64::try_from(w0.elapsed().as_millis()).unwrap_or(u64::MAX);
                    let ready = jitter.lock().map_or(true, |j| {
                        j.ready(buffered_ms, tail_done, chunks, waited, second_required)
                    });
                    if ready {
                        break;
                    }
                    let Some(t) = tail.as_mut() else { break };
                    let left = Duration::from_millis(jitter::MAX_WAIT_MS.saturating_sub(waited));
                    let next = tokio::select! {
                        c = t.rx.recv() => Some(c),
                        () = tokio::time::sleep(left) => None,
                        () = tok.cancelled() => return,
                    };
                    match next {
                        Some(Some(c)) => {
                            let out = t.renderer.push(&c);
                            chunks += 1;
                            last_arrive = tokio::time::Instant::now();
                            buf.lock()
                                .unwrap_or_else(std::sync::PoisonError::into_inner)
                                .extend(out);
                        }
                        Some(None) => {
                            tail_done = true;
                            let out = t.renderer.finish();
                            buf.lock()
                                .unwrap_or_else(std::sync::PoisonError::into_inner)
                                .extend(out);
                        }
                        None => break, // 等够了：现有的先放
                    }
                }
                let ms = u32::try_from(w0.elapsed().as_millis()).unwrap_or(u32::MAX);
                tracing::info!(
                    target: "ptt::speak",
                    stage = "latency_speak_prebuffer",
                    utt,
                    ms,
                    engine = engine.map_or("none", EngineId::token),
                    second_required,
                    count = chunks,
                    "latency"
                );
            }
            let (mut underruns, mut internal_waits, mut in_gap) = (0u32, 0u32, false);
            // 写出节拍（N-863）：稳定领先播放头 WRITE_AHEAD_MS，而不是“写一块睡一块”（后者每个块边界都可能欠载断音）。
            let t_play = tokio::time::Instant::now();
            let now_ms = move || u64::try_from(t_play.elapsed().as_millis()).unwrap_or(u64::MAX);
            let mut pacer = pacing::Pacer::new(now_ms(), pacing::WRITE_AHEAD_MS);
            loop {
                if tok.is_cancelled() {
                    return;
                }
                // 取下一块：够一整块就取；流已结束则把零头也取走；否则等后续块到达。
                let block: Option<Vec<f32>> = {
                    let b = buf
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    let avail = b.len().saturating_sub(pos);
                    if avail >= block_len || (tail_done && avail > 0) {
                        let end = (pos + block_len).min(b.len());
                        Some(b[pos..end].to_vec())
                    } else {
                        None
                    }
                };
                let Some(block) = block else {
                    if tail_done {
                        break;
                    }
                    let Some(t) = tail.as_mut() else { break };
                    // 取块等待：一次停顿只数一次。拆成两类（N-1046）——`waited_ms ≥ ahead_ms` 才是真的
                    // 把设备缓冲抽干（可听断音，`tts_underrun`）；否则只是内部取块等待（`tts_internal_wait`），
                    // 不计欠载、不触发预缓冲提升。单句可听断音 >2 次 → 提高预缓冲（本会话）。
                    let ahead = pacer.ahead_ms(now_ms());
                    let w0 = tokio::time::Instant::now();
                    let next = tokio::select! {
                        c = t.rx.recv() => c,
                        () = tok.cancelled() => return,
                    };
                    let waited = u64::try_from(w0.elapsed().as_millis()).unwrap_or(u64::MAX);
                    let arrive_ms =
                        u32::try_from(last_arrive.elapsed().as_millis()).unwrap_or(u32::MAX);
                    last_arrive = tokio::time::Instant::now();
                    let out = match next {
                        Some(c) => {
                            if !first && !in_gap {
                                in_gap = true;
                                if pacing::starves_device(ahead, waited) {
                                    underruns += 1;
                                    let boosted = jitter
                                        .lock()
                                        .map(|mut j| j.on_underrun(underruns))
                                        .unwrap_or(false);
                                    tracing::info!(target: "ptt::speak", stage = "tts_underrun", utt, count = underruns, kind = if boosted { "boosted" } else { "underrun" }, ahead_ms = ahead, waited_ms = waited, "underrun");
                                } else {
                                    internal_waits += 1;
                                    tracing::info!(target: "ptt::speak", stage = "tts_internal_wait", utt, count = internal_waits, ahead_ms = ahead, waited_ms = waited, "internal wait");
                                }
                            }
                            chunks += 1;
                            // 每块到达间隔（含合成耗时）与到达时的领先量：核对块长非增是否真的不欠载（N-1062）。
                            tracing::info!(target: "ptt::speak", stage = "tts_chunk_arrive", utt, count = chunks, ms = arrive_ms, ahead_ms = ahead, "chunk arrive");
                            t.renderer.push(&c)
                        }
                        None => {
                            tail_done = true;
                            t.renderer.finish()
                        }
                    };
                    buf.lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .extend(out);
                    continue;
                };
                in_gap = false;
                pacer.before_write(now_ms());
                pos += block.len();
                let faded = fade.load(Ordering::SeqCst);
                // `write` 首次会同步 `opener.open()`（CoreAudio 打开虚拟麦可能很慢）：让出 worker，
                // 取消键/热键 tick 不被拖住（见 `crate::blocking`；`clear()` 仍可在锁外打断打开中的流）。
                let r = if faded {
                    let mut b = block.clone();
                    audio::fade_out(&mut b);
                    crate::blocking::run_blocking(|| sink.write(&b))
                } else {
                    crate::blocking::run_blocking(|| sink.write(&block))
                };
                if first {
                    first = false;
                    wrote_flag.store(true, Ordering::SeqCst);
                    if let Some(t0) = lat_t0 {
                        let ms = u32::try_from(t0.elapsed().as_millis()).unwrap_or(u32::MAX);
                        tracing::info!(target: "ptt::speak", stage = "latency_speak_vmic_first_write", utt, ms, "latency");
                    }
                }
                if let Err(e) = r {
                    res = Err(e);
                    break;
                }
                if faded {
                    break; // 在块边界淡出后结束，剩余音频丢弃
                }
                // T-07：记真实播放头 = 已写毫秒 − 在途领先量（pacer 领先设备约 `WRITE_AHEAD_MS`）。
                // 打断/撤回的淡出尾据此取样本，不再按“已写进度/开播起墙钟”多跳约 200ms。
                // 必须先 `after_write` 再取 `ahead_ms`：`Pacer` 的写入量在 `after_write` 里累加，
                // 先取会把本块的毫秒漏算，播放头凭空落后一块。
                let rate = u64::from(fmt.sample_rate.max(1));
                let ms = (block.len() / ch) as u64 * 1000 / rate;
                let nap = pacer.after_write(now_ms(), ms);
                let written_ms = ((pos / ch) as u64) * 1000 / rate;
                let ahead = pacer.ahead_ms(now_ms());
                played_head.store(written_ms.saturating_sub(ahead), Ordering::SeqCst);
                written_head.store(written_ms, Ordering::SeqCst);
                played_at_head.store(
                    u64::try_from(t_ctx.elapsed().as_millis()).unwrap_or(u64::MAX),
                    Ordering::SeqCst,
                );
                if nap > 0 {
                    tokio::select! {
                        () = tokio::time::sleep(Duration::from_millis(nap)) => {}
                        () = tok.cancelled() => return,
                    }
                }
            }
            if res.is_ok() {
                sink.end_utterance();
                // 写入端领先播放头：最后一块写完时音频还没播完，等播完再收句（回声门控/状态机据此判断“说完了”）。
                let rest = pacer.ahead_ms(now_ms());
                if rest > 0 {
                    tokio::select! {
                        () = tokio::time::sleep(Duration::from_millis(rest)) => {}
                        () = tok.cancelled() => return,
                    }
                }
            }
            let _ = tx.send(Msg::PlayDone { tag, seq, res });
        });
    }

    /// 硬停：丢弃未写缓冲、关回声冷却（新输入优先）。
    pub(super) fn stop_playback(&mut self) {
        self.cancel_preview();
        let was_playing = self.play.take().map(|p| p.cancel()).is_some();
        let ctx = self.play_ctx.take();
        self.play_seq += 1;
        match ctx {
            // 播放中被取消/撤回：清缓冲后补一段 20ms 线性淡出尾再收句，避免硬切爆音（N-029）。
            Some(ctx) if was_playing && ctx.wrote.load(Ordering::SeqCst) => {
                // T-07：真实播放头 = 上次记录的播放头 + 距上次记录的墙钟推进（不超过已写毫秒）。
                let last = ctx.played_ms.load(Ordering::SeqCst);
                let at = ctx.played_at_ms.load(Ordering::SeqCst);
                let now_ms = u64::try_from(ctx.started.elapsed().as_millis()).unwrap_or(u64::MAX);
                let played = last
                    .saturating_add(now_ms.saturating_sub(at))
                    .min(ctx.written_ms.load(Ordering::SeqCst));
                let samples = ctx
                    .buf
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .clone();
                crate::listen::voice::cut_with_fade(
                    &*self.deps.sink,
                    &samples,
                    self.deps.sink.format(),
                    played,
                );
            }
            _ => self.deps.sink.clear(),
        }
        let now = self.now();
        self.deps.gate.end_playback(now, false);
    }
}
