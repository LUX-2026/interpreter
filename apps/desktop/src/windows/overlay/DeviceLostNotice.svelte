<script lang="ts">
  // 固定区上方的设备提示（字幕窗 §4 `device-lost`、§6、§12）：会中正在用的麦克风被拔掉 / 系统输入被切走时，
  // 就地一行「麦克风断了」+「去设置」；可用设备回来或用户点「去设置」后消失。不挡字幕、不参与发言流程。
  // 事件唯一来源 `device_changed`（Rust 侧策略不变：应用内可见时不发系统通知）。
  import { onMount } from 'svelte';
  import { t } from '$lib/i18n';
  import { IpcError, isNotReady } from '$lib/ipc';
  import {
    deviceLostStep,
    initialDeviceLost,
    openSystemSoundSettings,
    tauriDeviceChangedFeed,
    type DeviceChangedFeed,
  } from './deviceLost';

  let {
    feed = tauriDeviceChangedFeed,
    micUid = null,
    onOpenSettings = openSystemSoundSettings,
    onError = undefined,
  }: {
    feed?: DeviceChangedFeed;
    micUid?: string | null;
    onOpenSettings?: () => void | Promise<void>;
    onError?: (message: string) => void;
  } = $props();

  let tracker = $state({ ...initialDeviceLost });
  let actionError = $state<string | null>(null);

  function errText(e: unknown): string {
    if (isNotReady(e)) return t('common.not_ready');
    if (e instanceof IpcError && e.dto.user_message) return e.dto.user_message;
    return t('quick.toast.generic_fail');
  }

  async function goSettings(): Promise<void> {
    actionError = null;
    try {
      await onOpenSettings();
    } catch (e) {
      const msg = errText(e);
      if (onError) onError(msg);
      else actionError = msg;
    }
  }

  onMount(() => {
    let off: (() => void) | null = null;
    let alive = true;
    void feed
      .listen((d) => {
        tracker = deviceLostStep(tracker, d, micUid);
      })
      .then((u) => {
        if (alive) off = u;
        else u();
      })
      .catch(() => {});
    return () => {
      alive = false;
      off?.();
    };
  });
</script>

{#if tracker.visible}
  <div class="device-lost" data-testid="device-lost" role="status">
    <span class="text">{t('overlay.device_lost.fact')}</span>
    <button type="button" class="act" data-testid="device-lost-settings" onclick={() => void goSettings()}>
      {t('overlay.device_lost.action')}
    </button>
  </div>
  {#if actionError}
    <p class="device-lost-err" role="alert" data-testid="device-lost-error">{actionError}</p>
  {/if}
{/if}

<style>
  .device-lost {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 4px 10px;
    border-radius: var(--hud-r);
    background: var(--hud-warn-soft);
    color: var(--hud-ink);
    font-size: var(--hud-fs);
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .act {
    flex: none;
    min-height: 0;
    height: 24px;
    padding: 0 10px;
    border: 1px solid var(--hud-line-strong);
    border-radius: var(--hud-r-sm);
    background: transparent !important;
    color: var(--hud-ink);
    font-size: var(--hud-fs);
    cursor: pointer;
  }
  .act:hover {
    background: var(--hud-hover) !important;
  }
  .act:focus-visible {
    outline: 2px solid var(--hud-ink);
    outline-offset: 1px;
  }
  .device-lost-err {
    margin: 2px 0 0;
    color: var(--hud-warn);
    font-size: var(--hud-fs);
  }
</style>
