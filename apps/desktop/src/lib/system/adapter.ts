import { commands, events, type SystemSnapshotDto } from '$lib/bindings';
import { unwrap } from '$lib/ipc';
import defaultMockSnapshot from '../../../../../tests/fixtures/system_snapshot/listening_active.json';

export interface SystemAdapter {
  getSnapshot(): Promise<SystemSnapshotDto | null>;
  onSnapshot(cb: (snap: SystemSnapshotDto) => void): Promise<() => void>;
  setConfigWithSeq?(
    patch: Record<string, unknown>,
    localConfigSeq: number,
  ): Promise<Record<string, unknown> | null>;
  onFocus?(cb: () => void): Promise<() => void>;
}

async function tauriOnFocus(cb: () => void): Promise<() => void> {
  const mod = await import('@tauri-apps/api/window');
  const win = mod.getCurrentWindow();
  const offFocus = await win.onFocusChanged((e) => {
    if (e.payload) cb();
  });
  const onVisibility = () => {
    if (document.visibilityState === 'visible') cb();
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    offFocus();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

export const tauriSystemAdapter: SystemAdapter = {
  getSnapshot: async () => {
    try {
      return unwrap(await commands.systemSnapshotGet());
    } catch {
      return null;
    }
  },
  onSnapshot: (cb) => events.systemSnapshot.listen((e) => cb(e.payload.data)),
  setConfigWithSeq: async (patch, localConfigSeq) => {
    const res = unwrap(await commands.setConfigWithSeq(patch as never, localConfigSeq));
    return res && typeof res === 'object' ? (res as Record<string, unknown>) : null;
  },
  onFocus: tauriOnFocus,
};

export class MockSystemAdapter implements SystemAdapter {
  #current: SystemSnapshotDto | null;
  #listeners = new Set<(snap: SystemSnapshotDto) => void>();
  #focusListeners = new Set<() => void>();

  constructor(initial: SystemSnapshotDto | null = null) {
    this.#current = initial;
  }

  async getSnapshot(): Promise<SystemSnapshotDto | null> {
    return this.#current;
  }

  async onSnapshot(cb: (snap: SystemSnapshotDto) => void): Promise<() => void> {
    this.#listeners.add(cb);
    return () => {
      this.#listeners.delete(cb);
    };
  }

  async onFocus(cb: () => void): Promise<() => void> {
    this.#focusListeners.add(cb);
    return () => {
      this.#focusListeners.delete(cb);
    };
  }

  push(snap: SystemSnapshotDto): void {
    this.#current = snap;
    for (const cb of this.#listeners) cb(snap);
  }

  triggerFocus(): void {
    for (const cb of this.#focusListeners) cb();
  }
}

export function isMockMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('mock') === '1';
  } catch {
    return false;
  }
}

export function createDefaultSystemAdapter(): SystemAdapter {
  if (isMockMode()) {
    return new MockSystemAdapter(defaultMockSnapshot as SystemSnapshotDto);
  }
  return tauriSystemAdapter;
}
