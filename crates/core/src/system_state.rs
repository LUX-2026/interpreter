//! 控制面单一真源：`SystemState` 状态机与 `SystemSnapshot` 全量投影（Item 262）。
//!
//! 覆盖全部 8 类控制面状态域：
//! 1. 总闸与模式域 (`mode`)
//! 2. 就绪与自检域 (`readiness`)
//! 3. 运行期健康与降级域 (`runtime`，含 `silent_frames` vs `sysPerm` 消歧)
//! 4. 发言与播报运行态 (`speak`)
//! 5. 字幕与浮窗控制域 (`subtitle_ctl`，含 `active_session_id` 单向门控)
//! 6. 记录与纪要域 (`recording`)
//! 7. 系统级生命周期域 (`lifecycle`)
//! 8. 派生结论汇总 (`derived`)
//!
//! 高频数据面（`SubtitleStream`、`audio_levels`、`download_progress`）不进本快照，
//! 只通过 [`SubtitleStreamGate`] 受 `subtitle_ctl.active_session_id` 与 `sharing_hidden` 单向门控。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// 通道能力：由方案与云端服务商原子派生。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChannelCapabilities {
    pub diarization: bool,
    pub glossary: bool,
    pub background: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChannelsState {
    pub listen_scheme: String,
    pub speak_scheme: String,
    pub cloud_provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_mode: Option<String>,
    pub capabilities: ChannelCapabilities,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LangPairState {
    pub peer: String,
    pub mine: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PresetState {
    pub id: String,
    pub degraded: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SceneRefState {
    pub id: String,
    pub name: String,
    pub builtin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SceneActiveState {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SceneStateSnap {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_id: Option<String>,
    pub dirty: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active: Option<SceneActiveState>,
    pub scenes: Vec<SceneRefState>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct LastSessionState {
    pub id: i64,
    pub ended_at: i64,
}

/// 1. 总闸与模式域。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModeDomain {
    pub run_enabled: bool,
    pub speak_mode: String,
    pub listen_enabled: bool,
    pub listen_voice: bool,
    pub listen_state: String,
    pub listen_source: String,
    pub channels: ChannelsState,
    pub lang: LangPairState,
    pub preset: PresetState,
    pub scene: SceneStateSnap,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_session: Option<LastSessionState>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceWarningState {
    pub code: String,
    pub action: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrepareProgressState {
    pub done: u32,
    pub total: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardingState {
    pub done: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remaining: Option<u32>,
    pub step: i64,
    pub later_left: u32,
    pub guided: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BannerActionState {
    pub label: String,
    pub cmd: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BannerState {
    pub kind: String,
    pub text: String,
    pub action: BannerActionState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelftestSummaryState {
    pub status: String,
    pub at: i64,
    pub failed_count: u32,
    pub blocks_sending: bool,
}

/// 2. 就绪与自检域。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReadinessDomain {
    pub mic_perm: String,
    pub system_audio_perm: String,
    pub vmic_installed: bool,
    pub vmic_state: String,
    pub default_input_state: String,
    pub default_input_original: String,
    pub warnings: Vec<DeviceWarningState>,
    pub models_status: String,
    pub models_load_failed: bool,
    pub models_missing_roles: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prepare_progress: Option<PrepareProgressState>,
    pub ai_unconfigured: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ai_problem: Option<String>,
    pub cloud_status: String,
    pub cloud_consent: bool,
    pub translate_route: String,
    pub onboarding: OnboardingState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub banner: Option<BannerState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selftest: Option<SelftestSummaryState>,
    pub selftest_running: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selftest_run_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatusSummary {
    pub id: String,
    pub glyph: String,
    pub label: String,
    pub tone: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StreamSummary {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_frame_at: Option<u64>,
    pub frames_1s: u32,
    pub nonzero_rms_1s: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub silent_ms: Option<u64>,
    pub silent_frames_after_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DegradedState {
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomLegState {
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkRebuildState {
    pub direction: String,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// 3. 运行期健康与降级域。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuntimeDomain {
    pub status: StatusSummary,
    pub phase: String,
    pub listen_health: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listen_source_actual: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream: Option<StreamSummary>,
    pub permission_missing: bool,
    pub permission_unknown: bool,
    pub mic_fallback: bool,
    pub capture_ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub degraded: Option<DegradedState>,
    pub tr_fail_streak: u32,
    pub translate_broken: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_leg: Option<RoomLegState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_rebuild: Option<LinkRebuildState>,
    pub offline: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UndoState {
    pub op_id: u64,
    pub label: String,
    pub expires_ms: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PhraseState {
    pub id: String,
    pub label: String,
    pub state: String,
}

/// 4. 发言与播报运行态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpeakDomain {
    pub phase: String,
    pub muted: bool,
    pub mic_failed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirm_utt: Option<u64>,
    pub confirm_depth: u32,
    pub confirm_enabled: bool,
    pub output_locked: bool,
    pub stopped: bool,
    pub on_air: bool,
    pub can_replay: bool,
    pub listen_tts_paused: bool,
    pub just_sent: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undo: Option<UndoState>,
    pub undo_open: bool,
    pub phrases: Vec<PhraseState>,
}

/// 5. 字幕与浮窗控制域。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SubtitleCtlDomain {
    pub enabled: bool,
    pub collapsed: bool,
    pub mode: String,
    pub show: String,
    pub overlay_visible: bool,
    pub font_size: u32,
    pub opacity: f32,
    pub sharing_hidden: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_session_id: Option<u64>,
    pub listen_active: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordStoppedState {
    pub reason: String,
    pub text: String,
}

/// 6. 记录与纪要域。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordingDomain {
    pub meeting_active: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elapsed_s: Option<u32>,
    pub record_on: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record_stopped: Option<RecordStoppedState>,
    pub minutes_enabled: bool,
    pub minutes_route_configured: bool,
    pub rehearsal: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReadOnlyState {
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub found: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecoveryState {
    pub session_id: i64,
    pub started_at: i64,
    pub pending_count: u32,
}

/// 7. 系统级生命周期域。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LifecycleDomain {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_only: Option<ReadOnlyState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recovery: Option<RecoveryState>,
    pub notify_denied: bool,
    pub hotkeys: BTreeMap<String, String>,
    pub quit_ask: bool,
}

/// 8. 派生汇总（与前端 `SharedDerivedState` 同口径）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DerivedSummary {
    pub listen_active: bool,
    pub listen_reasons: Vec<String>,
    pub subtitle_on: bool,
    pub conclusion_level: String,
    pub conclusion_fixable: bool,
    pub conclusion_priority: u8,
    pub conclusion_extra_count: u8,
    pub restriction_count: u8,
    pub vmic_missing: bool,
    pub room_leg_failed: bool,
    pub permission_denied: bool,
    pub mic_denied: bool,
}

/// 控制面单一真源全量快照（低频控制面事件 `system_snapshot` 载荷）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SystemSnapshot {
    pub seq: u64,
    pub applied_config_seq: u64,
    pub mode: ModeDomain,
    pub readiness: ReadinessDomain,
    pub runtime: RuntimeDomain,
    pub speak: SpeakDomain,
    pub subtitle_ctl: SubtitleCtlDomain,
    pub recording: RecordingDomain,
    pub lifecycle: LifecycleDomain,
    pub derived: DerivedSummary,
}

/// 来自后端各子系统的原始事实输入，喂给 [`SystemState`] 做纯函数归约。
#[derive(Debug, Clone, PartialEq)]
pub struct SystemStateInputs {
    pub mode: ModeRawInputs,
    pub readiness: ReadinessRawInputs,
    pub runtime: RuntimeRawInputs,
    pub speak: SpeakDomain,
    pub subtitle: SubtitleRawInputs,
    pub recording: RecordingDomain,
    pub lifecycle: LifecycleDomain,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModeRawInputs {
    pub run_enabled: bool,
    pub speak_mode: String,
    pub listen_enabled: bool,
    pub listen_voice: bool,
    pub listen_state: String,
    pub listen_source: String,
    pub listen_scheme: String,
    pub speak_scheme: String,
    pub cloud_provider: String,
    pub cloud_mode: Option<String>,
    pub lang: LangPairState,
    pub preset: PresetState,
    pub scene: SceneStateSnap,
    pub last_session: Option<LastSessionState>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadinessRawInputs {
    pub mic_perm: String,
    pub system_audio_perm: String,
    pub vmic_installed: bool,
    pub vmic_state: String,
    pub default_input_state: String,
    pub default_input_original: String,
    pub warnings: Vec<DeviceWarningState>,
    pub models_status: String,
    pub models_load_failed: bool,
    pub models_missing_roles: Vec<String>,
    pub prepare_progress: Option<PrepareProgressState>,
    pub ai_unconfigured: bool,
    pub ai_problem: Option<String>,
    pub cloud_consent: bool,
    pub translate_route: String,
    pub onboarding: OnboardingState,
    pub banner: Option<BannerState>,
    pub selftest: Option<SelftestSummaryState>,
    pub selftest_running: bool,
    pub selftest_run_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RuntimeRawInputs {
    pub status: StatusSummary,
    pub phase: String,
    pub listen_health: String,
    pub listen_permission: Option<String>,
    pub listen_source_actual: Option<String>,
    pub stream: Option<StreamSummary>,
    pub degraded: Option<DegradedState>,
    pub tr_fail_streak: u32,
    pub translate_broken: bool,
    pub room_leg: Option<RoomLegState>,
    pub link_rebuild: Option<LinkRebuildState>,
    pub offline: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SubtitleRawInputs {
    pub enabled: bool,
    pub collapsed: bool,
    pub mode: String,
    pub show: String,
    pub overlay_visible: bool,
    pub font_size: u32,
    pub opacity: f32,
    pub active_session_id: Option<u64>,
}

/// 深模块 A：`SystemState` 控制面状态机（持有单调 `seq` 与因果版本号 `applied_config_seq`）。
#[derive(Debug, Default)]
pub struct SystemState {
    seq: u64,
    applied_config_seq: u64,
    last: Option<SystemSnapshot>,
}

impl SystemState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn seq(&self) -> u64 {
        self.seq
    }

    pub fn applied_config_seq(&self) -> u64 {
        self.applied_config_seq
    }

    /// 每次配置提交（含前端带 `local_config_seq` 或后端自发配置变更）推进因果版本号。
    pub fn record_config_commit(&mut self, local_config_seq: Option<u64>) -> u64 {
        let next = self.applied_config_seq.saturating_add(1);
        self.applied_config_seq = match local_config_seq {
            Some(client_seq) => next.max(client_seq),
            None => next,
        };
        self.applied_config_seq
    }

    /// 将当前原始事实归约为权威 `SystemSnapshot`。
    /// 仅当实质内容变化或 `applied_config_seq` 推进时递增 `seq`。
    pub fn project(&mut self, inputs: SystemStateInputs) -> SystemSnapshot {
        let next_seq = self.seq.saturating_add(1);
        let candidate = project_snapshot(next_seq, self.applied_config_seq, inputs);
        if let Some(prev) = &self.last {
            if prev.applied_config_seq == candidate.applied_config_seq
                && same_domain_payload(prev, &candidate)
            {
                return prev.clone();
            }
        }
        self.seq = next_seq;
        self.last = Some(candidate.clone());
        candidate
    }
}

fn same_domain_payload(a: &SystemSnapshot, b: &SystemSnapshot) -> bool {
    a.mode == b.mode
        && a.readiness == b.readiness
        && a.runtime == b.runtime
        && a.speak == b.speak
        && a.subtitle_ctl == b.subtitle_ctl
        && a.recording == b.recording
        && a.lifecycle == b.lifecycle
        && a.derived == b.derived
}

/// 纯函数：根据通道方案与云端服务商派生通道能力。
pub fn channel_capabilities(
    listen_scheme: &str,
    speak_scheme: &str,
    cloud_provider: &str,
) -> ChannelCapabilities {
    let any_cloud = listen_scheme == "cloud" || speak_scheme == "cloud";
    if !any_cloud {
        return ChannelCapabilities {
            diarization: true,
            glossary: true,
            background: true,
        };
    }
    match cloud_provider {
        "doubao" => ChannelCapabilities {
            diarization: true,
            glossary: true,
            background: false,
        },
        _ => ChannelCapabilities {
            diarization: false,
            glossary: false,
            background: false,
        },
    }
}

/// 纯函数：判断云端就绪状态（切到 `cloud` 时立刻解除本机模型/虚拟麦阻塞语义，但保留告知与离线判断）。
pub fn derive_cloud_status(
    listen_scheme: &str,
    speak_scheme: &str,
    cloud_consent: bool,
    offline: bool,
    ai_unconfigured: bool,
) -> String {
    let any_cloud = listen_scheme == "cloud" || speak_scheme == "cloud";
    if !any_cloud {
        return "ready".to_string();
    }
    if !cloud_consent {
        return "consent_needed".to_string();
    }
    if offline {
        return "offline".to_string();
    }
    if ai_unconfigured {
        return "unconfigured".to_string();
    }
    "ready".to_string()
}

/// 纯函数：采集与权限消歧（与前端 `listenStatusOf` 完全同源，彻底收口到 Rust）。
pub fn disambiguate_listen_capture(
    listen_health: &str,
    listen_permission: Option<&str>,
    source_actual: Option<&str>,
    stream: Option<&StreamSummary>,
) -> (bool, bool, bool, bool) {
    let present = listen_permission.is_some() || source_actual.is_some();
    let perm = listen_permission.unwrap_or("");
    let mic_fallback = source_actual == Some("microphone") && perm != "not_applicable";
    let missing_by_snapshot = matches!(perm, "denied" | "not_determined" | "unknown")
        && source_actual != Some("system_audio");
    let permission_missing = missing_by_snapshot && !mic_fallback;
    let permission_unknown = missing_by_snapshot;

    let capture_blocked = matches!(
        listen_health,
        "perm_lost" | "silent_frames" | "asr_down" | "capture_failed"
    );

    let capture_ok =
        if !present || source_actual == Some("system_audio") || perm == "not_applicable" {
            // 已明确授权（granted）时，silent_frames 只表示后台没在放声音（正常待机），不判定为受限。
            let silent_while_granted = listen_health == "silent_frames" && perm == "granted";
            !capture_blocked || silent_while_granted
        } else if source_actual == Some("microphone") {
            let silent_ms = stream.and_then(|s| s.silent_ms);
            let threshold = stream.map(|s| s.silent_frames_after_ms);
            match (silent_ms, threshold) {
                (Some(s), Some(t)) => s < t,
                _ => true,
            }
        } else {
            false
        };

    (
        permission_missing,
        permission_unknown,
        mic_fallback,
        capture_ok,
    )
}

/// 纯函数：将原始事实投影为完整的 [`SystemSnapshot`]。
pub fn project_snapshot(
    seq: u64,
    applied_config_seq: u64,
    inputs: SystemStateInputs,
) -> SystemSnapshot {
    let m = inputs.mode;
    let r = inputs.readiness;
    let rt = inputs.runtime;
    let sp = inputs.speak;
    let sub = inputs.subtitle;
    let rec = inputs.recording;
    let lc = inputs.lifecycle;

    let caps = channel_capabilities(&m.listen_scheme, &m.speak_scheme, &m.cloud_provider);
    let cloud_status = derive_cloud_status(
        &m.listen_scheme,
        &m.speak_scheme,
        r.cloud_consent,
        rt.offline,
        r.ai_unconfigured,
    );

    let (permission_missing, permission_unknown, mic_fallback, capture_ok) =
        disambiguate_listen_capture(
            &rt.listen_health,
            rt.listen_permission.as_deref(),
            rt.listen_source_actual.as_deref(),
            rt.stream.as_ref(),
        );

    let mic_denied = r.mic_perm == "denied";
    let sharing_hidden = rt.listen_health == "sharing_hidden";
    let restricted = !capture_ok || mic_denied;
    let translate_down = rt
        .degraded
        .as_ref()
        .is_some_and(|d| d.reason == "translate_down");
    let setup_incomplete = r.ai_unconfigured;

    let subtitle_on = m.listen_enabled || m.listen_voice || rec.minutes_enabled;
    let mut listen_reasons = Vec::new();
    if m.run_enabled && capture_ok {
        if subtitle_on {
            listen_reasons.push("subtitle".to_string());
        }
        if m.listen_voice {
            listen_reasons.push("listen_voice".to_string());
        }
        if rec.record_on {
            listen_reasons.push("record".to_string());
        }
        if rec.minutes_enabled {
            listen_reasons.push("minutes".to_string());
        }
    }
    let listen_active = m.run_enabled && !listen_reasons.is_empty();

    let (conclusion_level, conclusion_priority) = if sharing_hidden {
        ("sharing".to_string(), 5)
    } else if restricted {
        ("restricted".to_string(), 4)
    } else if permission_unknown {
        ("permission_unknown".to_string(), 3)
    } else if translate_down {
        ("translate_down".to_string(), 2)
    } else if setup_incomplete {
        ("setup_incomplete".to_string(), 1)
    } else {
        ("ready".to_string(), 0)
    };

    let restriction_count = [
        restricted,
        permission_unknown,
        translate_down,
        setup_incomplete,
    ]
    .into_iter()
    .filter(|&b| b)
    .count() as u8;
    let conclusion_extra_count = if conclusion_level == "sharing" {
        restriction_count
    } else {
        restriction_count.saturating_sub(1)
    };
    let conclusion_fixable = conclusion_level != "sharing" && conclusion_level != "ready";

    let both_cloud = m.listen_scheme == "cloud" && m.speak_scheme == "cloud";
    let vmic_missing = !both_cloud && r.banner.as_ref().is_some_and(|b| b.kind == "vmic");
    let room_leg_failed = rt.room_leg.as_ref().is_some_and(|rl| rl.state == "failed");
    let permission_denied = mic_denied || rt.listen_health == "perm_lost";

    let blocked_reason = if sharing_hidden {
        Some("sharing_hidden".to_string())
    } else if permission_missing {
        Some("permission_missing".to_string())
    } else if rt.listen_health == "silent_frames" && capture_ok {
        None
    } else if rt.listen_health != "ok" && rt.listen_health != "idle" {
        Some(rt.listen_health.clone())
    } else {
        None
    };

    SystemSnapshot {
        seq,
        applied_config_seq,
        mode: ModeDomain {
            run_enabled: m.run_enabled,
            speak_mode: m.speak_mode,
            listen_enabled: m.listen_enabled,
            listen_voice: m.listen_voice,
            listen_state: m.listen_state,
            listen_source: m.listen_source,
            channels: ChannelsState {
                listen_scheme: m.listen_scheme,
                speak_scheme: m.speak_scheme,
                cloud_provider: m.cloud_provider,
                cloud_mode: m.cloud_mode,
                capabilities: caps,
            },
            lang: m.lang,
            preset: m.preset,
            scene: m.scene,
            last_session: m.last_session,
        },
        readiness: ReadinessDomain {
            mic_perm: r.mic_perm,
            system_audio_perm: r.system_audio_perm,
            vmic_installed: r.vmic_installed,
            vmic_state: r.vmic_state,
            default_input_state: r.default_input_state,
            default_input_original: r.default_input_original,
            warnings: r.warnings,
            models_status: r.models_status,
            models_load_failed: r.models_load_failed,
            models_missing_roles: r.models_missing_roles,
            prepare_progress: r.prepare_progress,
            ai_unconfigured: r.ai_unconfigured,
            ai_problem: r.ai_problem,
            cloud_status,
            cloud_consent: r.cloud_consent,
            translate_route: r.translate_route,
            onboarding: r.onboarding,
            banner: r.banner,
            selftest: r.selftest,
            selftest_running: r.selftest_running,
            selftest_run_id: r.selftest_run_id,
        },
        runtime: RuntimeDomain {
            status: rt.status,
            phase: rt.phase,
            listen_health: rt.listen_health,
            listen_source_actual: rt.listen_source_actual,
            stream: rt.stream,
            permission_missing,
            permission_unknown,
            mic_fallback,
            capture_ok,
            degraded: rt.degraded,
            tr_fail_streak: rt.tr_fail_streak,
            translate_broken: rt.translate_broken,
            room_leg: rt.room_leg,
            link_rebuild: rt.link_rebuild,
            offline: rt.offline,
        },
        speak: sp,
        subtitle_ctl: SubtitleCtlDomain {
            enabled: sub.enabled,
            collapsed: sub.collapsed,
            mode: sub.mode,
            show: sub.show,
            overlay_visible: sub.overlay_visible,
            font_size: sub.font_size,
            opacity: sub.opacity,
            sharing_hidden,
            active_session_id: sub.active_session_id,
            listen_active,
            blocked_reason,
        },
        recording: rec,
        lifecycle: lc,
        derived: DerivedSummary {
            listen_active,
            listen_reasons,
            subtitle_on,
            conclusion_level,
            conclusion_fixable,
            conclusion_priority,
            conclusion_extra_count,
            restriction_count,
            vmic_missing,
            room_leg_failed,
            permission_denied,
            mic_denied,
        },
    }
}

/// 深模块 B：高频字幕流单向门控（只受 `SystemState.subtitle_ctl` 控制，不进 `SystemSnapshot`）。
pub struct SubtitleStreamGate;

impl SubtitleStreamGate {
    /// 丢弃与当前活跃会话不匹配的历史延迟包。
    /// 若包未携带 `session_id`（`None`，兼容无会话旁听），则放行；
    /// 若包携带 `Some(pkt)`，必须有活跃会话且严格相等才放行（会话结束后丢弃迟到包）。
    pub fn should_emit_packet(
        active_session_id: Option<u64>,
        packet_session_id: Option<u64>,
    ) -> bool {
        match (active_session_id, packet_session_id) {
            (Some(active), Some(pkt)) => active == pkt,
            (None, Some(_)) => false,
            (_, None) => true,
        }
    }

    /// 共享屏幕隐藏字幕时（`sharing_hidden=true`），听译管线照常运行，但禁止自动弹出字幕浮窗。
    pub fn should_auto_show_overlay(
        subtitle_enabled: bool,
        sharing_hidden: bool,
        chain_is_speak: bool,
    ) -> bool {
        if sharing_hidden {
            return false;
        }
        chain_is_speak || subtitle_enabled
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_inputs() -> SystemStateInputs {
        SystemStateInputs {
            mode: ModeRawInputs {
                run_enabled: true,
                speak_mode: "hold".into(),
                listen_enabled: true,
                listen_voice: false,
                listen_state: "on".into(),
                listen_source: "system".into(),
                listen_scheme: "local".into(),
                speak_scheme: "local".into(),
                cloud_provider: "gemini".into(),
                cloud_mode: None,
                lang: LangPairState {
                    peer: "en".into(),
                    mine: "zh".into(),
                },
                preset: PresetState {
                    id: "custom".into(),
                    degraded: false,
                },
                scene: SceneStateSnap {
                    current_id: None,
                    dirty: false,
                    name: None,
                    active: None,
                    scenes: vec![],
                },
                last_session: None,
            },
            readiness: ReadinessRawInputs {
                mic_perm: "granted".into(),
                system_audio_perm: "granted".into(),
                vmic_installed: true,
                vmic_state: "ok".into(),
                default_input_state: "normal".into(),
                default_input_original: "unknown".into(),
                warnings: vec![],
                models_status: "ready".into(),
                models_load_failed: false,
                models_missing_roles: vec![],
                prepare_progress: None,
                ai_unconfigured: false,
                ai_problem: None,
                cloud_consent: false,
                translate_route: "local_llm".into(),
                onboarding: OnboardingState {
                    done: true,
                    remaining: None,
                    step: 4,
                    later_left: 0,
                    guided: false,
                },
                banner: None,
                selftest: None,
                selftest_running: false,
                selftest_run_id: None,
            },
            runtime: RuntimeRawInputs {
                status: StatusSummary {
                    id: "listening".into(),
                    glyph: "dot".into(),
                    label: "正在翻译对方".into(),
                    tone: "ok".into(),
                },
                phase: "listening".into(),
                listen_health: "ok".into(),
                listen_permission: Some("granted".into()),
                listen_source_actual: Some("system_audio".into()),
                stream: None,
                degraded: None,
                tr_fail_streak: 0,
                translate_broken: false,
                room_leg: None,
                link_rebuild: None,
                offline: false,
            },
            speak: SpeakDomain {
                phase: "idle".into(),
                muted: false,
                mic_failed: false,
                confirm_utt: None,
                confirm_depth: 0,
                confirm_enabled: true,
                output_locked: false,
                stopped: false,
                on_air: false,
                can_replay: false,
                listen_tts_paused: false,
                just_sent: false,
                undo: None,
                undo_open: false,
                phrases: vec![],
            },
            subtitle: SubtitleRawInputs {
                enabled: true,
                collapsed: false,
                mode: "bilingual".into(),
                show: "both".into(),
                overlay_visible: true,
                font_size: 16,
                opacity: 0.9,
                active_session_id: Some(42),
            },
            recording: RecordingDomain {
                meeting_active: true,
                elapsed_s: Some(12),
                record_on: true,
                record_stopped: None,
                minutes_enabled: false,
                minutes_route_configured: true,
                rehearsal: false,
            },
            lifecycle: LifecycleDomain {
                read_only: None,
                recovery: None,
                notify_denied: false,
                hotkeys: BTreeMap::new(),
                quit_ask: false,
            },
        }
    }

    #[test]
    fn disambiguates_silent_frames_with_granted_sys_perm_as_capture_ok() {
        let mut sm = SystemState::new();
        let mut inp = base_inputs();
        inp.runtime.listen_health = "silent_frames".into();
        inp.runtime.listen_permission = Some("granted".into());
        inp.readiness.system_audio_perm = "granted".into();

        let snap = sm.project(inp);
        assert!(snap.runtime.capture_ok);
        assert!(!snap.runtime.permission_missing);
        assert_eq!(snap.derived.conclusion_level, "ready");
        assert!(snap.derived.listen_active);
    }

    #[test]
    fn silent_frames_with_denied_sys_perm_is_restricted_and_permission_missing() {
        let mut sm = SystemState::new();
        let mut inp = base_inputs();
        inp.runtime.listen_health = "silent_frames".into();
        inp.runtime.listen_permission = Some("denied".into());
        inp.readiness.system_audio_perm = "denied".into();
        inp.runtime.listen_source_actual = Some("none".into());

        let snap = sm.project(inp);
        assert!(!snap.runtime.capture_ok);
        assert!(snap.runtime.permission_missing);
        assert_eq!(snap.derived.conclusion_level, "restricted");
        assert!(!snap.derived.listen_active);
    }

    #[test]
    fn subtitle_enabled_is_decoupled_from_listen_pipeline() {
        let mut sm = SystemState::new();
        let mut inp = base_inputs();
        inp.subtitle.enabled = false;
        inp.subtitle.overlay_visible = false;
        inp.mode.listen_enabled = true;

        let snap = sm.project(inp);
        assert!(!snap.subtitle_ctl.enabled);
        assert!(snap.subtitle_ctl.listen_active);
        assert!(snap.derived.listen_active);
        assert!(snap.derived.subtitle_on);
    }

    #[test]
    fn sharing_hidden_hides_subtitle_without_stopping_listen() {
        let mut sm = SystemState::new();
        let mut inp = base_inputs();
        inp.runtime.listen_health = "sharing_hidden".into();

        let snap = sm.project(inp);
        assert!(snap.subtitle_ctl.sharing_hidden);
        assert!(snap.derived.listen_active);
        assert_eq!(snap.derived.conclusion_level, "sharing");
        assert!(!SubtitleStreamGate::should_auto_show_overlay(
            true,
            snap.subtitle_ctl.sharing_hidden,
            false
        ));
    }

    #[test]
    fn config_commit_advances_applied_config_seq_monotonically() {
        let mut sm = SystemState::new();
        assert_eq!(sm.record_config_commit(Some(5)), 5);
        assert_eq!(sm.record_config_commit(Some(3)), 6);
        let snap = sm.project(base_inputs());
        assert_eq!(snap.applied_config_seq, 6);
        assert_eq!(snap.seq, 1);

        // Identical inputs do not bump seq
        let snap2 = sm.project(base_inputs());
        assert_eq!(snap2.seq, 1);
    }

    #[test]
    fn channel_switch_updates_capabilities_atomically() {
        let mut sm = SystemState::new();
        let mut inp = base_inputs();
        inp.mode.listen_scheme = "cloud".into();
        inp.mode.cloud_provider = "gemini".into();
        inp.readiness.cloud_consent = true;

        let snap = sm.project(inp);
        assert!(!snap.mode.channels.capabilities.diarization);
        assert!(!snap.mode.channels.capabilities.glossary);
        assert_eq!(snap.readiness.cloud_status, "ready");
    }

    #[test]
    fn subtitle_stream_gate_drops_stale_session_packets() {
        assert!(SubtitleStreamGate::should_emit_packet(Some(42), Some(42)));
        assert!(!SubtitleStreamGate::should_emit_packet(Some(42), Some(41)));
        assert!(SubtitleStreamGate::should_emit_packet(Some(42), None));
        assert!(!SubtitleStreamGate::should_emit_packet(None, Some(41)));
    }

    #[test]
    fn shared_json_fixtures_round_trip_all_8_domains() {
        let fixtures = [
            (
                "idle",
                include_str!("../../../tests/fixtures/system_snapshot/idle.json"),
            ),
            (
                "listening_active",
                include_str!("../../../tests/fixtures/system_snapshot/listening_active.json"),
            ),
            (
                "silent_frames_granted",
                include_str!("../../../tests/fixtures/system_snapshot/silent_frames_granted.json"),
            ),
            (
                "sharing_hidden",
                include_str!("../../../tests/fixtures/system_snapshot/sharing_hidden.json"),
            ),
            (
                "cloud_gemini",
                include_str!("../../../tests/fixtures/system_snapshot/cloud_gemini.json"),
            ),
        ];
        for (name, raw) in fixtures {
            let snap: SystemSnapshot = serde_json::from_str(raw)
                .unwrap_or_else(|e| panic!("fixture {name} failed to deserialize: {e}"));
            let round_trip = serde_json::to_string(&snap).unwrap();
            let decoded: SystemSnapshot = serde_json::from_str(&round_trip).unwrap();
            assert_eq!(snap, decoded, "fixture {name} round-trip mismatch");
        }
    }
}
