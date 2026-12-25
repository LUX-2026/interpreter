//! 云端发言策略（15b / 票 79 / M10）：`CloudVoiceGate`、`CloudPending` 与云端采集/确认/退避状态转换。

use ptt_core::interpreter::{LinkPhase, Scheme, SpeakSource};
use ptt_core::state::{BusyReason, Trigger};
use ptt_core::{Event, Phase, UiEvent, UtteranceId};

use super::{Actor, Notice, Pending};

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
}

/// 云端发言腿的一句定稿（确认面板用；含文本，不派生 `Debug`）。
pub(super) struct CloudPending {
    pub(super) utt_id: UtteranceId,
    pub(super) src: String,
    pub(super) dst: String,
    pub(super) source: SpeakSource,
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
    /// （Capturing/Locked/AwaitConfirm）对齐——`一直说`（`cloud_live`）不持续静音旁听朗读，
    /// 仅在主动按住采集或确认面板挂着时让路。
    pub(super) fn sync_listen_tts_yield(&mut self) {
        let want = (self.cloud_capturing && !self.cloud_live) || self.cloud_pending.is_some();
        if want == self.listen_tts_yielded {
            return;
        }
        self.listen_tts_yielded = want;
        self.notify(Notice::ListenTtsPaused(want));
    }

    /// 开始云端采集：只开麦克风，**不**派发本地 `PressStart`。本地状态机保持 Idle，
    /// 松键时不会因为空录音产生 `AsrEmpty`「没听清」，也不会启动本地 TTS。
    pub(super) fn start_cloud_capture(&mut self) {
        if self.cloud_capturing {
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
        self.cloud_capturing = true;
        self.mic_ready_sent = false;
        self.cloud_fed = false;
        self.cloud_ptt_buf.clear();
        self.cloud_waiting = None;
        // P1-2：采集一开始就置「发言忙」，直通立即让路——不等 1s 按键守卫过期。
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            g.set_capture(true);
        }
        self.notify(Notice::Capture(true));
        self.notify(Notice::Phase(if self.cloud_live {
            Phase::Locked
        } else {
            Phase::Capturing
        }));
    }

    pub(super) fn stop_cloud_capture(&mut self) {
        let was_live = self.cloud_live;
        self.cloud_live = false;
        if !self.cloud_capturing {
            return;
        }
        self.cloud_capturing = false;
        let buffered = std::mem::take(&mut self.cloud_ptt_buf);
        if !was_live {
            if buffered.len() >= 1_600 {
                if let Some(leg) = self.deps.cloud.as_ref() {
                    leg.feed_audio(&buffered);
                    // 松手后补 1200ms 静音尾帧，让云端服务端 VAD 稳定判定句末并触发译文/译音生成。
                    let silence = vec![0_i16; 19_200];
                    leg.feed_audio(&silence);
                }
            } else {
                self.cloud_fed = false;
            }
        }
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            // 译音还在播时 `active()` 仍为真，gate 自己维持忙直到本句播完。
            g.set_capture(false);
        }
        self.notify(Notice::Capture(false));
        self.notify(Notice::Phase(self.st.phase));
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
                g.discard_utt(cp.utt_id.0);
            }
            return;
        }
        self.pending = Some(Pending {
            src: cp.src.clone(),
            dst: cp.dst.clone(),
            engine: None,
        });
        self.cloud_pending = Some(cp);
        let utt = self
            .cloud_pending
            .as_ref()
            .map_or(UtteranceId(0), |p| p.utt_id);
        self.dispatch(Event::CloudConfirmReady { utt_id: utt });
        // 状态机没接（被闸/非 Idle）：只撤掉本句暂存，别误清其它句。
        if self.st.phase != Phase::AwaitConfirm {
            self.discard_cloud_confirm(Some(utt));
        }
    }

    /// 松手后把按住期间已到的定稿补弹确认（票 79）。
    pub(super) fn flush_cloud_final(&mut self) {
        if self.cloud_capturing {
            return;
        }
        if let Some(cp) = self.cloud_waiting.take() {
            self.enter_cloud_confirm(cp);
        }
    }

    /// 丢弃云端暂存译音（不写虚拟麦、不落库）；有挂着的确认句时通知状态机撤行。
    pub(super) fn discard_cloud_voice(&mut self) {
        self.cloud_waiting = None;
        self.cloud_fed = false;
        let cp = self.cloud_pending.take();
        if cp.is_some() {
            self.pending = None;
        }
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            g.discard();
        }
        if let Some(cp) = cp {
            self.dispatch(Event::CloudDiscard { utt_id: cp.utt_id });
        }
    }

    /// 放弃当前云端确认句并回到空闲（发 `Discarded`，前端撤行）。
    pub(super) fn discard_cloud_confirm(&mut self, utt_id: Option<UtteranceId>) {
        let Some(cp) = self.cloud_pending.take() else {
            return;
        };
        if utt_id.is_some_and(|u| u != cp.utt_id) {
            // 不是当前句：放回去，避免误伤。
            self.cloud_pending = Some(cp);
            return;
        }
        self.pending = None;
        self.cloud_fed = false;
        if let Some(g) = self.deps.cloud_gate.as_ref() {
            g.discard_utt(cp.utt_id.0);
        }
        self.dispatch(Event::CloudDiscard { utt_id: cp.utt_id });
    }

    /// 停止云端采集并把这一轮所有暂存/确认状态清掉（静音、全停、会话结束用）。
    pub(super) fn abort_cloud_speak(&mut self) {
        self.cloud_ptt_buf.clear();
        self.stop_cloud_capture();
        self.discard_cloud_voice();
    }

    /// 把重采样后的 16k 单声道帧转成 `pcm_s16le` 喂发言云腿。不进门控、不进本地 ASR。
    pub(super) fn feed_cloud(&mut self) {
        let Some(leg) = self.deps.cloud.as_ref() else {
            return;
        };
        let pcm: Vec<i16> = self
            .mic_out
            .iter()
            .map(|s| (s.clamp(-1.0, 1.0) * 32_767.0).round() as i16)
            .collect();
        if pcm.is_empty() {
            return;
        }
        if self.cloud_capturing && !self.cloud_live {
            // 按住/点按模式：先本地暂存，松手后再整句上送，防止说话中途被服务端 VAD 提前切句发送；
            // 超过 60s 段上限时先冲刷前一段，避免丢弃后续录音（spec/audio-pipeline/01c-backpressure-speak.md:55）。
            const MAX_PTT_SAMPLES: usize = 16_000 * 60;
            if self.cloud_ptt_buf.len().saturating_add(pcm.len()) > MAX_PTT_SAMPLES
                && !self.cloud_ptt_buf.is_empty()
            {
                let chunk = std::mem::take(&mut self.cloud_ptt_buf);
                leg.feed_audio(&chunk);
            }
            self.cloud_ptt_buf.extend_from_slice(&pcm);
            self.cloud_fed = true;
            return;
        }
        leg.feed_audio(&pcm);
    }

    /// 云端一句定稿（由运行时桥从云腿 `subtitle_final{speak}` 转入）。
    /// 确认开启时暂存并进入确认；按住期间先排队，松手后再弹（不打断说话）。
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
            return;
        }
        let Some(dst) = dst else {
            // 译文缺失：只丢弃这一句，不得清掉正在等确认的前一句。
            if let Some(g) = self.deps.cloud_gate.as_ref() {
                g.discard_utt(utt_id);
            }
            return;
        };
        // 没有真正送出音频的定稿（建连/热身）不弹确认。
        if !self.cloud_fed && !self.cloud_capturing && !self.cloud_live {
            if let Some(g) = self.deps.cloud_gate.as_ref() {
                g.discard_utt(utt_id);
            }
            return;
        }
        let cp = CloudPending {
            utt_id: UtteranceId(utt_id),
            src,
            dst,
            source,
        };
        if self.cloud_capturing {
            // 按住期间到句：先记最老一句，松手后补弹；多句只留第一句（仅按句丢弃第 2+ 句，绝不波及第 1 句）。
            if self.cloud_waiting.is_none() {
                self.cloud_waiting = Some(cp);
            } else if let Some(g) = self.deps.cloud_gate.as_ref() {
                g.discard_utt(utt_id);
            }
            return;
        }
        self.enter_cloud_confirm(cp);
    }
}
