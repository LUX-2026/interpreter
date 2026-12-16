//! 旁听朗读队列、未念缓冲、追赶倍速、试听让路与播报回声门控编排。

use std::time::Duration;

use ptt_core::backlog::BacklogLevel;
use ptt_core::catchup::TtsPlanner;
use ptt_core::listen_unread::{TtsPauseReason, UNREAD_MAX};
use ptt_core::{AppError, Event, Lang};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

use super::actor::{Actor, Msg};

#[derive(Clone)]
pub(super) struct TtsItem {
    /// 句 id：`tts_skipped` 据此归因（P3-v2-03-a）。
    pub(super) utt: u64,
    pub(super) text: String,
    /// 译文语言（入队时的 `lang.mine`；之后改设置不影响已排队的句子）。
    pub(super) lang: Lang,
    pub(super) enq: Instant,
}

impl Actor {
    /// 朗读悄悄没了。这里补三件事：把译文记进补读缓存（解锁后 `tts_replay` 能读）、
    /// 计入未念缓冲（N 照实，**没装声音也要计**）、标“未朗读”（`tts_skipped{paused}`）。
    pub(super) fn note_unspoken(&mut self, utt: u64) {
        let dst = self.utts.get(&utt).and_then(|u| u.dst.clone());
        self.note_unspoken_text(utt, dst.as_deref());
    }

    /// 同上，译文由调用方给出（有序释放时 `utts` 可能已被落库摘除）。
    pub(super) fn note_unspoken_text(&mut self, utt: u64, dst: Option<&str>) {
        if !self.cfg.listen_voice {
            // 听译文关着时到达的句子不计入未念（字幕窗 §2.1）。
            return;
        }
        if !(self.tts_blocked() || self.d.voice.is_none()) {
            return;
        }
        // 试听期间到句：由 `enqueue_tts` 排队续播，不在这里标 skipped（N-1127）。
        if self.d.voice.is_some() && self.hold_for_preview() {
            return;
        }
        let Some(dst) = dst else {
            return;
        };
        self.remember_for_replay(utt, dst);
        self.note_unread(utt, dst);
        self.d.sink.tts_skipped(utt, "paused");
    }

    // ───────────── 未念缓冲与暂停门（唯一持有者） ─────────────

    pub(super) fn tts_blocked(&self) -> bool {
        self.gate_closed || self.tts_gate.paused()
    }

    /// 入队或被略过 +1（同一句幂等）；共享期间先暂存，不累计 N。
    pub(super) fn note_unread(&mut self, utt: u64, text: &str) {
        if self.sharing_hidden {
            if !self.pending_unread.iter().any(|(u, _)| *u == utt) {
                self.pending_unread.push((utt, text.to_string()));
            }
            return;
        }
        self.unread_seq = self.unread_seq.wrapping_add(1);
        self.unread.note(utt, text, self.unread_seq);
        self.unread_dirty = true;
        self.apply_unread_pause();
        // 未暂停时遵守补读缓存同值上限；暂停期间不裁（不丢句，N 可超过 20）。
        if !self.tts_gate.has(TtsPauseReason::Unread) {
            let dropped = self.unread.trim_to(UNREAD_MAX);
            if !dropped.is_empty() {
                self.unread_dirty = true;
            }
        }
    }

    /// 唯一句数口径：未念 >20 句暂停、回落 ≤1 句恢复。命中阈值变化时才动队列。
    pub(super) fn apply_unread_pause(&mut self) {
        let was = self.tts_gate.paused();
        if self.tts_gate.apply_unread(self.unread.count()) {
            let now = self.tts_gate.paused();
            if !was && now {
                // 暂停期间不丢句：队列里的句子全部标“未朗读”并留在补读/未念缓冲里。
                self.skip_all_queued("paused");
                self.report_rate(1.0);
            } else if was && !now {
                // 恢复从最新一句开始念，不补念积压的旧句（旧句仍可逐句点播）。
                self.pump_tts();
            }
            self.unread_dirty = true;
        }
    }

    /// 设置某个独立暂停原因（LE-1 / BA-6 / 发言让路）。各原因互不覆盖。
    pub(super) fn set_pause_reason(&mut self, reason: TtsPauseReason, on: bool) {
        let was = self.tts_gate.paused();
        if !self.tts_gate.set(reason, on) {
            return;
        }
        let now = self.tts_gate.paused();
        if !was && now {
            self.skip_all_queued("paused");
            self.report_rate(1.0);
        } else if was && !now {
            self.pump_tts();
        }
        self.unread_dirty = true;
    }

    /// 试听优先（N-1127 / Q98）：停掉当前朗读、保留队列（不标 skipped），试听结束按原顺序续播。
    /// 与 `set_pause_reason(Yield, _)` 分开：后者是发言让路/GA-1，仍按“暂停期间到句标 paused、恢复不自动补读”。
    pub(super) fn set_preview_yield(&mut self, on: bool) {
        if on {
            let changed = self.tts_gate.set(TtsPauseReason::Yield, true);
            self.preview_hold = true;
            self.interrupt_tts_for_preview();
            if changed {
                self.report_rate(1.0);
            }
        } else {
            self.preview_hold = false;
            let was = self.tts_gate.paused();
            self.tts_gate.set(TtsPauseReason::Yield, false);
            if was && !self.tts_gate.paused() {
                self.pump_tts();
            }
        }
        self.unread_dirty = true;
    }

    /// 当前朗读被试听打断：句放回队首（不丢、不重复计数），取消在途合成/播放。
    pub(super) fn interrupt_tts_for_preview(&mut self) {
        if !self.tts_busy || self.tts_yield_cancel {
            return;
        }
        if let Some(item) = self.tts_playing.take() {
            self.tts.push_front(item);
        }
        self.tts_yield_cancel = true;
        self.shared
            .tts_cancel
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .cancel();
    }

    /// 试听期间是否只被 yield 闸住：新句/补读改为排队续播，而不是标 `tts_skipped{paused}`。
    pub(super) fn hold_for_preview(&self) -> bool {
        self.preview_hold
            && !self.gate_closed
            && self.tts_gate.reasons() == vec![TtsPauseReason::Yield.as_str()]
    }

    /// `listen_replay_unread`：从最早未显示缓冲开始回放到耳机；行内标记只由播放成功清除。
    pub(super) fn replay_unread(&mut self) {
        if !self.cfg.listen_voice || self.d.voice.is_none() {
            return;
        }
        let Some(item) = self.unread.replay_earliest() else {
            return;
        };
        self.enqueue_tts(item.utt, &item.text);
        self.unread_dirty = true;
    }

    /// `subtitle_unread`（≤2Hz）：N / 最早未念句 / 暂停原因 / 本次播放成功句。
    pub(super) fn flush_unread(&mut self, force: bool) {
        let reasons = self.tts_gate.reasons();
        let changed = self.unread_dirty
            || self.unread_spoken.is_some()
            || reasons != self.unread_last_reasons;
        if !changed {
            return;
        }
        let first = self.unread.earliest().map(|i| (i.utt, i.seq));
        // 命令快照与事件同源：每次变化都先更新，命令不必等 2Hz 节流。
        *self
            .shared
            .unread
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = super::UnreadSnapshot {
            count: self.unread.count(),
            first_utt_id: first.map(|(u, _)| u),
            first_seq: first.map(|(_, s)| s),
            pause_reasons: reasons.clone(),
        };
        let due = self.unread_last_emit.elapsed() >= Duration::from_millis(500);
        if !force && !due && self.unread_spoken.is_none() {
            return; // 先攒着，下一次 tick 再发（≤2Hz 合并）
        }
        self.unread_last_emit = Instant::now();
        self.unread_last_reasons = reasons.clone();
        self.unread_dirty = false;
        let spoken = self.unread_spoken.take();
        self.d.sink.subtitle_unread(super::ports::UnreadEvent {
            count: self.unread.count(),
            first_utt_id: first.map(|(u, _)| u),
            first_seq: first.map(|(_, s)| s),
            pause_reasons: reasons,
            spoken_utt_id: spoken,
        });
    }

    // ───────────── 朗读 ─────────────

    /// 记下进入朗读流程的译文供 `tts_replay` 补读（含之后被“只读最新”略过的句子）；同一句重复只保留最新文本。
    pub(super) fn remember_for_replay(&self, utt: u64, text: &str) {
        let mut q = self
            .shared
            .replay
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        q.retain(|(id, _)| *id != utt);
        if q.len() >= super::REPLAY_KEEP {
            q.pop_front();
        }
        q.push_back((utt, text.to_string()));
    }

    pub(super) fn clear_replay(&self) {
        self.shared
            .replay
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
        self.shared
            .store_ids
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
        self.shared
            .raws
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
    }

    /// 会话结束 / 新会话：未念缓冲与显示缓冲一起清（跨会话不累计）。
    pub(super) fn clear_unread(&mut self) {
        self.unread.clear();
        self.pending_unread.clear();
        self.unread_spoken = None;
        self.unread_last_reasons.clear();
        self.unread_dirty = true;
        self.apply_unread_pause();
    }

    pub(super) fn enqueue_tts(&mut self, utt: u64, text: &str) {
        // 入队 +1（唯一持有者：前端不累计）；同一句重复入队/补读不重复计数。
        self.note_unread(utt, text);
        if self.tts_blocked() && !self.hold_for_preview() {
            // 一键全停闸门关着（B90②/P3-v1-05-1/2）或暂停朗读（句数口径/设备/音量/发言让路）：
            // 新句与补读都不出声、不入队；字幕照常；告诉前端“未朗读”（恢复后可再补读）。
            // 例外：试听让路（N-1127）只暂存不略过，试听结束按原顺序续播。
            self.d.sink.tts_skipped(utt, "paused");
            return;
        }
        if self.d.voice.is_none() {
            // 语音未装配也要发 skip 事实并计数（spec/ipc/08），不能因为没装声音就不计。
            if !self.voice_warned {
                self.voice_warned = true;
                tracing::info!(target: "ptt::listen", "listen voice backend not wired; subtitles only");
            }
            self.d.sink.tts_skipped(utt, "paused");
            return;
        }
        self.tts.push_back(TtsItem {
            utt,
            text: text.to_string(),
            lang: self.cfg.mine.clone(),
            enq: Instant::now(),
        });
        self.trim_tts_queue();
        if self.tts_busy {
            if let (Some(voice), Some(next)) = (&self.d.voice, self.tts.front()) {
                let rate = self.catchup_rate(self.tts.len() as u32 + 1);
                voice.prefetch(next.text.clone(), next.lang.clone(), rate);
            }
        }
        self.pump_tts();
    }

    /// 队列追赶（X-04/B107/B124；ADR-0008 只丢朗读、不丢字幕）：
    /// ① 硬上限 `pipeline.tts_queue_max`，超出丢最旧；② 积压 ≥L2 或正在播报且 `skip_to_latest` 只读最新；
    /// ③ 排队超 `tts_expire_s` 且已有更新句的作废。被略过的句子发 `tts_skipped`，①② 另发 `playback_backlog`。
    pub(super) fn trim_tts_queue(&mut self) {
        let mut skipped: Vec<(u64, &'static str)> = Vec::new();
        let why = if self.tts_gate.paused() || self.gate_closed {
            "paused"
        } else {
            "skip_latest"
        };
        while self.tts.len() > self.cfg.tts_queue_max {
            if let Some(t) = self.tts.pop_front() {
                skipped.push((t.utt, why));
            }
        }
        if self.cfg.catchup
            && self.cfg.skip_to_latest
            && !self.tts_gate.paused()
            && (self.tts_busy || self.reported_level >= BacklogLevel::L2)
        {
            while self.tts.len() > 1 {
                if let Some(t) = self.tts.pop_front() {
                    skipped.push((t.utt, "skip_latest"));
                }
            }
        }
        let capped = !skipped.is_empty();
        if self.cfg.catchup {
            let expire = Duration::from_secs(u64::from(self.cfg.tts_expire_s));
            let now = Instant::now();
            // FIFO：只看队首；已有更新句才作废（只剩一句时仍读，避免静默）。
            while self.tts.len() > 1
                && self
                    .tts
                    .front()
                    .is_some_and(|t| now.saturating_duration_since(t.enq) > expire)
            {
                if let Some(t) = self.tts.pop_front() {
                    skipped.push((t.utt, "expired"));
                }
            }
        }
        if skipped.is_empty() {
            return;
        }
        if capped {
            let ids: Vec<u64> = skipped
                .iter()
                .filter(|(_, r)| *r != "expired")
                .map(|(u, _)| *u)
                .collect();
            self.d
                .sink
                .playback_backlog(self.tts.len(), self.reported_rate, ids);
        }
        for (utt, reason) in skipped {
            self.d.sink.tts_skipped(utt, reason);
        }
    }

    /// 清空朗读队列并把每句标“未朗读”（一键全停/清队列；字幕仍在，可补读）。
    pub(super) fn skip_all_queued(&mut self, reason: &'static str) {
        for t in std::mem::take(&mut self.tts) {
            self.d.sink.tts_skipped(t.utt, reason);
        }
    }

    pub(super) fn pump_tts(&mut self) {
        if self.tts_busy || self.tts_gate.paused() || self.gate_closed || self.preview_hold {
            return;
        }
        self.trim_tts_queue();
        let (Some(voice), Some(item)) = (self.d.voice.clone(), self.tts.pop_front()) else {
            return;
        };
        // 追赶倍速（U4b/N-030）：按积压档位 + 队列深度（含将读的这句）渐升 1.1→max_rate；关追赶或回到 L0 恒 1.0。
        let rate = self.catchup_rate(self.tts.len() as u32 + 1);
        self.report_rate(rate);
        self.tts_busy = true;
        self.tts_cur = Some(item.utt);
        self.tts_playing = Some(item.clone());
        tracing::debug!(
            target: "ptt::latency",
            stage = "tts_enqueue_to_dispatch",
            utt = item.utt,
            source = self.cfg.listen_scheme.as_str(),
            ms = u64::try_from(item.enq.elapsed().as_millis()).unwrap_or(u64::MAX),
            "latency"
        );
        self.begin_listen_playback();
        let tok = CancellationToken::new();
        *self
            .shared
            .tts_cancel
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = tok.clone();
        let (tx, epoch) = (self.tx.clone(), self.epoch);
        if let Some(next) = self.tts.front() {
            let next_rate = self.catchup_rate(self.tts.len() as u32 + 1);
            voice.prefetch(next.text.clone(), next.lang.clone(), next_rate);
        }
        tokio::spawn(async move {
            let res = voice.speak(item.text, item.lang, rate, tok).await;
            let _ = tx.send(Msg::TtsDone { epoch, res });
        });
    }

    /// 当前应使用的朗读倍速。积压档位本身已带滞回（升档 2s / 降档 5s），这里不再叠加防抖。
    pub(super) fn catchup_rate(&self, depth: u32) -> f32 {
        if !self.cfg.catchup {
            return 1.0;
        }
        TtsPlanner::new(
            self.cfg.max_rate,
            self.cfg.tts_expire_s,
            self.cfg.skip_to_latest,
        )
        .plan(self.reported_level, depth)
        .rate
    }

    /// 倍速变化（含恢复 1.0）时发 `playback_backlog{rate}`，前端据此显示/撤下“朗读已加速”。
    pub(super) fn report_rate(&mut self, rate: f32) {
        if (rate - self.reported_rate).abs() < 1e-3 {
            return;
        }
        self.reported_rate = rate;
        self.d
            .sink
            .playback_backlog(self.tts.len(), rate, Vec::new());
    }

    pub(super) fn on_tts_done(&mut self, res: Result<(), AppError>) {
        self.tts_busy = false;
        self.end_listen_playback();
        let cur = self.tts_cur.take();
        // N-1127：被试听打断的句已放回队首，这次完成回调（无论取消返回 Ok/Err）不计“已念”、不标 skipped。
        if std::mem::take(&mut self.tts_yield_cancel) {
            let cur_item = self.tts_playing.take();
            if let Some(item) = &cur_item {
                tracing::debug!(
                    target: "ptt::latency",
                    stage = "tts_enqueue_to_done",
                    utt = item.utt,
                    source = self.cfg.listen_scheme.as_str(),
                    state = if res.is_ok() { "ok" } else { "err" },
                    ms = u64::try_from(item.enq.elapsed().as_millis()).unwrap_or(u64::MAX),
                    "latency"
                );
            }
            self.unread_dirty = true;
            self.pump_tts();
            return;
        }
        let cur_item = self.tts_playing.take();
        if let Some(item) = &cur_item {
            tracing::debug!(
                target: "ptt::latency",
                stage = "tts_enqueue_to_done",
                utt = item.utt,
                source = self.cfg.listen_scheme.as_str(),
                state = if res.is_ok() { "ok" } else { "err" },
                ms = u64::try_from(item.enq.elapsed().as_millis()).unwrap_or(u64::MAX),
                "latency"
            );
        }
        match res {
            Ok(()) => {
                // 实际播放成功一次才 −1；行内「未念 ▶」只由这里清除。
                if let Some(utt) = cur {
                    if self.unread.played(utt) {
                        self.unread_spoken = Some(utt);
                        self.unread_dirty = true;
                        self.apply_unread_pause();
                    }
                }
            }
            Err(e) => {
                // 该句合成/播放失败（降级链用尽）：标“未朗读”（P3-v2-03-b；与发言侧 W-05 同口径）。
                if let Some(utt) = cur {
                    self.d.sink.tts_skipped(utt, "failed");
                }
                self.fb(Event::TtsErr(e));
            }
        }
        self.pump_tts();
        // 队列读空（没有接着读下一句）：积压消除，倍速恢复 1.0 并通知前端撤下“已加速”。
        if !self.tts_busy {
            self.report_rate(1.0);
        }
        self.unread_dirty = true;
    }

    /// GA-3：一句朗读开始出声。平台未进程级排除本进程输出时，暂停旁听采集并如实上报
    /// 「播报中 · 已暂停收听」（`listen_health.playback_paused`）；能排除时什么也不做。
    pub(super) fn begin_listen_playback(&mut self) {
        // both 的房间腿听得到本机朗读（平台排除不了）：只暂停房间腿，系统腿按自己的采集结论走。
        if self.room.is_some() {
            let _ = self.room_echo.playback_started();
        }
        if self.echo.playback_started() {
            let c = self.health.pause_for_playback(self.d.clock.now_ms());
            self.emit_health(c);
        }
    }

    /// GA-3：一句朗读播完。最后一句结束 + `audio.cooldown_ms` 后恢复采集（连续多句不中途恢复）。
    pub(super) fn end_listen_playback(&mut self) {
        let main = self.echo.playback_finished();
        let room = self.room.is_some() && self.room_echo.playback_finished();
        if !(main || room) {
            return;
        }
        self.echo_resume_token = self.echo_resume_token.wrapping_add(1);
        let token = self.echo_resume_token;
        let (tx, ms) = (self.tx.clone(), self.cfg.audio_cooldown_ms);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(ms)).await;
            let _ = tx.send(Msg::PlaybackResumeDue(token));
        });
    }

    /// GA-3：冷却到期，恢复旁听采集（仍在播报则不动），并清除暂停事实。
    pub(super) fn resume_listen_capture(&mut self) {
        if self.room.is_some() {
            let _ = self.room_echo.resume();
        }
        if self.echo.resume() {
            let c = self.health.resume_after_playback(self.d.clock.now_ms());
            self.emit_health(c);
        }
    }

    /// 停朗读：取消当前合成/播放并清队列；`lock` 时同时关输出闸门（一键全停，PTT 再按/OutputUnlock 才开）。
    pub(super) fn stop_voice(&mut self, lock: bool) {
        if lock {
            self.skip_all_queued("paused");
        } else {
            self.tts.clear();
        }
        self.shared
            .tts_cancel
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .cancel();
        if lock {
            self.gate_closed = true;
            // 一键全停：状态机已把在途句作废（gen+1），但它拦不住 actor 侧的标注结果与等标注定时器。
            // 这里一并作废标注槽与等待表，否则停后仍会给已作废的句子补 speaker patch / 补发翻译。
            self.diar.clear();
            self.diar_wait.clear();
        }
        // 队列已清空/全略过：积压不再存在，倍速回到 1.0 并通知前端撤下“朗读正在加速追赶”
        // （暂停/会话结束/全停时在途句的完成回调会被 epoch 作废，不能指望它来复位，否则提示会一直挂着）。
        self.report_rate(1.0);
    }
}
