//! 向导试说的“耳朵”：用第二路麦克风实例录一小段、本机识别成文字，仅此而已。
//! 不落库、不写配置、不向会议或任何输出送声音。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
    /// 上一次试说还没结束。
    Busy,
    /// 用户离开了试说（换步、关窗）。
    Cancelled,
    /// 麦克风没能关掉。
    Release,
}

pub trait TrialEar: Send + Sync {
    /// 阻塞约一个录音窗口。`ticket` 是发起时刻的毫秒时间戳，供 [`Self::cancel`] 认。
    fn hear(&self, device: Option<DeviceId>, ticket: u64) -> Result<String, TrialEarError>;

    /// 作废发起时刻不晚于 `up_to` 的试说：没开麦的不再开，开着的马上关。
    fn cancel(&self, up_to: u64);
}

/// 试说独占一个麦克风实例，同一时刻只有一次在录。
pub struct MicTrialEar {
    cancelled_up_to: AtomicU64,
    busy: AtomicBool,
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
        Self {
            cancelled_up_to: AtomicU64::new(0),
            busy: AtomicBool::new(false),
            mic,
            asr,
            window,
        }
    }

    fn check(&self, ticket: u64) -> Result<(), TrialEarError> {
        if ticket <= self.cancelled_up_to.load(Ordering::SeqCst) {
            Err(TrialEarError::Cancelled)
        } else {
            Ok(())
        }
    }
}

struct Claim<'a>(&'a AtomicBool);

impl Drop for Claim<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl TrialEar for MicTrialEar {
    fn cancel(&self, up_to: u64) {
        self.cancelled_up_to.fetch_max(up_to, Ordering::SeqCst);
    }

    fn hear(&self, device: Option<DeviceId>, ticket: u64) -> Result<String, TrialEarError> {
        self.check(ticket)?;
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err(TrialEarError::Busy);
        }
        let _claim = Claim(&self.busy);
        let mut frames = self.mic.frames();
        let handle = self
            .mic
            .start(MicOpts { device, aec: false })
            .map_err(|_| TrialEarError::Mic)?;
        tracing::info!(target: "ptt::app", "trial mic opened");
        let mut samples = Vec::new();
        let mut rate = 16_000;
        let until = Instant::now() + self.window;
        while Instant::now() < until && self.check(ticket).is_ok() {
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
        self.mic.stop(handle).map_err(|_| TrialEarError::Release)?;
        tracing::info!(target: "ptt::app", "trial mic closed");
        self.check(ticket)?;
        if samples.iter().all(|s| s.abs() < SILENCE_PEAK) {
            return Err(TrialEarError::NoSpeech);
        }
        let text = self
            .asr
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .transcribe(&samples, rate)
            .map_err(|_| TrialEarError::Asr)?;
        self.check(ticket)?;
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
        let out = ear.hear(None, 1);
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
        assert_eq!(ear.hear(None, 1), Err(TrialEarError::NoSpeech));
        feeder.join().unwrap();
    }

    #[test]
    fn silence_is_reported_not_recognised_and_the_mic_still_closes() {
        let (out, _, stops) = run(0.0);
        assert_eq!(out, Err(TrialEarError::NoSpeech));
        assert_eq!(stops, 1);
    }

    fn ear(window_ms: u64) -> (Arc<MicTrialEar>, Arc<ptt_platform::mock::MockMic>) {
        let (_, h) = ptt_platform::mock::build();
        let mic = Arc::clone(&h.room_mic);
        let ear = Arc::new(MicTrialEar::new(
            mic.clone(),
            Arc::new(Mutex::new(Echo)),
            Duration::from_millis(window_ms),
        ));
        (ear, mic)
    }

    fn open(mic: &ptt_platform::mock::MockMic) {
        while !mic.is_active() {
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// 录音途中取消（关向导、换步）：马上关麦，不识别、不返回文字。
    #[test]
    fn cancel_during_the_window_closes_the_mic_at_once() {
        let (ear, mic) = ear(60_000);
        let listening = {
            let ear = Arc::clone(&ear);
            std::thread::spawn(move || ear.hear(None, 10))
        };
        open(&mic);
        ear.cancel(10);
        assert_eq!(listening.join().unwrap(), Err(TrialEarError::Cancelled));
        assert_eq!(mic.stop_count(), 1);
        assert!(!mic.is_active());
    }

    /// 取消比录音线程先到：根本不开麦；之后新发起的不受影响。
    #[test]
    fn a_cancel_that_arrives_first_keeps_the_mic_closed() {
        let (ear, mic) = ear(20);
        ear.cancel(10);
        assert_eq!(ear.hear(None, 9), Err(TrialEarError::Cancelled));
        assert_eq!(mic.start_count(), 0);
        assert_eq!(ear.hear(None, 11), Err(TrialEarError::NoSpeech));
        assert_eq!(mic.start_count(), 1);
    }

    #[test]
    fn a_second_trial_is_refused_while_the_first_still_holds_the_mic() {
        let (ear, mic) = ear(60_000);
        let listening = {
            let ear = Arc::clone(&ear);
            std::thread::spawn(move || ear.hear(None, 1))
        };
        open(&mic);
        assert_eq!(ear.hear(None, 2), Err(TrialEarError::Busy));
        ear.cancel(2);
        assert_eq!(listening.join().unwrap(), Err(TrialEarError::Cancelled));
        assert_eq!(ear.hear(None, 2), Err(TrialEarError::Cancelled));
    }

    #[test]
    fn a_mic_that_cannot_be_closed_is_reported() {
        let (ear, mic) = ear(20);
        mic.fail_next_stop();
        assert_eq!(ear.hear(None, 1), Err(TrialEarError::Release));
    }
}
