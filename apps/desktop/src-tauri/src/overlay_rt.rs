//! 字幕浮层运行时（U8 15a）：把窗口原生样式与位置记忆接到真实窗口。
//!
//! - 启动：设置层级与跨 Space/全屏集合行为、共享可见性（`subtitle.hide_when_sharing`）、恢复位置记忆并在回落主屏时提示（N-039）。
//! - 轮询（60ms）：窗口几何稳定后写回 `subtitle.pos`（用户拖动才记，启动恢复不算）。
//!
//! 2026-11-25：字幕窗彻底移除点击穿透（票 speak-inline/02）后，穿透决策层一并删除；
//! 窗口始终整窗可点，运行时只做原生样式与位置。

use std::time::Duration;

use crate::overlay::{
    OverlayController, OverlayLevel, PositionMemory, Rect, SavedPosition, ScreenFollow,
    SpaceBehavior, VisibilityPolicy,
};

/// 轮询间隔（毫秒）。
pub const POLL_MS: u64 = 60;
/// 窗口位置稳定多少次轮询才写回位置记忆（约 1 秒，避免拖动过程中反复落盘）。
pub const PERSIST_STABLE_TICKS: u32 = 16;
/// 窗口几何连续不变多少次轮询才认为“拖动/缩放结束”（约 180ms）。
pub const MOVE_STILL_TICKS: u32 = 3;

/// 位置写回的去抖：窗口几何连续 `PERSIST_STABLE_TICKS` 次不变且与已记忆的不同，才算“用户移动完成”。
#[derive(Debug, Default)]
pub struct MoveSettle {
    last: Option<Rect>,
    stable: u32,
    persisted: Option<Rect>,
}

impl MoveSettle {
    /// 启动/程序性移动后调用：把当前几何当作已记忆，不触发写回。
    pub fn mark_persisted(&mut self, r: Rect) {
        self.persisted = Some(r);
        self.last = Some(r);
        self.stable = 0;
    }

    /// 喂入当前窗口几何；用户移动稳定后返回 `Some(几何)`（调用方写回位置记忆）。
    pub fn observe(&mut self, r: Rect) -> Option<Rect> {
        if self.last != Some(r) {
            self.last = Some(r);
            self.stable = 0;
            return None;
        }
        if self.persisted == Some(r) {
            return None;
        }
        self.stable += 1;
        if self.stable >= PERSIST_STABLE_TICKS {
            self.persisted = Some(r);
            self.stable = 0;
            return Some(r);
        }
        None
    }
}

/// 位置记忆的存取（配置 `subtitle.pos` ↔ `SavedPosition`）。
pub fn saved_position_from_config(cfg: &ptt_core::Config) -> Option<SavedPosition> {
    serde_json::from_value(cfg.get(ptt_core::cfg_keys::SUBTITLE_POS)?.clone()).ok()
}

/// 从配置读取 `subtitle.screen_follow`（非法值或缺失回落 `Fixed`）。
pub fn screen_follow_from_config(cfg: &ptt_core::Config) -> ScreenFollow {
    cfg.get_str(ptt_core::cfg_keys::SUBTITLE_SCREEN_FOLLOW)
        .map(ScreenFollow::from_config)
        .unwrap_or_default()
}

/// 执行一次“跟随显示器”轮询；发生重定位时返回 `true` 并通过 `settle.mark_persisted`
/// 抑制 `MoveSettle` 把跟随位置写回 `subtitle.pos`。
#[allow(clippy::too_many_arguments)]
fn step_screen_follow(
    ctrl: &mut OverlayController,
    settle: &mut MoveSettle,
    last: &mut Option<Rect>,
    last_follow: &mut ScreenFollow,
    follow: ScreenFollow,
    moving: bool,
    rect: Rect,
    saved: Option<SavedPosition>,
    monitors: &[crate::overlay::Monitor],
    cursor: Option<(f64, f64)>,
    meeting: Option<Rect>,
) -> bool {
    let switched_to_fixed = follow == ScreenFollow::Fixed && *last_follow != ScreenFollow::Fixed;
    *last_follow = follow;
    if moving || (follow == ScreenFollow::Fixed && !switched_to_fixed) {
        return false;
    }
    let mut memory = PositionMemory::new(saved);
    if let Some(r) = ctrl.place_following(
        &mut memory,
        (rect.w, rect.h),
        monitors,
        follow,
        cursor,
        meeting,
    ) {
        let new_rect = Rect {
            x: r.placement.x,
            y: r.placement.y,
            ..rect
        };
        settle.mark_persisted(new_rect);
        *last = Some(new_rect);
        return true;
    }
    false
}

/// 从配置取共享隐藏开关。字幕窗点击穿透已彻底移除（2026-11-25），窗口恒整窗可点。
/// 旧 `subtitle.click_through` 档位在读配置时已删除（`ptt_core::migrate::apply_click_through_removal`）。
pub fn hide_from_capture(cfg: &ptt_core::Config) -> bool {
    cfg.get_bool(ptt_core::cfg_keys::SUBTITLE_HIDE_WHEN_SHARING)
        .unwrap_or(true)
}

/// 启动恢复位置的结果：要移动到的位置 + 是否需提示“已移到主屏”。
pub fn plan_restore(
    saved: Option<SavedPosition>,
    size: (f64, f64),
    monitors: &[crate::overlay::Monitor],
) -> Option<crate::overlay::ResolvedPlacement> {
    PositionMemory::new(saved).resolve(size, monitors)
}

/// 窗口当前几何（逻辑像素、全局坐标）。
pub(crate) fn window_rect<R: tauri::Runtime>(w: &tauri::WebviewWindow<R>) -> Option<Rect> {
    let sf = w.scale_factor().ok()?.max(0.1);
    let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
    Some(Rect {
        x: f64::from(p.x) / sf,
        y: f64::from(p.y) / sf,
        w: f64::from(s.width) / sf,
        h: f64::from(s.height) / sf,
    })
}

/// 启动运行时并开始轮询（应用 setup 末尾、常驻窗口创建之后调用一次）。窗口不存在时静默跳过。
pub fn spawn(app: &tauri::AppHandle) {
    use tauri::Manager;
    let label = crate::windows::WindowKind::Overlay.spec().label;
    let Some(state) = app.try_state::<crate::ipc::AppState>() else {
        return;
    };
    let cfg = state.services().config.get();
    let panel = crate::platform::overlay_panel(app, label);
    panel.set_level(OverlayLevel::default());
    panel.set_space_behavior(&SpaceBehavior::OVERLAY);
    panel.set_hidden_from_capture(hide_from_capture(&cfg));

    // 恢复位置记忆（回落主屏时提示一次，N-039）。
    let mut settle = MoveSettle::default();
    if let Some(w) = app.get_webview_window(label) {
        if let Some(rect) = window_rect(&w) {
            let plan = plan_restore(
                saved_position_from_config(&cfg),
                (rect.w, rect.h),
                &crate::platform::app_monitors(app),
            );
            if let Some(r) = plan {
                let _ = w.set_position(tauri::LogicalPosition::new(r.placement.x, r.placement.y));
                if r.notify_moved_to_main {
                    // G15：raw 事件 `overlay_relocated`，前端（V2-2b `OverlayWindow`）以它出“字幕窗已移到主屏”toast，
                    // 所以不再另发后端 `quick://toast`（否则出两次）；不改 `subtitle.pos`。
                    let _ = tauri::Emitter::emit(
                        app,
                        crate::overlay_events::OVERLAY_RELOCATED_EVENT,
                        crate::overlay_events::RelocatedPayload::SCREEN_MISSING,
                    );
                }
                settle.mark_persisted(Rect {
                    x: r.placement.x,
                    y: r.placement.y,
                    ..rect
                });
            } else {
                settle.mark_persisted(rect);
            }
        }
    }

    let mut ctrl =
        OverlayController::new(std::sync::Arc::clone(&panel), VisibilityPolicy::default());
    let mut last_follow = screen_follow_from_config(&cfg);
    let mut cached_follow = last_follow;
    let mut cached_hide = hide_from_capture(&cfg);
    let mut last_applied_hide: Option<bool> = None;
    let mut last_cfg_ver: u64 = 0;
    let h = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut iv = tokio::time::interval(Duration::from_millis(POLL_MS));
        // 用户拖动/缩放中：窗口几何仍在变化。与旧 `OverlayCore` 同口径，静止 [`MOVE_STILL_TICKS`] 次算结束。
        let mut last: Option<Rect> = None;
        let mut moving = false;
        let mut still_ticks: u32 = 0;
        loop {
            iv.tick().await;
            let Some(w) = h.get_webview_window(label) else {
                continue;
            };
            // 隐藏中的窗口不轮询（也不写位置）。
            if !w.is_visible().unwrap_or(false) {
                continue;
            }
            let Some(rect) = window_rect(&w) else {
                continue;
            };
            if last != Some(rect) {
                if last.is_some() {
                    still_ticks = 0;
                    moving = true;
                }
                last = Some(rect);
            } else if moving {
                still_ticks += 1;
                if still_ticks >= MOVE_STILL_TICKS {
                    moving = false;
                    still_ticks = 0;
                }
            }
            let Some(state) = h.try_state::<crate::ipc::AppState>() else {
                continue;
            };
            let ver = state.services().config.version();
            if ver != last_cfg_ver {
                last_cfg_ver = ver;
                let cfg = state.services().config.get();
                cached_hide = hide_from_capture(&cfg);
                cached_follow = screen_follow_from_config(&cfg);
            }
            if last_applied_hide != Some(cached_hide) {
                panel.set_hidden_from_capture(cached_hide);
                last_applied_hide = Some(cached_hide);
            }
            let follow = cached_follow;
            let relocated = if !moving
                && (follow != ScreenFollow::Fixed || last_follow != ScreenFollow::Fixed)
            {
                let monitors = crate::windows::work_areas_of(&h);
                let cursor = (follow == ScreenFollow::FollowCursor)
                    .then(crate::platform::cursor_position)
                    .flatten();
                let meeting = (follow == ScreenFollow::FollowMeeting)
                    .then(crate::platform::frontmost_window_bounds)
                    .flatten();
                step_screen_follow(
                    &mut ctrl,
                    &mut settle,
                    &mut last,
                    &mut last_follow,
                    follow,
                    moving,
                    rect,
                    saved_position_from_config(&cfg),
                    &monitors,
                    cursor,
                    meeting,
                )
            } else {
                last_follow = follow;
                false
            };
            if !relocated {
                if let Some(moved) = settle.observe(rect) {
                    persist_position(&state, moved, &crate::platform::app_monitors(&h));
                }
            }
        }
    });
}

/// 用户拖动稳定后写回 `subtitle.pos`（失败只记日志，不影响窗口）。
pub fn persist_position(
    state: &crate::ipc::AppState,
    win: Rect,
    monitors: &[crate::overlay::Monitor],
) {
    let Some(pos) = crate::overlay::save_position(win, monitors) else {
        return;
    };
    let Ok(v) = serde_json::to_value(&pos) else {
        return;
    };
    let patch = serde_json::json!({ "subtitle": { "pos": v } });
    if let Err(e) = state.services().config.set_patch(&patch) {
        tracing::warn!(target: "ptt::app", err = %e, "persist overlay position failed");
    }
}

/// 用户缩放后写回 `subtitle.size` **与按屏记忆** `subtitle.screen_sizes.<monitor_id>`
/// （N-187 / 票 07 验收 P1-5；已折算逻辑像素、取整、夹紧）。宽度决定字号，所以每屏记住宽高
/// 就等于「宽度/字号按屏各一套」。全局 `size` 仍写最新值（回退与旧版本兼容）；按屏条目
/// 深合并写入，不会覆盖其它屏。值与两处记忆都一样时不写；失败只记日志。
pub fn persist_size(state: &crate::ipc::AppState, size: (i64, i64), monitor_id: Option<&str>) {
    let (w, h) = (size.0 as f64, size.1 as f64);
    let (same_global, same_screen) = {
        let cfg = state.services().config.get();
        let same_global = cfg.get_f64(ptt_core::cfg_keys::SUBTITLE_SIZE_W) == Some(w)
            && cfg.get_f64(ptt_core::cfg_keys::SUBTITLE_SIZE_H) == Some(h);
        let same_screen = monitor_id.is_none_or(|id| {
            cfg.get(ptt_core::cfg_keys::SUBTITLE_SCREEN_SIZES)
                .and_then(|m| m.get(id))
                .is_some_and(|v| {
                    v.get("w").and_then(|x| x.as_f64()) == Some(w)
                        && v.get("h").and_then(|x| x.as_f64()) == Some(h)
                })
        });
        (same_global, same_screen)
    };
    if same_global && same_screen {
        return;
    }
    let mut patch = serde_json::json!({ "subtitle": { "size": { "w": size.0, "h": size.1 } } });
    if let Some(id) = monitor_id {
        if let Some(subtitle) = patch.get_mut("subtitle").and_then(|v| v.as_object_mut()) {
            let mut screens = serde_json::Map::new();
            screens.insert(
                id.to_string(),
                serde_json::json!({ "w": size.0, "h": size.1 }),
            );
            subtitle.insert("screen_sizes".into(), serde_json::Value::Object(screens));
        }
    }
    if let Err(e) = state.services().config.set_patch(&patch) {
        tracing::warn!(target: "ptt::app", err = %e, "persist overlay size failed");
    }
}

/// 收起态单行胶囊右侧拖拽后只写回 `subtitle.collapsed_width`（360..=960），
/// 绝不写 `subtitle.size` 与 `subtitle.screen_sizes`。值未变时不写。
pub fn persist_collapsed_width(state: &crate::ipc::AppState, width: i64) {
    let clamped = width.clamp(360, 960);
    let same = state
        .services()
        .config
        .get()
        .get_i64(ptt_core::cfg_keys::SUBTITLE_COLLAPSED_WIDTH)
        == Some(clamped);
    if same {
        return;
    }
    let patch = serde_json::json!({ "subtitle": { "collapsed_width": clamped } });
    if let Err(e) = state.services().config.set_patch(&patch) {
        tracing::warn!(target: "ptt::app", err = %e, "persist overlay collapsed width failed");
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod follow_tests {
    use super::*;
    use crate::overlay::{Monitor, FOLLOW_OBSERVATIONS};
    use crate::platform::OverlayPanel;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct MockPanel {
        moves: Mutex<Vec<(f64, f64)>>,
    }

    impl OverlayPanel for MockPanel {
        fn show(&self) {}
        fn hide(&self) {}
        fn set_level(&self, _level: OverlayLevel) {}
        fn restore_position(&self, _pos: &SavedPosition) {}
        fn move_to(&self, x: f64, y: f64) {
            self.moves.lock().unwrap().push((x, y));
        }
        fn set_space_behavior(&self, _behavior: &SpaceBehavior) {}
        fn set_hidden_from_capture(&self, _hidden: bool) {}
    }

    fn monitors() -> Vec<Monitor> {
        vec![
            Monitor {
                id: "A".into(),
                frame: Rect {
                    x: 0.0,
                    y: 0.0,
                    w: 1920.0,
                    h: 1080.0,
                },
                primary: true,
            },
            Monitor {
                id: "B".into(),
                frame: Rect {
                    x: 1920.0,
                    y: 0.0,
                    w: 1920.0,
                    h: 1080.0,
                },
                primary: false,
            },
        ]
    }

    #[test]
    fn screen_follow_from_config_parses_all_modes() {
        let cfg_cursor = ptt_core::Config::from_value(
            serde_json::json!({ "subtitle": { "screen_follow": "follow_cursor" } }),
        )
        .unwrap();
        assert_eq!(
            screen_follow_from_config(&cfg_cursor),
            ScreenFollow::FollowCursor
        );

        let cfg_meeting = ptt_core::Config::from_value(
            serde_json::json!({ "subtitle": { "screen_follow": "follow_meeting" } }),
        )
        .unwrap();
        assert_eq!(
            screen_follow_from_config(&cfg_meeting),
            ScreenFollow::FollowMeeting
        );

        let cfg_default = ptt_core::Config::from_value(serde_json::json!({})).unwrap();
        assert_eq!(screen_follow_from_config(&cfg_default), ScreenFollow::Fixed);
    }

    #[test]
    fn step_screen_follow_relocates_and_marks_settle_persisted() {
        let panel = Arc::new(MockPanel::default());
        let mut ctrl = OverlayController::new(panel.clone(), VisibilityPolicy::default());
        let mut settle = MoveSettle::default();
        let initial = Rect {
            x: 660.0,
            y: 832.0,
            w: 600.0,
            h: 200.0,
        };
        settle.mark_persisted(initial);
        let mut last = Some(initial);
        let mut last_follow = ScreenFollow::FollowCursor;
        let mons = monitors();
        let saved = Some(SavedPosition {
            monitor_id: "A".into(),
            rel_x: 660.0,
            rel_y: 832.0,
        });

        // 首次观测建立基线（留在 A 屏）
        assert!(step_screen_follow(
            &mut ctrl,
            &mut settle,
            &mut last,
            &mut last_follow,
            ScreenFollow::FollowCursor,
            false,
            initial,
            saved.clone(),
            &mons,
            Some((100.0, 100.0)),
            None,
        ));
        // 光标移到 B 屏：需连续 FOLLOW_OBSERVATIONS 次才切屏
        let mut relocated = false;
        for _ in 0..FOLLOW_OBSERVATIONS {
            relocated = step_screen_follow(
                &mut ctrl,
                &mut settle,
                &mut last,
                &mut last_follow,
                ScreenFollow::FollowCursor,
                false,
                initial,
                saved.clone(),
                &mons,
                Some((2100.0, 200.0)),
                None,
            );
        }
        assert!(relocated);
        let new_rect = last.unwrap();
        assert!(new_rect.x >= 1920.0, "应重定位到 B 屏");
        // MoveSettle 已被标记为已记忆：连续观察新位置不会触发 persist_position
        for _ in 0..(PERSIST_STABLE_TICKS + 4) {
            assert_eq!(settle.observe(new_rect), None);
        }
    }
}
