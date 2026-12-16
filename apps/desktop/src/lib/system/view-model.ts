import type { SystemSnapshotDto } from '$lib/bindings';
import { t, tf } from '$lib/i18n';
import { conclusionText, type ConclusionLevel } from '$lib/stores/conclusion-core';
import type {
  BackendTray,
  ListenConsumer,
  SharedDerivedState,
} from '$lib/stores/shared-derived';

export interface SystemViewModel {
  seq: number;
  appliedConfigSeq: number;
  shared: SharedDerivedState;
  subtitleCtl: {
    enabled: boolean;
    collapsed: boolean;
    mode: string;
    show: string;
    overlayVisible: boolean;
    sharingHidden: boolean;
    activeSessionId: number | null;
    listenActive: boolean;
    blockedReason: string | null;
  };
  channels: {
    listenScheme: string;
    speakScheme: string;
    cloudProvider: string;
    cloudMode: string | null;
    diarization: boolean;
    glossary: boolean;
    background: boolean;
  };
  runtime: {
    phase: string;
    listenHealth: string;
    captureOk: boolean;
    permissionMissing: boolean;
    permissionUnknown: boolean;
    micFallback: boolean;
    offline: boolean;
    translateBroken: boolean;
    trFailStreak: number;
  };
  speak: {
    phase: string;
    muted: boolean;
    micFailed: boolean;
    outputLocked: boolean;
    stopped: boolean;
    onAir: boolean;
    canReplay: boolean;
    listenTtsPaused: boolean;
  };
  lifecycle: {
    readOnly: SystemSnapshotDto['lifecycle']['read_only'];
    recovery: SystemSnapshotDto['lifecycle']['recovery'];
    notifyDenied: boolean;
    hotkeys: Record<string, string>;
  };
  permissionDenied: boolean;
  micDenied: boolean;
}

const REASON_KEY: Record<ListenConsumer, 'listen.reason.subtitle' | 'listen.reason.listen_voice' | 'listen.reason.record' | 'listen.reason.minutes'> = {
  subtitle: 'listen.reason.subtitle',
  listen_voice: 'listen.reason.listen_voice',
  record: 'listen.reason.record',
  minutes: 'listen.reason.minutes',
};

function formatListenText(snap: SystemSnapshotDto): string {
  if (!snap.mode.run_enabled) {
    return t('listen.text.stopped');
  }
  const reasons = snap.derived.listen_reasons as ListenConsumer[];
  if (reasons.length === 0) {
    return t('listen.text.off');
  }
  const labels = reasons.map((r) => t(REASON_KEY[r])).join('、');
  const key =
    snap.runtime.mic_fallback || snap.runtime.listen_source_actual === 'microphone'
      ? 'listen.text.on_mic'
      : 'listen.text.on';
  return tf(key, { reasons: labels });
}

function speakModeOf(raw: string): 'off' | 'hold' | 'auto' {
  return raw === 'off' || raw === 'auto' ? raw : 'hold';
}

export function deriveViewModel(snap: SystemSnapshotDto): SystemViewModel {
  const level = snap.derived.conclusion_level as ConclusionLevel;
  const shared: SharedDerivedState = {
    runEnabled: snap.mode.run_enabled,
    listen: {
      active: snap.derived.listen_active,
      reasons: snap.derived.listen_reasons as ListenConsumer[],
      text: formatListenText(snap),
    },
    conclusion: {
      level,
      text: conclusionText(level),
      fixable: snap.derived.conclusion_fixable,
      priority: snap.derived.conclusion_priority,
      extraCount: snap.derived.conclusion_extra_count,
    },
    onAir: snap.mode.run_enabled && snap.mode.speak_mode === 'auto',
    speakMode: speakModeOf(snap.mode.speak_mode),
    listenVoiceOn: snap.mode.listen_voice,
    vmicMissing: snap.derived.vmic_missing,
    roomLegFailed: snap.derived.room_leg_failed,
    subtitleOn: snap.derived.subtitle_on,
    minutesOn: snap.recording.minutes_enabled,
    recording: snap.recording.record_on,
    restrictionCount: snap.derived.restriction_count,
  };

  return {
    seq: snap.seq,
    appliedConfigSeq: snap.applied_config_seq,
    shared,
    subtitleCtl: {
      enabled: snap.subtitle_ctl.enabled,
      collapsed: snap.subtitle_ctl.collapsed,
      mode: snap.subtitle_ctl.mode,
      show: snap.subtitle_ctl.show,
      overlayVisible: snap.subtitle_ctl.overlay_visible,
      sharingHidden: snap.subtitle_ctl.sharing_hidden,
      activeSessionId: snap.subtitle_ctl.active_session_id ?? null,
      listenActive: snap.subtitle_ctl.listen_active,
      blockedReason: snap.subtitle_ctl.blocked_reason ?? null,
    },
    channels: {
      listenScheme: snap.mode.channels.listen_scheme,
      speakScheme: snap.mode.channels.speak_scheme,
      cloudProvider: snap.mode.channels.cloud_provider,
      cloudMode: snap.mode.channels.cloud_mode ?? null,
      diarization: snap.mode.channels.capabilities.diarization,
      glossary: snap.mode.channels.capabilities.glossary,
      background: snap.mode.channels.capabilities.background,
    },
    runtime: {
      phase: snap.runtime.phase,
      listenHealth: snap.runtime.listen_health,
      captureOk: snap.runtime.capture_ok,
      permissionMissing: snap.runtime.permission_missing,
      permissionUnknown: snap.runtime.permission_unknown,
      micFallback: snap.runtime.mic_fallback,
      offline: snap.runtime.offline,
      translateBroken: snap.runtime.translate_broken,
      trFailStreak: snap.runtime.tr_fail_streak,
    },
    speak: {
      phase: snap.speak.phase,
      muted: snap.speak.muted,
      micFailed: snap.speak.mic_failed,
      outputLocked: snap.speak.output_locked,
      stopped: snap.speak.stopped,
      onAir: snap.speak.on_air,
      canReplay: snap.speak.can_replay,
      listenTtsPaused: snap.speak.listen_tts_paused,
    },
    lifecycle: {
      readOnly: snap.lifecycle.read_only ?? null,
      recovery: snap.lifecycle.recovery ?? null,
      notifyDenied: snap.lifecycle.notify_denied,
      hotkeys: snap.lifecycle.hotkeys,
    },
    permissionDenied: snap.derived.permission_denied,
    micDenied: snap.derived.mic_denied,
  };
}

export const EMPTY_VIEW_MODEL: SystemViewModel = {
  seq: 0,
  appliedConfigSeq: 0,
  shared: {
    runEnabled: false,
    listen: { active: false, reasons: [], text: '' },
    conclusion: {
      level: 'ready',
      text: '',
      fixable: false,
      priority: 0,
      extraCount: 0,
    },
    onAir: false,
    speakMode: 'off',
    listenVoiceOn: false,
    vmicMissing: false,
    roomLegFailed: false,
    subtitleOn: false,
    minutesOn: false,
    recording: false,
    restrictionCount: 0,
  },
  subtitleCtl: {
    enabled: true,
    collapsed: false,
    mode: 'bilingual',
    show: 'both',
    overlayVisible: false,
    sharingHidden: false,
    activeSessionId: null,
    listenActive: false,
    blockedReason: null,
  },
  channels: {
    listenScheme: 'local',
    speakScheme: 'local',
    cloudProvider: 'gemini',
    cloudMode: null,
    diarization: true,
    glossary: true,
    background: true,
  },
  runtime: {
    phase: 'idle',
    listenHealth: 'ok',
    captureOk: true,
    permissionMissing: false,
    permissionUnknown: false,
    micFallback: false,
    offline: false,
    translateBroken: false,
    trFailStreak: 0,
  },
  speak: {
    phase: 'idle',
    muted: false,
    micFailed: false,
    outputLocked: false,
    stopped: false,
    onAir: false,
    canReplay: false,
    listenTtsPaused: false,
  },
  lifecycle: {
    readOnly: null,
    recovery: null,
    notifyDenied: false,
    hotkeys: {},
  },
  permissionDenied: false,
  micDenied: false,
};

export function toBackendTrayCompat(snap: SystemSnapshotDto): BackendTray {
  return {
    run_enabled: snap.mode.run_enabled,
    health: snap.runtime.listen_health as BackendTray['health'],
    ai_unconfigured: snap.readiness.ai_unconfigured,
    degraded: snap.runtime.degraded ?? null,
    record_on: snap.recording.record_on,
    speak_mode: snap.mode.speak_mode,
    pill: {
      micPerm:
        snap.readiness.mic_perm === 'granted' || snap.readiness.mic_perm === 'denied'
          ? snap.readiness.mic_perm
          : 'unknown',
    },
    banner: snap.readiness.banner ? { kind: snap.readiness.banner.kind } : null,
    room_leg: snap.runtime.room_leg ?? null,
    permission: { system_audio: snap.readiness.system_audio_perm },
    source: snap.runtime.listen_source_actual ?? null,
    stream: snap.runtime.stream ?? null,
  };
}
