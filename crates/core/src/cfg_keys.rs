//! Typed configuration key constants synced from `spec/config.schema.json`.
//!
//! Do not invent ad-hoc dotted key strings in business modules; use these constants
//! or dynamic builders so `scripts/check-config-truth.sh` can verify parity.

// ─── schema_version ───
pub const SCHEMA_VERSION: &str = "schema_version";

// ─── preset ───
pub const PRESET: &str = "preset";

// ─── run ───
pub const RUN_ENABLED: &str = "run.enabled";

// ─── record ───
pub const RECORD_IDLE_STOP_MIN: &str = "record.idle_stop_min";

// ─── listen ───
pub const LISTEN_ENABLED: &str = "listen.enabled";
pub const LISTEN_VOICE: &str = "listen.voice";
pub const LISTEN_CONTEXT_TURNS: &str = "listen.context_turns";
pub const LISTEN_DRAFT_ASR: &str = "listen.draft_asr";
pub const LISTEN_STABLE_PREFIX_ENABLED: &str = "listen.stable_prefix.enabled";
pub const LISTEN_STABLE_PREFIX_MIN_CHARS: &str = "listen.stable_prefix.min_chars";
pub const LISTEN_STABLE_PREFIX_AGREE_N: &str = "listen.stable_prefix.agree_n";
pub const LISTEN_VAD_THRESHOLD: &str = "listen.vad.threshold";
pub const LISTEN_VAD_MIN_SILENCE_S: &str = "listen.vad.min_silence_s";
pub const LISTEN_VAD_END_GRACE_MS: &str = "listen.vad.end_grace_ms";
pub const LISTEN_VAD_MAX_SPEECH_S: &str = "listen.vad.max_speech_s";
pub const LISTEN_VAD_SPEECH_PAD_S: &str = "listen.vad.speech_pad_s";
pub const LISTEN_VAD_RESPONSE_SPEED: &str = "listen.vad.response_speed";
pub const LISTEN_VAD_SUBTITLE_DENSITY: &str = "listen.vad.subtitle_density";
pub const LISTEN_PUNCTUATION: &str = "listen.punctuation";
pub const LISTEN_MERGE_GAP_MS: &str = "listen.merge_gap_ms";
pub const LISTEN_EARLY_SPLIT: &str = "listen.early_split";
pub const LISTEN_USE_ITN: &str = "listen.use_itn";
pub const LISTEN_VOICE_VOLUME: &str = "listen.voice_volume";

// ─── link ───
pub const LINK_LISTEN_SCHEME: &str = "link.listen.scheme";
pub const LINK_LISTEN_SOURCE: &str = "link.listen.source";
pub const LINK_LISTEN_ROOM_MIC: &str = "link.listen.room_mic";
pub const LINK_LISTEN_APPS: &str = "link.listen.apps";
pub const LINK_LISTEN_TRIM_OUTPUT_MIC_CHANNELS: &str = "link.listen.trim_output_mic_channels";
pub const LINK_LISTEN_AEC: &str = "link.listen.aec";
pub const LINK_SPEAK_SCHEME: &str = "link.speak.scheme";
pub const LINK_CLOUD_PROVIDER: &str = "link.cloud.provider";
pub const LINK_CLOUD_FALLBACK_LOCAL: &str = "link.cloud.fallback_local";
pub const LINK_CLOUD_CONSENT_GEMINI: &str = "link.cloud.consent.gemini";
pub const LINK_CLOUD_CONSENT_DOUBAO: &str = "link.cloud.consent.doubao";
pub const LINK_CLOUD_GEMINI_MODE: &str = "link.cloud.gemini.mode";
pub const LINK_CLOUD_GEMINI_MODEL: &str = "link.cloud.gemini.model";
pub const LINK_CLOUD_GEMINI_AUTH: &str = "link.cloud.gemini.auth";
pub const LINK_CLOUD_GEMINI_PROJECT: &str = "link.cloud.gemini.project";
pub const LINK_CLOUD_GEMINI_LOCATION: &str = "link.cloud.gemini.location";
pub const LINK_CLOUD_GEMINI_TARGET_LANGUAGE: &str = "link.cloud.gemini.target_language";
pub const LINK_CLOUD_GEMINI_ECHO_TARGET_LANGUAGE: &str = "link.cloud.gemini.echo_target_language";
pub const LINK_CLOUD_GEMINI_API_KEY: &str = "link.cloud.gemini.api_key";
pub const LINK_CLOUD_GEMINI_SESSION_RESUMPTION: &str = "link.cloud.gemini.session_resumption";
pub const LINK_CLOUD_GEMINI_VOICE: &str = "link.cloud.gemini.voice";
pub const LINK_CLOUD_DOUBAO_API_KEY: &str = "link.cloud.doubao.api_key";
pub const LINK_CLOUD_DOUBAO_APP_KEY: &str = "link.cloud.doubao.app_key";
pub const LINK_CLOUD_DOUBAO_ACCESS_KEY: &str = "link.cloud.doubao.access_key";
pub const LINK_CLOUD_DOUBAO_VOICE: &str = "link.cloud.doubao.voice";
pub const LINK_CLOUD_DOUBAO_MODE: &str = "link.cloud.doubao.mode";
pub const LINK_CLOUD_KEEPALIVE_MS: &str = "link.cloud.keepalive_ms";

// ─── lan_captions ───
pub const LAN_CAPTIONS_ENABLED: &str = "lan_captions.enabled";
pub const LAN_CAPTIONS_PORT: &str = "lan_captions.port";

// ─── speak ───
pub const SPEAK_TRIGGER: &str = "speak.trigger";
pub const SPEAK_CONFIRM: &str = "speak.confirm";
pub const SPEAK_CONFIRM_MEETING: &str = "speak.confirm_meeting";
pub const SPEAK_CONFIRM_TIMEOUT_S: &str = "speak.confirm_timeout_s";
pub const SPEAK_OUTPUT: &str = "speak.output";
pub const SPEAK_MAX_RECORD_S: &str = "speak.max_record_s";
pub const SPEAK_VOICE: &str = "speak.voice";
pub const SPEAK_CONTEXT_TURNS: &str = "speak.context_turns";
pub const SPEAK_SELF_MONITOR: &str = "speak.self_monitor";
pub const SPEAK_MODE: &str = "speak.mode";
pub const SPEAK_AUTO_CONFIRM_S: &str = "speak.auto_confirm_s";
pub const SPEAK_PASSTHROUGH: &str = "speak.passthrough";
pub const SPEAK_LIVE_AUTO_ACK: &str = "speak.live_auto_ack";
pub const SPEAK_CUE_SOUND: &str = "speak.cue_sound";
pub const SPEAK_TAP_TO_LOCK: &str = "speak.tap_to_lock";
pub const SPEAK_UNDO_WINDOW_MS: &str = "speak.undo_window_ms";
pub const SPEAK_AUTO_SEND_GUARD: &str = "speak.auto_send_guard";
pub const SPEAK_GUARD_NUMBER: &str = "speak.guard.number";
pub const SPEAK_GUARD_LENGTH_RATIO: &str = "speak.guard.length_ratio";
pub const SPEAK_GUARD_LOW_CONFIDENCE: &str = "speak.guard.low_confidence";
pub const SPEAK_GUARD_CROSS_TALK: &str = "speak.guard.cross_talk";
pub const SPEAK_GUARD_LANG_MISMATCH: &str = "speak.guard.lang_mismatch";
pub const SPEAK_CORRECTION_PREFIX: &str = "speak.correction_prefix";
pub const SPEAK_DISCLOSURE: &str = "speak.disclosure";
pub const SPEAK_DISCLOSURE_TEXT: &str = "speak.disclosure_text";
pub const SPEAK_PHRASES: &str = "speak.phrases";
pub const SPEAK_CHUNKED_SEND: &str = "speak.chunked_send";
pub const SPEAK_INCREMENTAL_ASR: &str = "speak.incremental_asr";
pub const SPEAK_CLOUD_ASR: &str = "speak.cloud_asr";
pub const SPEAK_BACKTRANSLATE: &str = "speak.backtranslate";

// ─── devices ───
pub const DEVICES_MIC: &str = "devices.mic";
pub const DEVICES_TTS_OUT: &str = "devices.tts_out";
pub const DEVICES_VIRTUAL_MIC: &str = "devices.virtual_mic";
pub const DEVICES_VIRTUAL_MIC_ACK: &str = "devices.virtual_mic_ack";
pub const DEVICES_AUTO_DEFAULT_INPUT: &str = "devices.auto_default_input";
pub const DEVICES_MIC_PREFER_BUILTIN: &str = "devices.mic_prefer_builtin";
pub const DEVICES_MIC_UID: &str = "devices.mic_uid";
pub const DEVICES_SYS_OUT_UID: &str = "devices.sys_out_uid";
pub const DEVICES_TTS_OUT_UID: &str = "devices.tts_out_uid";
pub const DEVICES_VIRTUAL_MIC_UID: &str = "devices.virtual_mic_uid";

// ─── hotkeys ───
pub const HOTKEYS_HOLD: &str = "hotkeys.hold";
pub const HOTKEYS_TOGGLE: &str = "hotkeys.toggle";
pub const HOTKEYS_SEND: &str = "hotkeys.send";
pub const HOTKEYS_TOGGLE_OVERLAY: &str = "hotkeys.toggle_overlay";
pub const HOTKEYS_PAUSE_LISTEN: &str = "hotkeys.pause_listen";
pub const HOTKEYS_UNLOCK_OVERLAY: &str = "hotkeys.unlock_overlay";
pub const HOTKEYS_CONFIRM_SEND: &str = "hotkeys.confirm_send";
pub const HOTKEYS_CONFIRM_DISCARD: &str = "hotkeys.confirm_discard";
pub const HOTKEYS_CONFIRM_RETRANSLATE: &str = "hotkeys.confirm_retranslate";
pub const HOTKEYS_REPLAY: &str = "hotkeys.replay";
pub const HOTKEYS_PANIC: &str = "hotkeys.panic";
pub const HOTKEYS_READ_LATEST: &str = "hotkeys.read_latest";
pub const HOTKEYS_SCENE_NEXT: &str = "hotkeys.scene_next";
pub const HOTKEYS_SPEAK_MODE: &str = "hotkeys.speak_mode";
pub const HOTKEYS_FOCUS_OVERLAY: &str = "hotkeys.focus_overlay";
pub const HOTKEYS_CANCEL: &str = "hotkeys.cancel";
pub const HOTKEYS_MUTE: &str = "hotkeys.mute";
pub const HOTKEYS_AUTO_OPEN_RUN: &str = "hotkeys.auto_open_run";

// ─── lang ───
pub const LANG_PEER: &str = "lang.peer";
pub const LANG_MINE: &str = "lang.mine";
pub const LANG_PER_SENTENCE: &str = "lang.per_sentence";
pub const LANG_UNCERTAIN: &str = "lang.uncertain";
pub const LANG_PEER_COMMON: &str = "lang.peer_common";

// ─── translate ───
pub const TRANSLATE_TIMEOUT_S: &str = "translate.timeout_s";
pub const TRANSLATE_MAX_RETRIES: &str = "translate.max_retries";
pub const TRANSLATE_UNIT_HINT: &str = "translate.unit_hint";
pub const TRANSLATE_BACKLOG_MERGE_SHORT: &str = "translate.backlog.merge_short";
pub const TRANSLATE_BACKLOG_FAST_MODEL: &str = "translate.backlog.fast_model";
pub const TRANSLATE_BACKLOG_LAG_HINT_S: &str = "translate.backlog.lag_hint_s";

// ─── voice ───
pub const VOICE_ENGINE: &str = "voice.engine";
pub const VOICE_ZH_ENGINE: &str = "voice.zh_engine";
pub const VOICE_EN_ENGINE: &str = "voice.en_engine";
pub const VOICE_VCTK_SID: &str = "voice.vctk_sid";
pub const VOICE_ZH_KOKORO_VOICE: &str = "voice.zh_kokoro_voice";
pub const VOICE_EN_KOKORO_VOICE: &str = "voice.en_kokoro_voice";
pub const VOICE_FIXED_VOICE: &str = "voice.fixed_voice";
pub const VOICE_SPEED: &str = "voice.speed";
pub const VOICE_CATCHUP_ENABLED: &str = "voice.catchup.enabled";
pub const VOICE_CATCHUP_MAX_RATE: &str = "voice.catchup.max_rate";
pub const VOICE_CATCHUP_SKIP_TO_LATEST: &str = "voice.catchup.skip_to_latest";
pub const VOICE_CATCHUP_TTS_EXPIRE_S: &str = "voice.catchup.tts_expire_s";

// ─── perf ───
pub const PERF_TIER_OVERRIDE: &str = "perf.tier_override";
pub const PERF_DIARIZATION: &str = "perf.diarization";
pub const PERF_FORCED: &str = "perf.forced";
pub const PERF_DRAFT_ASR: &str = "perf.draft_asr";
pub const PERF_IDLE_UNLOAD_MIN: &str = "perf.idle_unload_min";
pub const PERF_ASR_SHARE: &str = "perf.asr_share";
pub const PERF_THREADS: &str = "perf.threads";
pub const PERF_ADAPTIVE: &str = "perf.adaptive";
pub const PERF_SELF_RECOGNITION: &str = "perf.self_recognition";

// ─── tier_defaults ───
pub const TIER_DEFAULTS_A_ASR_SHARE: &str = "tier_defaults.A.asr_share";
pub const TIER_DEFAULTS_A_IDLE_UNLOAD_MIN: &str = "tier_defaults.A.idle_unload_min";
pub const TIER_DEFAULTS_B_ASR_SHARE: &str = "tier_defaults.B.asr_share";
pub const TIER_DEFAULTS_B_IDLE_UNLOAD_MIN: &str = "tier_defaults.B.idle_unload_min";
pub const TIER_DEFAULTS_C_ASR_SHARE: &str = "tier_defaults.C.asr_share";
pub const TIER_DEFAULTS_C_IDLE_UNLOAD_MIN: &str = "tier_defaults.C.idle_unload_min";

// ─── subtitle ───
pub const SUBTITLE_ENABLED: &str = "subtitle.enabled";
pub const SUBTITLE_MODE: &str = "subtitle.mode";
pub const SUBTITLE_SHOW: &str = "subtitle.show";
pub const SUBTITLE_RHYTHM_LISTEN: &str = "subtitle.rhythm.listen";
pub const SUBTITLE_RHYTHM_SPEAK: &str = "subtitle.rhythm.speak";
pub const SUBTITLE_OPACITY: &str = "subtitle.opacity";
pub const SUBTITLE_FONT_SIZE: &str = "subtitle.font_size";
pub const SUBTITLE_MAX_LINES: &str = "subtitle.max_lines";
pub const SUBTITLE_POS: &str = "subtitle.pos";
pub const SUBTITLE_FONT_SIZE_RAW: &str = "subtitle.font_size_raw";
pub const SUBTITLE_SPEAKER_COLORS: &str = "subtitle.speaker_colors";
pub const SUBTITLE_BAR_FONT: &str = "subtitle.bar.font";
pub const SUBTITLE_MAX_CPL: &str = "subtitle.max_cpl";
pub const SUBTITLE_FINALIZE_ANIM_MS: &str = "subtitle.finalize_anim_ms";
pub const SUBTITLE_TRANS_STREAM: &str = "subtitle.trans_stream";
pub const SUBTITLE_PAGE_LINES: &str = "subtitle.page_lines";
pub const SUBTITLE_READ_CPS_ZH: &str = "subtitle.read_cps_zh";
pub const SUBTITLE_READ_CPS_EN: &str = "subtitle.read_cps_en";
pub const SUBTITLE_MIN_HOLD_S: &str = "subtitle.min_hold_s";
pub const SUBTITLE_MAX_HOLD_S: &str = "subtitle.max_hold_s";
pub const SUBTITLE_FADE_AFTER_S: &str = "subtitle.fade_after_s";
pub const SUBTITLE_CLEAR_AFTER_S: &str = "subtitle.clear_after_s";
pub const SUBTITLE_AUTO_FADE: &str = "subtitle.auto_fade";
pub const SUBTITLE_SPEAKER_STYLE: &str = "subtitle.speaker_style";
pub const SUBTITLE_BLUR: &str = "subtitle.blur";
pub const SUBTITLE_BG_MODE: &str = "subtitle.bg_mode";
pub const SUBTITLE_SCREEN_FOLLOW: &str = "subtitle.screen_follow";
pub const SUBTITLE_REVIEW_BUFFER: &str = "subtitle.review_buffer";
pub const SUBTITLE_REVIEW_EXIT_S: &str = "subtitle.review_exit_s";
pub const SUBTITLE_AUTO_JUMP_S: &str = "subtitle.auto_jump_s";
pub const SUBTITLE_SHOW_RAW_LINES: &str = "subtitle.show_raw_lines";
pub const SUBTITLE_COLLAPSED: &str = "subtitle.collapsed";
pub const SUBTITLE_SIZE_W: &str = "subtitle.size.w";
pub const SUBTITLE_SIZE_H: &str = "subtitle.size.h";
pub const SUBTITLE_SCREEN_SIZES: &str = "subtitle.screen_sizes";
pub const SUBTITLE_HIDE_WHEN_SHARING: &str = "subtitle.hide_when_sharing";

// ─── meeting_detect ───
pub const MEETING_DETECT_ENABLED: &str = "meeting_detect.enabled";
pub const MEETING_DETECT_MODE: &str = "meeting_detect.mode";

// ─── hotwords ───
pub const HOTWORDS_PEER: &str = "hotwords.peer";
pub const HOTWORDS_MINE: &str = "hotwords.mine";
pub const HOTWORDS_ENABLED: &str = "hotwords.enabled";
pub const HOTWORDS_PINYIN: &str = "hotwords.pinyin";

// ─── downloads ───
pub const DOWNLOADS_TIMEOUT_S: &str = "downloads.timeout_s";

// ─── privacy ───
pub const PRIVACY_SAVE_HISTORY: &str = "privacy.save_history";
pub const PRIVACY_RETENTION_DAYS: &str = "privacy.retention_days";
pub const PRIVACY_LOG_OUTBOUND: &str = "privacy.log_outbound";
pub const PRIVACY_AUDIO_CACHE_MB: &str = "privacy.audio_cache_mb";
pub const PRIVACY_AUDIO_RETENTION_HOURS: &str = "privacy.audio_retention_hours";
pub const PRIVACY_LOG_MAX_MB: &str = "privacy.log_max_mb";
pub const PRIVACY_LOG_KEEP_DAYS: &str = "privacy.log_keep_days";
pub const PRIVACY_NO_SAVE_SESSION: &str = "privacy.no_save_session";

// ─── onboarding ───
pub const ONBOARDING_GUIDED: &str = "onboarding.guided";
pub const ONBOARDING_PENDING: &str = "onboarding.pending";
pub const ONBOARDING_STEP: &str = "onboarding.step";
pub const ONBOARDING_DONE: &str = "onboarding.done";
pub const ONBOARDING_AI_CHOICE: &str = "onboarding.ai_choice";
pub const ONBOARDING_DONE_STEPS: &str = "onboarding.done_steps";
pub const ONBOARDING_LATER_STEPS: &str = "onboarding.later_steps";
pub const ONBOARDING_TASK: &str = "onboarding.task";

// ─── device ───
pub const DEVICE_DETECTED_TIER: &str = "device.detected_tier";
pub const DEVICE_TIER_RULES: &str = "device.tier_rules";

// ─── audio ───
pub const AUDIO_OUT_SAMPLE_RATE: &str = "audio.out_sample_rate";
pub const AUDIO_OUT_CHANNELS: &str = "audio.out_channels";
pub const AUDIO_TARGET_DBFS: &str = "audio.target_dbfs";
pub const AUDIO_PEAK_LIMIT_DBFS: &str = "audio.peak_limit_dbfs";
pub const AUDIO_JITTER_BUFFER_MS: &str = "audio.jitter_buffer_ms";
pub const AUDIO_COOLDOWN_MS: &str = "audio.cooldown_ms";
pub const AUDIO_LEAD_IN_MS: &str = "audio.lead_in_ms";
pub const AUDIO_GATE_FLOOR_DBFS: &str = "audio.gate_floor_dbfs";
pub const AUDIO_REPLAY_CACHE_N: &str = "audio.replay_cache_n";
pub const AUDIO_NORMALIZE_NUMBERS: &str = "audio.normalize_numbers";

// ─── pipeline ───
pub const PIPELINE_ASR_QUEUE_MAX: &str = "pipeline.asr_queue_max";
pub const PIPELINE_TRANSLATE_CONCURRENCY: &str = "pipeline.translate_concurrency";
pub const PIPELINE_TRANSLATE_QUEUE_MAX: &str = "pipeline.translate_queue_max";
pub const PIPELINE_TTS_QUEUE_MAX: &str = "pipeline.tts_queue_max";

// ─── general ───
pub const GENERAL_AUTOSTART: &str = "general.autostart";

// ─── llm ───
pub const LLM_BACKENDS: &str = "llm.backends";
pub const LLM_LOCAL_PRIMARY: &str = "llm.local.primary";
pub const LLM_LOCAL_SYSTEM_MT_FALLBACK: &str = "llm.local.system_mt_fallback";
pub const LLM_TASKS_TRANSLATE_MODE: &str = "llm.tasks.translate.mode";
pub const LLM_TASKS_TRANSLATE_PRIMARY: &str = "llm.tasks.translate.primary";
pub const LLM_TASKS_TRANSLATE_FALLBACK: &str = "llm.tasks.translate.fallback";
pub const LLM_TASKS_TRANSLATE_TIMEOUT_S: &str = "llm.tasks.translate.timeout_s";
pub const LLM_TASKS_TRANSLATE_CTX_TURNS: &str = "llm.tasks.translate.ctx_turns";
pub const LLM_TASKS_TRANSLATE_CTX_MAX_CHARS: &str = "llm.tasks.translate.ctx_max_chars";
pub const LLM_TASKS_TRANSLATE_USE_BACKGROUND: &str = "llm.tasks.translate.use_background";
pub const LLM_TASKS_MINUTES_MODE: &str = "llm.tasks.minutes.mode";
pub const LLM_TASKS_MINUTES_PRIMARY: &str = "llm.tasks.minutes.primary";
pub const LLM_TASKS_MINUTES_FALLBACK: &str = "llm.tasks.minutes.fallback";
pub const LLM_TASKS_MINUTES_FOLLOW: &str = "llm.tasks.minutes.follow";
pub const LLM_TASKS_MINUTES_TIMEOUT_S: &str = "llm.tasks.minutes.timeout_s";
pub const LLM_TASKS_MINUTES_ENABLED: &str = "llm.tasks.minutes.enabled";
pub const LLM_TASKS_MINUTES_INTERVAL_MIN: &str = "llm.tasks.minutes.interval_min";
pub const LLM_TASKS_MINUTES_LANG: &str = "llm.tasks.minutes.lang";
pub const LLM_BUDGET_DAILY_CAP: &str = "llm.budget.daily_cap";
pub const LLM_BUDGET_MONTHLY_CAP: &str = "llm.budget.monthly_cap";
pub const LLM_BUDGET_ON_CAP: &str = "llm.budget.on_cap";
pub const LLM_BUDGET_WARN_RATIO: &str = "llm.budget.warn_ratio";
pub const LLM_NEVER_CLOUD_FALLBACK: &str = "llm.never_cloud_fallback";
pub const LLM_FALLBACK_SYSTEM_MT: &str = "llm.fallback.system_mt";

// ─── minutes ───
pub const MINUTES_MIN_NEW_CHARS: &str = "minutes.min_new_chars";
pub const MINUTES_EARLY_SILENCE_S: &str = "minutes.early_silence_s";
pub const MINUTES_EARLY_MIN_CHARS: &str = "minutes.early_min_chars";
pub const MINUTES_SESSION_TOKEN_CAP: &str = "minutes.session_token_cap";
pub const MINUTES_LANG_MISMATCH_N: &str = "minutes.lang_mismatch_n";
pub const MINUTES_FREEZE_AFTER: &str = "minutes.freeze_after";
pub const MINUTES_SIM_THRESHOLD: &str = "minutes.sim_threshold";

// ─── background ───
pub const BACKGROUND_VERSIONS_KEEP: &str = "background.versions_keep";
pub const BACKGROUND_FIXED: &str = "background.fixed";
pub const BACKGROUND_FIXED_MAX_CHARS: &str = "background.fixed_max_chars";
pub const BACKGROUND_AUTO_MAX_CHARS: &str = "background.auto_max_chars";

// ─── power ───
pub const POWER_PREVENT_IDLE_SLEEP: &str = "power.prevent_idle_sleep";

// ─── duplex ───
pub const DUPLEX_YIELD_AFTER_MS: &str = "duplex.yield_after_ms";
pub const DUPLEX_ON_INTERRUPT: &str = "duplex.on_interrupt";

// ─── scenes ───
pub const SCENES: &str = "scenes";

// ─── last_scene ───
pub const LAST_SCENE: &str = "last_scene";

// ─── scene_on_start ───
pub const SCENE_ON_START: &str = "scene_on_start";

// ─── models ───
pub const MODELS_PLAN: &str = "models.plan";
pub const MODELS_SLOTS_VAD: &str = "models.slots.vad";
pub const MODELS_SLOTS_ASR: &str = "models.slots.asr";
pub const MODELS_SLOTS_ASR_STREAM: &str = "models.slots.asr_stream";
pub const MODELS_SLOTS_PUNCT: &str = "models.slots.punct";
pub const MODELS_SLOTS_SPEAKER: &str = "models.slots.speaker";
pub const MODELS_SLOTS_TTS_ZH: &str = "models.slots.tts_zh";
pub const MODELS_SLOTS_TTS_EN: &str = "models.slots.tts_en";
pub const MODELS_PREFERENCES_VAD: &str = "models.preferences.vad";
pub const MODELS_PREFERENCES_ASR: &str = "models.preferences.asr";
pub const MODELS_PREFERENCES_ASR_STREAM: &str = "models.preferences.asr_stream";
pub const MODELS_PREFERENCES_PUNCT: &str = "models.preferences.punct";
pub const MODELS_PREFERENCES_SPEAKER: &str = "models.preferences.speaker";
pub const MODELS_PREFERENCES_TTS_ZH: &str = "models.preferences.tts_zh";
pub const MODELS_PREFERENCES_TTS_EN: &str = "models.preferences.tts_en";

// ─── ui ───
pub const UI_REHEARSAL_DONE: &str = "ui.rehearsal_done";
pub const UI_PACK_NOTICE: &str = "ui.pack_notice";
pub const UI_SUBTITLE_HINT_SHOWN: &str = "ui.subtitle_hint_shown";
pub const UI_AUTO_CAPTION_HINT_SEEN: &str = "ui.auto_caption_hint_seen";
pub const UI_ANNOUNCE_SUBTITLES: &str = "ui.announce_subtitles";
pub const UI_WINDOW_FRAME_MAIN: &str = "ui.window_frame.main";
pub const UI_WINDOW_FRAME_SETTINGS: &str = "ui.window_frame.settings";

// ─── Object / Section Keys ───
pub const SECTION_SPEAK: &str = "speak";
pub const SECTION_AUDIO: &str = "audio";
pub const SECTION_BACKGROUND: &str = "background";
pub const SECTION_LANG: &str = "lang";
pub const SECTION_LISTEN_VAD: &str = "listen.vad";
pub const SECTION_DEVICES: &str = "devices";
pub const SECTION_LLM_TASKS_TRANSLATE: &str = "llm.tasks.translate";
pub const SECTION_LLM_BACKENDS: &str = "llm.backends";
pub const SECTION_LLM_LOCAL: &str = "llm.local";
pub const SECTION_LLM_FALLBACK: &str = "llm.fallback";
pub const SECTION_LLM: &str = "llm";
pub const SECTION_HOTWORDS_MINE: &str = "hotwords.mine";
pub const SECTION_MODELS: &str = "models";
pub const SECTION_MODELS_SLOTS: &str = "models.slots";
pub const SECTION_MODELS_PREFERENCES: &str = "models.preferences";
pub const SECTION_TIER_DEFAULTS: &str = "tier_defaults";
pub const SECTION_SCENES: &str = "scenes";
pub const SECTION_UI: &str = "ui";

// ─── Dynamic Key Builders ───
/// Build `link.cloud.consent.<provider>` key.
pub fn link_cloud_consent(provider: &str) -> String {
    format!("link.cloud.consent.{provider}")
}

/// Return `onboarding.pending` key.
pub const fn onboarding_pending() -> &'static str {
    ONBOARDING_PENDING
}

/// Build `link.<dir>.scheme` key (`listen` or `speak`).
pub fn link_scheme(direction: &str) -> String {
    format!("link.{direction}.scheme")
}

/// Build `hotkeys.<name>` key.
pub fn hotkey(name: &str) -> String {
    format!("hotkeys.{name}")
}

/// Build `tier_defaults.<tier>` section key (`A`, `B`, `C`).
pub fn tier_defaults_section(tier: &str) -> String {
    format!("tier_defaults.{tier}")
}

/// Build `tier_defaults.<tier>.<field>` key.
pub fn tier_default(tier: &str, field: &str) -> String {
    format!("tier_defaults.{tier}.{field}")
}

/// Build `models.slots.<slot>` key.
pub fn models_slot(slot: &str) -> String {
    format!("models.slots.{slot}")
}

/// Build `models.preferences.<slot>` key.
pub fn models_preference(slot: &str) -> String {
    format!("models.preferences.{slot}")
}

/// Build `llm.tasks.<task>.<field>` key.
pub fn llm_task(task: &str, field: &str) -> String {
    format!("llm.tasks.{task}.{field}")
}
