//! 旁听 `local` 快车道策略：
//! - 零等待系统翻译（`system_mt`）草稿快译与 `(原文, 译文)` 缓存复用；
//! - 本地 LLM 稳定前缀续译（`LocalAgreement`）。

use std::sync::Arc;
use std::time::Duration;

use ptt_translate::prompt::PromptOptions;
use ptt_translate::{ContextTurn, TranslateError, TranslateRequest, TranslateResponse};
use tokio::time::Instant;

use super::actor::{join_src, ms_since, Actor, ListenScheme, Msg};
use super::ports::{DraftStage, Secret, SubtitleDraft, SubtitleExtras};
use super::scheme_text::{tr_call_deadline, translate_nonstream};

impl Actor {
    pub(super) fn fast_system_mt_eligible(&self) -> bool {
        self.d.draft_translator.is_some()
            && self.sys_mt_usable != Some(false)
            && ((self.cfg.listen_scheme == ListenScheme::Local && self.cfg.local_is_system_mt)
                || self.cfg.listen_scheme == ListenScheme::Text)
            && self.cfg.peer != self.cfg.mine
            && ptt_translate::system_mt::system_lang(&self.cfg.peer.0).is_some()
            && ptt_translate::system_mt::system_lang(&self.cfg.mine.0).is_some()
    }

    pub(super) fn on_fast_mt_draft(&mut self, text: &str) {
        let Some(tr) = self.d.draft_translator.as_ref().map(Arc::clone) else {
            return;
        };
        let utt = self.next_utt;
        let gen = {
            let Some(d) = self.draft.as_mut() else {
                return;
            };
            d.stable.insert(text);
            d.stable.flush();
            if text == d.mt_last_src {
                return;
            }
            if d.mt_busy {
                d.mt_pending = true;
                return;
            }
            let nonws = text.chars().filter(|c| !c.is_whitespace()).count();
            let enough_chars = nonws.abs_diff(d.mt_last_nonws_len) >= 4;
            let enough_time = d
                .mt_last_at
                .is_none_or(|t| t.elapsed() >= Duration::from_millis(250));
            if !enough_chars && !enough_time {
                return;
            }
            d.mt_busy = true;
            d.mt_pending = false;
            d.mt_last_nonws_len = nonws;
            d.mt_last_at = Some(Instant::now());
            d.mt_last_src = text.to_string();
            d.worker.gen()
        };
        let req = TranslateRequest {
            id: ptt_core::UtteranceId(utt),
            chain: ptt_core::Chain::Listen,
            src_lang: self.cfg.peer.clone(),
            dst_lang: self.cfg.mine.clone(),
            text: text.to_string(),
            system: String::new(),
            context: Vec::new(),
            fixes: false,
            speaker: None,
            max_tokens: 256,
        };
        let src_text = text.to_string();
        let (tx, epoch, tok) = (self.tx.clone(), self.epoch, self.job.clone());
        let deadline = tr_call_deadline(self.cfg.tr_timeout, self.cfg.max_retries);
        tokio::spawn(async move {
            let res = tokio::select! {
                r = translate_nonstream(&*tr, &req, deadline) => r,
                () = tok.cancelled() => return,
            };
            let _ = tx.send(Msg::FastDraftDone {
                epoch,
                utt,
                gen,
                src_text,
                res,
            });
        });
    }

    pub(super) fn on_fast_draft_done(
        &mut self,
        utt: u64,
        gen: u64,
        src_text: String,
        res: Result<TranslateResponse, TranslateError>,
    ) {
        let (pending_text, draft_t0) = {
            let Some(d) = self.draft.as_mut() else {
                return;
            };
            if gen != d.worker.gen() {
                return;
            }
            d.mt_busy = false;
            let retry = d.mt_pending;
            d.mt_pending = false;
            (retry.then(|| d.text.clone()), d.mt_last_at)
        };
        match res {
            Ok(r) => {
                self.sys_mt_usable = Some(true);
                if !r.text.trim().is_empty() {
                    if let Some(t0) = draft_t0 {
                        tracing::debug!(
                            target: "ptt::latency",
                            stage = "fast_mt_draft",
                            utt,
                            source = self.cfg.listen_scheme.as_str(),
                            ms = ms_since(t0),
                            "latency"
                        );
                    }
                    self.last_fast_mt = Some((src_text, r.clone()));
                    self.d.sink.subtitle_draft(SubtitleDraft {
                        utt_id: utt,
                        speaker: String::new(),
                        speaker_uncertain: false,
                        raw: None,
                        translated: Some(Secret(r.text)),
                        stage: DraftStage::Draft,
                        ext: SubtitleExtras::default(),
                    });
                }
                if let Some(next_text) = pending_text {
                    self.on_fast_mt_draft(&next_text);
                }
            }
            Err(e) => {
                if matches!(
                    e.kind,
                    ptt_translate::TrKind::SystemMtPack
                        | ptt_translate::TrKind::SystemMtUnsupported
                        | ptt_translate::TrKind::SystemMtUnavailable
                ) {
                    self.sys_mt_usable = Some(false);
                    if self.cfg.listen_scheme == ListenScheme::Text {
                        let fallback_text = pending_text.unwrap_or(src_text);
                        self.on_stable_prefix(&fallback_text);
                    }
                } else if let Some(next_text) = pending_text {
                    self.on_fast_mt_draft(&next_text);
                }
            }
        }
    }

    /// 草稿文本更新 → LocalAgreement 稳定前缀；新增部分够长（且连续 `agree_n` 次一致）时发一次续译。
    pub(super) fn on_stable_prefix(&mut self, text: &str) {
        if !self.cfg.stable_prefix {
            return;
        }
        // 定稿翻译优先：已有在途/排队的定稿翻译，或信号量无空闲名额时不抢占。
        if !self.tr_inflight.is_empty()
            || !self.tr_deferred.is_empty()
            || self.tr_sem.available_permits() == 0
        {
            return;
        }
        let (new_part, permit) = {
            let Some(d) = self.draft.as_mut() else {
                return;
            };
            d.stable.insert(text);
            d.stable.flush();
            let full = d.stable.committed_text();
            if full == d.stable_seen {
                d.stable_hits = d.stable_hits.saturating_add(1);
            } else {
                d.stable_seen.clone_from(&full);
                d.stable_hits = 1;
            }
            if d.stable_hits < self.cfg.stable_agree_n || d.prefix_busy {
                return;
            }
            let have = d.stable_src.chars().count();
            if full.chars().count() <= have {
                return;
            }
            let new: String = full.chars().skip(have).collect();
            if new.chars().filter(|c| !c.is_whitespace()).count() < self.cfg.stable_min_chars {
                return;
            }
            // 先抢名额再置忙：`try_acquire_owned` 失败时直接返回，`prefix_busy` 不会被永久卡住。
            let Ok(permit) = self.tr_sem.clone().try_acquire_owned() else {
                return;
            };
            d.prefix_busy = true;
            d.prefix_req_src = full;
            (new, permit)
        };
        let utt = self.next_utt;
        let gen = self.draft.as_ref().map_or(0, |d| d.worker.gen());
        let history: Vec<ContextTurn> = self.history.iter().cloned().collect();
        let confirmed = match self.draft.as_ref() {
            Some(d) => (d.stable_src.clone(), d.stable_dst.clone()),
            None => return,
        };
        let opts = PromptOptions {
            context_turns: Some(self.cfg.context_turns),
            context_max_chars: Some(self.cfg.context_max_chars),
            hotwords: &self.prompt_hotwords,
            background: self.cfg.background.as_deref(),
            ..PromptOptions::default()
        };
        let req = ptt_translate::prompt::build_continuation_request(
            ptt_core::UtteranceId(utt),
            ptt_core::Chain::Listen,
            self.cfg.peer.clone(),
            self.cfg.mine.clone(),
            &confirmed.0,
            &confirmed.1,
            &new_part,
            None,
            &history,
            &opts,
        );
        // 稳定前缀续译只用于非快速系统翻译路径（LocalLlm 或 SystemMt 不可用的 TextCloud），统一走 self.d.translator + tr_sem。
        let tr = Arc::clone(&self.d.translator);
        let (tx, epoch) = (self.tx.clone(), self.epoch);
        let tok = self.job.clone();
        let deadline = tr_call_deadline(self.cfg.tr_timeout, self.cfg.max_retries);
        tokio::spawn(async move {
            let _permit = permit;
            let res = tokio::select! {
                r = translate_nonstream(&*tr, &req, deadline) => r,
                () = tok.cancelled() => return,
            };
            let _ = tx.send(Msg::PrefixDone {
                epoch,
                utt,
                gen,
                res,
            });
        });
    }

    pub(super) fn on_prefix_done(
        &mut self,
        utt: u64,
        gen: u64,
        res: Result<TranslateResponse, TranslateError>,
    ) {
        let Some(d) = self.draft.as_mut() else {
            return;
        };
        if gen != d.worker.gen() {
            return; // 切句/新段：迟到的前缀结果作废（最终整句翻译会覆盖）
        }
        d.prefix_busy = false;
        let Ok(r) = res else {
            return; // 续译失败静默忽略，定稿兜底
        };
        // 只保留模型返回里不属于已确认译文的新增部分（前缀剥离）。
        let delta = ptt_translate::prompt::strip_confirmed_prefix(&d.stable_dst, &r.text);
        let req_src = std::mem::take(&mut d.prefix_req_src);
        if req_src.chars().count() > d.stable_src.chars().count() {
            d.stable_src = req_src;
        }
        if delta.trim().is_empty() {
            return;
        }
        let cleared = d.prefix_cleared;
        d.prefix_cleared = true;
        d.stable_dst = join_src(&d.stable_dst, &delta);
        if !cleared {
            // 首次稳定前缀译文：先清空已有译文行（前端 Stable 是追加语义）。
            self.d.sink.subtitle_draft(SubtitleDraft {
                utt_id: utt,
                speaker: String::new(),
                speaker_uncertain: false,
                raw: None,
                translated: Some(Secret(String::new())),
                stage: DraftStage::Draft,
                ext: SubtitleExtras::default(),
            });
        }
        self.d.sink.subtitle_draft(SubtitleDraft {
            utt_id: utt,
            speaker: String::new(),
            speaker_uncertain: false,
            raw: None,
            translated: Some(Secret(delta)),
            stage: DraftStage::Stable,
            ext: SubtitleExtras::default(),
        });
    }

    /// 本地 `system_mt` 零等待定稿分支：优先命中快译草稿缓存，未命中则直接派发非流式翻译（不占 `tr_sem`）。
    pub(super) fn spawn_local_system_mt_translate(
        &mut self,
        utt: u64,
        raw: String,
        speaker: String,
    ) {
        if let Some((cached_src, cached_resp)) = self.last_fast_mt.take() {
            if cached_src.trim() == raw.trim() {
                if let Some(u) = self.utts.get_mut(&utt) {
                    u.tr_t0 = Some(Instant::now());
                }
                self.tr_done_inner(utt, Ok(cached_resp));
                return;
            }
        }
        let req = TranslateRequest {
            id: ptt_core::UtteranceId(utt),
            chain: ptt_core::Chain::Listen,
            src_lang: self.cfg.peer.clone(),
            dst_lang: self.cfg.mine.clone(),
            text: raw,
            system: String::new(),
            context: Vec::new(),
            fixes: false,
            speaker: (!speaker.is_empty()).then_some(speaker),
            max_tokens: 256,
        };
        if let Some(u) = self.utts.get_mut(&utt) {
            u.tr_t0 = Some(Instant::now());
        }
        self.tr_inflight.insert(utt);
        let (tr, tx, epoch) = (Arc::clone(&self.d.translator), self.tx.clone(), self.epoch);
        let tok = self.job.clone();
        let deadline = tr_call_deadline(self.cfg.tr_timeout, self.cfg.max_retries);
        tokio::spawn(async move {
            let res = tokio::select! {
                r = translate_nonstream(&*tr, &req, deadline) => r,
                () = tok.cancelled() => return,
            };
            let _ = tx.send(Msg::TrDone { epoch, utt, res });
        });
    }
}
