//! 旁听 `cloud` 实时音到音（S2S）策略：
//! 采音 downmix / 16k 重采样 / 回声门控后直喂 `CloudAudioSlot`，不碰本地 VAD / ASR / MT 状态。

use ptt_audio::Segmenter;
use ptt_platform::AudioFrame;

use super::actor::{Actor, Leg, ASR_RATE};
use super::ports::CloudAudioSink;
use crate::speak::audio::{downmix_mono, StreamResampler};
use crate::speak::gate::GatePath;

/// 云腿专用重采样器与静音省流门控（ADR-0020 卡 04b）：
/// 系统连续静音超过 [`SILENCE_HANGOVER_MS`] 后暂停上行静音帧（0 音频 Token 消耗），
/// 有声音瞬间补发 [`PREROLL_SAMPLES`] 前导缓冲防吞字。
#[derive(Default)]
pub(super) struct CloudIngest {
    rs: Option<StreamResampler>,
    buf: Vec<f32>,
    /// 最近一帧有声音（或回声门控放行前有声音）后的保持截止时间（ms）。
    active_until_ms: Option<u64>,
    /// 静音暂停期间保留的最近 200ms（3200 @ 16kHz）前导缓冲。
    preroll: std::collections::VecDeque<f32>,
}

impl CloudIngest {
    pub(super) fn reset(&mut self) {
        self.preroll.clear();
        self.active_until_ms = None;
    }
}

const SILENCE_PEAK_THRESHOLD: f32 = 0.002;
const SILENCE_HANGOVER_MS: u64 = 3_000;
const PREROLL_SAMPLES: usize = 3_200;

impl Actor {
    /// 云端正在接管（`connecting`/`live`/`reconnecting`）或采音挂起（`suspended`）：
    /// 不得启动/继续 `both` 房间腿本地识别（M6），也不预先装载本地 ASR/VAD（M7）。
    pub(super) fn cloud_engaged(&self) -> bool {
        self.d.cloud.active() || self.d.cloud.suspended()
    }

    /// 云端退出接管/挂起回到本地时，把房间腿冻结在云前边界的半句按 VAD 边界 flush（M6）。
    pub(super) fn flush_room_on_cloud_resume(&mut self) {
        let segs = self
            .room
            .as_mut()
            .and_then(|r| r.seg.as_mut())
            .map(Segmenter::flush)
            .unwrap_or_default();
        for s in segs {
            self.on_segment(s, Leg::Shadow);
        }
    }

    /// 云腿上行（卡 04b）：downmix → 16k 重采样 → `CloudAudioSlot`。不碰本地 `seg`/草稿/ASR 状态。
    pub(super) fn feed_cloud(&mut self, f: &AudioFrame) {
        let mono = downmix_mono(&f.samples, f.channels);
        let rate = f.sample_rate;
        if rate == 0 {
            return;
        }
        if self.cloud_ingest.rs.as_ref().map(StreamResampler::in_rate) != Some(rate) {
            match StreamResampler::new(rate, ASR_RATE, 20) {
                Ok(rs) => self.cloud_ingest.rs = Some(rs),
                Err(_) => {
                    self.cloud_ingest.rs = None;
                    return;
                }
            }
        }
        let Some(rs) = self.cloud_ingest.rs.as_mut() else {
            return;
        };
        self.cloud_ingest.buf.clear();
        rs.process(&mono, &mut self.cloud_ingest.buf);
        // 与本地路径同一道回声门控（spec/audio-pipeline §5）：云译音播放期间把采音置零，
        // 防止本机译音被系统 tap 回采再送回云端（自环）。门控只在自环风险下生效，能排除本进程时不动。
        let now = self.d.clock.now_ms();
        self.d
            .gate
            .gate_samples(GatePath::System, &mut self.cloud_ingest.buf, now);
        let peak = self
            .cloud_ingest
            .buf
            .iter()
            .fold(0.0_f32, |acc, &s| acc.max(s.abs()));
        if peak > SILENCE_PEAK_THRESHOLD {
            self.cloud_ingest.active_until_ms = Some(now.saturating_add(SILENCE_HANGOVER_MS));
            if !self.cloud_ingest.preroll.is_empty() {
                let pre: Vec<f32> = self.cloud_ingest.preroll.drain(..).collect();
                self.d.cloud.feed_16k(&pre);
            }
            self.d.cloud.feed_16k(&self.cloud_ingest.buf);
        } else if self
            .cloud_ingest
            .active_until_ms
            .is_some_and(|until| now <= until)
        {
            self.d.cloud.feed_16k(&self.cloud_ingest.buf);
        } else {
            self.cloud_ingest.active_until_ms = None;
            self.cloud_ingest
                .preroll
                .extend(self.cloud_ingest.buf.iter().copied());
            while self.cloud_ingest.preroll.len() > PREROLL_SAMPLES {
                self.cloud_ingest.preroll.pop_front();
            }
        }
    }
}
