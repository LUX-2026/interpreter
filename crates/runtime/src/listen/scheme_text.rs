//! 旁听 `text` 流式 LLM 翻译策略：
//! - `tr_sem` / `tr_inflight` / `tr_deferred` 并发与队列调度；
//! - 说话人等标注窗口（`DIAR_PROMPT_WAIT`）与文档级上下文（标题/实时纪要/术语）刷新；
//! - 流式增量（`ListenDeltaSink`）与非流式兜底、重试调度、翻译完成收尾。

use std::sync::Arc;
use std::time::Duration;

use ptt_core::{AppError, Event, UtteranceId};
use ptt_translate::prompt::{build_request, PromptOptions};
use ptt_translate::{ContextTurn, TranslateError, TranslateRequest, TranslateResponse, Translator};
use tokio::sync::mpsc;
use tokio::time::Instant;

use super::actor::{
    listen_numcheck, ms_since, should_wait_for_diar, wall_ms, Actor, DiarWait, ListenScheme, Msg,
    PromptSpeaker, UttPhase, DIAR_PROMPT_WAIT, DIAR_PROMPT_WAIT_STREAM, HISTORY_CAP,
};
use super::ports::{DraftStage, Secret, SubtitleDraft, SubtitleExtras};

/// 非流式翻译的应用层兜底上限：路由器内部每次尝试已有单次超时与重试，这里给**整次调用**封顶，
/// 避免任何翻译器（尤其系统翻译 helper）永久挂起把字幕链拖死。留出重试退避余量，不掐断内部重试。
pub(super) fn tr_call_deadline(single: Duration, max_retries: u32) -> Duration {
    single
        .saturating_mul(max_retries.saturating_add(1))
        .saturating_add(Duration::from_secs(2))
}

/// 非流式翻译 + 应用层超时（spec/errors.md：`E_TR_TIMEOUT`）。
pub(super) async fn translate_nonstream(
    tr: &dyn Translator,
    req: &TranslateRequest,
    deadline: Duration,
) -> Result<TranslateResponse, TranslateError> {
    match tokio::time::timeout(deadline, tr.translate(req)).await {
        Ok(r) => r,
        Err(_) => Err(TranslateError::new(ptt_translate::TrKind::Timeout)),
    }
}

/// 旁听译文流的增量接收端：只入队（不阻塞、不记文本），由 actor 统一发字幕草稿事件。
pub(super) struct ListenDeltaSink {
    pub(super) tx: mpsc::UnboundedSender<Msg>,
    pub(super) epoch: u64,
    pub(super) utt: u64,
}

impl ptt_translate::StreamSink for ListenDeltaSink {
    fn delta(&self, text: &str) {
        let _ = self.tx.send(Msg::TrDelta {
            epoch: self.epoch,
            utt: self.utt,
            text: text.to_string(),
            reset: false,
        });
    }
    fn reset(&self) {
        let _ = self.tx.send(Msg::TrDelta {
            epoch: self.epoch,
            utt: self.utt,
            text: String::new(),
            reset: true,
        });
    }
}

impl Actor {
    /// 拉取当前会话的标题与**会中实时纪要**（票 10 文档级上下文）。
    /// 摘要来自 `store.minutes_for_session` 的条目（纪要管线会中持续写入），不读会后总结；
    /// 每句定稿翻译前刷新一次；读库失败只当没有（翻译照常）。
    pub(super) fn refresh_doc_context(&mut self) {
        self.refresh_title_summary();
        self.refresh_terms();
    }

    /// 标题 + 会中纪要摘要（票 10）：优先通过 `doc_epoch` 无锁原子版本号判重，无变更时跳过锁库与 SQLite 扫表；
    /// 未实现 `doc_epoch` 的测试 Store 退回 45s 节流。
    pub(super) fn refresh_title_summary(&mut self) {
        let Some(sid) = self.session.and_then(|s| i64::try_from(s).ok()) else {
            self.clear_doc_context();
            return;
        };
        let now = wall_ms();
        let next_epoch = if let Some(ref h) = self.doc_epoch {
            let epoch = h.load(std::sync::atomic::Ordering::Acquire);
            if self.summary_at_ms.is_some() && epoch == self.last_doc_epoch {
                return;
            }
            Some(epoch)
        } else {
            if !super::terms::refresh_due(self.summary_at_ms, now) {
                return;
            }
            None
        };
        let (title, summary) = {
            let store = self
                .d
                .store
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let title = store.get_session(sid).ok().and_then(|s| s.title);
            let summary = store.minutes_for_session(sid).map(|m| {
                // 源侧只取最近内容：从最新条目往前累计到预算，再按写入序拼接，最后取尾部
                // `DOC_SUMMARY_MAX_CHARS` 字。若先拼接再头部截断，会永远只看到会议最早的一段，
                // 会中新增的纪要进不了提示词。
                let mut recent: Vec<String> = Vec::new();
                let mut used = 0usize;
                for item in store.list_items(m.id).into_iter().rev() {
                    let text = item.text.trim();
                    if text.is_empty() {
                        continue;
                    }
                    used += text.chars().count() + 1;
                    recent.push(text.to_string());
                    if used >= ptt_translate::prompt::DOC_SUMMARY_MAX_CHARS {
                        break;
                    }
                }
                recent.reverse();
                let joined = recent.join("；");
                let total = joined.chars().count();
                joined
                    .chars()
                    .skip(total.saturating_sub(ptt_translate::prompt::DOC_SUMMARY_MAX_CHARS))
                    .collect::<String>()
            });
            (title, summary)
        };
        self.session_title = title.filter(|t| !t.trim().is_empty());
        self.session_summary = summary.filter(|t| !t.trim().is_empty());
        self.summary_at_ms = Some(now);
        if let Some(epoch) = next_epoch {
            self.last_doc_epoch = epoch;
        }
    }

    /// 纪要术语（票 18）：最多每 45s 重读一次；额度内复用上一版，避免逐句抖动。
    pub(super) fn refresh_terms(&mut self) {
        let Some(sid) = self.session.and_then(|s| i64::try_from(s).ok()) else {
            self.session_terms.clear();
            self.terms_at_ms = None;
            return;
        };
        let now = wall_ms();
        if super::terms::refresh_due(self.terms_at_ms, now) {
            self.session_terms = self.d.terms.terms_for(sid);
            self.terms_at_ms = Some(now);
        }
    }

    pub(super) fn clear_doc_context(&mut self) {
        self.session_title = None;
        self.session_summary = None;
        self.session_terms.clear();
        self.terms_at_ms = None;
        self.summary_at_ms = None;
    }

    pub(super) fn diar_prompt_wait(&self) -> Duration {
        if self.cfg.trans_stream {
            DIAR_PROMPT_WAIT_STREAM
        } else {
            DIAR_PROMPT_WAIT
        }
    }

    pub(super) fn build_req(&self, raw: &str, speaker: &str, utt: u64) -> TranslateRequest {
        let history: Vec<ContextTurn> = self.history.iter().cloned().collect();
        let spk = (!speaker.is_empty()).then_some(speaker);
        build_request(
            UtteranceId(utt),
            ptt_core::Chain::Listen,
            self.cfg.peer.clone(),
            self.cfg.mine.clone(),
            raw,
            spk,
            &history,
            &PromptOptions {
                context_turns: Some(self.cfg.context_turns),
                context_max_chars: Some(self.cfg.context_max_chars),
                speaker_labels: spk.is_some(),
                // 对方热词（B93）：命中的词按“词 → 期望译法”注入提示词。
                hotwords: &self.prompt_hotwords,
                background: self.cfg.background.as_deref(),
                // 文档级上下文（票 10/18）：标题 + 会中实时纪要（最近内容）+ 纪要术语；后文由复检路径供给。
                topic: self.session_title.as_deref(),
                summary: self.session_summary.as_deref(),
                terms: &self.session_terms,
                following: &[],
                // 定稿句启用译中纠错：同一次调用返回 {translation, fixes}，本地裁决。
                fixes: true,
                ..PromptOptions::default()
            },
        )
    }

    /// 发起翻译的准入条件（#129）：本次识别尝试已完成（`phase = Translating`）且原文非空。
    /// 重新识别一开始就把 `raw` 清空、`phase` 置回 `Asr`，所以上一尝试遗留的定时器/队列触发
    /// 都过不了这道门；拦下时不占 `tr_inflight`，真正的翻译照常发起。
    pub(super) fn translatable_now(&self, utt: u64) -> bool {
        self.utts
            .get(&utt)
            .is_some_and(|u| u.phase == UttPhase::Translating && !u.raw.trim().is_empty())
    }

    pub(super) fn spawn_translate(&mut self, utt: u64) {
        if !self.translatable_now(utt) {
            return;
        }
        let Some(u) = self.utts.get(&utt) else {
            return;
        };
        if u.same_lang {
            // 已是我的语言：原文就是“译文”，走与翻译完成同一入口（定稿/落库/朗读队列照旧），不占翻译并发许可。
            let res = Ok(TranslateResponse {
                text: u.raw.clone(),
                backend: "same_lang".into(),
                model: String::new(),
                engine: None,
                fixes: Vec::new(),
            });
            let _ = self.tx.send(Msg::TrDone {
                epoch: self.epoch,
                utt,
                res,
            });
            return;
        }
        // 同一句已在途（重试消息与合并释放重复投递）：不重复发起，也不重复计数。
        if self.tr_inflight.contains(&utt) {
            return;
        }
        // 已在等标注的句子已占住名额（见 [`Self::translate_in_use`]），不重复排队。
        if self.diar_wait.contains_key(&utt) {
            return;
        }
        // `pipeline.translate_queue_max`：名额满时不丢句，先按原文上屏并 FIFO 等发起；
        // 采集与识别不受影响，每完成一句由 [`Self::pump_translate_queue`] 补发起下一句。
        //
        // 口径含「等标注」的句子：它马上就要翻译，先占住名额。否则所有待翻句会同时等满 200ms
        // 再一起冲进队列，`translate_queue_max` 形同虚设，排队顺序也随之变成调度噪声。
        if !self.is_local_system_mt() && self.translate_in_use() >= self.cfg.translate_queue_max {
            // 排队期间不延长等标注窗口：**此刻封口**（有窗口内标签用标签，否则无标签）。
            // 之后标签再到只上屏/补 patch——提示词在出队时只读这个快照（spec 08b「不回头补」）。
            self.decide_prompt_speaker(utt);
            if !self.tr_deferred.contains(&utt) {
                self.tr_deferred.push_back(utt);
            }
            tracing::debug!(
                target: "ptt::listen",
                stage = "tr_deferred",
                utt,
                queued = self.tr_deferred.len(),
                "translate queue full; sentence deferred"
            );
            return;
        }
        // AC-03：让路最多 200ms；到期/标签到达由 `resume_diar_prompt_wait` 重新发起。
        if self.begin_diar_prompt_wait(utt) {
            return;
        }
        self.spawn_translate_now(utt);
    }

    /// 占用的翻译名额：在途翻译 + 正在等标注的句子（后者已预留名额，稍后直接发起）。
    pub(super) fn translate_in_use(&self) -> usize {
        self.tr_inflight.len()
            + self
                .diar_wait
                .keys()
                .filter(|utt| self.utts.contains_key(utt))
                .count()
    }

    /// 开启本句的等标注窗口（只开一次）：返回 true = 现在还不能发起翻译。
    ///
    /// 窗口**从识别完成**（`translatable_at`）起算，与名额、调度无关：请求翻译或拿到名额时
    /// 窗口若已过期就直接封口，不把迟到的窗口补回来。到期/标签到达由
    /// [`Self::resume_diar_prompt_wait`] 重新发起；标注未开启或不需要让路时返回 false。
    pub(super) fn begin_diar_prompt_wait(&mut self, utt: u64) -> bool {
        if self.diar_wait.contains_key(&utt) {
            return true;
        }
        if !should_wait_for_diar(self.diar_on(), self.diar.get(&utt)) {
            return false;
        }
        let now = Instant::now();
        let wait_dur = self.diar_prompt_wait();
        let (started, deadline) = if let Some(u) = self.utts.get_mut(&utt) {
            let d = *u
                .prompt_wait_deadline
                .get_or_insert_with(|| u.translatable_at + wait_dur);
            (u.translatable_at, d)
        } else {
            (now, now + wait_dur)
        };
        if now >= deadline {
            // 识别完成到现在已经超过 200ms（调度/名额迟到）：窗口不延长，直接按「无标签」封口。
            self.decide_prompt_speaker(utt);
            return false;
        }
        if let Some(slot) = self.diar.get_mut(&utt) {
            slot.prompt_waited = true;
        }
        // 窗口属于当前识别尝试：定时器带回代际，重识别后旧定时器自然失效。
        let attempt = self.utts.get(&utt).map_or(0, |u| u.asr_attempt);
        self.diar_wait.insert(utt, DiarWait { started, attempt });
        let (tx, epoch) = (self.tx.clone(), self.epoch);
        let wait = deadline.saturating_duration_since(now);
        tokio::spawn(async move {
            tokio::time::sleep(wait).await;
            let _ = tx.send(Msg::DiarPromptWaitDone {
                epoch,
                utt,
                attempt,
            });
        });
        true
    }

    /// 名额已确认后的真正发起（调用方保证 `utt` 在 `utts` 且不在暂缓队列）。
    pub(super) fn spawn_translate_now(&mut self, utt: u64) {
        // 不变量（#129）：只为**本次尝试已完成识别、原文非空**的句子发起。定时器、队列补发起
        // 与任何直接调用都走这里；被拦下时不碰 `tr_inflight`，真正的翻译不会因此被挡。
        if !self.translatable_now(utt) {
            return;
        }
        // 提示词只读发起前定死的快照：排队/重试/晚到的标签都改不了它。
        self.decide_prompt_speaker(utt);
        let Some((raw, speaker)) = self.utts.get(&utt).map(|u| {
            let speaker = match &u.prompt_speaker {
                PromptSpeaker::Label(label) => label.clone(),
                // `Pending` 不该出现在这里（发起前必已决定）；真出现也按无标签，绝不回读显示值。
                PromptSpeaker::NoLabel | PromptSpeaker::Pending => String::new(),
            };
            (u.raw.clone(), speaker)
        }) else {
            return;
        };
        if self.is_local_system_mt() {
            self.spawn_local_system_mt_translate(utt, raw, speaker);
            return;
        }
        // 每句定稿翻译前刷新标题/会中纪要（票 10）：纪要条目会中持续增长。
        self.refresh_doc_context();
        let req = self.build_req(&raw, &speaker, utt);
        if let Some(u) = self.utts.get_mut(&utt) {
            u.tr_t0 = Some(Instant::now());
        }
        self.tr_inflight.insert(utt);
        let (tr, tx, epoch) = (Arc::clone(&self.d.translator), self.tx.clone(), self.epoch);
        let (sem, tok) = (Arc::clone(&self.tr_sem), self.job.clone());
        let stream = self.cfg.trans_stream;
        let policy = ptt_translate::SpeakStreamPolicy::from_timeout(self.cfg.tr_timeout);
        let deadline = tr_call_deadline(self.cfg.tr_timeout, self.cfg.max_retries);
        tokio::spawn(async move {
            let _permit = tokio::select! {
                p = sem.acquire_owned() => p,
                () = tok.cancelled() => return,
            };
            let res = if stream {
                // 流式（N-741）：增量经 `Msg::TrDelta` 回 actor 上屏；首 token/停滞超时自动降级非流式重试一次（同发言链路）。
                let sink = ListenDeltaSink {
                    tx: tx.clone(),
                    epoch,
                    utt,
                };
                tokio::select! {
                    r = ptt_translate::stream::translate_speak(&*tr, &req, &sink, policy) => r,
                    () = tok.cancelled() => return,
                }
            } else {
                tokio::select! {
                    r = translate_nonstream(&*tr, &req, deadline) => r,
                    () = tok.cancelled() => return,
                }
            };
            let _ = tx.send(Msg::TrDone { epoch, utt, res });
        });
    }

    /// 等标注窗口结束（到期或标注已出结果）：把提示词的说话人**定死**，再直接发起翻译
    /// （等待期间本句一直占着名额，见 [`Self::translate_in_use`]，不会再被别的句抢走）。
    ///
    /// 是否算「窗口内到达」在 [`Self::prompt_tag_in_window`] 里按**标签产生时刻**判定，
    /// 不看到期/标签哪条消息先被处理：慢机器上到期消息可能排在标签消息之后，按到达顺序
    /// 会把超时后才产生的标签当成窗口内结果塞进提示词（CI 48193051812 的回归）。
    ///
    /// `attempt = Some(a)`：定时器消息，只有它属于当前窗口的识别尝试才生效（#128、#129）；
    /// `None`：标注结果驱动的提前放行（结果已按槽的代际校验过）。
    pub(super) fn resume_diar_prompt_wait(
        &mut self,
        utt: u64,
        attempt: Option<u64>,
        timed_out: bool,
    ) {
        if let Some(a) = attempt {
            match self.diar_wait.get(&utt) {
                Some(w) if w.attempt == a => {}
                // 旧尝试的定时器：什么都不做——不放行翻译，也不动新尝试的窗口。
                _ => return,
            }
        }
        let Some(w) = self.diar_wait.remove(&utt) else {
            return;
        };
        if !self.utts.contains_key(&utt) {
            // 等的过程里这句被取消/摘除：不再发起翻译。
            return;
        }
        // 按截止时刻统一判定（标签产生时刻 ≤ 截止才算窗口内）：不看到期/标签哪条消息先被处理。
        self.decide_prompt_speaker(utt);
        let tag_in_window = self
            .utts
            .get(&utt)
            .is_some_and(|u| matches!(u.prompt_speaker, PromptSpeaker::Label(_)));
        if timed_out {
            let waited_ms = u32::try_from(w.started.elapsed().as_millis()).unwrap_or(u32::MAX);
            tracing::info!(
                target: "ptt::listen",
                kind = "diar_prompt_wait_timeout",
                utt,
                waited_ms,
                tag_in_window,
                "diar prompt wait timed out"
            );
        }
        // 本句已预留名额（等标注期间占着，见 `translate_in_use`）：直接发起，不再排队。
        self.spawn_translate_now(utt);
    }

    /// 发起翻译前把提示词的说话人定死（只写一次，之后的标签改不了它）：
    /// **只有产生时刻不晚于窗口截止的标签**才进提示词（`translatable_at + DIAR_PROMPT_WAIT`）；
    /// 其余一律封口为无标签。绝不回读显示用的 `Utt::speaker`。
    pub(super) fn decide_prompt_speaker(&mut self, utt: u64) {
        let Some(u) = self.utts.get(&utt) else {
            return;
        };
        if u.prompt_speaker != PromptSpeaker::Pending {
            return;
        }
        let deadline = u
            .prompt_wait_deadline
            .unwrap_or_else(|| u.translatable_at + self.diar_prompt_wait());
        let label = self.prompt_tag_in_window(utt, deadline);
        if let Some(u) = self.utts.get_mut(&utt) {
            u.prompt_speaker = label.map_or(PromptSpeaker::NoLabel, PromptSpeaker::Label);
        }
    }

    /// 窗口内产生的标签（标签任务的产出时刻 ≤ `deadline`）；没有/迟到 = `None`。
    pub(super) fn prompt_tag_in_window(&self, utt: u64, deadline: Instant) -> Option<String> {
        let slot = self.diar.get(&utt)?;
        let tag = slot.tag.as_ref()?;
        if slot.tag_at.is_none_or(|at| at > deadline) || tag.label.is_empty() {
            return None;
        }
        Some(tag.label.clone())
    }

    /// 完成/取消一句后按 FIFO 补发起，直到名额用完；已取消的句直接跳过。
    pub(super) fn pump_translate_queue(&mut self) {
        while self.translate_in_use() < self.cfg.translate_queue_max {
            let Some(utt) = self.tr_deferred.pop_front() else {
                break;
            };
            if self.utts.contains_key(&utt) {
                // 被 `translatable_now` 拦下（这句已重新进入 ASR）的条目就此出队：
                // 新尝试识别完成时会重新 `request_translate` 回队，不丢句。
                self.spawn_translate_now(utt);
            }
        }
    }

    /// 译文增量上屏：只对还在翻译中的句子发（`Stable` = 追加；`reset` 发空串清行）。不含原文、不进日志。
    pub(super) fn on_tr_delta(&mut self, utt: u64, text: String, reset: bool) {
        let local_sys_mt = self.is_local_system_mt();
        let Some(u) = self.utts.get_mut(&utt) else {
            return;
        };
        if u.phase != UttPhase::Translating {
            return;
        }
        // 首译 = 第一段译文「草稿」上屏（不是定稿到达）；每句只记第一次真正出现在屏幕上的译文。
        let first_delta = !u.tr_first_shown && !text.trim().is_empty();
        let replace_draft_mt = first_delta
            && (self.cfg.listen_scheme == ListenScheme::Text || local_sys_mt)
            && self.sys_mt_usable == Some(true)
            && self.d.draft_translator.is_some();
        if first_delta {
            u.tr_first_shown = true;
            let elapsed_ms = ms_since(u.ended);
            tracing::info!(target: "ptt::listen", stage = "latency_translated_draft_first", utt, ms = elapsed_ms, "latency");
            tracing::debug!(
                target: "ptt::latency",
                stage = "first_delta",
                utt,
                source = self.cfg.listen_scheme.as_str(),
                ms = elapsed_ms,
                "latency"
            );
        }
        self.d.sink.subtitle_draft(SubtitleDraft {
            utt_id: utt,
            speaker: u.speaker.clone(),
            speaker_uncertain: u.speaker_uncertain,
            raw: None,
            translated: Some(Secret(text)),
            stage: if reset || replace_draft_mt {
                DraftStage::Draft
            } else {
                DraftStage::Stable
            },
            ext: SubtitleExtras::default(),
        });
    }

    pub(super) fn schedule_retry(&self, utt: u64, after_ms: u64) {
        let (tx, epoch, tok) = (self.tx.clone(), self.epoch, self.job.clone());
        tokio::spawn(async move {
            tokio::select! {
                () = tokio::time::sleep(Duration::from_millis(after_ms)) => {
                    let _ = tx.send(Msg::Retry { epoch, utt });
                }
                () = tok.cancelled() => {}
            }
        });
    }

    pub(super) fn on_tr_done(&mut self, utt: u64, res: Result<TranslateResponse, TranslateError>) {
        self.tr_inflight.remove(&utt);
        self.tr_done_inner(utt, res);
        // 名额释放：按 FIFO 补发起暂缓的句子（成功/失败都释放）。
        self.pump_translate_queue();
    }

    pub(super) fn tr_done_inner(
        &mut self,
        utt: u64,
        res: Result<TranslateResponse, TranslateError>,
    ) {
        let Some(u) = self.utts.get_mut(&utt) else {
            return;
        };
        if let Some(t0) = u.tr_t0 {
            let elapsed_ms = ms_since(t0);
            tracing::info!(target: "ptt::listen", stage = "latency_translate", utt, ms = elapsed_ms, "latency");
            tracing::debug!(
                target: "ptt::latency",
                stage = "tr_done",
                utt,
                source = self.cfg.listen_scheme.as_str(),
                ms = elapsed_ms,
                "latency"
            );
        }
        match res {
            Ok(r) => {
                let orig_raw = u.raw.clone();
                let mut edits: Vec<(usize, usize, &str)> = Vec::new();
                for fix in &r.fixes {
                    if fix.action == ptt_translate::FixAction::Apply && !fix.from.is_empty() {
                        if let Some(pos) = orig_raw.find(&fix.from) {
                            let end = pos + fix.from.len();
                            if !edits.iter().any(|&(s, e, _)| pos < e && end > s) {
                                edits.push((pos, end, fix.to.as_str()));
                            }
                        }
                    }
                }
                edits.sort_unstable_by_key(|a| std::cmp::Reverse(a.0));
                for (start, end, to) in edits {
                    u.raw.replace_range(start..end, to);
                }
                u.dst = Some(r.text.clone());
                // 旁听定稿同样做数字一致性校验：只记录条数（不写原文/译文），不改写译文正文。
                if let Some((missing, extra)) = listen_numcheck(&u.raw, &r.text) {
                    tracing::warn!(
                        target: "ptt::listen",
                        stage = "numcheck",
                        utt,
                        missing,
                        extra,
                        "listen translation number mismatch"
                    );
                }
                // 系统翻译兜底标记：只在这一句首次成功时记录，后续补译不覆盖（spec §5）。
                if u.engine.is_none() {
                    u.engine = r.engine.clone();
                }
                let same_lang = u.same_lang;
                let (src, spk) = (u.raw.clone(), u.speaker.clone());
                {
                    let mut q = self
                        .shared
                        .raws
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    if q.len() >= super::STORE_IDS_KEEP {
                        q.pop_front();
                    }
                    q.push_back((utt, src.clone()));
                }
                // “原样显示”的句子（逐句判语种：已是我的语言）不进翻译上下文（src==dst 的轮次只会误导模型）。
                if !same_lang {
                    if self.history.len() >= HISTORY_CAP {
                        self.history.pop_front();
                    }
                    self.history.push_back(ContextTurn {
                        speaker: (!spk.is_empty()).then_some(spk),
                        src,
                        dst: r.text.clone(),
                    });
                }
                self.fb(Event::TrOk {
                    utt_id: UtteranceId(utt),
                    text: r.text,
                    risk: None,
                });
                self.note_translate_result(true);
            }
            Err(e) => {
                u.attempts += 1;
                // 重试只留一层：流式路径 `translate_speak` 已把「重试后仍失败」标成终局（budget），
                // 不再叠加；Bad/系统翻译不可用按各自独立上限（全链 1 次），其余仍受 max_retries。
                let cap = e.kind_retry_cap().unwrap_or(self.cfg.max_retries);
                // 非流式下若后端已内置路由器重试则不叠加二次重试；绕过路由器的单次翻译器（如 SystemMt）保留重试。
                let will_retry = (self.cfg.trans_stream || !self.d.translator.handles_retries())
                    && e.is_retryable()
                    && !ptt_translate::stream::is_final_speak_error(&e)
                    && u.attempts <= cap;
                if !will_retry
                    && matches!(
                        e.kind,
                        ptt_translate::TrKind::Unconfigured
                            | ptt_translate::TrKind::Auth
                            | ptt_translate::TrKind::Quota
                            | ptt_translate::TrKind::SystemMtPack
                            | ptt_translate::TrKind::SystemMtUnsupported
                    )
                {
                    u.tr_failed = true;
                }
                // 流式失败：这一轮已上屏的半截译文作废（重试从头来，否则会接在半截后面）。
                if self.cfg.trans_stream {
                    self.d.sink.subtitle_draft(SubtitleDraft {
                        utt_id: utt,
                        speaker: u.speaker.clone(),
                        speaker_uncertain: u.speaker_uncertain,
                        raw: None,
                        translated: Some(Secret(String::new())),
                        stage: DraftStage::Draft,
                        ext: SubtitleExtras::default(),
                    });
                }
                self.fb(Event::TrErr {
                    utt_id: UtteranceId(utt),
                    err: AppError::from(e),
                    will_retry,
                });
                if !will_retry {
                    self.note_translate_result(false);
                }
            }
        }
    }
}
