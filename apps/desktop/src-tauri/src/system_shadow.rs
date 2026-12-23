//! Dev 模式 Shadow Parity 对拍器（Item 262 Step 2）。
//!
//! 并行对比 `SystemSnapshotDto` 与既有 `TrayState` + `Config`（复现前端 `shared-derived.ts` / `QuickStateStore` /
//! `SelfTestStore` / `deviceChecks` 派生口径），确保 8 大状态域 100% 一致，在切 Thin Facade 前于 Rust 侧消化所有差异。

use ptt_core::Config;

use crate::quick::{ListenHealth, PillPerm, SystemAudioPermission, TrayState};
use crate::system_state::SystemSnapshotDto;

/// 逐域对拍结果；为空表示 100% 对齐。
pub fn compare_parity(snap: &SystemSnapshotDto, tray: &TrayState, cfg: &Config) -> Vec<String> {
    let mut diffs = Vec::new();

    // 1. 总闸与模式域
    if snap.mode.run_enabled != tray.run_enabled {
        diffs.push(format!(
            "mode.run_enabled: snap={} tray={}",
            snap.mode.run_enabled, tray.run_enabled
        ));
    }
    if snap.mode.speak_mode != tray.speak_mode {
        diffs.push(format!(
            "mode.speak_mode: snap={} tray={}",
            snap.mode.speak_mode, tray.speak_mode
        ));
    }
    if snap.mode.listen_voice != tray.toggles.listen_voice {
        diffs.push("mode.listen_voice mismatch".into());
    }
    if snap.mode.lang.peer != tray.lang.peer || snap.mode.lang.mine != tray.lang.mine {
        diffs.push("mode.lang mismatch".into());
    }
    if snap.mode.preset.id != tray.preset.id || snap.mode.preset.degraded != tray.preset.degraded {
        diffs.push("mode.preset mismatch".into());
    }
    if snap.mode.scene.current_id != tray.scene.current_id
        || snap.mode.scene.dirty != tray.scene.dirty
    {
        diffs.push("mode.scene mismatch".into());
    }

    // 2. 就绪与自检域
    let tray_mic_denied = matches!(tray.pill.mic_perm, PillPerm::Denied);
    if (snap.readiness.mic_perm == "denied") != tray_mic_denied {
        diffs.push("readiness.mic_perm denied mismatch".into());
    }
    if snap.readiness.ai_unconfigured != tray.ai_unconfigured {
        diffs.push("readiness.ai_unconfigured mismatch".into());
    }
    if snap.readiness.onboarding.done != tray.onboarding.done
        || snap.readiness.onboarding.remaining != tray.onboarding.remaining
    {
        diffs.push("readiness.onboarding mismatch".into());
    }
    let tray_vmic_missing = tray
        .banner
        .as_ref()
        .is_some_and(|b| b.kind.as_str() == "vmic");
    if snap.derived.vmic_missing != tray_vmic_missing {
        diffs.push("derived.vmic_missing mismatch".into());
    }

    // 3. 运行期健康与降级域（复现 shared-derived.ts::listenStatusOf）
    let tray_perm = tray.permission.as_ref().map(|p| p.system_audio);
    let tray_present = tray_perm.is_some() || tray.source.is_some();
    let tray_mic_fallback = matches!(
        tray.source,
        Some(crate::quick::ListenSourceActual::Microphone)
    ) && !matches!(tray_perm, Some(SystemAudioPermission::NotApplicable));
    let tray_missing_by_snap = matches!(
        tray_perm,
        Some(
            SystemAudioPermission::Denied
                | SystemAudioPermission::NotDetermined
                | SystemAudioPermission::Unknown
        )
    ) && !matches!(
        tray.source,
        Some(crate::quick::ListenSourceActual::SystemAudio)
    );
    let tray_perm_missing = tray_missing_by_snap && !tray_mic_fallback;
    let tray_perm_unknown = tray_missing_by_snap;

    let capture_blocked = matches!(
        tray.health,
        ListenHealth::PermLost
            | ListenHealth::SilentFrames
            | ListenHealth::AsrDown
            | ListenHealth::CaptureFailed
    );
    let tray_capture_ok = if !tray_present
        || matches!(
            tray.source,
            Some(crate::quick::ListenSourceActual::SystemAudio)
        )
        || matches!(tray_perm, Some(SystemAudioPermission::NotApplicable))
    {
        let silent_while_granted = matches!(tray.health, ListenHealth::SilentFrames)
            && matches!(tray_perm, Some(SystemAudioPermission::Granted));
        !capture_blocked || silent_while_granted
    } else if matches!(
        tray.source,
        Some(crate::quick::ListenSourceActual::Microphone)
    ) {
        match (
            tray.stream.as_ref().and_then(|s| s.silent_ms),
            tray.stream.as_ref().map(|s| s.silent_frames_after_ms),
        ) {
            (Some(s), Some(t)) => s < t,
            _ => true,
        }
    } else {
        false
    };

    if snap.runtime.permission_missing != tray_perm_missing {
        diffs.push(format!(
            "runtime.permission_missing: snap={} expected={}",
            snap.runtime.permission_missing, tray_perm_missing
        ));
    }
    if snap.runtime.permission_unknown != tray_perm_unknown {
        diffs.push(format!(
            "runtime.permission_unknown: snap={} expected={}",
            snap.runtime.permission_unknown, tray_perm_unknown
        ));
    }
    if snap.runtime.mic_fallback != tray_mic_fallback {
        diffs.push(format!(
            "runtime.mic_fallback: snap={} expected={}",
            snap.runtime.mic_fallback, tray_mic_fallback
        ));
    }
    if snap.runtime.capture_ok != tray_capture_ok {
        diffs.push(format!(
            "runtime.capture_ok: snap={} expected={}",
            snap.runtime.capture_ok, tray_capture_ok
        ));
    }
    if snap.runtime.tr_fail_streak != tray.tr_fail_streak
        || snap.runtime.translate_broken != tray.translate_broken
    {
        diffs.push("runtime.translate_broken mismatch".into());
    }
    if snap.runtime.offline != tray.offline {
        diffs.push("runtime.offline mismatch".into());
    }

    // 4. 发言与播报运行态
    if snap.speak.muted != tray.speak.muted
        || snap.speak.output_locked != tray.output_locked
        || snap.speak.stopped != tray.stopped
        || snap.speak.on_air != tray.on_air
        || snap.speak.can_replay != tray.can_replay
    {
        diffs.push("speak domain mismatch".into());
    }

    // 5. 字幕与浮窗控制域
    if snap.subtitle_ctl.overlay_visible != tray.toggles.overlay_visible {
        diffs.push("subtitle_ctl.overlay_visible mismatch".into());
    }
    let expected_sharing = matches!(tray.health, ListenHealth::SharingHidden);
    if snap.subtitle_ctl.sharing_hidden != expected_sharing {
        diffs.push("subtitle_ctl.sharing_hidden mismatch".into());
    }

    // 6. 记录与纪要域
    let minutes_on = cfg
        .get_bool(ptt_core::cfg_keys::LLM_TASKS_MINUTES_ENABLED)
        .unwrap_or(false);
    if snap.recording.meeting_active != tray.meeting_active
        || snap.recording.record_on != tray.record_on
        || snap.recording.minutes_enabled != minutes_on
        || snap.recording.rehearsal != tray.toggles.rehearsal
    {
        diffs.push("recording domain mismatch".into());
    }

    // 7. 系统级生命周期域
    if snap.lifecycle.hotkeys != tray.hotkeys || snap.lifecycle.quit_ask != tray.quit_ask {
        diffs.push("lifecycle domain mismatch".into());
    }

    // 8. 派生汇总（对照 shared-derived.ts）
    let listen_intent = cfg
        .get_bool(ptt_core::cfg_keys::LISTEN_ENABLED)
        .unwrap_or(false);
    let listen_voice = cfg
        .get_bool(ptt_core::cfg_keys::LISTEN_VOICE)
        .unwrap_or(false);
    let expected_sub_on = listen_intent || listen_voice || minutes_on;
    if snap.derived.subtitle_on != expected_sub_on {
        diffs.push("derived.subtitle_on mismatch".into());
    }
    let restricted = !tray_capture_ok || tray_mic_denied;
    let translate_down = tray
        .degraded
        .as_ref()
        .is_some_and(|d| d.reason == "translate_down");
    let setup_incomplete = tray.ai_unconfigured;
    let expected_level = if expected_sharing {
        "sharing"
    } else if restricted {
        "restricted"
    } else if tray_perm_unknown {
        "permission_unknown"
    } else if translate_down {
        "translate_down"
    } else if setup_incomplete {
        "setup_incomplete"
    } else {
        "ready"
    };
    if snap.derived.conclusion_level != expected_level {
        diffs.push(format!(
            "derived.conclusion_level: snap={} expected={}",
            snap.derived.conclusion_level, expected_level
        ));
    }

    diffs
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::composition::Services;
    use crate::ipc::AppState;
    use serde_json::json;

    #[test]
    fn shadow_parity_matches_default_in_memory_state() {
        let state = AppState::new();
        let tray = state.tray_state();
        let snap = state.system_snapshot();
        let cfg = state.services().config.get();
        let diffs = compare_parity(&snap, &tray, &cfg);
        assert!(diffs.is_empty(), "parity diffs: {diffs:?}");
    }

    #[test]
    fn shadow_parity_matches_across_mode_and_config_mutations() {
        let state = AppState::new();
        let svc = state.services();
        svc.config
            .set_patch(&json!({
                "run": { "enabled": true },
                "listen": { "enabled": true, "voice": true },
                "speak": { "mode": "auto" },
                "llm": { "tasks": { "minutes": { "enabled": true } } },
                "link": { "listen": { "scheme": "cloud" }, "cloud": { "provider": "gemini" } }
            }))
            .unwrap();
        let tray = state.tray_state();
        let snap = state.system_snapshot();
        let cfg = svc.config.get();
        let diffs = compare_parity(&snap, &tray, &cfg);
        assert!(
            diffs.is_empty(),
            "parity diffs after config mutations: {diffs:?}"
        );
    }

    #[test]
    fn shadow_parity_matches_degraded_and_sharing_hidden_health_states() {
        let svc = Services::in_memory();
        let state = AppState::with_services(svc);
        for health in [
            ListenHealth::Ok,
            ListenHealth::Idle,
            ListenHealth::SilentFrames,
            ListenHealth::PermLost,
            ListenHealth::AsrDown,
            ListenHealth::CaptureFailed,
            ListenHealth::SharingHidden,
        ] {
            state.services().quick.set_health(health);
            let tray = state.tray_state();
            let snap = state.system_snapshot();
            let cfg = state.services().config.get();
            let diffs = compare_parity(&snap, &tray, &cfg);
            assert!(
                diffs.is_empty(),
                "parity diffs for health {health:?}: {diffs:?}"
            );
        }
    }
}
