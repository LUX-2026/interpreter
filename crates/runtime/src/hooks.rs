//! Optional runtime-to-app hooks (e.g. e2e telemetry) so `ptt-runtime` stays decoupled from `ptt-app`.

use std::sync::OnceLock;

static TTS_ENGINE_HOOK: OnceLock<fn(&str, &str)> = OnceLock::new();
static LISTEN_READY_HOOK: OnceLock<fn(bool, bool)> = OnceLock::new();

pub fn set_tts_engine_hook(f: fn(&str, &str)) {
    let _ = TTS_ENGINE_HOOK.set(f);
}

pub fn note_tts_engine(lang: &str, engine: &str) {
    if let Some(f) = TTS_ENGINE_HOOK.get() {
        f(lang, engine);
    }
}

pub fn set_listen_ready_hook(f: fn(bool, bool)) {
    let _ = LISTEN_READY_HOOK.set(f);
}

pub fn notify_listen_ready(asr_ready: bool, draft_ready: bool) {
    if let Some(f) = LISTEN_READY_HOOK.get() {
        f(asr_ready, draft_ready);
    }
}
