//! 接线批（W3）的 actor 级测试：更正前缀、`tts_replay{utt_id}`、live 连续模式。

use std::sync::{Arc, Mutex};

use ptt_core::state::Trigger;
use ptt_core::{ErrorCode, Phase};
use ptt_translate::fake::Step;

use super::fakes::FakeSynth;
use super::live::EnergyCutter;
use super::testkit::Harness;
use super::ux::correction_prefix_text;
use super::{Input, Notice, SpeakCfg};

async fn confirm_and_wait_idle(h: &mut Harness) -> ptt_core::UtteranceId {
    let n = h
        .wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await;
    let Notice::ConfirmRequest { utt_id, .. } = n else {
        panic!("expected confirm request");
    };
    h.h.send(Input::Confirm {
        utt_id: None,
        text_dst: None,
    });
    h.wait_phase(Phase::Idle).await;
    utt_id
}

#[tokio::test(start_paused = true)]
async fn correction_prefix_is_spoken_once_after_interrupted_sentence() {
    let mut h = Harness::new(
        SpeakCfg::new("zh", "en"),
        vec![Ok("第一句"), Ok("第二句"), Ok("第三句")],
        vec![Step::ok("First"), Step::ok("Second"), Step::ok("Third")],
        FakeSynth::new(24_000, 4_000),
    );
    h.speak(500);
    h.wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await;
    h.h.send(Input::Confirm {
        utt_id: None,
        text_dst: None,
    });
    h.wait_phase(Phase::Outputting).await;
    h.settle().await;
    // 对方插话超过让出阈值 → 在下一个块边界淡出收尾，并记下“下一句要加更正前缀”
    h.h.send(Input::PeerSpeech { dur_ms: 3_000 });
    h.wait_phase(Phase::Idle).await;
    // 第二句：前缀 + 正文
    gap(&mut h).await;
    h.speak(500);
    confirm_and_wait_idle(&mut h).await;
    // 第三句：前缀只用一次
    gap(&mut h).await;
    h.speak(500);
    confirm_and_wait_idle(&mut h).await;

    let lens = h.synth.text_lens.lock().unwrap().clone();
    let prefix = correction_prefix_text("en").chars().count() + 1; // 前缀 + 空格
    assert_eq!(lens.len(), 3, "{lens:?}");
    assert_eq!(lens[0], "First".len());
    assert_eq!(lens[1], "Second".len() + prefix, "第二句应带更正前缀");
    assert_eq!(lens[2], "Third".len(), "前缀只用一次");
    // 字幕/确认面板里的译文不带前缀：Notice 里没有任何带前缀的文本
    assert!(
        !h.saw(|n| matches!(n, Notice::ConfirmRequest { dst, .. } if dst.0.contains("rephrase")))
    );
}

#[tokio::test(start_paused = true)]
async fn retranslate_in_confirm_does_not_inject_correction_prefix() {
    let mut h = Harness::new(
        SpeakCfg::new("zh", "en"),
        vec![Ok("你好")],
        vec![Step::ok("Hello"), Step::ok("Hi there")],
        FakeSynth::new(24_000, 500),
    );
    h.speak(500);
    let utt = match h
        .wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await
    {
        Notice::ConfirmRequest { utt_id, .. } => utt_id,
        _ => unreachable!(),
    };
    // 在核对态点击重译（原文从未发出去，也没有被打断），绝不能误加更正前缀。
    h.h.send(Input::Retranslate {
        utt_id: Some(utt),
        text_src: "你好呀".into(),
    });
    h.wait_for(|n| matches!(n, Notice::ConfirmRequest { dst, .. } if dst.0 == "Hi there"))
        .await;
    h.h.send(Input::Confirm {
        utt_id: Some(utt),
        text_dst: None,
    });
    h.wait_phase(Phase::Idle).await;
    let lens = h.synth.text_lens.lock().unwrap().clone();
    assert_eq!(lens, vec!["Hi there".len()], "重译不应误插更正前缀");
}

#[tokio::test(start_paused = true)]
async fn cloud_text_speak_enables_fixes_passes_history_and_updates_corrected_source() {
    use ptt_translate::{FixAction, SourceFix};

    let mut cfg = SpeakCfg::new("zh", "en");
    cfg.scheme = super::SpeakScheme::Text;
    let mut h = Harness::new(
        cfg,
        vec![Ok("我们的CI pipeline很慢。"), Ok("我们的CI太空能很慢。")],
        vec![
            Step::ok("Our CI pipeline is slow."),
            Step::ok("Our CI pipeline is slow.").with_fixes(vec![SourceFix {
                from: "太空能".into(),
                to: " pipeline".into(),
                confidence: 0.92,
                action: FixAction::Apply,
            }]),
        ],
        FakeSynth::new(24_000, 300),
    );
    h.speak(500);
    confirm_and_wait_idle(&mut h).await;
    gap(&mut h).await;
    h.speak(500);
    let req2 = h
        .wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await;
    match req2 {
        Notice::ConfirmRequest { src, dst, .. } => {
            assert_eq!(
                src.0, "我们的CI pipeline很慢。",
                "译中纠错必须回写到确认面板原文"
            );
            assert_eq!(dst.0, "Our CI pipeline is slow.");
        }
        _ => unreachable!(),
    }
    assert_eq!(
        h.tr.fixes_flags(),
        vec![true, true],
        "云端文字方案必须开启 fixes"
    );
    assert_eq!(
        h.tr.context_lens(),
        vec![0, 1],
        "第二句必须携带上一句上下文"
    );
}

#[test]
fn correction_prefix_table_falls_back_to_english() {
    assert!(correction_prefix_text("en-US").starts_with("Sorry"));
    assert!(correction_prefix_text("zh-CN").contains("重新"));
    assert!(correction_prefix_text("xx").starts_with("Sorry"));
}

#[tokio::test(start_paused = true)]
async fn tts_replay_by_utt_id_replays_through_virtual_mic_and_unknown_id_is_not_ours() {
    let mut h = Harness::new(
        SpeakCfg::new("zh", "en"),
        vec![Ok("第一句"), Ok("第二句")],
        vec![Step::ok("First"), Step::ok("Second")],
        FakeSynth::new(24_000, 500).with_text_tone(),
    );
    h.speak(500);
    let first = confirm_and_wait_idle(&mut h).await;
    gap(&mut h).await;
    h.speak(500);
    let second = confirm_and_wait_idle(&mut h).await;
    assert!(h.h.can_replay(first.0) && h.h.can_replay(second.0));
    assert!(!h.h.can_replay(9_999), "不在发言缓存里：交给旁听链路");
    let one = h.sink.samples().len() / 2; // 两句等长
    let before = h.sink.samples().len();

    h.h.send(Input::ReplayUtt { utt_id: first.0 });
    h.wait_phase(Phase::Outputting).await;
    h.wait_phase(Phase::Idle).await;
    let after = h.sink.samples();
    assert_eq!(after.len(), before + one, "重播整句重新写进虚拟麦");
    // 内容就是第一句（文本绑定音高：First 与 Second 字数不同 → 音高不同）
    assert_eq!(after[before..], after[..one]);
    // 重播不把自己再记成新句：缓存仍只有两条
    assert!(h.h.can_replay(first.0) && h.h.can_replay(second.0));

    // 会话结束：私有译音清空
    h.h.send(Input::SessionEnd);
    h.settle().await;
    assert!(!h.h.can_replay(first.0));
    h.h.send(Input::ReplayUtt { utt_id: first.0 });
    h.settle().await;
    assert_eq!(h.sink.samples().len(), before + one, "清空后重播无效果");
}

#[tokio::test(start_paused = true)]
async fn replay_cache_keeps_only_last_n_sentences() {
    let mut cfg = SpeakCfg::new("zh", "en");
    cfg.replay_n = 2;
    let mut h = Harness::new(
        cfg,
        vec![Ok("一"), Ok("二"), Ok("三")],
        vec![Step::ok("One"), Step::ok("Two"), Step::ok("Three")],
        FakeSynth::new(24_000, 300),
    );
    let mut ids = Vec::new();
    for _ in 0..3 {
        h.speak(500);
        ids.push(confirm_and_wait_idle(&mut h).await);
        gap(&mut h).await;
    }
    assert!(
        !h.h.can_replay(ids[0].0),
        "超出 audio.replay_cache_n 的最旧句被淘汰"
    );
    assert!(h.h.can_replay(ids[1].0) && h.h.can_replay(ids[2].0));
}

fn live_cfg() -> SpeakCfg {
    let mut c = SpeakCfg::new("zh", "en");
    c.step.trigger = Trigger::Live;
    c.step.confirm = false;
    c.step.undo_window_ms = 0;
    c.step.tts_queue_max = 3;
    c
}

fn frame(amp: f32, ms: u32) -> Input {
    Input::MicFrame {
        samples: vec![amp; (16 * ms) as usize].into(),
        sample_rate: 16_000,
        channels: 1,
    }
}

#[tokio::test(start_paused = true)]
async fn live_mode_cuts_sentences_by_vad_and_plays_each_in_order() {
    let lead_in_ms = u64::from(live_cfg().lead_in_ms);
    let mut h = Harness::with_cutter(
        live_cfg(),
        vec![Ok("一"), Ok("二")],
        vec![Step::ok("One"), Step::ok("Two")],
        FakeSynth::new(24_000, 500),
        Box::new(EnergyCutter::new(0.05, 400, 200)),
    );
    h.h.send(Input::LiveToggle);
    h.wait_phase(Phase::Capturing).await;
    // 两句话，中间有停顿；采集不中断
    for part in [
        frame(0.3, 600),
        frame(0.0, 500),
        frame(0.3, 700),
        frame(0.0, 500),
    ] {
        h.h.send(part);
    }
    // 两句都识别、翻译、合成并顺序播放到虚拟麦
    h.wait_for(|n| matches!(n, Notice::Persist(_))).await;
    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
    h.settle().await;
    assert_eq!(h.asr.lock().unwrap().calls, 2);
    assert_eq!(h.tr.calls(), 2);
    let frames_per_sentence = 48_000 * (lead_in_ms + 500) as usize / 1000;
    assert_eq!(
        h.sink.samples().len(),
        2 * 2 * frames_per_sentence,
        "两句各完整写入，不重叠不丢块"
    );
    assert_eq!(h.synth.calls(), 2);

    // 再按一次：结束 live（回到 Idle），不再有新句
    h.h.send(Input::LiveToggle);
    h.wait_phase(Phase::Idle).await;
}

#[tokio::test(start_paused = true)]
async fn live_toggle_without_cutter_gives_visible_banner_and_is_ignored_outside_live() {
    // 没有 VAD 切句器：不开始采集，但也绝不静默——出模型缺失横幅与「修复」入口（票 06）。
    let mut h = Harness::new(live_cfg(), vec![], vec![], FakeSynth::new(24_000, 500));
    h.h.send(Input::LiveToggle);
    h.settle().await;
    assert!(
        h.seen.contains(&Notice::Banner(ErrorCode::ModelMissing)),
        "点了一直说不能没反应：seen={:?}",
        h.seen
    );
    assert!(!h
        .seen
        .iter()
        .any(|n| matches!(n, Notice::Phase(Phase::Capturing))));
    // 触发模式不是 live：忽略
    let mut c = SpeakCfg::new("zh", "en");
    c.step.trigger = Trigger::Hold;
    let mut h = Harness::with_cutter(
        c,
        vec![],
        vec![],
        FakeSynth::new(24_000, 500),
        Box::new(EnergyCutter::new(0.05, 400, 200)),
    );
    h.h.send(Input::LiveToggle);
    h.settle().await;
    assert!(h.seen.is_empty());
}

fn quiet_harness(trigger: Trigger) -> Harness {
    let mut c = SpeakCfg::new("zh", "en");
    c.step.trigger = trigger;
    Harness::new(c, vec![], vec![], FakeSynth::new(24_000, 500))
}

#[tokio::test(start_paused = true)]
async fn panic_stop_announces_lock_and_gen_bump_and_input_unlock_releases_it() {
    use ptt_core::UiEvent;
    let mut h = quiet_harness(Trigger::Hold);
    h.h.send(Input::PanicStop);
    h.wait_for(|n| matches!(n, Notice::Ui(UiEvent::OutputLocked)))
        .await;
    assert!(
        h.saw(|n| matches!(n, Notice::GenBumped)),
        "代际号 +1 要告知组合根"
    );
    assert!(
        !h.saw(|n| matches!(n, Notice::Ui(UiEvent::OutputUnlocked))),
        "hold 模式下锁定保持到 PTT 再按/显式解锁"
    );
    h.h.send(Input::OutputUnlock);
    h.wait_for(|n| matches!(n, Notice::Ui(UiEvent::OutputUnlocked)))
        .await;
}

#[tokio::test(start_paused = true)]
async fn panic_stop_with_trigger_off_stays_locked_until_explicit_unlock() {
    // V2（G08）：「不翻译」（trigger=off）下全停也保持到明确恢复（⌃⌥X 再按/按钮/打字发送），不再“立即解锁”。
    use ptt_core::UiEvent;
    let mut h = quiet_harness(Trigger::Off);
    h.h.send(Input::PanicStop);
    h.wait_for(|n| matches!(n, Notice::Ui(UiEvent::OutputLocked)))
        .await;
    h.settle().await;
    assert!(
        !h.saw(|n| matches!(n, Notice::Ui(UiEvent::OutputUnlocked))),
        "全停后不得自动解锁"
    );
    h.h.send(Input::OutputUnlock);
    h.wait_for(|n| matches!(n, Notice::Ui(UiEvent::OutputUnlocked)))
        .await;
}

#[tokio::test(start_paused = true)]
async fn configure_to_trigger_off_does_not_make_panic_unlock_itself() {
    use ptt_core::UiEvent;
    let mut h = quiet_harness(Trigger::Hold);
    let mut c = SpeakCfg::new("zh", "en");
    c.step.trigger = Trigger::Off;
    h.h.send(Input::Configure(Box::new(c)));
    h.h.send(Input::PanicStop);
    h.wait_for(|n| matches!(n, Notice::Ui(UiEvent::OutputLocked)))
        .await;
    h.settle().await;
    assert!(!h.saw(|n| matches!(n, Notice::Ui(UiEvent::OutputUnlocked))));
}

#[tokio::test(start_paused = true)]
async fn external_events_reach_the_speak_state_machine() {
    use ptt_core::state::NetKind;
    use ptt_core::{Event, UiEvent};
    let mut h = quiet_harness(Trigger::Hold);
    h.h.send(Input::External(Box::new(Event::NetworkPath {
        online: false,
        kind: NetKind::Wifi,
    })));
    h.wait_for(|n| matches!(n, Notice::Ui(UiEvent::NetworkStatus { online: false })))
        .await;
}

/// 两句之间的间隔：推进虚拟时间（越过回声门控冷却）与输入侧时钟。
async fn gap(h: &mut Harness) {
    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    h.skip(1_000);
}

#[derive(Clone)]
struct ScriptedCloudSpeech {
    mode: ptt_translate::cloud_speech::CloudSpeechMode,
    fp: u64,
    results: Arc<
        Mutex<
            Vec<
                Result<
                    ptt_translate::cloud_speech::CloudSpeechOutcome,
                    ptt_translate::cloud_speech::CloudSpeechError,
                >,
            >,
        >,
    >,
    calls: Arc<std::sync::atomic::AtomicUsize>,
    stream_src: Option<String>,
    stream_deltas: Vec<String>,
}

impl ScriptedCloudSpeech {
    fn two_hop(
        results: Vec<
            Result<
                ptt_translate::cloud_speech::CloudSpeechOutcome,
                ptt_translate::cloud_speech::CloudSpeechError,
            >,
        >,
    ) -> Arc<Self> {
        Arc::new(Self {
            mode: ptt_translate::cloud_speech::CloudSpeechMode::TwoHopAsr,
            fp: 1,
            results: Arc::new(Mutex::new(results.into_iter().rev().collect())),
            calls: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            stream_src: None,
            stream_deltas: Vec::new(),
        })
    }

    fn one_hop(src: &str, dst: &str, deltas: Vec<&str>) -> Arc<Self> {
        Arc::new(Self {
            mode: ptt_translate::cloud_speech::CloudSpeechMode::OneHopAudioTranslate,
            fp: 2,
            results: Arc::new(Mutex::new(vec![Ok(
                ptt_translate::cloud_speech::CloudSpeechOutcome::Translated {
                    src: src.into(),
                    dst: dst.into(),
                    backend: "gemini".into(),
                    model: "gemini-2.5-flash".into(),
                },
            )])),
            calls: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            stream_src: Some(src.into()),
            stream_deltas: deltas.into_iter().map(str::to_string).collect(),
        })
    }

    fn call_count(&self) -> usize {
        self.calls.load(std::sync::atomic::Ordering::SeqCst)
    }
}

impl ptt_translate::cloud_speech::CloudSpeech for ScriptedCloudSpeech {
    fn capability(&self) -> ptt_translate::cloud_speech::CloudSpeechCapability {
        ptt_translate::cloud_speech::CloudSpeechCapability::Ready {
            mode: self.mode,
            provider_tag: "test",
            asr_model: "test-asr".into(),
        }
    }

    fn config_fingerprint(&self) -> u64 {
        self.fp
    }

    fn process<'a>(
        &'a self,
        _req: &'a ptt_translate::cloud_speech::CloudSpeechRequest,
        sink: &'a dyn ptt_translate::cloud_speech::CloudSpeechSink,
    ) -> ptt_translate::BoxFuture<
        'a,
        Result<
            ptt_translate::cloud_speech::CloudSpeechOutcome,
            ptt_translate::cloud_speech::CloudSpeechError,
        >,
    > {
        self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let res = self.results.lock().unwrap().pop().unwrap_or(Err(
            ptt_translate::cloud_speech::CloudSpeechError::Unsupported,
        ));
        let stream_src = self.stream_src.clone();
        let stream_deltas = self.stream_deltas.clone();
        Box::pin(async move {
            if res.is_ok() {
                if let Some(s) = stream_src {
                    sink.src_final(&s);
                }
                for d in stream_deltas {
                    sink.dst_delta(&d);
                }
            }
            res
        })
    }
}

fn cloud_text_cfg() -> SpeakCfg {
    let mut c = SpeakCfg::new("zh", "en");
    c.scheme = super::SpeakScheme::Text;
    c.cloud_asr = true;
    c.step.confirm = true;
    c
}

#[tokio::test(start_paused = true)]
async fn cloud_text_hold_two_hop_skips_local_asr() {
    let cs = ScriptedCloudSpeech::two_hop(vec![Ok(
        ptt_translate::cloud_speech::CloudSpeechOutcome::Transcribed {
            src: "云端识别结果".into(),
            lang: None,
            backend: "deepseek".into(),
            model: "asr".into(),
        },
    )]);
    let mut h = Harness::with_cloud_speech(
        cloud_text_cfg(),
        vec![Ok("不应调本地")],
        vec![Step::ok("Cloud ASR result")],
        FakeSynth::new(24_000, 500),
        cs.clone(),
        None,
    );
    h.speak(400);
    h.wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await;
    assert_eq!(cs.call_count(), 1, "应走云端听音");
    assert_eq!(h.asr.lock().unwrap().calls, 0, "云端成功时绝不走本地 ASR");
    assert_eq!(h.tr.calls(), 1, "2-Hop 应走翻译链路");
}

#[tokio::test(start_paused = true)]
async fn cloud_text_one_hop_skips_local_asr_and_hop2_translate_while_streaming() {
    let cs = ScriptedCloudSpeech::one_hop(
        "我今天跑一下 CI",
        "I'll run CI today.",
        vec!["I'll run ", "CI today."],
    );
    let mut h = Harness::with_cloud_speech(
        cloud_text_cfg(),
        vec![Ok("不应调本地")],
        vec![Step::ok("不应二次翻译")],
        FakeSynth::new(24_000, 500),
        cs.clone(),
        None,
    );
    h.speak(400);
    h.wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await;
    assert_eq!(cs.call_count(), 1);
    assert_eq!(h.asr.lock().unwrap().calls, 0, "1-Hop 不应调本地 ASR");
    assert_eq!(h.tr.calls(), 0, "1-Hop 不应二次调用翻译模型");
    assert!(h.saw(|n| matches!(n, Notice::SpeakDelta { text, .. } if text.0.contains("I'll run"))));
    assert!(
        h.saw(|n| matches!(n, Notice::ConfirmRequest { dst, .. } if dst.0 == "I'll run CI today."))
    );
}

#[tokio::test(start_paused = true)]
async fn cloud_text_failure_falls_back_to_local_asr_without_losing_sentence() {
    let cs = ScriptedCloudSpeech::two_hop(vec![
        Err(ptt_translate::cloud_speech::CloudSpeechError::Unsupported),
        Err(ptt_translate::cloud_speech::CloudSpeechError::Unsupported),
    ]);
    let mut h = Harness::with_cloud_speech(
        cloud_text_cfg(),
        vec![Ok("本地兜底句1"), Ok("本地兜底句2")],
        vec![Step::ok("Local fallback 1"), Step::ok("Local fallback 2")],
        FakeSynth::new(24_000, 500),
        cs.clone(),
        None,
    );
    h.speak(400);
    h.wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await;
    assert_eq!(cs.call_count(), 1);
    assert_eq!(
        h.asr.lock().unwrap().calls,
        1,
        "首句云端 Unsupported 立即同句降级本地 ASR"
    );
    assert!(
        h.saw(|n| matches!(n, Notice::ConfirmRequest { dst, .. } if dst.0 == "Local fallback 1"))
    );

    // 确认丢弃，试第二句：Unsupported 应已粘性缓存，直接走本地 ASR 不再浪费云端调用
    h.h.send(Input::Discard { utt_id: None });
    h.wait_phase(Phase::Idle).await;
    h.speak(400);
    h.wait_for(|n| matches!(n, Notice::ConfirmRequest { .. }))
        .await;
    assert_eq!(cs.call_count(), 1, "Unsupported 后同配置周期不再请求云端");
    assert_eq!(h.asr.lock().unwrap().calls, 2);
    assert!(
        h.saw(|n| matches!(
            n,
            Notice::CloudSpeechFallbackToast(super::cloud_text::CloudFallbackToast::Unsupported)
        )),
        "Unsupported 后同配置周期应发一次非阻塞轻提示"
    );
}

#[tokio::test(start_paused = true)]
async fn cloud_text_live_filters_tiny_clicks_and_uses_cloud_for_speech() {
    let mut c = live_cfg();
    c.scheme = super::SpeakScheme::Text;
    c.cloud_asr = true;
    c.step.confirm = false;
    let cs = ScriptedCloudSpeech::two_hop(vec![Ok(
        ptt_translate::cloud_speech::CloudSpeechOutcome::Transcribed {
            src: "持续说话整句".into(),
            lang: None,
            backend: "deepseek".into(),
            model: "asr".into(),
        },
    )]);
    let mut h = Harness::with_cloud_speech(
        c,
        vec![Ok("不应本地识别")],
        vec![Step::ok("Continuous speech sentence.")],
        FakeSynth::new(24_000, 400),
        cs.clone(),
        Some(Box::new(EnergyCutter::new(0.02, 80, 250))),
    );
    h.h.send(Input::SessionStart);
    h.h.send(Input::LiveToggle);
    h.wait_phase(Phase::Capturing).await;

    // 1. 先发一个 100ms 的短敲击噪音脉冲（即使加上 250ms VAD 拖尾超过 320ms，实际有声帧仍 < 200ms）→ 不得发往云端
    for part in [frame(0.1, 100), frame(0.0, 260)] {
        h.h.send(part);
    }
    h.settle().await;
    assert_eq!(cs.call_count(), 0, "短噪音碎片不得烧云端听音");

    // 2. 再发一个 600ms 真实语音 -> 应走云端听音（不走本地 ASR）并翻译播出
    for part in [frame(0.25, 600), frame(0.0, 250)] {
        h.h.send(part);
    }
    h.wait_for(|n| matches!(n, Notice::SpeakFinal { .. })).await;
    assert_eq!(cs.call_count(), 1);
    assert_eq!(h.asr.lock().unwrap().calls, 0);
}
