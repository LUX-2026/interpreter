//! 系统音频录制权限探测抽象（T-0013，adopted R-13）。
//!
//! macOS 没有公开 API 预检“系统音频录制”权限。首选 hyprnote 同款私有接口
//! `TCCAccessPreflight("kTCCServiceAudioCapture")`（仅自用，随系统更新可能失效）；
//! 其不可用时回退为“实际尝试创建 tap 并立即销毁”。私有 FFI 只允许出现在 `platform-macos`，
//! 本模块只含 trait 与纯逻辑，无系统 API。

use crate::{PResult, PermState, PlatformError};

/// 私有预检的原始结果：0=已授权，1=拒绝，2=未询问，其他（含 -1）=调用失败/符号缺失。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TccPreflight {
    Granted,
    Denied,
    NotDetermined,
    /// 符号缺失或调用失败：必须回退到“尝试创建 tap”。
    Unavailable,
}

impl TccPreflight {
    pub fn from_raw(code: i32) -> Self {
        match code {
            0 => Self::Granted,
            1 => Self::Denied,
            2 => Self::NotDetermined,
            _ => Self::Unavailable,
        }
    }
}

/// 探测模式。创建 tap 在未授权/未询问时会触发系统授权弹窗，故需显式区分。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProbeMode {
    /// 只读预检；预检不可用时不回退创建 tap，结果记为 `NotDetermined`（不弹窗）。
    Passive,
    /// 允许回退为尝试创建 tap（可能弹出系统授权弹窗；用于向导授权步骤/用户主动检测）。
    Active,
}

/// 尝试创建 tap 成功后的结论强度。
///
/// 无“系统音频录制”权限时 tap 也可能创建成功，只是数据全零，所以“创建成功”本身
/// 不能断言已授权；只有短时拉流并确认非全零的实现才可返回 `Verified`。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TapProbe {
    /// 已拉流并确认有非零数据：权限已授予。
    Verified,
    /// tap 创建成功但未验证数据（可能全零）：权限状态未知。
    Unverified,
}

pub trait SystemAudioPermProbe: Send + Sync {
    /// 私有 TCCAccessPreflight 预检（不弹窗）。
    fn preflight(&self) -> TccPreflight;
    /// blocking：尝试创建（排除自身的）系统音频 tap 并立即销毁。被拒返回
    /// `PermissionDenied(SystemAudio)`；创建成功时按是否验证过数据返回 [`TapProbe`]，
    /// 未验证不得当作已授权。
    fn try_create_tap(&self) -> PResult<TapProbe>;
    /// blocking（最长约 2.5 秒）：**真实探测**——建 tap 并拉流，窗口内见到非零样本 = `true`（系统确实在给本进程数据，
    /// 即已授权，不管私有预检怎么说）；全零/失败 = `false`（不能断言未授权：可能只是没人在放声音）。默认 `false`。
    fn verify_signal(&self) -> bool {
        false
    }
    /// 本进程的系统声音采集是否已在收真实（非零）数据：已授权的铁证，优先于私有预检。默认 `false`。
    fn live_signal_seen(&self) -> bool {
        false
    }
}

/// 以真实探测校正被动预检：预检已是 `Granted` 直接信；否则做一次真实探测，见到非零样本 = `Granted`
/// （预检陈旧/签名条目对不上等都会让预检说“没授权”，而数据是真的在来），没见到则保持预检结论。
pub fn verify_system_audio(p: &dyn SystemAudioPermProbe, passive: PermState) -> PermState {
    if passive == PermState::Granted {
        return passive;
    }
    if p.verify_signal() {
        PermState::Granted
    } else {
        passive
    }
}

/// 系统音频权限的派生意图模式（Issue #22：统一设置/向导侧与监听实时快照侧的判断表）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeriveMode {
    /// 设置/向导侧（乐观）：本进程已收到非零系统音频样本（`live_signal_seen`）时，
    /// 即使私有 preflight / tap 返回 `Denied` 或 `NotDetermined`，也视为 `Granted`
    /// （私有预检在签名/条目陈旧时可能误报）。
    Optimistic,
    /// 监听实时快照侧（严格）：`Denied`（无论来自 tap 还是 preflight）不被历史
    /// `live_signal_seen` 翻案，防止运行中被撤权后仍被历史信号掩盖为 `Granted`。
    Strict,
}

/// 系统音频权限派生结果：显式区分 `NotDetermined`（未询问，可弹窗）与 `Unknown`（预检不可用且无证据）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SystemAudioPerm {
    Granted,
    Denied,
    NotDetermined,
    Unknown,
}

impl SystemAudioPerm {
    /// 映射到通用 `PermState`（设置/向导侧无 `Unknown` 变体，无证据时退回 `NotDetermined`
    /// 以允许用户触发一次授权/检测）。
    pub fn into_perm_state(self) -> PermState {
        match self {
            Self::Granted => PermState::Granted,
            Self::Denied => PermState::Denied,
            Self::NotDetermined | Self::Unknown => PermState::NotDetermined,
        }
    }
}

/// 单一系统音频权限派生入口（Issue #22）：共享同一张判断表，按 [`DeriveMode`] 区分意图。
///
/// 优先级（逐行第一匹配）：
/// 1. `tap == Some(Err(PermissionDenied(_)))` → `Strict` 下恒 `Denied`；`Optimistic` 下若 `live_signal_seen` 则 `Granted`，否则 `Denied`；
/// 2. `preflight == Denied` → `Strict` 下恒 `Denied`；`Optimistic` 下若 `live_signal_seen` 则 `Granted`，否则 `Denied`；
/// 3. `preflight == Granted` → `Granted`；
/// 4. `preflight == NotDetermined` → `live_signal_seen` 则 `Granted`，否则 `NotDetermined`；
/// 5. `preflight == Unavailable` → `live_signal_seen` 或 `tap == Some(Ok(Verified))` 则 `Granted`，否则 `Unknown`。
pub fn derive_system_audio_perm(
    preflight: TccPreflight,
    tap: Option<&PResult<TapProbe>>,
    live_signal_seen: bool,
    mode: DeriveMode,
) -> SystemAudioPerm {
    let denied = |live: bool| match mode {
        DeriveMode::Optimistic if live => SystemAudioPerm::Granted,
        DeriveMode::Optimistic | DeriveMode::Strict => SystemAudioPerm::Denied,
    };

    if matches!(tap, Some(Err(PlatformError::PermissionDenied(_)))) {
        return denied(live_signal_seen);
    }

    match preflight {
        TccPreflight::Denied => denied(live_signal_seen),
        TccPreflight::Granted => SystemAudioPerm::Granted,
        TccPreflight::NotDetermined => {
            if live_signal_seen {
                SystemAudioPerm::Granted
            } else {
                SystemAudioPerm::NotDetermined
            }
        }
        TccPreflight::Unavailable => {
            if live_signal_seen || matches!(tap, Some(Ok(TapProbe::Verified))) {
                SystemAudioPerm::Granted
            } else {
                SystemAudioPerm::Unknown
            }
        }
    }
}

/// 综合探测（设置/向导侧，`DeriveMode::Optimistic`）：预检优先，`Unavailable` 时按模式回退。
pub fn probe_system_audio(p: &dyn SystemAudioPermProbe, mode: ProbeMode) -> PermState {
    let pre = p.preflight();
    let tap =
        (pre == TccPreflight::Unavailable && mode == ProbeMode::Active).then(|| p.try_create_tap());
    derive_system_audio_perm(
        pre,
        tap.as_ref(),
        p.live_signal_seen(),
        DeriveMode::Optimistic,
    )
    .into_perm_state()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    struct Fake {
        pre: TccPreflight,
        tap: PResult<TapProbe>,
        tap_calls: AtomicU32,
    }
    impl Fake {
        fn new(pre: TccPreflight, tap: PResult<TapProbe>) -> Self {
            Self {
                pre,
                tap,
                tap_calls: AtomicU32::new(0),
            }
        }
    }
    impl SystemAudioPermProbe for Fake {
        fn preflight(&self) -> TccPreflight {
            self.pre
        }
        fn try_create_tap(&self) -> PResult<TapProbe> {
            self.tap_calls.fetch_add(1, Ordering::SeqCst);
            self.tap.clone()
        }
    }

    #[test]
    fn raw_codes_map() {
        assert_eq!(TccPreflight::from_raw(0), TccPreflight::Granted);
        assert_eq!(TccPreflight::from_raw(1), TccPreflight::Denied);
        assert_eq!(TccPreflight::from_raw(2), TccPreflight::NotDetermined);
        assert_eq!(TccPreflight::from_raw(-1), TccPreflight::Unavailable);
        assert_eq!(TccPreflight::from_raw(99), TccPreflight::Unavailable);
    }

    #[test]
    fn conclusive_preflight_never_creates_tap() {
        for (pre, want) in [
            (TccPreflight::Granted, PermState::Granted),
            (TccPreflight::Denied, PermState::Denied),
            (TccPreflight::NotDetermined, PermState::NotDetermined),
        ] {
            let f = Fake::new(pre, Ok(TapProbe::Verified));
            assert_eq!(probe_system_audio(&f, ProbeMode::Active), want);
            assert_eq!(f.tap_calls.load(Ordering::SeqCst), 0);
        }
    }

    #[test]
    fn unavailable_falls_back_to_tap_in_active_mode() {
        let ok = Fake::new(TccPreflight::Unavailable, Ok(TapProbe::Verified));
        assert_eq!(
            probe_system_audio(&ok, ProbeMode::Active),
            PermState::Granted
        );
        // 创建成功但未验证数据：不得断言 Granted
        let unverified = Fake::new(TccPreflight::Unavailable, Ok(TapProbe::Unverified));
        assert_eq!(
            probe_system_audio(&unverified, ProbeMode::Active),
            PermState::NotDetermined
        );
        let denied = Fake::new(
            TccPreflight::Unavailable,
            Err(PlatformError::PermissionDenied(
                crate::PermKind::SystemAudio,
            )),
        );
        assert_eq!(
            probe_system_audio(&denied, ProbeMode::Active),
            PermState::Denied
        );
        let other = Fake::new(TccPreflight::Unavailable, Err(PlatformError::DeviceLost));
        assert_eq!(
            probe_system_audio(&other, ProbeMode::Active),
            PermState::NotDetermined
        );
    }

    #[test]
    fn verified_signal_overrides_a_stale_not_granted_preflight() {
        struct Sig(bool, AtomicU32);
        impl SystemAudioPermProbe for Sig {
            fn preflight(&self) -> TccPreflight {
                TccPreflight::NotDetermined
            }
            fn try_create_tap(&self) -> PResult<TapProbe> {
                Ok(TapProbe::Unverified)
            }
            fn verify_signal(&self) -> bool {
                self.1.fetch_add(1, Ordering::SeqCst);
                self.0
            }
        }
        // 数据真的在来：不管预检说什么，都是已授权。
        let yes = Sig(true, AtomicU32::new(0));
        assert_eq!(
            verify_system_audio(&yes, PermState::NotDetermined),
            PermState::Granted
        );
        assert_eq!(
            verify_system_audio(&yes, PermState::Denied),
            PermState::Granted
        );
        // 没见到数据：保持预检结论（可能只是没人放声音，不能断言被拒）。
        let no = Sig(false, AtomicU32::new(0));
        assert_eq!(
            verify_system_audio(&no, PermState::Denied),
            PermState::Denied
        );
        // 预检已授权：不再白建 tap。
        let calls = Sig(false, AtomicU32::new(0));
        assert_eq!(
            verify_system_audio(&calls, PermState::Granted),
            PermState::Granted
        );
        assert_eq!(calls.1.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn passive_mode_never_creates_tap() {
        let f = Fake::new(TccPreflight::Unavailable, Ok(TapProbe::Verified));
        assert_eq!(
            probe_system_audio(&f, ProbeMode::Passive),
            PermState::NotDetermined
        );
        assert_eq!(f.tap_calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn derive_modes_diverge_on_denied_with_live_signal() {
        // preflight Denied + live_signal_seen:
        // - Optimistic（设置/向导侧）视为 Granted（私有预检陈旧）
        // - Strict（监听实时快照侧）保持 Denied（不被历史信号翻案）
        assert_eq!(
            derive_system_audio_perm(TccPreflight::Denied, None, true, DeriveMode::Optimistic),
            SystemAudioPerm::Granted
        );
        assert_eq!(
            derive_system_audio_perm(TccPreflight::Denied, None, true, DeriveMode::Strict),
            SystemAudioPerm::Denied
        );

        // tap PermissionDenied + live_signal_seen: 同样按模式区分
        let tap_denied: PResult<TapProbe> = Err(PlatformError::PermissionDenied(
            crate::PermKind::SystemAudio,
        ));
        assert_eq!(
            derive_system_audio_perm(
                TccPreflight::Unavailable,
                Some(&tap_denied),
                true,
                DeriveMode::Optimistic,
            ),
            SystemAudioPerm::Granted
        );
        assert_eq!(
            derive_system_audio_perm(
                TccPreflight::Unavailable,
                Some(&tap_denied),
                true,
                DeriveMode::Strict,
            ),
            SystemAudioPerm::Denied
        );

        // 无 live_signal 时两种模式均为 Denied
        assert_eq!(
            derive_system_audio_perm(TccPreflight::Denied, None, false, DeriveMode::Optimistic),
            SystemAudioPerm::Denied
        );
        assert_eq!(
            derive_system_audio_perm(TccPreflight::Denied, None, false, DeriveMode::Strict),
            SystemAudioPerm::Denied
        );
    }

    #[test]
    fn unavailable_with_no_evidence_is_unknown_and_distinct_from_not_determined() {
        for mode in [DeriveMode::Optimistic, DeriveMode::Strict] {
            let unavail_no_tap =
                derive_system_audio_perm(TccPreflight::Unavailable, None, false, mode);
            let unavail_unverified = derive_system_audio_perm(
                TccPreflight::Unavailable,
                Some(&Ok(TapProbe::Unverified)),
                false,
                mode,
            );
            let unavail_other_err = derive_system_audio_perm(
                TccPreflight::Unavailable,
                Some(&Err(PlatformError::DeviceLost)),
                false,
                mode,
            );
            let not_det = derive_system_audio_perm(TccPreflight::NotDetermined, None, false, mode);

            assert_eq!(unavail_no_tap, SystemAudioPerm::Unknown);
            assert_eq!(unavail_unverified, SystemAudioPerm::Unknown);
            assert_eq!(unavail_other_err, SystemAudioPerm::Unknown);
            assert_eq!(not_det, SystemAudioPerm::NotDetermined);
            assert_ne!(unavail_no_tap, not_det);
            // 映射到 PermState（设置/向导侧无 Unknown）时均落 NotDetermined
            assert_eq!(unavail_no_tap.into_perm_state(), PermState::NotDetermined);
            assert_eq!(not_det.into_perm_state(), PermState::NotDetermined);
        }
    }

    #[test]
    fn probe_system_audio_respects_live_signal_in_optimistic_mode() {
        struct LiveFake(TccPreflight, bool);
        impl SystemAudioPermProbe for LiveFake {
            fn preflight(&self) -> TccPreflight {
                self.0
            }
            fn try_create_tap(&self) -> PResult<TapProbe> {
                Ok(TapProbe::Unverified)
            }
            fn live_signal_seen(&self) -> bool {
                self.1
            }
        }
        assert_eq!(
            probe_system_audio(&LiveFake(TccPreflight::Denied, true), ProbeMode::Passive),
            PermState::Granted
        );
        assert_eq!(
            probe_system_audio(&LiveFake(TccPreflight::Denied, false), ProbeMode::Passive),
            PermState::Denied
        );
        assert_eq!(
            probe_system_audio(
                &LiveFake(TccPreflight::Unavailable, false),
                ProbeMode::Passive
            ),
            PermState::NotDetermined
        );
    }
}
