<script lang="ts">
  import Mic from '@lucide/svelte/icons/mic';
  import MicOff from '@lucide/svelte/icons/mic-off';
  import Radio from '@lucide/svelte/icons/radio';
  import Send from '@lucide/svelte/icons/send';
  import { rovingIndex } from '$lib/a11y/roving';
  import HudTooltip from '$lib/components/hud/Tooltip.svelte';
  import { t } from '$lib/i18n';

  export type SpeakModeVal = 'off' | 'hold' | 'auto';

  let {
    speakMode,
    autoSend,
    compact = false,
    mini = false,
    onRun,
    onSetAutoSend,
  }: {
    speakMode: SpeakModeVal;
    autoSend: boolean;
    compact?: boolean;
    mini?: boolean;
    onRun: (cmd: string) => void;
    onSetAutoSend: (on: boolean) => void;
  } = $props();

  let groupEl: HTMLElement | undefined = $state();
  function pickMode(mode: SpeakModeVal): void {
    if (speakMode !== mode) onRun(`cmd.speak_mode.${mode}`);
  }

  function onGroupKeyDown(e: KeyboardEvent): void {
    if (!groupEl) return;
    const btns = [...groupEl.querySelectorAll<HTMLButtonElement>('button')];
    const cur = btns.indexOf(document.activeElement as HTMLButtonElement);
    const next = rovingIndex(e.key, cur, btns.map((b) => b.disabled), 'horizontal');
    if (next === null) return;
    e.preventDefault();
    btns[next]?.focus();
  }
</script>

<div class="speak-controls" class:mini>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={groupEl}
    class="hud-seg"
    data-testid="speak-mode"
    role="group"
    aria-label={t('overlay.speakmode.label')}
    onkeydown={onGroupKeyDown}
  >
    <button
      type="button"
      class="hud-seg-item"
      data-testid="segmented-off"
      data-state={speakMode === 'off' ? 'on' : 'off'}
      aria-pressed={speakMode === 'off'}
      aria-label={t('overlay.speakmode.off')}
      tabindex={speakMode === 'off' ? 0 : -1}
      onclick={() => pickMode('off')}
    >
      {#if compact}<MicOff size={14} aria-hidden="true" />{:else}{t('overlay.speakmode.off')}{/if}
    </button>
    <button
      type="button"
      class="hud-seg-item"
      data-testid="segmented-hold"
      data-state={speakMode === 'hold' ? 'on' : 'off'}
      aria-pressed={speakMode === 'hold'}
      aria-label={t('overlay.speakmode.hold')}
      tabindex={speakMode === 'hold' ? 0 : -1}
      onclick={() => pickMode('hold')}
    >
      {#if compact}<Mic size={14} aria-hidden="true" />{:else}{t('overlay.speakmode.hold')}{/if}
    </button>
    <button
      type="button"
      class="hud-seg-item"
      data-testid="segmented-auto"
      data-state={speakMode === 'auto' ? 'on' : 'off'}
      aria-pressed={speakMode === 'auto'}
      aria-label={t('overlay.speakmode.auto')}
      tabindex={speakMode === 'auto' ? 0 : -1}
      onclick={() => pickMode('auto')}
    >
      {#if compact}<Radio size={14} aria-hidden="true" />{:else}{t('overlay.speakmode.auto')}{/if}
    </button>
  </div>
  {#if speakMode === 'hold'}
    {#snippet autoSendLabelEl(tipProps: Record<string, unknown>)}
      <label
        {...tipProps}
        class="auto-send"
        class:on={autoSend}
        data-testid="auto-send"
      >
        <input
          type="checkbox"
          checked={autoSend}
          onchange={(e) => onSetAutoSend(e.currentTarget.checked)}
        />
        {#if compact}
          <Send size={14} aria-hidden="true" />
          <span class="sr-only">{autoSend ? t('overlay.bottom.auto_send_on') : t('overlay.bottom.auto_send')}</span>
        {:else}
          <span>{autoSend ? t('overlay.bottom.auto_send_on') : t('overlay.bottom.auto_send')}</span>
        {/if}
      </label>
    {/snippet}
    <HudTooltip content={autoSend ? t('overlay.bottom.auto_send_on') : t('overlay.bottom.auto_send')} trigger={autoSendLabelEl} />
  {/if}
</div>

<style>
  .speak-controls {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .speak-controls :global(.hud-seg-item[data-state='on']) {
    background: var(--hud-speak-soft);
    border: 1px solid var(--hud-speak);
    color: var(--hud-ink);
    font-weight: 600;
  }
  .speak-controls.mini :global(.hud-seg-item) {
    min-height: var(--hit-hud);
    padding: 0 8px;
  }
  .speak-controls.mini .auto-send {
    min-height: var(--hit-hud);
    padding: 0 6px;
  }
  .auto-send {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: var(--hit-hud);
    padding: 0 8px;
    border-radius: var(--hud-r);
    background: var(--hud-fill-faint);
    color: var(--hud-ink-2);
    font-size: var(--hud-fs);
    white-space: nowrap;
    cursor: pointer;
    user-select: none;
  }
  .auto-send.on {
    color: var(--hud-ink);
  }
  .auto-send input {
    margin: 0;
    accent-color: var(--hud-speak);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
