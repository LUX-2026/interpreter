#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

#[allow(dead_code)]
mod common;

#[path = "pipeline/e2e_metrics_parity.rs"]
mod e2e_metrics_parity;
#[path = "pipeline/e2e_offline_replay.rs"]
mod e2e_offline_replay;
#[path = "pipeline/e2e_replay.rs"]
mod e2e_replay;
#[path = "pipeline/e2e_speak.rs"]
mod e2e_speak;
