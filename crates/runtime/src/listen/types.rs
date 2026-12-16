//! Pure data types for listen health, room-leg status, and stream snapshots (no specta/Tauri).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ListenHealth {
    #[default]
    Ok,
    Idle,
    PermLost,
    SilentFrames,
    PlaybackPaused,
    TooQuiet,
    AsrDown,
    CaptureFailed,
    SharingHidden,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RoomLegState {
    Active,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomLegSnap {
    pub state: RoomLegState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl RoomLegSnap {
    pub fn active() -> Self {
        Self {
            state: RoomLegState::Active,
            reason: None,
        }
    }

    pub fn failed(reason: &str) -> Self {
        Self {
            state: RoomLegState::Failed,
            reason: Some(reason.into()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SystemAudioPermission {
    Granted,
    Denied,
    NotDetermined,
    #[default]
    Unknown,
    NotApplicable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ListenSourceActual {
    SystemAudio,
    Microphone,
    #[default]
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PermissionSnap {
    pub system_audio: SystemAudioPermission,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StreamSnap {
    pub last_frame_at: Option<u64>,
    pub frames_1s: u32,
    pub nonzero_rms_1s: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub silent_ms: Option<u64>,
    pub silent_frames_after_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ListenStatusSnap {
    pub permission: PermissionSnap,
    pub source: ListenSourceActual,
    pub stream: StreamSnap,
}
