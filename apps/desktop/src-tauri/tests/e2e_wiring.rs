#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

#[allow(dead_code)]
mod common;

#[path = "wiring/e2e_wiring_asr_share.rs"]
mod e2e_wiring_asr_share;
#[path = "wiring/e2e_wiring_auto_default_input.rs"]
mod e2e_wiring_auto_default_input;
#[path = "wiring/e2e_wiring_backend_leftovers.rs"]
mod e2e_wiring_backend_leftovers;
#[path = "wiring/e2e_wiring_backfill_persist.rs"]
mod e2e_wiring_backfill_persist;
#[path = "wiring/e2e_wiring_bench.rs"]
mod e2e_wiring_bench;
#[path = "wiring/e2e_wiring_catchup.rs"]
mod e2e_wiring_catchup;
#[path = "wiring/e2e_wiring_confirm_v2.rs"]
mod e2e_wiring_confirm_v2;
#[path = "wiring/e2e_wiring_degrade.rs"]
mod e2e_wiring_degrade;
#[path = "wiring/e2e_wiring_diag.rs"]
mod e2e_wiring_diag;
#[path = "wiring/e2e_wiring_draft.rs"]
mod e2e_wiring_draft;
#[path = "wiring/e2e_wiring_fault_pause.rs"]
mod e2e_wiring_fault_pause;
#[path = "wiring/e2e_wiring_flow_audit.rs"]
mod e2e_wiring_flow_audit;
#[path = "wiring/e2e_wiring_history_edit.rs"]
mod e2e_wiring_history_edit;
#[path = "wiring/e2e_wiring_history_search.rs"]
mod e2e_wiring_history_search;
#[path = "wiring/e2e_wiring_lan_captions.rs"]
mod e2e_wiring_lan_captions;
#[path = "wiring/e2e_wiring_lang_incremental.rs"]
mod e2e_wiring_lang_incremental;
#[path = "wiring/e2e_wiring_latency.rs"]
mod e2e_wiring_latency;
#[path = "wiring/e2e_wiring_levels.rs"]
mod e2e_wiring_levels;
#[path = "wiring/e2e_wiring_listen.rs"]
mod e2e_wiring_listen;
#[path = "wiring/e2e_wiring_live.rs"]
mod e2e_wiring_live;
#[path = "wiring/e2e_wiring_m3a.rs"]
mod e2e_wiring_m3a;
#[path = "wiring/e2e_wiring_mic_routes.rs"]
mod e2e_wiring_mic_routes;
#[cfg(target_os = "macos")]
#[path = "wiring/e2e_wiring_minutes_copy.rs"]
mod e2e_wiring_minutes_copy;
#[path = "wiring/e2e_wiring_minutes_topic.rs"]
mod e2e_wiring_minutes_topic;
#[path = "wiring/e2e_wiring_minutes_topics.rs"]
mod e2e_wiring_minutes_topics;
#[path = "wiring/e2e_wiring_models.rs"]
mod e2e_wiring_models;
#[path = "wiring/e2e_wiring_modes.rs"]
mod e2e_wiring_modes;
#[path = "wiring/e2e_wiring_overlay.rs"]
mod e2e_wiring_overlay;
#[path = "wiring/e2e_wiring_passthrough.rs"]
mod e2e_wiring_passthrough;
#[path = "wiring/e2e_wiring_per_app.rs"]
mod e2e_wiring_per_app;
#[path = "wiring/e2e_wiring_preflight.rs"]
mod e2e_wiring_preflight;
#[path = "wiring/e2e_wiring_read_only.rs"]
mod e2e_wiring_read_only;
#[path = "wiring/e2e_wiring_record.rs"]
mod e2e_wiring_record;
#[path = "wiring/e2e_wiring_room_mic.rs"]
mod e2e_wiring_room_mic;
#[path = "wiring/e2e_wiring_runtime.rs"]
mod e2e_wiring_runtime;
#[path = "wiring/e2e_wiring_selftest.rs"]
mod e2e_wiring_selftest;
#[path = "wiring/e2e_wiring_selftest_fix.rs"]
mod e2e_wiring_selftest_fix;
#[path = "wiring/e2e_wiring_selftest_probes.rs"]
mod e2e_wiring_selftest_probes;
#[path = "wiring/e2e_wiring_settings.rs"]
mod e2e_wiring_settings;
#[path = "wiring/e2e_wiring_speak.rs"]
mod e2e_wiring_speak;
#[path = "wiring/e2e_wiring_speaker_labels.rs"]
mod e2e_wiring_speaker_labels;
#[path = "wiring/e2e_wiring_stop.rs"]
mod e2e_wiring_stop;
#[path = "wiring/e2e_wiring_threads.rs"]
mod e2e_wiring_threads;
#[path = "wiring/e2e_wiring_vmic_stats.rs"]
mod e2e_wiring_vmic_stats;
