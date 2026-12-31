//! 组合根装配测试·会前自检（U8 15b，「会前自检」）：真实 `compose`（真实配置服务与权限/虚拟麦/电源服务）+ mock 平台。
//! 探测输入来自平台服务本身（不手传布尔）：改平台状态，自检结果随之改变；探测不到不当通过。

use crate::common;
use common::*;

use ptt_app::preflight::{collect, evaluate, Loop};
use ptt_platform::device_events::DeviceInventory;
use ptt_platform::{DeviceId, PermKind, PermState, Transport, VmicState};

fn level(r: &ptt_app::preflight::PreflightReport, id: &str) -> String {
    r.items.iter().find(|i| i.id == id).unwrap().level.clone()
}

#[tokio::test]
async fn e2e_wiring_preflight_reads_real_platform_services() {
    let r = rig(Opts::default()).await;
    // mock 能力表没有系统音频预检；这里按 macOS 真实声明（`system_audio_perm_precheck=true`）取输入

    let cfg = r.root.state.services().config.get();
    let inv = |out_t: Transport| DeviceInventory {
        devices: vec![
            ptt_platform::AudioDevice {
                id: DeviceId("in".into()),
                uid: "in".into(),
                name: "内置麦克风".into(),
                is_input: true,
                is_output: false,
                transport: Transport::BuiltIn,
            },
            ptt_platform::AudioDevice {
                id: DeviceId("out".into()),
                uid: "out".into(),
                name: "输出".into(),
                is_input: false,
                is_output: true,
                transport: out_t,
            },
        ],
        default_input: Some(DeviceId("in".into())),
        default_output: Some(DeviceId("out".into())),
    };

    // 平台状态：麦克风已授权、系统音频被拒、虚拟麦缺失、默认输出是虚拟声卡
    r.mock
        .perms
        .set_state(PermKind::Microphone, PermState::Granted);
    r.mock
        .perms
        .set_state(PermKind::SystemAudio, PermState::Denied);
    r.mock.vmic.set_state(VmicState::Missing);
    let i = collect(
        &r._svc,
        true,
        Some(inv(Transport::Virtual)),
        Some(true),
        None,
    );
    let rep = evaluate(&i, &cfg);
    assert_eq!(level(&rep, "mic_perm"), "ok");
    assert_eq!(level(&rep, "system_audio_perm"), "bad");
    assert_eq!(level(&rep, "virtual_mic"), "bad");
    assert_eq!(level(&rep, "output_device"), "bad");
    assert_eq!(level(&rep, "loopback"), "warn", "没测过回环不能算通过");
    assert_eq!(rep.overall, "bad");

    // 修好：授权、装好虚拟麦、输出改内置、回环通
    r.mock
        .perms
        .set_state(PermKind::SystemAudio, PermState::Granted);
    r.mock.vmic.set_state(VmicState::Present {
        device_id: DeviceId("bh".into()),
    });
    let i = collect(
        &r._svc,
        true,
        Some(inv(Transport::BuiltIn)),
        Some(true),
        Some(Loop::Level(-10.5)),
    );
    let rep = evaluate(&i, &cfg);
    assert_eq!(level(&rep, "system_audio_perm"), "ok");
    assert_eq!(level(&rep, "virtual_mic"), "ok");
    assert_eq!(level(&rep, "output_device"), "ok");
    assert_eq!(level(&rep, "loopback"), "ok");
    assert_eq!(level(&rep, "mic_perm"), "ok");

    // 读不到设备清单：unknown，不是通过
    let rep = evaluate(&collect(&r._svc, true, None, None, None), &cfg);
    assert_eq!(level(&rep, "input_device"), "unknown");
    assert_eq!(level(&rep, "models"), "unknown");
    r.shutdown();
}
