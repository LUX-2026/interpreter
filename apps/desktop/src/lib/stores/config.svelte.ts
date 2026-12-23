// 单一配置真值源（ConfigStore）：统一收口 getConfig / setConfig / config://changed 订阅、
// 并发去重、失败回退与焦点兜底刷新。各域（Home / Settings / Panel / Overlay）只通过适配器读写它。
import { listen } from '@tauri-apps/api/event';
import { commands } from '$lib/bindings';
import { IpcError, unwrap } from '$lib/ipc';
import { configKnown, type ReadState } from '$lib/link/readiness';

export type ConfigView = Record<string, unknown>;
export type ConfigState = ReadState;

export interface ConfigTransport {
  getConfig(): Promise<ConfigView | null>;
  setConfig?(patch: Record<string, unknown>): Promise<ConfigView | null>;
  setConfigWithSeq?(patch: Record<string, unknown>, localConfigSeq: number): Promise<ConfigView | null>;
  onConfigChanged?(cb: (paths: string[]) => void): Promise<() => void>;
  onFocus?(cb: () => void): Promise<() => void>;
}

export interface ConfigStoreOptions {
  /** Optional filter for `config://changed` paths; returning false skips reload. */
  shouldReloadOnPaths?: (paths: string[]) => boolean;
  /** Optional listener invoked whenever config snapshot/state is updated. */
  onSnapshot?: (config: ConfigView | null, state: ConfigState) => void;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function mergeOptimistic(base: ConfigView, patch: Record<string, unknown>): ConfigView {
  const next: ConfigView = { ...base };
  for (const [key, val] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const prevVal = next[key];
    if (isPlainObject(val) && isPlainObject(prevVal)) {
      next[key] = mergeOptimistic(prevVal, val);
    } else {
      next[key] = val;
    }
  }
  return next;
}

function buildPatchFromPath(path: string, value: unknown): Record<string, unknown> {
  const parts = path.split('.').filter((p) => p.length > 0);
  if (parts.length === 0) {
    throw new Error('Invalid config path: empty');
  }
  for (const part of parts) {
    if (FORBIDDEN_KEYS.has(part)) {
      throw new Error(`Invalid config path segment: ${part}`);
    }
  }
  const root: Record<string, unknown> = {};
  let cursor = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    if (key === undefined) continue;
    const next: Record<string, unknown> = {};
    cursor[key] = next;
    cursor = next;
  }
  const leaf = parts[parts.length - 1];
  if (leaf !== undefined) {
    cursor[leaf] = value;
  }
  return root;
}

function toErrorMessage(err: unknown): string {
  if (err instanceof IpcError) return err.dto.user_message || err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}

export const tauriConfigTransport: ConfigTransport = {
  getConfig: async () => {
    const res = unwrap(await commands.getConfig());
    return configKnown(res as ConfigView | null) ? (res as ConfigView) : null;
  },
  setConfig: async (patch) => {
    const res = unwrap(await commands.setConfig(patch as never));
    return configKnown(res as ConfigView | null) ? (res as ConfigView) : null;
  },
  setConfigWithSeq: async (patch, localConfigSeq) => {
    const res = unwrap(await commands.setConfigWithSeq(patch as never, localConfigSeq));
    return configKnown(res as ConfigView | null) ? (res as ConfigView) : null;
  },
  onConfigChanged: (cb) => listen<{ paths: string[] }>('config://changed', (e) => cb(e.payload.paths)),
};

export class ConfigStore {
  config = $state<ConfigView | null>(null);
  state = $state<ConfigState>('loading');
  error = $state<string | null>(null);
  lastError = $state<unknown>(null);

  readonly #transport: ConfigTransport;
  readonly #shouldReloadOnPaths?: (paths: string[]) => boolean;
  readonly #onSnapshot?: (config: ConfigView | null, state: ConfigState) => void;

  #confirmedConfig: ConfigView | null = null;
  #confirmedState: ConfigState = 'loading';
  #inFlightLoad: Promise<ConfigView | null> | null = null;
  #loadGen = 0;
  #writeSeq = 0;
  #localChangedPending = 0;
  #startCount = 0;
  #subscriptionGen = 0;
  #offs: Array<() => void> = [];
  #startPromise: Promise<void> | null = null;
  #listeners: Array<(config: ConfigView | null, state: ConfigState) => void> = [];

  constructor(transport: ConfigTransport = tauriConfigTransport, options: ConfigStoreOptions = {}) {
    this.#transport = transport;
    this.#shouldReloadOnPaths = options.shouldReloadOnPaths;
    this.#onSnapshot = options.onSnapshot;
  }

  /** Subscribe to snapshot/state updates; returns an unsubscribe callback. */
  subscribe(cb: (config: ConfigView | null, state: ConfigState) => void): () => void {
    this.#listeners.push(cb);
    return () => {
      this.#listeners = this.#listeners.filter((fn) => fn !== cb);
    };
  }

  #notifySnapshot(): void {
    this.#onSnapshot?.(this.config, this.state);
    for (const cb of this.#listeners) {
      cb(this.config, this.state);
    }
  }

  /** Apply an externally obtained snapshot (or null for failed/unknown). */
  applySnapshot(config: ConfigView | null): void {
    if (configKnown(config)) {
      this.#confirmedConfig = config;
      this.#confirmedState = 'ready';
      this.config = config;
      this.state = 'ready';
      this.error = null;
      this.lastError = null;
    } else {
      this.#confirmedConfig = null;
      this.#confirmedState = 'failed';
      this.config = null;
      this.state = 'failed';
    }
    this.#notifySnapshot();
  }

  /** Load full config snapshot with concurrent request deduplication. */
  load(): Promise<ConfigView | null> {
    if (this.#inFlightLoad) return this.#inFlightLoad;
    const seqAtStart = this.#writeSeq;
    const loadGen = ++this.#loadGen;
    const run = (async (): Promise<ConfigView | null> => {
      try {
        const next = await this.#transport.getConfig();
        if (seqAtStart !== this.#writeSeq) return this.config;
        if (configKnown(next)) {
          this.#confirmedConfig = next;
          this.#confirmedState = 'ready';
          this.config = next;
          this.state = 'ready';
          this.error = null;
          this.lastError = null;
        } else {
          this.#confirmedConfig = null;
          this.#confirmedState = 'failed';
          this.config = null;
          this.state = 'failed';
          this.error = null;
          this.lastError = null;
        }
        this.#notifySnapshot();
        return this.config;
      } catch (err) {
        if (seqAtStart !== this.#writeSeq) return this.config;
        this.#confirmedConfig = null;
        this.#confirmedState = 'failed';
        this.config = null;
        this.state = 'failed';
        this.error = toErrorMessage(err);
        this.lastError = err;
        this.#notifySnapshot();
        return null;
      } finally {
        if (this.#loadGen === loadGen) {
          this.#inFlightLoad = null;
        }
      }
    })();
    this.#inFlightLoad = run;
    return run;
  }

  /** Apply a JSON merge patch with optimistic preview and automatic rollback on failure. */
  async patch(
    patch: Record<string, unknown>,
    options?: { localConfigSeq?: number },
  ): Promise<ConfigView | null> {
    if (!this.#transport.setConfig && !this.#transport.setConfigWithSeq) {
      throw new Error('ConfigTransport.setConfig is not configured');
    }
    this.#writeSeq += 1;
    const seq = this.#writeSeq;
    const txSeq = options?.localConfigSeq ?? seq;

    if (this.config !== null) {
      this.config = mergeOptimistic(this.config, patch);
    }

    try {
      const next = this.#transport.setConfigWithSeq
        ? await this.#transport.setConfigWithSeq(patch, txSeq)
        : await this.#transport.setConfig!(patch);
      if (seq !== this.#writeSeq) {
        if (!configKnown(next)) void this.load();
        return configKnown(next) ? next : null;
      }
      if (configKnown(next)) {
        this.#localChangedPending += 1;
        this.#confirmedConfig = next;
        this.#confirmedState = 'ready';
        this.config = next;
        this.state = 'ready';
        this.error = null;
        this.lastError = null;
        this.#notifySnapshot();
        return next;
      }
      this.config = this.#confirmedConfig;
      this.state = this.#confirmedState;
      this.error = null;
      this.lastError = null;
      this.#notifySnapshot();
      return null;
    } catch (err) {
      if (seq !== this.#writeSeq) {
        void this.load();
        return null;
      }
      this.config = this.#confirmedConfig;
      this.state = this.#confirmedState;
      this.error = toErrorMessage(err);
      this.lastError = err;
      this.#notifySnapshot();
      return null;
    }
  }

  /** Convenience helper to patch a dotted config path (e.g. `speak.mode`). */
  patchPath(path: string, value: unknown): Promise<ConfigView | null> {
    return this.patch(buildPatchFromPath(path, value));
  }

  /** Returns true once for each local `patch()` commit so `config://changed` listeners can skip redundant `get_config`. */
  consumeLocalChanged(): boolean {
    if (this.#localChangedPending <= 0) return false;
    this.#localChangedPending -= 1;
    return true;
  }

  /** Start the single `config://changed` (and optional focus) subscription. Ref-counted. */
  start(): () => void {
    this.#startCount += 1;
    if (this.#startCount === 1) {
      const gen = ++this.#subscriptionGen;
      this.#startPromise = this.#subscribe(gen);
      this.#startPromise.catch(() => {});
    }
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.#startCount = Math.max(0, this.#startCount - 1);
      if (this.#startCount === 0) {
        this.#subscriptionGen += 1;
        this.#teardown();
      }
    };
  }

  /** Await completion of the active `start()` subscription setup. */
  async whenStarted(): Promise<void> {
    if (this.#startPromise) {
      await this.#startPromise;
    }
  }

  /** Reset local snapshot/state back to initial `loading` state. */
  reset(): void {
    this.#writeSeq += 1;
    this.#inFlightLoad = null;
    this.#confirmedConfig = null;
    this.#confirmedState = 'loading';
    this.config = null;
    this.state = 'loading';
    this.error = null;
    this.lastError = null;
  }

  async #subscribe(gen: number): Promise<void> {
    const tasks: Array<Promise<void>> = [];

    if (this.#transport.onConfigChanged) {
      tasks.push(
        this.#transport
          .onConfigChanged((paths) => {
            if (gen !== this.#subscriptionGen) return;
            if (this.#shouldReloadOnPaths && !this.#shouldReloadOnPaths(paths)) return;
            void this.load();
          })
          .then((off) => {
            if (gen !== this.#subscriptionGen) {
              off();
            } else {
              this.#offs.push(off);
            }
          }),
      );
    }

    if (this.#transport.onFocus) {
      tasks.push(
        this.#transport
          .onFocus(() => {
            if (gen !== this.#subscriptionGen) return;
            void this.load();
          })
          .then((off) => {
            if (gen !== this.#subscriptionGen) {
              off();
            } else {
              this.#offs.push(off);
            }
          }),
      );
    }

    await Promise.all(tasks);
  }

  #teardown(): void {
    const offs = this.#offs;
    this.#offs = [];
    for (const off of offs) off();
  }
}

export function createConfigStore(
  transport: ConfigTransport = tauriConfigTransport,
  options: ConfigStoreOptions = {},
): ConfigStore {
  return new ConfigStore(transport, options);
}

let sharedInstance: ConfigStore | null = null;

/** Window-scoped singleton ConfigStore for production callers. */
export function getSharedConfigStore(): ConfigStore {
  if (!sharedInstance) {
    sharedInstance = createConfigStore();
  }
  return sharedInstance;
}
