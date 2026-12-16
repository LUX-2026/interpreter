//! Platform-agnostic runtime orchestration (`speak`, `replay`, and pure `listen` core).

#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

pub mod blocking;
pub mod hooks;
pub mod listen;
pub mod meeting_ux;
pub mod pipeline;
pub mod replay;
pub mod speak;

/// Shared SQLite/in-memory store handle used by runtime actors.
pub type SharedStore = std::sync::Mutex<Box<dyn ptt_store::Store + Send>>;
