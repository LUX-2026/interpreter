//! 同网络看字幕（局域网字幕页，ADR-0022；票 07）：开关命令、三态读取与配置变化的应用逻辑。
//!
//! 契约见 `spec/ipc/20-lan-captions.md`：命令返回与 `lan_captions_state` 事件 `data` 同形；
//! 只有状态发生实质变化才发事件（同值不重发）。服务骨架在 `composition/lan_captions_svc.rs`。

use ptt_core::{AppError, ErrorCode};
use tauri::{AppHandle, State};

use crate::composition::lan_captions_svc::LanCaptionsState;
use crate::ipc::{emit_applied, AppState, Applied, Outbound, Res};
use crate::ipc_events::{LanCaptionsErrorData, LanCaptionsStateData, LanCaptionsStateEvent, UiOut};

/// 同网络看字幕（票 08）：把电脑字幕正在使用的同一份 `subtitle_final` / `subtitle_patch`
/// 数据推给页面事件流。**只在 `compose()` 包装后的 `emit.out` 唯一出口调用**——
/// 旁听/发言/云端腿的字幕事件都经过它，页面是第二渲染端，不是第二条链路（红线 12）。
/// 服务未开启时 `publish` 自行静默丢弃；这里不做任何文本处理或落盘。
pub fn note_event(state: &AppState, ev: &Outbound) {
    let Outbound::Ui(ui) = ev else {
        return;
    };
    match ui {
        UiOut::SubtitleFinal(e) => state
            .services()
            .lan_captions
            .publish("subtitle_final", &e.data),
        UiOut::SubtitlePatch(e) => state
            .services()
            .lan_captions
            .publish("subtitle_patch", &e.data),
        _ => {}
    }
}

/// 服务三态 → 命令/事件 DTO（同形）。
pub fn state_dto(state: &LanCaptionsState) -> LanCaptionsStateData {
    match state {
        LanCaptionsState::Off => LanCaptionsStateData {
            state: "off".into(),
            address: None,
            error: None,
        },
        LanCaptionsState::On { address } => LanCaptionsStateData {
            state: "on".into(),
            address: Some(address.clone()),
            error: None,
        },
        LanCaptionsState::Failed { reason } => LanCaptionsStateData {
            state: "failed".into(),
            address: None,
            error: Some(LanCaptionsErrorData {
                code: ErrorCode::LanCaptionsFail.as_str().into(),
                reason: reason.as_str().into(),
            }),
        },
    }
}

impl AppState {
    /// 按当前配置应用服务（起/停/改端口重绑）。状态实质变化时产出全局 `lan_captions_state`。
    /// 通用 `set_config` 与专用开关命令都走这一条路径。
    pub fn lan_captions_apply(&self) -> Applied {
        // 读开关与起停服务是一个整体：否则拿着旧开关值的一方会把新场刚起的服务停掉。
        let _serial = self
            .services()
            .lan_apply
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let cfg = self.services().config.get();
        let enabled = cfg
            .get_bool(ptt_core::cfg_keys::LAN_CAPTIONS_ENABLED)
            .unwrap_or(false);
        let port = u16::try_from(
            cfg.get_i64(ptt_core::cfg_keys::LAN_CAPTIONS_PORT)
                .unwrap_or(0),
        )
        .unwrap_or(0);
        let svc = &self.services().lan_captions;
        let old = svc.status();
        let new = svc.apply(enabled, port);
        if new == old {
            return Applied::default();
        }
        Applied {
            events: vec![self.global_out(|env| {
                UiOut::LanCaptionsState(LanCaptionsStateEvent::new(env, state_dto(&new)))
            })],
            ..Applied::default()
        }
    }

    /// 应用启动：分享按场次开启，上一次运行留下的开关一律复位，不起服务。
    /// 写不进配置（只读数据）时同样不起服务——宁可不分享。
    pub fn lan_captions_boot(&self) -> Applied {
        let svc = &self.services().config;
        if svc
            .get()
            .get_bool(ptt_core::cfg_keys::LAN_CAPTIONS_ENABLED)
            .unwrap_or(false)
        {
            if let Err(e) = svc.set_patch(&serde_json::json!({"lan_captions": {"enabled": false}}))
            {
                tracing::warn!(target: "ptt::app", code = ?e.code, "lan captions: cannot reset switch at boot");
            }
        }
        Applied::default()
    }

    /// 只读当前状态（无副作用，不重试）。
    pub fn lan_captions_status_dto(&self) -> LanCaptionsStateData {
        state_dto(&self.services().lan_captions.status())
    }
}

/// 开关核心（不含 `AppHandle` 副作用，集成测试直接走它）：写 `lan_captions.enabled` 后立即应用。
/// 返回 `(当前状态, 待发事件, 变化的配置键)`；命令层负责广播 `config://changed` 与 `emit_applied`。
///
/// `enabled=true` 且配置本来就是 true 时也调用一次应用逻辑：失败后再点一次 = 重试。
pub fn lan_captions_switch(
    state: &AppState,
    enabled: bool,
) -> Result<(LanCaptionsStateData, Applied, Vec<String>), AppError> {
    let old = state.services().config.get();
    let new = crate::ipc_settings::set_patch_with_hotkey_preflight(
        state.services(),
        &serde_json::json!({"lan_captions": {"enabled": enabled}}),
    )?;
    let keys = crate::composition::config_svc::changed_keys(old.as_value(), new.as_value());
    let mut applied = if keys.is_empty() {
        Applied::default()
    } else {
        state.config_changed(keys.clone())
    };
    let lan = state.lan_captions_apply();
    applied.events.extend(lan.events);
    Ok((state.lan_captions_status_dto(), applied, keys))
}

/// 用户显式开关：持久 `lan_captions.enabled` 后立即起/停服务。
#[tauri::command]
#[specta::specta]
pub fn lan_captions_set(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Res<LanCaptionsStateData> {
    let (dto, applied, keys) = lan_captions_switch(&state, enabled)?;
    crate::ipc_settings::emit_config_changed(&app, &keys);
    emit_applied(&app, &applied);
    Ok(dto)
}

/// 只读三态：页面/面板打开时取初值（不启停、不重试）。
#[tauri::command]
#[specta::specta]
pub fn lan_captions_status(state: State<'_, AppState>) -> Res<LanCaptionsStateData> {
    Ok(state.lan_captions_status_dto())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    #[test]
    fn dto_carries_fixed_code_and_reason() {
        let dto = state_dto(&LanCaptionsState::Failed {
            reason: crate::composition::lan_captions_svc::LanCaptionsFailure::PortInUse,
        });
        assert_eq!(dto.state, "failed");
        assert!(dto.address.is_none());
        let err = dto.error.unwrap();
        assert_eq!(err.code, "E_LAN_CAPTIONS_FAIL");
        assert_eq!(err.reason, "port_in_use");
    }

    #[test]
    fn dto_on_and_off_shapes() {
        let on = state_dto(&LanCaptionsState::On {
            address: "http://192.168.1.7:8080/".into(),
        });
        assert_eq!(on.state, "on");
        assert_eq!(on.address.as_deref(), Some("http://192.168.1.7:8080/"));
        assert!(on.error.is_none());
        let off = state_dto(&LanCaptionsState::Off);
        assert_eq!(off.state, "off");
        assert!(off.address.is_none() && off.error.is_none());
    }

    /// 停止分享时配置写不进：命令报错、服务保持原样；能写了再停一次就停掉。
    #[cfg(unix)]
    #[test]
    fn a_rejected_stop_leaves_the_sharing_service_as_it_was() {
        use std::os::unix::fs::PermissionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let config = crate::composition::config_svc::ConfigService::open(dir.path()).unwrap();
        let s = AppState::with_services(crate::composition::Services::new(
            config,
            Box::new(ptt_store::MemoryStore::new()),
            None,
            None,
        ));
        lan_captions_switch(&s, true).unwrap();
        // 有局域网地址时是 on，没有时是 failed；两种都不是 off。
        let before = s.lan_captions_status_dto();
        assert_ne!(before.state, "off");
        let lock = |mode| {
            std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(mode)).unwrap();
        };
        lock(0o500);
        assert!(lan_captions_switch(&s, false).is_err());
        lock(0o700);
        assert_eq!(s.lan_captions_status_dto(), before);
        lan_captions_switch(&s, false).unwrap();
        assert_eq!(s.lan_captions_status_dto().state, "off");
    }
}
