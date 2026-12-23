// 跨窗口派生状态的 store 装配：每个 Tauri 窗口各自实例化一份，但都订阅同一份 Rust 真源
// （`tray_state` 事件 + `ConfigStore`），调用同一个 `deriveSharedState`，所以结论逐字一致。
// 禁止在窗口内存真值或另写判断逻辑（docs/design/DESIGN.md §5.1）。
//
// 票 02：`config://changed` 统一委托 `ConfigStore` 订阅；窗口获焦 / 从隐藏恢复时
// 主动重拉配置与 tray 快照，兜住失焦期间漏掉的广播（不是轮询）。
import type { SystemSnapshotDto } from '$lib/bindings';
import { tauriQuickApi, tauriQuickEvents } from '$lib/quick/api';
import { tauriSystemAdapter } from '$lib/system/adapter';
import { SystemStore } from '$lib/system/store.svelte';
import { deriveViewModel } from '$lib/system/view-model';
import { ConfigStore, getSharedConfigStore } from './config.svelte';
import {
  affectsDerived,
  deriveSharedState,
  fromBackend,
  EMPTY_SHARED_INPUT,
  type BackendTray,
  type SharedDerivedState,
} from './shared-derived';

export interface SharedStateApi {
  /** `get_config` 快照（嵌套 JSON）；读不到返回 null。 */
  getConfig(): Promise<Record<string, unknown> | null>;
  /** `tray_state` 聚合状态事件；返回取消订阅函数。 */
  onTrayState(cb: (tray: BackendTray) => void): Promise<() => void>;
  /** `config://changed` 广播（`paths` = 本次变化的配置路径）。可选：旧装配 / 测试可省。 */
  onConfigChanged?(cb: (paths: string[]) => void): Promise<() => void>;
  /** 窗口获焦 / 从隐藏恢复；用于漏广播后的兜底重读。可选。 */
  onFocus?(cb: () => void): Promise<() => void>;
  /** 主动拉一次 tray 快照（获焦兜底用）。可选。 */
  getTrayState?(): Promise<BackendTray | null>;
  /** 控制面单一真源快照事件（Item 262 Step 3 Thin Facade）。可选。 */
  onSystemSnapshot?(cb: (snap: SystemSnapshotDto) => void): Promise<() => void>;
  /** 主动拉一次控制面单一真源快照。可选。 */
  getSystemSnapshot?(): Promise<SystemSnapshotDto | null>;
}

/** Tauri 窗口获焦 / 重新可见的回调来源；非 Tauri 环境（测试注入）不会走到这里。 */
async function tauriOnFocus(cb: () => void): Promise<() => void> {
  const mod = await import('@tauri-apps/api/window');
  const win = mod.getCurrentWindow();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const trigger = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      cb();
    }, 200);
  };
  const offFocus = await win.onFocusChanged((e) => {
    if (e.payload) trigger();
  });
  // Tauri 的 hide/show 不一定改焦点：再用 visibilitychange 兜一层，200ms 去抖合并连续触发。
  const onVisibility = () => {
    if (document.visibilityState === 'visible') trigger();
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    if (timer !== undefined) clearTimeout(timer);
    offFocus();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** 生产装配：复用快捷操作体系既有的 IPC / 事件接线，不新增后端契约。 */
export const tauriSharedStateApi: SharedStateApi = {
  getConfig: () => tauriQuickApi.getConfig(),
  getTrayState: () => tauriQuickApi.trayState(),
  onTrayState: (cb) => tauriQuickEvents.trayState(cb),
  onConfigChanged: (cb) =>
    tauriQuickEvents.configChanged
      ? tauriQuickEvents.configChanged((p) => cb(p.paths))
      : Promise.resolve(() => {}),
  onFocus: tauriOnFocus,
  onSystemSnapshot: tauriSystemAdapter.onSnapshot,
  getSystemSnapshot: tauriSystemAdapter.getSnapshot,
};

export class SharedStateStore {
  /** 唯一派生结论；窗口只读它渲染。 */
  derived = $state<SharedDerivedState>(deriveSharedState(EMPTY_SHARED_INPUT));

  /** 最近一次配置快照（只读，委托 ConfigStore）；面板设备 / 语言 / 音色组与首页同源读它（票 47）。 */
  get config(): Record<string, unknown> | null {
    return this.configStore.config;
  }

  /** 票 13：`get_config` 读取态（委托 ConfigStore）；不是 ready 时面板不得按默认值 / 旧值渲染。 */
  get configState(): 'loading' | 'ready' | 'failed' {
    return this.configStore.state;
  }

  /** 麦克风或系统声音权限明确被拒（票 76）：面板据此在受限结论下给「重启同传箱」。 */
  permissionDenied = $state(false);

  /** 只有麦克风被拒（`tray_state.pill.micPerm === "denied"`）：说组据此降级并写明原因（票 #132 PERM-3）。 */
  micDenied = $state(false);

  /** 窗口获焦 / 从隐藏恢复的次数（票 29）；面板据此在每次重新显示时重新定位记录组。 */
  displaySeq = $state(0);

  /** 最近一次 `tray_state` 快照（供面板复用，避免重复订阅）。 */
  tray = $state<BackendTray | null>(null);

  readonly configStore: ConfigStore;
  readonly systemStore: SystemStore;

  #api: SharedStateApi;
  #offs: Array<() => void> = [];

  constructor(api: SharedStateApi = tauriSharedStateApi, configStore?: ConfigStore) {
    this.#api = api;
    this.systemStore = new SystemStore({
      getSnapshot: () => this.#api.getSystemSnapshot?.() ?? Promise.resolve(null),
      onSnapshot: (cb) => this.#api.onSystemSnapshot?.(cb) ?? Promise.resolve(() => {}),
    });
    this.configStore =
      configStore ??
      (api === tauriSharedStateApi
        ? getSharedConfigStore()
        : new ConfigStore(
            {
              getConfig: () => this.#api.getConfig(),
              onConfigChanged: this.#api.onConfigChanged,
            },
            { shouldReloadOnPaths: affectsDerived },
          ));
  }

  /** 应用一份配置快照，按当前 tray 重算。null = 没读到真值（unknown），不算 ready。 */
  setConfig(config: Record<string, unknown> | null): void {
    this.configStore.applySnapshot(config);
  }

  /** 应用一条 `tray_state`，按当前配置重算。 */
  applyTray(tray: BackendTray): void {
    this.tray = tray;
    this.#recompute();
  }

  /** 应用控制面单一真源快照 `system_snapshot`（Thin Facade 路径）。 */
  applySystemSnapshot(snap: SystemSnapshotDto): void {
    if (!this.systemStore.applySnapshot(snap)) return;
    const vm = deriveViewModel(snap);
    this.derived = vm.shared;
    this.micDenied = vm.micDenied;
    this.permissionDenied = vm.permissionDenied;
  }

  /** 先订阅再取快照：两者都到齐前按最保守输入显示。返回是否读到配置。 */
  async init(): Promise<boolean> {
    this.#offs.push(await this.#api.onTrayState((tray) => this.applyTray(tray)));
    if (this.#api.onSystemSnapshot) {
      this.#offs.push(
        await this.#api.onSystemSnapshot((snap) => this.applySystemSnapshot(snap)),
      );
    }
    this.#offs.push(this.configStore.subscribe(() => this.#recompute()));
    this.#offs.push(this.configStore.start());
    await this.configStore.whenStarted();
    if (this.#api.onFocus) {
      this.#offs.push(
        await this.#api.onFocus(() => {
          this.displaySeq += 1;
          void this.refresh();
        }),
      );
    }
    if (this.#api.getSystemSnapshot) {
      try {
        const sysSnap = await this.#api.getSystemSnapshot();
        if (sysSnap) this.applySystemSnapshot(sysSnap);
      } catch {
        /* fallback to tray_state */
      }
    }
    const tray = await this.#pullTray();
    if (tray) this.applyTray(tray);
    const config = await this.configStore.load();
    return config !== null;
  }

  /** 获焦 / 从隐藏恢复的兜底：重拉配置与快照，覆盖失焦期间漏掉的广播。 */
  async refresh(): Promise<void> {
    let gotSystemSnapshot = false;
    if (this.#api.getSystemSnapshot) {
      try {
        const sysSnap = await this.#api.getSystemSnapshot();
        if (sysSnap) {
          this.applySystemSnapshot(sysSnap);
          gotSystemSnapshot = true;
        }
      } catch {
        /* ignore */
      }
    }
    if (!gotSystemSnapshot) {
      const tray = await this.#pullTray();
      if (tray) this.applyTray(tray);
    }
    await this.configStore.load();
  }

  /** 取消订阅（窗口卸载时）。 */
  dispose(): void {
    this.#offs.forEach((off) => off());
    this.#offs = [];
  }

  reset(): void {
    this.dispose();
    this.tray = null;
    this.systemStore.reset();
    this.configStore.reset();
    this.derived = deriveSharedState(EMPTY_SHARED_INPUT);
  }

  async #pullTray(): Promise<BackendTray | null> {
    if (!this.#api.getTrayState) return null;
    try {
      return await this.#api.getTrayState();
    } catch {
      return null;
    }
  }

  #recompute(): void {
    if (this.systemStore.snapshot !== null) {
      const vm = deriveViewModel(this.systemStore.snapshot);
      this.derived = vm.shared;
      this.micDenied = vm.micDenied;
      this.permissionDenied = vm.permissionDenied;
      return;
    }
    if (this.tray === null) return;
    this.derived = deriveSharedState(fromBackend({ tray: this.tray, config: this.configStore.config }));
    this.micDenied = this.tray.pill?.micPerm === 'denied';
    this.permissionDenied = this.micDenied || this.tray.health === 'perm_lost';
  }
}

/** 每个窗口调用一次，得到自己的实例（各自 JS 上下文，但读同一后端来源）。 */
export function createSharedState(
  api: SharedStateApi = tauriSharedStateApi,
  configStore?: ConfigStore,
): SharedStateStore {
  return new SharedStateStore(api, configStore);
}
