//! 控制面单一真源 DTO 与 `AppState` 投影接线（Item 262）。
//!
//! 纯状态机与 8 大状态域归约逻辑位于 `ptt_core::system_state`；
//! 本模块只负责从 `AppState` / `Services` / `Config` 收集原始事实、转成 `specta::Type` DTO 并广播 `system_snapshot`。

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::ipc::{AppState, Outbound};
use crate::ipc_events::{SystemSnapshotEvent, UiOut};
use crate::quick::{
    DefaultInputOriginal, DefaultInputState, ListenSourceActual, PillPerm, SystemAudioPermission,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ChannelCapabilitiesDto {
    pub diarization: bool,
    pub glossary: bool,
    pub background: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ChannelsStateDto {
    pub listen_scheme: String,
    pub speak_scheme: String,
    pub cloud_provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud_mode: Option<String>,
    pub capabilities: ChannelCapabilitiesDto,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LangPairStateDto {
    pub peer: String,
    pub mine: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct PresetStateDto {
    pub id: String,
    pub degraded: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SceneRefStateDto {
    pub id: String,
    pub name: String,
    pub builtin: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SceneActiveStateDto {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SceneStateSnapDto {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_id: Option<String>,
    pub dirty: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active: Option<SceneActiveStateDto>,
    pub scenes: Vec<SceneRefStateDto>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LastSessionStateDto {
    pub id: i64,
    pub ended_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ModeDomainDto {
    pub run_enabled: bool,
    pub speak_mode: String,
    pub listen_enabled: bool,
    pub listen_voice: bool,
    pub listen_state: String,
    pub listen_source: String,
    pub channels: ChannelsStateDto,
    pub lang: LangPairStateDto,
    pub preset: PresetStateDto,
    pub scene: SceneStateSnapDto,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_session: Option<LastSessionStateDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct DeviceWarningStateDto {
    pub code: String,
    pub action: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct PrepareProgressStateDto {
    pub done: u32,
    pub total: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct OnboardingStateDto {
    pub done: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remaining: Option<u32>,
    pub step: i64,
    pub later_left: u32,
    pub guided: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct BannerActionStateDto {
    pub label: String,
    pub cmd: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct BannerStateDto {
    pub kind: String,
    pub text: String,
    pub action: BannerActionStateDto,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SelftestSummaryStateDto {
    pub status: String,
    pub at: i64,
    pub failed_count: u32,
    pub blocks_sending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ReadinessDomainDto {
    pub mic_perm: String,
    pub system_audio_perm: String,
    pub vmic_installed: bool,
    pub vmic_state: String,
    pub default_input_state: String,
    pub default_input_original: String,
    pub warnings: Vec<DeviceWarningStateDto>,
    pub models_status: String,
    pub models_load_failed: bool,
    pub models_missing_roles: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prepare_progress: Option<PrepareProgressStateDto>,
    pub ai_unconfigured: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ai_problem: Option<String>,
    pub cloud_status: String,
    pub cloud_consent: bool,
    pub translate_route: String,
    pub onboarding: OnboardingStateDto,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub banner: Option<BannerStateDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selftest: Option<SelftestSummaryStateDto>,
    pub selftest_running: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selftest_run_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct StatusSummaryDto {
    pub id: String,
    pub glyph: String,
    pub label: String,
    pub tone: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct StreamSummaryDto {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_frame_at: Option<u64>,
    pub frames_1s: u32,
    pub nonzero_rms_1s: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub silent_ms: Option<u64>,
    pub silent_frames_after_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct DegradedStateDto {
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct RoomLegStateDto {
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LinkRebuildStateDto {
    pub direction: String,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct RuntimeDomainDto {
    pub status: StatusSummaryDto,
    pub phase: String,
    pub listen_health: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listen_source_actual: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream: Option<StreamSummaryDto>,
    pub permission_missing: bool,
    pub permission_unknown: bool,
    pub mic_fallback: bool,
    pub capture_ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub degraded: Option<DegradedStateDto>,
    pub tr_fail_streak: u32,
    pub translate_broken: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_leg: Option<RoomLegStateDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_rebuild: Option<LinkRebuildStateDto>,
    pub offline: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct UndoStateDto {
    pub op_id: u64,
    pub label: String,
    pub expires_ms: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct PhraseStateDto {
    pub id: String,
    pub label: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SpeakDomainDto {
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
    pub undo: Option<UndoStateDto>,
    pub undo_open: bool,
    pub phrases: Vec<PhraseStateDto>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct SubtitleCtlDomainDto {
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct RecordStoppedStateDto {
    pub reason: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct RecordingDomainDto {
    pub meeting_active: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub elapsed_s: Option<u32>,
    pub record_on: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record_stopped: Option<RecordStoppedStateDto>,
    pub minutes_enabled: bool,
    pub minutes_route_configured: bool,
    pub rehearsal: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ReadOnlyStateDto {
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub found: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct RecoveryStateDto {
    pub session_id: i64,
    pub started_at: i64,
    pub pending_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LifecycleDomainDto {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_only: Option<ReadOnlyStateDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recovery: Option<RecoveryStateDto>,
    pub notify_denied: bool,
    pub hotkeys: std::collections::BTreeMap<String, String>,
    pub quit_ask: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct DerivedSummaryDto {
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
pub struct SystemSnapshotDto {
    pub seq: u64,
    pub applied_config_seq: u64,
    pub mode: ModeDomainDto,
    pub readiness: ReadinessDomainDto,
    pub runtime: RuntimeDomainDto,
    pub speak: SpeakDomainDto,
    pub subtitle_ctl: SubtitleCtlDomainDto,
    pub recording: RecordingDomainDto,
    pub lifecycle: LifecycleDomainDto,
    pub derived: DerivedSummaryDto,
}

impl From<ptt_core::system_state::SystemSnapshot> for SystemSnapshotDto {
    fn from(s: ptt_core::system_state::SystemSnapshot) -> Self {
        Self {
            seq: s.seq,
            applied_config_seq: s.applied_config_seq,
            mode: ModeDomainDto {
                run_enabled: s.mode.run_enabled,
                speak_mode: s.mode.speak_mode,
                listen_enabled: s.mode.listen_enabled,
                listen_voice: s.mode.listen_voice,
                listen_state: s.mode.listen_state,
                listen_source: s.mode.listen_source,
                channels: ChannelsStateDto {
                    listen_scheme: s.mode.channels.listen_scheme,
                    speak_scheme: s.mode.channels.speak_scheme,
                    cloud_provider: s.mode.channels.cloud_provider,
                    cloud_mode: s.mode.channels.cloud_mode,
                    capabilities: ChannelCapabilitiesDto {
                        diarization: s.mode.channels.capabilities.diarization,
                        glossary: s.mode.channels.capabilities.glossary,
                        background: s.mode.channels.capabilities.background,
                    },
                },
                lang: LangPairStateDto {
                    peer: s.mode.lang.peer,
                    mine: s.mode.lang.mine,
                },
                preset: PresetStateDto {
                    id: s.mode.preset.id,
                    degraded: s.mode.preset.degraded,
                },
                scene: SceneStateSnapDto {
                    current_id: s.mode.scene.current_id,
                    dirty: s.mode.scene.dirty,
                    name: s.mode.scene.name,
                    active: s.mode.scene.active.map(|a| SceneActiveStateDto {
                        id: a.id,
                        name: a.name,
                    }),
                    scenes: s
                        .mode
                        .scene
                        .scenes
                        .into_iter()
                        .map(|sc| SceneRefStateDto {
                            id: sc.id,
                            name: sc.name,
                            builtin: sc.builtin,
                        })
                        .collect(),
                },
                last_session: s.mode.last_session.map(|ls| LastSessionStateDto {
                    id: ls.id,
                    ended_at: ls.ended_at,
                }),
            },
            readiness: ReadinessDomainDto {
                mic_perm: s.readiness.mic_perm,
                system_audio_perm: s.readiness.system_audio_perm,
                vmic_installed: s.readiness.vmic_installed,
                vmic_state: s.readiness.vmic_state,
                default_input_state: s.readiness.default_input_state,
                default_input_original: s.readiness.default_input_original,
                warnings: s
                    .readiness
                    .warnings
                    .into_iter()
                    .map(|w| DeviceWarningStateDto {
                        code: w.code,
                        action: w.action,
                    })
                    .collect(),
                models_status: s.readiness.models_status,
                models_load_failed: s.readiness.models_load_failed,
                models_missing_roles: s.readiness.models_missing_roles,
                prepare_progress: s
                    .readiness
                    .prepare_progress
                    .map(|p| PrepareProgressStateDto {
                        done: p.done,
                        total: p.total,
                    }),
                ai_unconfigured: s.readiness.ai_unconfigured,
                ai_problem: s.readiness.ai_problem,
                cloud_status: s.readiness.cloud_status,
                cloud_consent: s.readiness.cloud_consent,
                translate_route: s.readiness.translate_route,
                onboarding: OnboardingStateDto {
                    done: s.readiness.onboarding.done,
                    remaining: s.readiness.onboarding.remaining,
                    step: s.readiness.onboarding.step,
                    later_left: s.readiness.onboarding.later_left,
                    guided: s.readiness.onboarding.guided,
                },
                banner: s.readiness.banner.map(|b| BannerStateDto {
                    kind: b.kind,
                    text: b.text,
                    action: BannerActionStateDto {
                        label: b.action.label,
                        cmd: b.action.cmd,
                    },
                }),
                selftest: s.readiness.selftest.map(|st| SelftestSummaryStateDto {
                    status: st.status,
                    at: st.at,
                    failed_count: st.failed_count,
                    blocks_sending: st.blocks_sending,
                }),
                selftest_running: s.readiness.selftest_running,
                selftest_run_id: s.readiness.selftest_run_id,
            },
            runtime: RuntimeDomainDto {
                status: StatusSummaryDto {
                    id: s.runtime.status.id,
                    glyph: s.runtime.status.glyph,
                    label: s.runtime.status.label,
                    tone: s.runtime.status.tone,
                },
                phase: s.runtime.phase,
                listen_health: s.runtime.listen_health,
                listen_source_actual: s.runtime.listen_source_actual,
                stream: s.runtime.stream.map(|st| StreamSummaryDto {
                    last_frame_at: st.last_frame_at,
                    frames_1s: st.frames_1s,
                    nonzero_rms_1s: st.nonzero_rms_1s,
                    silent_ms: st.silent_ms,
                    silent_frames_after_ms: st.silent_frames_after_ms,
                }),
                permission_missing: s.runtime.permission_missing,
                permission_unknown: s.runtime.permission_unknown,
                mic_fallback: s.runtime.mic_fallback,
                capture_ok: s.runtime.capture_ok,
                degraded: s
                    .runtime
                    .degraded
                    .map(|d| DegradedStateDto { reason: d.reason }),
                tr_fail_streak: s.runtime.tr_fail_streak,
                translate_broken: s.runtime.translate_broken,
                room_leg: s.runtime.room_leg.map(|rl| RoomLegStateDto {
                    state: rl.state,
                    reason: rl.reason,
                }),
                link_rebuild: s.runtime.link_rebuild.map(|lr| LinkRebuildStateDto {
                    direction: lr.direction,
                    state: lr.state,
                    reason: lr.reason,
                }),
                offline: s.runtime.offline,
            },
            speak: SpeakDomainDto {
                phase: s.speak.phase,
                muted: s.speak.muted,
                mic_failed: s.speak.mic_failed,
                confirm_utt: s.speak.confirm_utt,
                confirm_depth: s.speak.confirm_depth,
                confirm_enabled: s.speak.confirm_enabled,
                output_locked: s.speak.output_locked,
                stopped: s.speak.stopped,
                on_air: s.speak.on_air,
                can_replay: s.speak.can_replay,
                listen_tts_paused: s.speak.listen_tts_paused,
                just_sent: s.speak.just_sent,
                undo: s.speak.undo.map(|u| UndoStateDto {
                    op_id: u.op_id,
                    label: u.label,
                    expires_ms: u.expires_ms,
                }),
                undo_open: s.speak.undo_open,
                phrases: s
                    .speak
                    .phrases
                    .into_iter()
                    .map(|p| PhraseStateDto {
                        id: p.id,
                        label: p.label,
                        state: p.state,
                    })
                    .collect(),
            },
            subtitle_ctl: SubtitleCtlDomainDto {
                enabled: s.subtitle_ctl.enabled,
                collapsed: s.subtitle_ctl.collapsed,
                mode: s.subtitle_ctl.mode,
                show: s.subtitle_ctl.show,
                overlay_visible: s.subtitle_ctl.overlay_visible,
                font_size: s.subtitle_ctl.font_size,
                opacity: s.subtitle_ctl.opacity,
                sharing_hidden: s.subtitle_ctl.sharing_hidden,
                active_session_id: s.subtitle_ctl.active_session_id,
                listen_active: s.subtitle_ctl.listen_active,
                blocked_reason: s.subtitle_ctl.blocked_reason,
            },
            recording: RecordingDomainDto {
                meeting_active: s.recording.meeting_active,
                elapsed_s: s.recording.elapsed_s,
                record_on: s.recording.record_on,
                record_stopped: s.recording.record_stopped.map(|rs| RecordStoppedStateDto {
                    reason: rs.reason,
                    text: rs.text,
                }),
                minutes_enabled: s.recording.minutes_enabled,
                minutes_route_configured: s.recording.minutes_route_configured,
                rehearsal: s.recording.rehearsal,
            },
            lifecycle: LifecycleDomainDto {
                read_only: s.lifecycle.read_only.map(|ro| ReadOnlyStateDto {
                    reason: ro.reason,
                    found: ro.found,
                }),
                recovery: s.lifecycle.recovery.map(|rc| RecoveryStateDto {
                    session_id: rc.session_id,
                    started_at: rc.started_at,
                    pending_count: rc.pending_count,
                }),
                notify_denied: s.lifecycle.notify_denied,
                hotkeys: s.lifecycle.hotkeys,
                quit_ask: s.lifecycle.quit_ask,
            },
            derived: DerivedSummaryDto {
                listen_active: s.derived.listen_active,
                listen_reasons: s.derived.listen_reasons,
                subtitle_on: s.derived.subtitle_on,
                conclusion_level: s.derived.conclusion_level,
                conclusion_fixable: s.derived.conclusion_fixable,
                conclusion_priority: s.derived.conclusion_priority,
                conclusion_extra_count: s.derived.conclusion_extra_count,
                restriction_count: s.derived.restriction_count,
                vmic_missing: s.derived.vmic_missing,
                room_leg_failed: s.derived.room_leg_failed,
                permission_denied: s.derived.permission_denied,
                mic_denied: s.derived.mic_denied,
            },
        }
    }
}

fn hud_phase_str(p: crate::quick::HudPhase) -> &'static str {
    match p {
        crate::quick::HudPhase::Idle => "idle",
        crate::quick::HudPhase::Listening => "listening",
        crate::quick::HudPhase::Translating => "translating",
        crate::quick::HudPhase::Speaking => "speaking",
    }
}

fn listen_state_str(l: crate::quick::ListenState) -> &'static str {
    match l {
        crate::quick::ListenState::Off => "off",
        crate::quick::ListenState::On => "on",
        crate::quick::ListenState::Paused => "paused",
    }
}

fn listen_health_str(h: crate::quick::ListenHealth) -> &'static str {
    match h {
        crate::quick::ListenHealth::Ok => "ok",
        crate::quick::ListenHealth::Idle => "idle",
        crate::quick::ListenHealth::PermLost => "perm_lost",
        crate::quick::ListenHealth::SilentFrames => "silent_frames",
        crate::quick::ListenHealth::PlaybackPaused => "playback_paused",
        crate::quick::ListenHealth::TooQuiet => "too_quiet",
        crate::quick::ListenHealth::AsrDown => "asr_down",
        crate::quick::ListenHealth::CaptureFailed => "capture_failed",
        crate::quick::ListenHealth::SharingHidden => "sharing_hidden",
    }
}

fn phase_dto_str(p: crate::ipc::PhaseDto) -> &'static str {
    match p {
        crate::ipc::PhaseDto::Idle => "idle",
        crate::ipc::PhaseDto::Capturing => "capturing",
        crate::ipc::PhaseDto::Locked => "locked",
        crate::ipc::PhaseDto::Recognizing => "recognizing",
        crate::ipc::PhaseDto::Translating => "translating",
        crate::ipc::PhaseDto::AwaitConfirm => "await_confirm",
        crate::ipc::PhaseDto::Synthesizing => "synthesizing",
        crate::ipc::PhaseDto::Holding => "holding",
        crate::ipc::PhaseDto::Outputting => "outputting",
    }
}

fn sys_perm_str(p: SystemAudioPermission) -> &'static str {
    match p {
        SystemAudioPermission::Granted => "granted",
        SystemAudioPermission::Denied => "denied",
        SystemAudioPermission::NotDetermined => "not_determined",
        SystemAudioPermission::Unknown => "unknown",
        SystemAudioPermission::NotApplicable => "not_applicable",
    }
}

fn source_actual_str(s: ListenSourceActual) -> &'static str {
    match s {
        ListenSourceActual::SystemAudio => "system_audio",
        ListenSourceActual::Microphone => "microphone",
        ListenSourceActual::None => "none",
    }
}

impl AppState {
    /// 构建控制面单一真源快照 `SystemSnapshotDto`（原子采样配置版本号与快照输入）。
    pub fn system_snapshot(&self) -> SystemSnapshotDto {
        for _ in 0..4 {
            let seq_before = self.current_config_commit_seq();
            let inputs = self.collect_system_state_inputs();
            if let Some(projected) = self.try_project_system_state_at(seq_before, inputs) {
                return SystemSnapshotDto::from(projected);
            }
        }
        let inputs = self.collect_system_state_inputs();
        SystemSnapshotDto::from(self.project_system_state(inputs))
    }

    fn collect_system_state_inputs(&self) -> ptt_core::system_state::SystemStateInputs {
        use ptt_core::system_state as core;
        use ptt_core::Interpreter as _;
        let tray = self.tray_state();
        let svc = self.services();
        let cfg = svc.config.get();
        let snap = self.snapshot();

        let listen_scheme = tray
            .channels
            .as_ref()
            .map_or_else(|| "local".into(), |c| c.listen_scheme.clone());
        let speak_scheme = tray
            .channels
            .as_ref()
            .map_or_else(|| "local".into(), |c| c.speak_scheme.clone());
        let cloud_provider = tray
            .channels
            .as_ref()
            .map_or_else(|| "gemini".into(), |c| c.cloud_provider.clone());
        let cloud_mode = tray.channels.as_ref().and_then(|c| c.cloud_mode.clone());

        let system_audio_perm = tray
            .permission
            .as_ref()
            .map(|p| sys_perm_str(p.system_audio).to_string())
            .unwrap_or_else(|| {
                use ptt_platform::{PermKind, PermState};
                match svc.perms.get().map(|p| p.state(PermKind::SystemAudio)) {
                    Some(PermState::Granted) => "granted".into(),
                    Some(PermState::Denied) => "denied".into(),
                    Some(PermState::NotDetermined) => "not_determined".into(),
                    Some(PermState::NotApplicable) => "not_applicable".into(),
                    _ => "unknown".into(),
                }
            });

        let mic_perm = match tray.pill.mic_perm {
            PillPerm::Granted => "granted".into(),
            PillPerm::Denied => "denied".into(),
            PillPerm::Unknown => "unknown".into(),
        };

        let (vmic_installed, vmic_state) = match svc.cached_vmic_present() {
            Some(true) => (true, "ok".into()),
            Some(false) => (false, "missing".into()),
            None => (
                tray.banner
                    .as_ref()
                    .is_none_or(|b| b.kind.as_str() != "vmic"),
                if matches!(tray.pill.driver, crate::quick::PillDriver::Ok) {
                    "ok".into()
                } else {
                    "unknown".into()
                },
            ),
        };

        let default_input_state = match tray.default_input.state {
            DefaultInputState::Normal => "normal",
            DefaultInputState::TakenOver => "taken_over",
            DefaultInputState::Stuck => "stuck",
        }
        .to_string();
        let default_input_original = match tray.default_input.original {
            DefaultInputOriginal::Ready => "ready",
            DefaultInputOriginal::Gone => "gone",
            DefaultInputOriginal::Unknown => "unknown",
        }
        .to_string();

        let cloud_consent = cfg
            .get_bool(&ptt_core::config::keys::cloud_consent_key(&cloud_provider))
            .unwrap_or(false);
        let text_route: String = if !crate::quick_run::ai_configured(&cfg)
            || svc.llm.get().and_then(|h| h.config_problem()).is_some()
        {
            "unconfigured".into()
        } else if cfg
            .get_str(ptt_core::cfg_keys::LLM_TASKS_TRANSLATE_MODE)
            .unwrap_or("local")
            == "local"
        {
            "local_llm".into()
        } else {
            "cloud_llm".into()
        };
        let translate_route = if listen_scheme == "cloud" && speak_scheme == "cloud" {
            "cloud_realtime".into()
        } else if listen_scheme == "cloud" || speak_scheme == "cloud" {
            "mixed".into()
        } else {
            text_route.clone()
        };

        let minutes_enabled = cfg
            .get_bool(ptt_core::cfg_keys::LLM_TASKS_MINUTES_ENABLED)
            .unwrap_or(false);
        let minutes_route_configured = svc
            .llm
            .get()
            .is_some_and(|h| h.summary_provider().is_some());

        let models_pending = svc
            .config
            .onboarding_pending()
            .iter()
            .any(|s| s == "models");
        static MANIFEST_BROKEN: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| {
            crate::composition::models_svc::manifest_broken_of(crate::ipc_models::MANIFEST_JSON)
        });
        let models_load_failed = *MANIFEST_BROKEN;
        let models_status = if tray.prepare_progress.is_some() {
            "downloading".into()
        } else if models_pending {
            "missing".into()
        } else {
            "ready".into()
        };
        let selftest_run_id = svc.selftest.get().and_then(|s| s.running_id());
        let selftest_running = selftest_run_id.is_some();

        let selftest_summary = tray.selftest.as_ref().map(|st| core::SelftestSummaryState {
            status: st.verdict.clone().unwrap_or_else(|| "unknown".into()),
            at: st.last_at.and_then(|v| i64::try_from(v).ok()).unwrap_or(0),
            failed_count: u32::try_from(st.issues.len()).unwrap_or(u32::MAX),
            blocks_sending: st
                .issues
                .iter()
                .any(|i| matches!(i.as_str(), "bh_missing" | "bh_restart" | "loop_broken")),
        });

        let later_left = cfg
            .get(ptt_core::cfg_keys::ONBOARDING_LATER_STEPS)
            .and_then(serde_json::Value::as_array)
            .map_or(0, |l| {
                let done = cfg
                    .get(ptt_core::cfg_keys::ONBOARDING_DONE_STEPS)
                    .and_then(serde_json::Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                u32::try_from(l.iter().filter(|s| !done.contains(s)).count()).unwrap_or(u32::MAX)
            });

        let dual_cloud = listen_scheme == "cloud" && speak_scheme == "cloud";
        let inputs = core::SystemStateInputs {
            mode: core::ModeRawInputs {
                run_enabled: tray.run_enabled,
                speak_mode: tray.speak_mode,
                listen_enabled: cfg
                    .get_bool(ptt_core::cfg_keys::LISTEN_ENABLED)
                    .unwrap_or(false),
                listen_voice: tray.toggles.listen_voice,
                listen_state: listen_state_str(tray.listen).into(),
                listen_source: cfg
                    .get_str(ptt_core::cfg_keys::LINK_LISTEN_SOURCE)
                    .unwrap_or("system")
                    .into(),
                listen_scheme,
                speak_scheme,
                cloud_provider,
                cloud_mode,
                lang: core::LangPairState {
                    peer: tray.lang.peer,
                    mine: tray.lang.mine,
                },
                preset: core::PresetState {
                    id: tray.preset.id,
                    degraded: tray.preset.degraded,
                },
                scene: core::SceneStateSnap {
                    current_id: tray.scene.current_id,
                    dirty: tray.scene.dirty,
                    name: tray.scene.name,
                    active: tray.scene_active.map(|a| core::SceneActiveState {
                        id: a.id,
                        name: a.name,
                    }),
                    scenes: tray
                        .scenes
                        .into_iter()
                        .map(|s| core::SceneRefState {
                            id: s.id,
                            name: s.name,
                            builtin: s.builtin,
                        })
                        .collect(),
                },
                last_session: tray.last_session.map(|ls| core::LastSessionState {
                    id: ls.id,
                    ended_at: ls.ended_at,
                }),
            },
            readiness: core::ReadinessRawInputs {
                mic_perm,
                system_audio_perm,
                vmic_installed,
                vmic_state,
                default_input_state,
                default_input_original,
                warnings: vec![],
                models_status,
                models_load_failed,
                models_missing_roles: vec![],
                prepare_progress: tray.prepare_progress.map(|p| core::PrepareProgressState {
                    done: p.done,
                    total: p.total,
                }),
                ai_unconfigured: tray.ai_unconfigured,
                ai_problem: if dual_cloud {
                    None
                } else {
                    svc.llm
                        .get()
                        .and_then(|h| h.config_problem())
                        .map(str::to_owned)
                },
                cloud_consent,
                translate_route,
                onboarding: core::OnboardingState {
                    done: tray.onboarding.done,
                    remaining: tray.onboarding.remaining,
                    step: cfg
                        .get_i64(ptt_core::cfg_keys::ONBOARDING_STEP)
                        .unwrap_or(1),
                    later_left,
                    guided: svc.config.onboarding_guided(),
                },
                banner: tray.banner.map(|b| core::BannerState {
                    kind: b.kind.as_str().into(),
                    text: b.text,
                    action: core::BannerActionState {
                        label: b.action.label,
                        cmd: b.action.cmd,
                    },
                }),
                selftest: selftest_summary,
                selftest_running,
                selftest_run_id,
            },
            runtime: core::RuntimeRawInputs {
                status: core::StatusSummary {
                    id: tray.status.id,
                    glyph: tray.status.glyph,
                    label: tray.status.label,
                    tone: tray.status.tone,
                },
                phase: hud_phase_str(tray.phase).into(),
                listen_health: listen_health_str(tray.health).into(),
                listen_permission: tray
                    .permission
                    .as_ref()
                    .map(|p| sys_perm_str(p.system_audio).into()),
                listen_source_actual: tray.source.map(|s| source_actual_str(s).into()),
                stream: tray.stream.map(|st| core::StreamSummary {
                    last_frame_at: st.last_frame_at,
                    frames_1s: st.frames_1s,
                    nonzero_rms_1s: st.nonzero_rms_1s,
                    silent_ms: st.silent_ms,
                    silent_frames_after_ms: st.silent_frames_after_ms,
                }),
                degraded: tray
                    .degraded
                    .map(|d| core::DegradedState { reason: d.reason }),
                tr_fail_streak: tray.tr_fail_streak,
                translate_broken: tray.translate_broken,
                room_leg: tray.room_leg.map(|rl| core::RoomLegState {
                    state: match rl.state {
                        crate::quick::RoomLegState::Active => "active".into(),
                        crate::quick::RoomLegState::Failed => "failed".into(),
                    },
                    reason: rl.reason,
                }),
                link_rebuild: [svc.cloud.get(), svc.cloud_speak.get()]
                    .into_iter()
                    .flatten()
                    .find_map(|slot| {
                        let ls = slot.link_state();
                        if ls.scheme == ptt_core::interpreter::Scheme::Cloud
                            && matches!(
                                ls.phase,
                                ptt_core::interpreter::LinkPhase::Connecting
                                    | ptt_core::interpreter::LinkPhase::Live
                                    | ptt_core::interpreter::LinkPhase::Reconnecting
                            )
                        {
                            ls.error.map(|err| core::LinkRebuildState {
                                direction: ls.direction.as_str().into(),
                                state: "failed".into(),
                                reason: Some(err.as_str().into()),
                            })
                        } else {
                            None
                        }
                    }),
                offline: tray.offline,
            },
            speak: core::SpeakDomain {
                phase: phase_dto_str(tray.speak.phase).into(),
                muted: tray.speak.muted,
                mic_failed: tray.speak.mic_failed,
                confirm_utt: tray.speak.confirm_utt,
                confirm_depth: tray.speak.confirm_depth,
                confirm_enabled: tray.toggles.speak_confirm,
                output_locked: tray.output_locked,
                stopped: tray.stopped,
                on_air: tray.on_air,
                can_replay: tray.can_replay,
                listen_tts_paused: matches!(
                    tray.health,
                    crate::quick::ListenHealth::PlaybackPaused
                ),
                just_sent: tray.just_sent,
                undo: tray.undo.map(|u| core::UndoState {
                    op_id: u.op_id,
                    label: u.label,
                    expires_ms: u.expires_ms,
                }),
                undo_open: tray.undo_open,
                phrases: tray
                    .phrases
                    .into_iter()
                    .map(|p| core::PhraseState {
                        id: p.id,
                        label: p.label,
                        state: p.state,
                    })
                    .collect(),
            },
            subtitle: core::SubtitleRawInputs {
                enabled: cfg
                    .get_bool(ptt_core::config::keys::SUBTITLE_ENABLED)
                    .unwrap_or(true),
                collapsed: cfg
                    .get_bool(ptt_core::cfg_keys::SUBTITLE_COLLAPSED)
                    .unwrap_or(false),
                mode: cfg
                    .get_str(ptt_core::config::keys::SUBTITLE_MODE)
                    .unwrap_or("overlay")
                    .into(),
                show: cfg
                    .get_str(ptt_core::cfg_keys::SUBTITLE_SHOW)
                    .unwrap_or("both")
                    .into(),
                overlay_visible: tray.toggles.overlay_visible,
                font_size: u32::try_from(
                    cfg.get_i64(ptt_core::cfg_keys::SUBTITLE_FONT_SIZE)
                        .unwrap_or(16),
                )
                .unwrap_or(16),
                opacity: cfg
                    .get_f64(ptt_core::cfg_keys::SUBTITLE_OPACITY)
                    .unwrap_or(0.88) as f32,
                active_session_id: snap.session_id,
            },
            recording: core::RecordingDomain {
                meeting_active: tray.meeting_active,
                elapsed_s: tray.elapsed_s,
                record_on: tray.record_on,
                record_stopped: tray.record_stopped.map(|rs| core::RecordStoppedState {
                    reason: rs.reason,
                    text: rs.text,
                }),
                minutes_enabled,
                minutes_route_configured,
                rehearsal: tray.toggles.rehearsal,
            },
            lifecycle: core::LifecycleDomain {
                read_only: tray.read_only.map(|ro| core::ReadOnlyState {
                    reason: match ro.reason {
                        crate::quick::ReadOnlyKind::NewerVersion => "newer_version".into(),
                        crate::quick::ReadOnlyKind::MigrationFailed => "migration_failed".into(),
                    },
                    found: Some(ro.found),
                }),
                recovery: self.recovery_abnormal_get().and_then(|r| {
                    r.session_id.map(|sid| core::RecoveryState {
                        session_id: sid,
                        started_at: r.at,
                        pending_count: r.count,
                    })
                }),
                notify_denied: crate::notify_user::permission_denied(),
                hotkeys: tray.hotkeys,
                quit_ask: tray.quit_ask,
            },
        };
        inputs
    }

    pub fn system_snapshot_outbound(&self, st: SystemSnapshotDto) -> Outbound {
        self.global_out(|env| UiOut::SystemSnapshot(Box::new(SystemSnapshotEvent::new(env, st))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dto_matches_core_snapshot_json_fixtures() {
        let fixtures = [
            include_str!("../../../../tests/fixtures/system_snapshot/idle.json"),
            include_str!("../../../../tests/fixtures/system_snapshot/listening_active.json"),
            include_str!("../../../../tests/fixtures/system_snapshot/silent_frames_granted.json"),
            include_str!("../../../../tests/fixtures/system_snapshot/sharing_hidden.json"),
            include_str!("../../../../tests/fixtures/system_snapshot/cloud_gemini.json"),
        ];
        for raw in fixtures {
            let core_snap: ptt_core::system_state::SystemSnapshot =
                serde_json::from_str(raw).unwrap();
            let dto_from_json: SystemSnapshotDto = serde_json::from_str(raw).unwrap();
            let dto_from_core = SystemSnapshotDto::from(core_snap);
            assert_eq!(dto_from_json, dto_from_core);
        }
    }

    #[test]
    fn minutes_route_configured_follows_llm_hub_summary_provider_truth() {
        let with_hub = |v: serde_json::Value| {
            let s = crate::ipc::AppState::new();
            let cfg = ptt_core::Config::from_value(v).unwrap();
            s.services().config.set_patch(cfg.as_value()).unwrap();
            let hub = crate::composition::llm::LlmHub::new(
                std::sync::Arc::clone(&s.services().translator),
                std::sync::Arc::clone(&s.services().store),
                std::sync::Arc::clone(&s.services().session_marker),
                std::sync::Arc::new(crate::speak::MonotonicClock::new()),
                std::sync::Arc::new(ptt_platform::mock::MockSystemMt::default()),
            );
            hub.rebuild(&s.services().config.get());
            assert!(s.services().llm.set(hub).is_ok());
            s.system_snapshot().recording.minutes_route_configured
        };

        // Pure Cloud Live without any text LLM -> false
        assert!(!with_hub(serde_json::json!({
            "link": {"listen": {"scheme": "cloud"}, "speak": {"scheme": "cloud"}},
            "llm": {"tasks": {"translate": {"mode": "cloud", "primary": "deepseek"}, "minutes": {"follow": true}}, "local": {"primary": "system_mt"}}
        })));

        // system_mt only -> false
        assert!(!with_hub(serde_json::json!({
            "llm": {"tasks": {"translate": {"mode": "local", "primary": "system_mt"}, "minutes": {"follow": true}}, "local": {"primary": "system_mt"}}
        })));

        // Dedicated llm.tasks.minutes.primary (follow=false) -> true even when translate is unconfigured
        assert!(with_hub(serde_json::json!({
            "llm": {
                "backends": {
                    "ollama": {"kind": "ollama", "base_url": "http://127.0.0.1:11434/", "model": "qwen3:4b", "api_key": ""}
                },
                "tasks": {
                    "translate": {"mode": "cloud", "primary": "deepseek"},
                    "minutes": {"enabled": true, "follow": false, "mode": "local", "primary": "ollama"}
                },
                "local": {"primary": "system_mt"}
            }
        })));
    }

    #[test]
    fn readiness_models_cloud_consent_and_subtitle_mode_defaults() {
        let s = crate::ipc::AppState::new();
        let cfg = ptt_core::Config::from_value(serde_json::json!({
            "onboarding": { "pending": ["models"], "done": false },
            "link": { "cloud": { "provider": "gemini", "consent": { "gemini": true } } }
        }))
        .unwrap();
        s.services().config.set_patch(cfg.as_value()).unwrap();
        let snap = s.system_snapshot();
        assert_eq!(snap.readiness.models_status, "missing");
        assert!(snap.readiness.cloud_consent);
        assert_eq!(snap.subtitle_ctl.mode, "overlay");
    }
}
