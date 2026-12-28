//! 云端发言策略（15b / 票 79 / M10）：`CloudVoiceGate`、`CloudSpeakSession` 状态机与云端采集/确认/静音门控。
//!
//! 将原先散落在 `Actor` 上的多个云端布尔/可选字段收束为单一互斥状态机 [`CloudSessionPhase`]，
//! 彻底消除非法组合态（例如同时 `Holding` 与 `Live`、状态切换漏清缓冲、陈旧超时误触等）。

use std::time::Duration;

use ptt_core::interpreter::{LinkPhase, Scheme, SpeakSource};
use ptt_core::state::{BusyReason, Trigger};
use ptt_core::{Event, Phase, UiEvent, UtteranceId};

use super::incremental::merge as merge_segments;
use super::{Actor, Msg, Notice, Pending, SecretText, SILENCE_PEAK};

/// 按住/点按模式（非 live）判定“真的开口说过话”的最小采样数（150ms @ 16kHz）。
const CLOUD_PTT_MIN_SAMPLES: usize = 2_400;
/// 按住/点按松键后补送的静音尾帧（1300ms @ 16kHz），稳定触发 Gemini Live 1200ms 静音判句。
const CLOUD_PTT_TAIL_SILENCE_SAMPLES: usize = 20_800;
/// 云端「一直说」静音门控的开口峰值门槛（~-42 dBFS）：正常轻声可过，纯静音与低底噪不消耗云端额度。
const CLOUD_LIVE_SPEECH_PEAK: f32 = 0.008;
/// 云端「一直说」开口前导缓冲（300ms @ 16kHz），防丢首字。
const CLOUD_LIVE_PRE_ROLL_SAMPLES: usize = 4_800;
/// 云端「一直说」停口后的尾音保持时长（1500ms @ 16kHz），保证服务端 VAD 干净收句后再关闸省额度。
const CLOUD_LIVE_HANGOVER_SAMPLES: usize = 24_000;
/// 云端按住松手后「翻译中」等待态的兜底超时（毫秒）：防静音/空句导致界面常驻翻译中。
const CLOUD_REPLY_TIMEOUT_MS: u64 = 6_000;

/// 云端发言译音的放行闸（15b/票 79）：由方案层实现，actor 在确认/放弃时调用。
/// 只做「暂存译音放行 / 丢弃」，不涉及采集与字幕。
pub trait CloudVoiceGate: Send + Sync {
    /// 用户确认发送：把本句已暂存的译音写入虚拟麦，之后到达的帧继续直通。
    fn release(&self);
    /// 按句确认发送（M10-C）：只放行指定 `utt_id` 的暂存译音。
    fn release_utt(&self, utt_id: u64);
    /// 用户放弃/静音/全停/新句顶替：丢弃本句已暂存译音，本句不再出声。
    fn discard(&self);
    /// 按句丢弃（M10-C）：只丢弃指定 `utt_id` 的译音，不得误清其它句的暂存音频。
    fn discard_utt(&self, utt_id: u64);
    /// 本句是否还有译音待写/在写（actor 停采集时据此决定「发言忙」是否已解除）。
    fn active(&self) -> bool;
    /// 采集开始/结束：与译音一起构成「发言忙」，直通据此暂停原声（P1-2）。
    fn set_capture(&self, on: bool);
    /// 按住/点按模式（非一直说）采集中是否暂扣译音：避免自动发送开启时还没松手就把半句播进会议。
    fn set_holding(&self, _on: bool) {}
}

/// 云端发言腿的一句定稿（确认面板用；含文本，不派生 `Debug`）。
/// 单次按住若被云端拆成多段，全部合并到同一条 `CloudPending` 里（`extra_utt_ids` 记录后续分段）。
pub(super) struct CloudPending {
    pub(super) utt_id: UtteranceId,
    pub(super) extra_utt_ids: Vec<u64>,
    pub(super) src: String,
    pub(super) dst: String,
    pub(super) source: SpeakSource,
}

impl CloudPending {
    pub(super) fn single(
        utt_id: UtteranceId,
        src: String,
        dst: String,
        source: SpeakSource,
    ) -> Self {
        Self {
            utt_id,
            extra_utt_ids: Vec::new(),
            src,
            dst,
            source,
        }
    }

    pub(super) fn merge(&mut self, utt_id: u64, src: &str, dst: &str) {
        if utt_id != self.utt_id.0 && !self.extra_utt_ids.contains(&utt_id) {
            self.extra_utt_ids.push(utt_id);
        }
        self.src = merge_segments(&[&self.src, src]);
        self.dst = merge_segments(&[&self.dst, dst]);
    }

    pub(super) fn all_utt_ids(&self) -> impl Iterator<Item = u64> + '_ {
        std::iter::once(self.utt_id.0).chain(self.extra_utt_ids.iter().copied())
    }
}

/// 云端发言会话的唯一互斥相位。
#[derive(Default)]
pub(super) enum CloudSessionPhase {
    #[default]
    Idle,
    /// 按住/点按采集中：暂存并合并本次按住期间到达的所有云端分段，松手后一起交付。
    Holding {
        samples: usize,
        peak: f32,
        waiting: Option<CloudPending>,
    },
    /// 按住/点按松手后等待云端首段回包：界面持续显示「翻译中」，带兜底超时 token。
    AwaitingReply { token: u64 },
    /// 等待用户确认发送（`Phase::AwaitConfirm`）：本轮尾音刚到的后续分段继续原位合并。
    Confirming(CloudPending),
    /// 云端「一直说」连续模式（带静音门控：300ms 前导缓冲 + 1.5s 尾音保持，无声不消耗额度）。
    Live { pre_roll: Vec<i16>, hangover: usize },
}

/// 云端发言会话状态容器。
#[derive(Default)]
pub(super) struct CloudSpeakSession {
    pub(super) phase: CloudSessionPhase,
    /// 本轮采集是否真正上送过音频（用于忽略建连/热身阶段的空回合定稿，以及松手后允许尾音到达）。
    pub(super) fed: bool,
    reply_seq: u64,
}

impl CloudSpeakSession {
    pub(super) fn is_live(&self) -> bool {
        matches!(self.phase, CloudSessionPhase::Live { .. })
    }

    pub(super) fn is_holding(&self) -> bool {
        matches!(self.phase, CloudSessionPhase::Holding { .. })
    }

    pub(super) fn is_capturing(&self) -> bool {
        matches!(
            self.phase,
            CloudSessionPhase::Holding { .. } | CloudSessionPhase::Live { .. }
        )
    }

    pub(super) fn has_pending(&self) -> bool {
        matches!(self.phase, CloudSessionPhase::Confirming(_))
    }

    pub(super) fn pending(&self) -> Option<&CloudPending> {
        match &self.phase {
            CloudSessionPhase::Confirming(cp) => Some(cp),
            _ => None,
        }
    }

    pub(super) fn take_pending(&mut self) -> Option<CloudPending> {
        if matches!(self.phase, CloudSessionPhase::Confirming(_)) {
            match std::mem::take(&mut self.phase) {
                CloudSessionPhase::Confirming(cp) => Some(cp),
                _ => None,
            }
        } else {
            None
        }
    }

    pub(super) fn is_active(&self) -> bool {
        !matches!(self.phase, CloudSessionPhase::Idle)
    }

    fn next_reply_token(&mut self) -> u64 {
        self.reply_seq = self.reply_seq.wrapping_add(1);
        self.reply_seq
    }
}

fn f32_to_pcm16(samples: &[f32]) -> (Vec<i16>, f32) {
    let mut peak = 0.0_f32;
    let mut pcm = Vec::with_capacity(samples.len());
    for &s in samples {
        let a = s.abs();
        if a > peak {
            peak = a;
        }
        pcm.push((s.clamp(-1.0, 1.0) * 32_767.0).round() as i16);
    }
    (pcm, peak)
}

impl Actor {
    /// M10-A：云端挂起原因（`fallback_local=false` 下不得悄悄回落本地 VAD/ASR/TTS）：
    /// - 未完成首次告知（`cloud/idle` 且 `suspended`）→ `BusyReason::CloudConsent`
    /// - `fallback_local=false` 降级挂起（`LinkPhase::Degraded`）→ `BusyReason::CloudDegraded`
    pub(super) fn cloud_block_reason(&self) -> Option<BusyReason> {
        if !self.cfg.is_cloud() {
            return None;
        }
        let leg = self.deps.cloud.as_ref()?;
        if !leg.suspended() {
            return None;
        }
        match leg.link_state().phase {
            LinkPhase::Degraded => Some(BusyReason::CloudDegraded),
            _ => Some(BusyReason::CloudConsent),
        }
    }

    pub(super) fn reject_cloud_suspended(&mut self, reason: BusyReason) {
        self.notify(Notice::Ui(UiEvent::HotkeyBusy { reason }));
    }

    /// 本次发言是否走云端（15b）：配置选云 + 组合根建出了发言云腿 + 该腿当前没有降级回本地。
    /// 初始未启动时腿快照是 `local/idle`（不是降级），仍应按云端处理——否则第一次按键会误走本地 TTS。
    pub(super) fn cloud_mode(&self) -> bool {
        if !self.cfg.is_cloud() {
            return false;
        }
        let Some(leg) = self.deps.cloud.as_ref() else {
            return false;
        };
        let s = leg.link_state();
        s.scheme == Scheme::Cloud || s.phase == LinkPhase::Idle
    }

    /// 云端按住/确认等待期间旁听朗读让路（票 12）：与本地 `pauses_listen_tts`
    /// （Capturing/Locked/AwaitConfirm）对齐——`一直说`（`Live`）不持续静音旁听朗读，
    /// 仅在主动按住采集或确认面板挂着时让路。
    pub(super) fn sync_listen_tts_yield(&mut self) {
        let want = matches!(
            self.cloud.phase,
            CloudSessionPhase::Holding { .. } | CloudSessionPhase::Confirming(_)
        );
        if want == self.listen_tts_yielded {
            return;
        }
        self.listen_tts_yielded = want;
        self.notify(Notice::ListenTtsPaused(want));
    }

    /// 开始云端采集：只开麦克风，**不**派发本地 `PressStart`。本地状态机保持 Idle，
    /// 松键时不会因为空录音产生 `AsrEmpty`「没听清」，也不会启动本地 TTS。
    pub(super) fn start_cloud_capture(&mut self, live: bool) {
        if self.cloud.is_capturing() {
            return;
        }
        // M10-A：云端腿挂起（待告知 / 无回退降级）时绝对不开麦。
        if self.cloud_block_reason().is_some() {
            return;
        }
        // 票 79：静音/全停期间云端也不得开始上行（与本地 `PressStart` 的闸一致）。
        if self.st.speak_muted || self.st.output_locked {
            return;
        }
        if self.cloud.has_pending() {
            self.discard_cloud_confirm(None);
        }
        self.mic_ready_sent = false;
        self.cloud.fed = false;
        if live {
            self.cloud.phase = CloudSessionPhase::Live {
                pre_roll: Vec::new(),
                hangover: 0,
            };
        } else {
            // 并入按键前最近 ≤300ms 前导音频（与本地 N-050 对齐，避免云端按住说话吞掉首字）。
            let pre = self.take_pre_roll();
            let (pre_pcm, pre_peak) = if pre.is_empty() {
                (Vec::new(), 0.0)
            } else {
                f32_to_pcm16(&pre)
            };
            let pre_len = pre_pcm.len();
            self.cloud.phase = CloudSessionPhase::Holding {
                samples: pre_len,
                peak: pre_peak,
                waiting: None,
            };
            if !pre_pcm.is_empty() {
                self.cloud.fed = true;
                if let Some(leg) = self.deps.cloud.as_ref() {
                    leg.feed_audio(&pre_pcm);
                }
            }
        }
        // P1-2：采集一开始就置「发言忙」，直通立即让路——不等 1s 按键守卫过期；
        // 按住/点按模式同时置 `holding`，避免自动发送开启时还没松手就把半句播进会议。
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            g.set_holding(!live);
            g.set_capture(true);
        }
        self.notify(Notice::Capture(true));
        self.notify(Notice::Phase(if live {
            Phase::Locked
        } else {
            Phase::Capturing
        }));
    }

    pub(super) fn stop_cloud_capture(&mut self) {
        if !self.cloud.is_capturing() {
            return;
        }
        // 冲刷重采样器尾余，避免最后一个音节留在缓冲里丢掉（与本地 StopCapture 对齐）。
        if let Some(rs) = self.mic_rs.as_mut() {
            self.mic_out.clear();
            rs.finish(&mut self.mic_out);
            if !self.mic_out.is_empty() {
                self.feed_cloud();
            }
        }
        let prev = std::mem::take(&mut self.cloud.phase);
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            // 译音还在播时 `active()` 仍为真，gate 自己维持忙直到本句播完；解除 holding 让松手后立即播出。
            g.set_holding(false);
            g.set_capture(false);
        }
        self.notify(Notice::Capture(false));
        match prev {
            CloudSessionPhase::Live { .. } => {
                self.notify(Notice::Phase(self.st.phase));
            }
            CloudSessionPhase::Holding {
                samples,
                peak,
                waiting,
            } => {
                let has_speech = samples >= CLOUD_PTT_MIN_SAMPLES && peak >= SILENCE_PEAK;
                if has_speech {
                    if let Some(leg) = self.deps.cloud.as_ref() {
                        // 按住模式音频已在采集期间实时流式上送；松手时补 1300ms 静音尾帧稳定触发服务端收句。
                        let silence = vec![0_i16; CLOUD_PTT_TAIL_SILENCE_SAMPLES];
                        leg.feed_audio(&silence);
                    }
                } else if waiting.is_none() {
                    self.cloud.fed = false;
                }
                if let Some(cp) = waiting {
                    if self.cloud_confirm_on() {
                        self.enter_cloud_confirm(cp);
                    } else {
                        self.notify(Notice::Phase(self.st.phase));
                    }
                } else if has_speech && self.st.phase == Phase::Idle {
                    // 音频已送云端、首段定稿还在路上：保持「翻译中」反馈，不闪回空闲。
                    let token = self.cloud.next_reply_token();
                    self.cloud.phase = CloudSessionPhase::AwaitingReply { token };
                    self.notify(Notice::Phase(Phase::Translating));
                    let tx = self.tx.clone();
                    tokio::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(CLOUD_REPLY_TIMEOUT_MS)).await;
                        let _ = tx.send(Msg::CloudReplyTimeout { token });
                    });
                } else {
                    self.notify(Notice::Phase(self.st.phase));
                }
            }
            other => {
                self.cloud.phase = other;
                self.notify(Notice::Phase(self.st.phase));
            }
        }
    }

    /// 松手后「翻译中」等待态超时兜底：若云端最终没有吐出定稿（例如全静音/噪声），平滑回到空闲。
    pub(super) fn on_cloud_reply_timeout(&mut self, token: u64) {
        if matches!(self.cloud.phase, CloudSessionPhase::AwaitingReply { token: t } if t == token) {
            self.cloud.phase = CloudSessionPhase::Idle;
            self.cloud.fed = false;
            self.notify(Notice::Phase(self.st.phase));
        }
    }

    /// 云端确认是否生效（票 79）：`speak.confirm` 只对单次路生效；live 按既有口径无确认窗口。
    pub(super) fn cloud_confirm_on(&self) -> bool {
        self.cfg.step.confirm && self.cfg.step.trigger != Trigger::Live
    }

    /// 云端一句定稿：确认开启且当前可确认时弹面板；否则译音已在放行，不另做动作。
    /// 被静音/全停/其它句占着（非 Idle）时丢弃暂存译音，绝不在用户没确认时出声。
    pub(super) fn enter_cloud_confirm(&mut self, cp: CloudPending) {
        if !self.cloud_confirm_on() {
            return;
        }
        if self.st.speak_muted || self.st.output_locked {
            self.discard_cloud_voice();
            return;
        }
        if self.st.phase != Phase::Idle || !self.cloud_mode() {
            if let Some(g) = self.deps.cloud_gate.as_ref() {
                for id in cp.all_utt_ids() {
                    g.discard_utt(id);
                }
            }
            return;
        }
        let utt = cp.utt_id;
        self.pending = Some(Pending {
            src: cp.src.clone(),
            dst: cp.dst.clone(),
            engine: None,
        });
        self.cloud.phase = CloudSessionPhase::Confirming(cp);
        self.dispatch(Event::CloudConfirmReady { utt_id: utt });
        // 状态机没接（被闸/非 Idle）：只撤掉本句暂存，别误清其它句。
        if self.st.phase != Phase::AwaitConfirm {
            self.discard_cloud_confirm(Some(utt));
        }
    }

    /// 丢弃云端暂存译音（不写虚拟麦、不落库）；有挂着的确认句时通知状态机撤行。
    pub(super) fn discard_cloud_voice(&mut self) {
        self.cloud.fed = false;
        let was_awaiting = matches!(self.cloud.phase, CloudSessionPhase::AwaitingReply { .. });
        let prev = std::mem::take(&mut self.cloud.phase);
        let cp = match prev {
            CloudSessionPhase::Confirming(cp) => Some(cp),
            _ => None,
        };
        if cp.is_some() {
            self.pending = None;
        }
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            g.discard();
        }
        if let Some(cp) = cp {
            self.dispatch(Event::CloudDiscard { utt_id: cp.utt_id });
        } else if was_awaiting {
            self.notify(Notice::Phase(self.st.phase));
        }
    }

    /// 放弃当前云端确认句并回到空闲（发 `Discarded`，前端撤行）。
    pub(super) fn discard_cloud_confirm(&mut self, utt_id: Option<UtteranceId>) {
        let Some(cp) = self.cloud.take_pending() else {
            return;
        };
        if utt_id.is_some_and(|u| u != cp.utt_id) {
            // 不是当前句：放回去，避免误伤。
            self.cloud.phase = CloudSessionPhase::Confirming(cp);
            return;
        }
        self.pending = None;
        self.cloud.fed = false;
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            for id in cp.all_utt_ids() {
                g.discard_utt(id);
            }
        }
        self.dispatch(Event::CloudDiscard { utt_id: cp.utt_id });
    }

    /// 放弃当前按住期间已攒下的云端待确认段（松手前主动点放弃时用）。
    pub(super) fn discard_cloud_waiting(&mut self, utt_id: Option<UtteranceId>) -> bool {
        let CloudSessionPhase::Holding { waiting, .. } = &mut self.cloud.phase else {
            return false;
        };
        let Some(w) = waiting.take() else {
            return false;
        };
        if utt_id.is_some_and(|u| u != w.utt_id) {
            *waiting = Some(w);
            return true;
        }
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            for id in w.all_utt_ids() {
                g.discard_utt(id);
            }
        }
        true
    }

    /// 停止云端采集并把这一轮所有暂存/确认状态清掉（静音、全停、会话结束用）。
    pub(super) fn abort_cloud_speak(&mut self) {
        if self.cloud.is_capturing() {
            self.cloud.phase = CloudSessionPhase::Idle;
            if let Some(g) = self.deps.cloud_gate.as_ref() {
                g.set_holding(false);
                g.set_capture(false);
            }
            self.notify(Notice::Capture(false));
            self.notify(Notice::Phase(self.st.phase));
        }
        self.discard_cloud_voice();
    }

    /// 把重采样后的 16k 单声道帧转成 `pcm_s16le` 喂发言云腿。不进门控、不进本地 ASR。
    /// - 按住/点按模式：实时直推，并记录有效采样数与峰值（用于松手静音判句与误触保护）。
    /// - 一直说模式：启用静音门控（开口冲刷 300ms 前导缓冲，停口保持 1.5s 尾音后关闸），无声不消耗云端额度。
    pub(super) fn feed_cloud(&mut self) {
        let Some(leg) = self.deps.cloud.as_ref() else {
            return;
        };
        if self.mic_out.is_empty() {
            return;
        }
        let (pcm, peak) = f32_to_pcm16(&self.mic_out);
        match &mut self.cloud.phase {
            CloudSessionPhase::Holding {
                samples, peak: p, ..
            } => {
                *samples = samples.saturating_add(pcm.len());
                if peak > *p {
                    *p = peak;
                }
                self.cloud.fed = true;
                leg.feed_audio(&pcm);
            }
            CloudSessionPhase::Live { pre_roll, hangover } => {
                if peak >= CLOUD_LIVE_SPEECH_PEAK {
                    if *hangover == 0 && !pre_roll.is_empty() {
                        leg.feed_audio(pre_roll);
                        pre_roll.clear();
                    }
                    *hangover = CLOUD_LIVE_HANGOVER_SAMPLES;
                    self.cloud.fed = true;
                    leg.feed_audio(&pcm);
                } else if *hangover > 0 {
                    *hangover = hangover.saturating_sub(pcm.len());
                    self.cloud.fed = true;
                    leg.feed_audio(&pcm);
                } else {
                    pre_roll.extend_from_slice(&pcm);
                    if pre_roll.len() > CLOUD_LIVE_PRE_ROLL_SAMPLES {
                        let cut = pre_roll.len() - CLOUD_LIVE_PRE_ROLL_SAMPLES;
                        pre_roll.drain(..cut);
                    }
                }
            }
            _ => {}
        }
    }

    /// 云端一句定稿（由运行时桥从云腿 `subtitle_final{speak}` 转入）。
    /// - 自动发送 / 一直说：若正处于松手后的「翻译中」等待态，平滑复位回空闲。
    /// - 手动确认：按住期间与松手后同一轮尾音拆出的多段全部原位合并进同一条 `CloudPending`，
    ///   绝不丢弃后半句，也绝不把未发送片段提前送进主字幕滚动区。
    pub(super) fn on_cloud_final(
        &mut self,
        utt_id: u64,
        src: String,
        dst: Option<String>,
        source: SpeakSource,
    ) {
        if !self.cloud_mode() {
            return;
        }
        // 静音/全停：直接丢弃，绝不提示也不出声。
        if self.st.speak_muted || self.st.output_locked {
            if let Some(g) = self.deps.cloud_gate.as_ref() {
                g.discard();
            }
            return;
        }
        if !self.cloud_confirm_on() {
            if matches!(self.cloud.phase, CloudSessionPhase::AwaitingReply { .. }) {
                self.cloud.phase = CloudSessionPhase::Idle;
                self.notify(Notice::Phase(self.st.phase));
            }
            return;
        }
        let Some(dst) = dst else {
            // 译文缺失：只丢弃这一句，不得清掉正在等确认的前一句。
            if let Some(g) = self.deps.cloud_gate.as_ref() {
                g.discard_utt(utt_id);
            }
            return;
        };
        // 没有真正送出音频的定稿（建连/热身/旧轮残余）不弹确认。
        if !self.cloud.fed && !self.cloud.is_capturing() {
            if let Some(g) = self.deps.cloud_gate.as_ref() {
                g.discard_utt(utt_id);
            }
            return;
        }
        match &mut self.cloud.phase {
            CloudSessionPhase::Holding { waiting, .. } => {
                // 同一按住期间被云端拆成多段：合并成一句完整待确认句（发送/放弃时按句逐一放行/丢弃）。
                if let Some(existing) = waiting.as_mut() {
                    existing.merge(utt_id, &src, &dst);
                } else {
                    *waiting = Some(CloudPending::single(UtteranceId(utt_id), src, dst, source));
                }
            }
            CloudSessionPhase::Confirming(existing) if self.st.phase == Phase::AwaitConfirm => {
                // 松手后尾音拆出的后续分段到达：原位合并到当前确认句并刷新确认面板，不丢失后半句。
                existing.merge(utt_id, &src, &dst);
                let merged_utt = existing.utt_id;
                let merged_src = existing.src.clone();
                let merged_dst = existing.dst.clone();
                self.pending = Some(Pending {
                    src: merged_src.clone(),
                    dst: merged_dst.clone(),
                    engine: None,
                });
                let (est_seconds, voice, rate) = self.confirm_extras(&merged_dst);
                self.notify(Notice::ConfirmRequest {
                    utt_id: merged_utt,
                    src: SecretText(merged_src),
                    dst: SecretText(merged_dst),
                    engine: None,
                    forced: None,
                    highlights: Vec::new(),
                    est_seconds,
                    voice,
                    rate,
                });
            }
            CloudSessionPhase::AwaitingReply { .. } | CloudSessionPhase::Idle => {
                self.cloud.phase = CloudSessionPhase::Idle;
                self.enter_cloud_confirm(CloudPending::single(
                    UtteranceId(utt_id),
                    src,
                    dst,
                    source,
                ));
            }
            _ => {
                if let Some(g) = self.deps.cloud_gate.as_ref() {
                    g.discard_utt(utt_id);
                }
            }
        }
    }
}
