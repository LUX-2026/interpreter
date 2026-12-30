//! 向导试说的“耳朵”：用第二路麦克风实例录一小段、本机识别成文字，仅此而已。
//! 不落库、不写配置、不向会议或任何输出送声音。

use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use ptt_platform::{DeviceId, MicCapture, MicOpts};
use tokio::sync::broadcast::error::TryRecvError;

/// 录音时长上限。
/// 一句话加上点完按钮到开口的间隔：实测 5 秒会截掉句尾。
pub const TRIAL_WINDOW: Duration = Duration::from_secs(8);
/// 峰值低于它按“没听到”处理，不拿静音去识别。
const SILENCE_PEAK: f32 = 0.01;

#[derive(Debug, PartialEq, Eq)]
pub enum TrialEarError {
    /// 麦克风打不开（没权限、被占用、设备不在）。
    Mic,
    /// 没听到声音或识别出空文本。
    NoSpeech,
    /// 识别模型用不了。
    Asr,
}

pub trait TrialEar: Send + Sync {
    /// 阻塞约一个录音窗口。
    fn hear(&self, device: Option<DeviceId>) -> Result<String, TrialEarError>;
}

pub struct MicTrialEar {
    mic: Arc<dyn MicCapture>,
    asr: Arc<Mutex<dyn ptt_asr::AsrEngine + Send>>,
    window: Duration,
}

impl MicTrialEar {
    pub fn new(
        mic: Arc<dyn MicCapture>,
        asr: Arc<Mutex<dyn ptt_asr::AsrEngine + Send>>,
        window: Duration,
    ) -> Self {
        Self { mic, asr, window }
    }
}

impl TrialEar for MicTrialEar {
    fn hear(&self, device: Option<DeviceId>) -> Result<String, TrialEarError> {
        let mut frames = self.mic.frames();
        let handle = self
            .mic
            .start(MicOpts { device, aec: false })
            .map_err(|_| TrialEarError::Mic)?;
        let mut samples = Vec::new();
        let mut rate = 16_000;
        let until = Instant::now() + self.window;
        while Instant::now() < until {
            match frames.try_recv() {
                Ok(f) => {
                    rate = f.sample_rate;
                    let step = usize::from(f.channels.max(1));
                    samples.extend(f.samples.iter().step_by(step).copied());
                }
                Err(TryRecvError::Lagged(_)) => {}
                Err(TryRecvError::Empty) => std::thread::sleep(Duration::from_millis(10)),
                Err(TryRecvError::Closed) => break,
            }
        }
        // 先关麦再识别：识别期间不继续收音。
        let _ = self.mic.stop(handle);
        if samples.iter().all(|s| s.abs() < SILENCE_PEAK) {
            return Err(TrialEarError::NoSpeech);
        }
        let text = self
            .asr
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .transcribe(&samples, rate)
            .map_err(|_| TrialEarError::Asr)?;
        let text = text.trim().to_string();
        // 静音与杂音常被识别成单个标点：没有任何字母或汉字就是没听到。
        if !text.chars().any(char::is_alphanumeric) {
            return Err(TrialEarError::NoSpeech);
        }
        Ok(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ptt_platform::{AudioFrame, FrameSource};

    struct Echo;
    impl ptt_asr::AsrEngine for Echo {
        fn transcribe(&mut self, samples: &[f32], rate: u32) -> Result<String, ptt_asr::AsrError> {
            Ok(format!(" {} @ {rate} ", samples.len()))
        }
    }

    fn run(level: f32) -> (Result<String, TrialEarError>, usize, usize) {
        let (_, h) = ptt_platform::mock::build();
        let mic = Arc::clone(&h.room_mic);
        let ear = MicTrialEar::new(
            mic.clone(),
            Arc::new(Mutex::new(Echo)),
            Duration::from_millis(150),
        );
        let feeder = {
            let mic = Arc::clone(&mic);
            std::thread::spawn(move || {
                let frame = AudioFrame {
                    samples: vec![level; 320].into(),
                    sample_rate: 16_000,
                    channels: 2,
                    ts_mono_ns: 0,
                    source: FrameSource::Mic,
                };
                while !mic.push_frame(frame.clone()) {
                    std::thread::sleep(Duration::from_millis(5));
                }
            })
        };
        let out = ear.hear(None);
        feeder.join().unwrap();
        (out, mic.start_count(), mic.stop_count())
    }

    #[test]
    fn hears_one_window_as_mono_and_closes_the_mic() {
        let (out, starts, stops) = run(0.5);
        assert_eq!(out, Ok("160 @ 16000".into()));
        assert_eq!((starts, stops), (1, 1));
    }

    #[test]
    fn punctuation_only_recognition_counts_as_nothing_heard() {
        struct Dot;
        impl ptt_asr::AsrEngine for Dot {
            fn transcribe(&mut self, _: &[f32], _: u32) -> Result<String, ptt_asr::AsrError> {
                Ok(" 。".into())
            }
        }
        let (_, h) = ptt_platform::mock::build();
        let mic = Arc::clone(&h.room_mic);
        let ear = MicTrialEar::new(
            mic.clone(),
            Arc::new(Mutex::new(Dot)),
            Duration::from_millis(150),
        );
        let feeder = std::thread::spawn(move || {
            let frame = AudioFrame {
                samples: vec![0.5; 320].into(),
                sample_rate: 16_000,
                channels: 1,
                ts_mono_ns: 0,
                source: FrameSource::Mic,
            };
            while !mic.push_frame(frame.clone()) {
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        assert_eq!(ear.hear(None), Err(TrialEarError::NoSpeech));
        feeder.join().unwrap();
    }

    #[test]
    fn silence_is_reported_not_recognised_and_the_mic_still_closes() {
        let (out, _, stops) = run(0.0);
        assert_eq!(out, Err(TrialEarError::NoSpeech));
        assert_eq!(stops, 1);
    }
}
