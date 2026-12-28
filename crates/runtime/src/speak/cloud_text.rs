//! 云端文字方案（`link.speak.scheme == "text"`）的云端听音前处理与健康状态机。
//!
//! - `trim_silence_16k`：裁剪首尾纯静音并保留少量安全余量，减少上行 WAV 体积；
//! - `live_speech_worthy`：Live（一直说）门控，过滤短促噪音/咳嗽片段，防止无意义碎片烧额度；
//! - `CloudAudioHealth`：配置指纹隔离的粘性不支持缓存 + 30s 半开熔断器。

use ptt_translate::cloud_speech::CloudSpeechError;

const RATE: usize = 16_000;
const FRAME_SAMPLES: usize = 320; // 20ms @ 16kHz
const TRIM_RMS_THRESH: f32 = 0.004;
const TRIM_PEAK_THRESH: f32 = 0.012;
const LIVE_MIN_SAMPLES: usize = RATE * 32 / 100; // 320ms
const LIVE_FRAME_RMS_THRESH: f32 = 0.006;
const LIVE_MIN_ACTIVE_FRAMES: usize = 10; // >= 200ms 有效人声能量（防短键鼠敲击 + VAD 尾音超时误过）

/// 按前后静音能量裁剪 16kHz PCM，仅保留有效语音段及其前后 `pad_ms` 缓冲。
/// 若整段能量都很弱或偏短，原样返回交由上层空语音检查处理。
pub fn trim_silence_16k(pcm: &[f32], pad_ms: u32) -> &[f32] {
    if pcm.len() < FRAME_SAMPLES * 2 {
        return pcm;
    }
    let mut first_active: Option<usize> = None;
    let mut last_active: usize = 0;

    for (idx, chunk) in pcm.chunks(FRAME_SAMPLES).enumerate() {
        let mut sq = 0.0_f64;
        let mut peak = 0.0_f32;
        for &s in chunk {
            let a = s.abs();
            peak = peak.max(a);
            sq += f64::from(s) * f64::from(s);
        }
        let rms = (sq / chunk.len() as f64).sqrt() as f32;
        if rms >= TRIM_RMS_THRESH || peak >= TRIM_PEAK_THRESH {
            if first_active.is_none() {
                first_active = Some(idx * FRAME_SAMPLES);
            }
            last_active = ((idx + 1) * FRAME_SAMPLES).min(pcm.len());
        }
    }

    let Some(first) = first_active else {
        return pcm;
    };
    let pad = (RATE * (pad_ms as usize)) / 1000;
    let start = first.saturating_sub(pad);
    let end = (last_active + pad).min(pcm.len());
    &pcm[start..end]
}

/// Live（一直说）防碎句门控：过滤 < 320ms 或实际有声帧不足 200ms 的短噪音/键鼠敲击。
pub fn live_speech_worthy(pcm: &[f32]) -> bool {
    if pcm.len() < LIVE_MIN_SAMPLES {
        return false;
    }
    let mut active_frames = 0usize;
    for chunk in pcm.chunks(FRAME_SAMPLES) {
        let mut sq = 0.0_f64;
        for &s in chunk {
            let f = f64::from(s);
            sq += f * f;
        }
        let rms = (sq / chunk.len() as f64).sqrt() as f32;
        if rms >= LIVE_FRAME_RMS_THRESH {
            active_frames += 1;
            if active_frames >= LIVE_MIN_ACTIVE_FRAMES {
                return true;
            }
        }
    }
    false
}

/// 强语音判定：持续 ≥0.45s 且有效能量明显（用于决定“空转写是否应立即降级本地重听”）。
pub fn has_strong_speech(pcm: &[f32]) -> bool {
    if pcm.len() < RATE * 45 / 100 {
        return false;
    }
    let sq: f64 = pcm.iter().map(|&s| f64::from(s) * f64::from(s)).sum();
    let rms = (sq / pcm.len() as f64).sqrt() as f32;
    rms >= 0.015
}

/// 云端听音退回本机时发往 UI 的一次性非阻塞轻提示（同配置指纹周期每类只弹一次）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloudFallbackToast {
    /// 服务商/接口/模型不支持音频输入，已切回本机识别。
    Unsupported,
    /// 云端听音鉴权失败、无权限或额度不足，已切回本机识别。
    AuthOrQuota,
    /// 云端听音连续超时或网络异常已暂停 30 秒，暂用本机识别。
    Tripped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HealthState {
    Healthy,
    /// 当前服务商/中转不支持云端听音（404/405/model unsupported）：本配置周期粘性回退本地。
    Unsupported,
    /// 鉴权或额度问题：本配置周期停止发往云端音频。
    AuthOrQuota,
    /// 连续瞬时故障熔断 30 秒，之后允许单次半开探测。
    Tripped {
        consecutive: u32,
        until_ms: u64,
    },
}

/// 云端听音运行时健康追踪器（仅内存态，配置指纹变更时自动复位）。
#[derive(Debug, Clone)]
pub struct CloudAudioHealth {
    config_fp: u64,
    state: HealthState,
    toast_unsupported_sent: bool,
    toast_auth_sent: bool,
    toast_tripped_sent: bool,
}

impl Default for CloudAudioHealth {
    fn default() -> Self {
        Self {
            config_fp: u64::MAX,
            state: HealthState::Healthy,
            toast_unsupported_sent: false,
            toast_auth_sent: false,
            toast_tripped_sent: false,
        }
    }
}

impl CloudAudioHealth {
    pub fn sync_config(&mut self, fp: u64) {
        if fp != self.config_fp {
            self.config_fp = fp;
            self.state = HealthState::Healthy;
            self.toast_unsupported_sent = false;
            self.toast_auth_sent = false;
            self.toast_tripped_sent = false;
        }
    }

    pub fn can_attempt(&self, now_ms: u64) -> bool {
        match self.state {
            HealthState::Healthy => true,
            HealthState::Unsupported | HealthState::AuthOrQuota => false,
            HealthState::Tripped { until_ms, .. } => now_ms >= until_ms,
        }
    }

    pub fn on_success(&mut self) {
        self.state = HealthState::Healthy;
    }

    /// 静态即不支持（且非用户主动关闭 `asr_mode=off`）时，每配置周期最多弹一次非阻塞轻提示。
    pub fn on_static_unsupported(
        &mut self,
        fp: u64,
        intentional_off: bool,
    ) -> Option<CloudFallbackToast> {
        self.sync_config(fp);
        if intentional_off || self.toast_unsupported_sent {
            return None;
        }
        self.toast_unsupported_sent = true;
        Some(CloudFallbackToast::Unsupported)
    }

    /// 记录运行时失败并在需要时返回一次性非阻塞轻提示（同配置周期每类最多弹一次）。
    pub fn on_failure(
        &mut self,
        err: &CloudSpeechError,
        now_ms: u64,
    ) -> Option<CloudFallbackToast> {
        match err {
            CloudSpeechError::Unsupported => {
                self.state = HealthState::Unsupported;
                if self.toast_unsupported_sent {
                    return None;
                }
                self.toast_unsupported_sent = true;
                Some(CloudFallbackToast::Unsupported)
            }
            CloudSpeechError::AuthOrQuota(_) => {
                self.state = HealthState::AuthOrQuota;
                if self.toast_auth_sent {
                    return None;
                }
                self.toast_auth_sent = true;
                Some(CloudFallbackToast::AuthOrQuota)
            }
            CloudSpeechError::Transient(_) => {
                let prev = match self.state {
                    HealthState::Tripped { consecutive, .. } => consecutive,
                    _ => 0,
                };
                let consecutive = prev.saturating_add(1);
                if consecutive >= 3 {
                    self.state = HealthState::Tripped {
                        consecutive,
                        until_ms: now_ms.saturating_add(30_000),
                    };
                    if self.toast_tripped_sent {
                        return None;
                    }
                    self.toast_tripped_sent = true;
                    Some(CloudFallbackToast::Tripped)
                } else {
                    self.state = HealthState::Tripped {
                        consecutive,
                        until_ms: 0,
                    };
                    None
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ptt_translate::{TrKind, TranslateError};

    #[test]
    fn trim_silence_cuts_leading_and_trailing_quiet_with_padding() {
        let mut pcm = vec![0.0_f32; 16_000 * 3];
        // Active speech in [1.0s .. 1.5s]
        for s in &mut pcm[16_000..24_000] {
            *s = 0.2;
        }
        let trimmed = trim_silence_16k(&pcm, 100);
        // Should be ~0.5s + 0.1s + 0.1s = 0.7s (11200 samples), much less than 48000
        assert!(trimmed.len() >= 8_000 && trimmed.len() <= 14_000);
    }

    #[test]
    fn live_gate_rejects_clicks_and_passes_real_speech() {
        assert!(!live_speech_worthy(&vec![0.1_f32; 2_000])); // too short (125ms)
        assert!(!live_speech_worthy(&vec![0.001_f32; 16_000])); // pure quiet noise
        assert!(live_speech_worthy(&vec![0.05_f32; 8_000])); // 500ms clear speech
    }

    #[test]
    fn health_handles_unsupported_trips_at_three_and_resets_on_config_change() {
        let mut h = CloudAudioHealth::default();
        h.sync_config(1);
        assert!(h.can_attempt(1000));

        assert_eq!(
            h.on_failure(
                &CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)),
                1000
            ),
            None
        );
        assert!(h.can_attempt(1100));
        h.on_failure(
            &CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)),
            1200,
        );
        assert!(h.can_attempt(1300));
        let notice = h.on_failure(
            &CloudSpeechError::Transient(TranslateError::new(TrKind::Timeout)),
            1400,
        );
        assert_eq!(notice, Some(CloudFallbackToast::Tripped));
        assert!(!h.can_attempt(5000));
        assert!(h.can_attempt(32_000)); // half-open retry after 30s

        // Unsupported sticks until config fingerprint changes, emits toast once
        assert_eq!(
            h.on_failure(&CloudSpeechError::Unsupported, 33_000),
            Some(CloudFallbackToast::Unsupported)
        );
        assert_eq!(h.on_failure(&CloudSpeechError::Unsupported, 34_000), None);
        assert!(!h.can_attempt(99_000));

        h.sync_config(2);
        assert!(h.can_attempt(99_000));
        // Intentional off never emits toast, whereas accidental static unsupported emits once
        assert_eq!(h.on_static_unsupported(2, true), None);
        assert_eq!(
            h.on_static_unsupported(3, false),
            Some(CloudFallbackToast::Unsupported)
        );
        assert_eq!(h.on_static_unsupported(3, false), None);
    }
}
