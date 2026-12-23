import { describe, expect, it, vi } from 'vitest';
import { IpcError } from '$lib/ipc';
import { ConfigStore, type ConfigTransport, type ConfigView } from './config.svelte';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTransport(initial: ConfigView | null = { run: { enabled: true }, speak: { mode: 'off' } }) {
  let current = initial;
  let changedCb: ((paths: string[]) => void) | null = null;
  let focusCb: (() => void) | null = null;
  const unsubChanged = vi.fn(() => {
    changedCb = null;
  });
  const unsubFocus = vi.fn(() => {
    focusCb = null;
  });

  const transport: ConfigTransport = {
    getConfig: vi.fn(async () => current),
    setConfig: vi.fn(async (patch) => {
      current = { ...(current ?? {}), ...patch };
      return current;
    }),
    onConfigChanged: vi.fn(async (cb) => {
      changedCb = cb;
      return unsubChanged;
    }),
    onFocus: vi.fn(async (cb) => {
      focusCb = cb;
      return unsubFocus;
    }),
  };

  return {
    transport,
    setCurrent: (next: ConfigView | null) => {
      current = next;
    },
    emitChanged: (paths: string[]) => changedCb?.(paths),
    emitFocus: () => focusCb?.(),
    unsubChanged,
    unsubFocus,
  };
}

describe('ConfigStore', () => {
  it('starts in loading state with null config and error', () => {
    const { transport } = makeTransport();
    const store = new ConfigStore(transport);
    expect(store.config).toBeNull();
    expect(store.state).toBe('loading');
    expect(store.error).toBeNull();
  });

  it('loads config and transitions to ready', async () => {
    const { transport } = makeTransport({ run: { enabled: true } });
    const store = new ConfigStore(transport);

    const res = await store.load();
    expect(res).toEqual({ run: { enabled: true } });
    expect(store.config).toEqual({ run: { enabled: true } });
    expect(store.state).toBe('ready');
    expect(store.error).toBeNull();
  });

  it('transitions to failed and clears config when load returns null or throws', async () => {
    const { transport, setCurrent } = makeTransport({ run: { enabled: true } });
    const store = new ConfigStore(transport);
    await store.load();
    expect(store.state).toBe('ready');

    setCurrent(null);
    const resNull = await store.load();
    expect(resNull).toBeNull();
    expect(store.config).toBeNull();
    expect(store.state).toBe('failed');

    (transport.getConfig as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('ipc timeout'));
    const resErr = await store.load();
    expect(resErr).toBeNull();
    expect(store.config).toBeNull();
    expect(store.state).toBe('failed');
    expect(store.error).toBe('ipc timeout');
  });

  it('deduplicates concurrent load() calls and allows subsequent loads', async () => {
    const gate = deferred<ConfigView | null>();
    const { transport } = makeTransport();
    (transport.getConfig as ReturnType<typeof vi.fn>).mockImplementationOnce(() => gate.promise);

    const store = new ConfigStore(transport);
    const p1 = store.load();
    const p2 = store.load();
    const p3 = store.load();

    expect(transport.getConfig).toHaveBeenCalledTimes(1);

    gate.resolve({ lang: { mine: 'zh' } });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1).toEqual({ lang: { mine: 'zh' } });
    expect(r2).toEqual({ lang: { mine: 'zh' } });
    expect(r3).toEqual({ lang: { mine: 'zh' } });
    expect(store.state).toBe('ready');

    await store.load();
    expect(transport.getConfig).toHaveBeenCalledTimes(2);
  });

  it('patches config and patchPath, updating snapshot from backend response', async () => {
    const { transport } = makeTransport({ run: { enabled: true }, speak: { mode: 'off' } });
    (transport.setConfig as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      run: { enabled: true },
      speak: { mode: 'auto' },
    });

    const store = new ConfigStore(transport);
    await store.load();

    const updated = await store.patchPath('speak.mode', 'auto');
    expect(transport.setConfig).toHaveBeenCalledWith({ speak: { mode: 'auto' } });
    expect(updated).toEqual({ run: { enabled: true }, speak: { mode: 'auto' } });
    expect(store.config).toEqual({ run: { enabled: true }, speak: { mode: 'auto' } });
    expect(store.state).toBe('ready');
    expect(store.error).toBeNull();
  });

  it('rolls back config and state when patch fails', async () => {
    const gate = deferred<ConfigView | null>();
    const initial = { run: { enabled: true }, speak: { mode: 'off' } };
    const { transport } = makeTransport(initial);
    (transport.setConfig as ReturnType<typeof vi.fn>).mockImplementationOnce(() => gate.promise);

    const store = new ConfigStore(transport);
    await store.load();

    const patchPromise = store.patchPath('speak.mode', 'auto');
    // Optimistically reflects pending value while in flight
    expect((store.config?.speak as Record<string, unknown>)?.mode).toBe('auto');

    gate.reject(new Error('read only'));
    const res = await patchPromise;

    expect(res).toBeNull();
    expect(store.config).toEqual(initial);
    expect(store.state).toBe('ready');
    expect(store.error).toBe('read only');
  });

  it('does not let a stale in-flight load() overwrite a newer patch()', async () => {
    const loadGate = deferred<ConfigView | null>();
    const { transport } = makeTransport({ speak: { mode: 'off' } });
    (transport.getConfig as ReturnType<typeof vi.fn>).mockImplementationOnce(() => loadGate.promise);
    (transport.setConfig as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ speak: { mode: 'auto' } });

    const store = new ConfigStore(transport);
    const loadPromise = store.load();
    await store.patchPath('speak.mode', 'auto');
    expect(store.config).toEqual({ speak: { mode: 'auto' } });

    loadGate.resolve({ speak: { mode: 'off' } });
    await loadPromise;
    expect(store.config).toEqual({ speak: { mode: 'auto' } });
  });

  it('subscribes once in start(), refreshes on config://changed, and cleans up on stop()', async () => {
    const { transport, setCurrent, emitChanged, emitFocus, unsubChanged, unsubFocus } = makeTransport({
      run: { enabled: false },
    });
    const store = new ConfigStore(transport, {
      shouldReloadOnPaths: (paths) => paths.some((p) => p.startsWith('run.')),
    });

    const stop1 = store.start();
    const stop2 = store.start();
    await store.whenStarted();

    expect(transport.onConfigChanged).toHaveBeenCalledTimes(1);
    expect(transport.onFocus).toHaveBeenCalledTimes(1);

    await store.load();
    expect(transport.getConfig).toHaveBeenCalledTimes(1);

    // Filtered path does not trigger reload
    emitChanged(['hotkeys.pause']);
    await Promise.resolve();
    expect(transport.getConfig).toHaveBeenCalledTimes(1);

    // Matching path triggers reload
    setCurrent({ run: { enabled: true } });
    emitChanged(['run.enabled']);
    await vi.waitFor(() => expect(store.config).toEqual({ run: { enabled: true } }));
    expect(transport.getConfig).toHaveBeenCalledTimes(2);

    // Focus fallback triggers reload
    setCurrent({ run: { enabled: false } });
    emitFocus();
    await vi.waitFor(() => expect(store.config).toEqual({ run: { enabled: false } }));
    expect(transport.getConfig).toHaveBeenCalledTimes(3);

    // Reference-counted stop: first stop keeps subscription alive, second unsubscribes
    stop1();
    expect(unsubChanged).not.toHaveBeenCalled();
    stop2();
    expect(unsubChanged).toHaveBeenCalledTimes(1);
    expect(unsubFocus).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes if stopped before async onConfigChanged resolves', async () => {
    const gate = deferred<() => void>();
    const unsub = vi.fn();
    const { transport } = makeTransport();
    (transport.onConfigChanged as ReturnType<typeof vi.fn>).mockImplementationOnce(() => gate.promise);

    const store = new ConfigStore(transport);
    const stop = store.start();
    stop();

    gate.resolve(unsub);
    await store.whenStarted();
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it('guards concurrent patch resolution and rollback with writeSeq so stale patches do not clobber newer writes', async () => {
    const patchA = deferred<ConfigView | null>();
    const patchB = deferred<ConfigView | null>();
    const { transport } = makeTransport({
      getConfig: vi.fn(async () => ({ speak: { mode: 'off' }, subtitle: { font_size: 16 } })),
    });
    (transport.setConfig as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(() => patchA.promise)
      .mockImplementationOnce(() => patchB.promise);

    const store = new ConfigStore(transport);
    await store.load();

    const pA = store.patchPath('speak.mode', 'hold');
    const pB = store.patchPath('speak.mode', 'auto');

    patchB.resolve({ speak: { mode: 'auto' }, subtitle: { font_size: 16 } });
    await pB;
    expect((store.config as { speak: { mode: string } }).speak.mode).toBe('auto');

    patchA.reject(new Error('stale A failed'));
    await pA;
    expect((store.config as { speak: { mode: string } }).speak.mode).toBe('auto');
  });

  it('forwards external localConfigSeq to setConfigWithSeq while keeping internal writeSeq stale guard', async () => {
    const p1 = deferred<ConfigView | null>();
    const p2 = deferred<ConfigView | null>();
    const setConfigWithSeq = vi
      .fn<NonNullable<ConfigTransport['setConfigWithSeq']>>()
      .mockImplementationOnce(() => p1.promise)
      .mockImplementationOnce(() => p2.promise);
    const store = new ConfigStore({
      getConfig: vi.fn(async () => ({ run: { enabled: true } })),
      setConfigWithSeq,
    });
    await store.load();

    const first = store.patch({ run: { enabled: false } }, { localConfigSeq: 41 });
    const second = store.patch({ run: { enabled: true } }, { localConfigSeq: 42 });

    expect(setConfigWithSeq).toHaveBeenNthCalledWith(1, { run: { enabled: false } }, 41);
    expect(setConfigWithSeq).toHaveBeenNthCalledWith(2, { run: { enabled: true } }, 42);

    p2.resolve({ run: { enabled: true } });
    await second;
    p1.resolve({ run: { enabled: false } });
    await first;

    expect((store.config as { run: { enabled: boolean } }).run.enabled).toBe(true);
  });

  it('preserves structured IpcError (including detail=config_read_only) in lastError on failed patch', async () => {
    const readOnlyErr = new IpcError({
      code: 'E_INTERNAL',
      user_message: 'internal',
      detail: 'config_read_only',
      buttons: [],
      retryable: false,
    });
    const { transport } = makeTransport({ run: { enabled: true } });
    (transport.setConfig as ReturnType<typeof vi.fn>).mockRejectedValueOnce(readOnlyErr);

    const store = new ConfigStore(transport);
    await store.load();

    const res = await store.patchPath('run.enabled', false);
    expect(res).toBeNull();
    expect(store.lastError).toBe(readOnlyErr);
    expect((store.lastError as IpcError).dto.detail).toBe('config_read_only');
    expect(store.config).toEqual({ run: { enabled: true } });
    expect(store.state).toBe('ready');

    // Subsequent successful patch clears lastError
    await store.patchPath('run.enabled', false);
    expect(store.lastError).toBeNull();
  });

  it('rolls back overlapping failed writes to last confirmed config instead of another pending preview', async () => {
    const patch1 = deferred<ConfigView | null>();
    const patch2 = deferred<ConfigView | null>();
    const initial = { run: { enabled: true }, speak: { mode: 'off' } };
    const { transport } = makeTransport(initial);
    (transport.setConfig as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(() => patch1.promise)
      .mockImplementationOnce(() => patch2.promise);

    const store = new ConfigStore(transport);
    await store.load();

    const p1 = store.patchPath('speak.mode', 'hold');
    const p2 = store.patchPath('speak.mode', 'auto');
    expect((store.config as { speak: { mode: string } }).speak.mode).toBe('auto');

    patch1.reject(new Error('p1 failed'));
    await p1;
    patch2.reject(new Error('p2 failed'));
    await p2;

    expect(store.config).toEqual(initial);
    expect(store.state).toBe('ready');
    expect(store.error).toBe('p2 failed');
  });
});
