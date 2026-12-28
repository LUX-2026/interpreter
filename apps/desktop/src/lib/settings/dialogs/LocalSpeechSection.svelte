<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import Slider from '$lib/components/Slider.svelte';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Play from '@lucide/svelte/icons/play';
  import Square from '@lucide/svelte/icons/square';
  import AlertTriangle from '@lucide/svelte/icons/alert-triangle';
  import { getPath, getString } from '../logic';
  import { commands, events } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import { friendlyMessage } from '$lib/privacy/logic';
  import {
    preferenceArgs,
    previewArgs,
    resolveVoiceSlot,
    voicePatch,
    type VoiceItem,
    type VoiceModelRow,
    type VoiceSlotState,
  } from '$lib/panel/voice-slots';
  import VoicePicker from '../page/VoicePicker.svelte';
  import type { ConfigView, PatchFn } from '../types';
  import SettingRow from '../SettingRow.svelte';
  import { useSaveStates } from '../saveState.svelte';

  let {
    view,
    ready,
    patch,
    part = 'all',
    onOpenModels = undefined,
    modelsStatus = async () => unwrap(await commands.modelsStatus()) ?? [],
    modelsSetPreference = async (slot: string, model: string) => unwrap(await commands.modelsSetPreference(slot, model)),
    modelsEpoch = 0,
    voicePreview = async (args: { lang: 'zh' | 'en'; engine: string; voice: string | null }) =>
      await commands.voicePreview(args.lang, args.engine, args.voice, null),
    stopPlayback = async () => {
      unwrap(await commands.stopPlayback());
    },
  }: {
    view: ConfigView | null;
    ready: boolean;
    patch: PatchFn;
    part?: 'all' | 'voice' | 'vad';
    onOpenModels?: () => void;
    modelsStatus?: () => Promise<VoiceModelRow[]>;
    modelsSetPreference?: (slot: string, model: string) => Promise<VoiceModelRow[]>;
    modelsEpoch?: number;
    voicePreview?: (args: { lang: 'zh' | 'en'; engine: string; voice: string | null }) => Promise<{ status: string; error?: { user_message?: string } } | void>;
    stopPlayback?: () => Promise<void>;
  } = $props();

  const disabled = $derived(!ready);
  const saves = useSaveStates();

  let modelRows = $state<VoiceModelRow[]>([]);
  let modelsPhase = $state<'loading' | 'ready' | 'failed'>('loading');

  async function loadModels(clearOnFail = false): Promise<void> {
    try {
      const list = await modelsStatus();
      modelRows = Array.isArray(list) ? list : [];
      modelsPhase = 'ready';
    } catch {
      if (clearOnFail) modelRows = [];
      modelsPhase = 'failed';
    }
  }

  $effect(() => {
    if (part === 'vad') return;
    void modelsEpoch;
    void loadModels(false);
    const onFocus = () => void loadModels(true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  onMount(() => {
    let disposed = false;
    let unlistenPlayback: (() => void) | null = null;
    let unlistenSpeakFailed: (() => void) | null = null;
    if (events.playback?.listen) {
      void events.playback
        .listen((e) => {
          const data = e.payload?.data;
          if (data?.utt_id === 999999999 && (data.state === 'end' || data.state === 'stopped')) {
            playingKey = null;
          }
        })
        .then((fn) => {
          if (disposed) fn();
          else unlistenPlayback = fn;
        })
        .catch(() => {});
    }
    if (events.speakFailed?.listen) {
      void events.speakFailed
        .listen((e) => {
          const data = e.payload?.data;
          if (playingKey !== null && (data?.utt_id === 999999999 || data?.utt_id === undefined)) {
            playingKey = null;
          }
        })
        .then((fn) => {
          if (disposed) fn();
          else unlistenSpeakFailed = fn;
        })
        .catch(() => {});
    }
    return () => {
      disposed = true;
      unlistenPlayback?.();
      unlistenSpeakFailed?.();
    };
  });

  $effect(() => {
    void modelsEpoch;
    if (modelsEpoch > 0) void loadModels(false);
  });

  const zhSlot = $derived(resolveVoiceSlot({ lang: 'zh', config: view, rows: modelRows, phase: modelsPhase }));
  const enSlot = $derived(resolveVoiceSlot({ lang: 'en', config: view, rows: modelRows, phase: modelsPhase }));

  let pickerLang = $state<'zh' | 'en' | null>(null);
  let pickerBusy = $state(false);
  let pickerSlotError = $state<string | null>(null);
  let playingKey = $state<string | null>(null);
  let previewError = $state<{ key: string; message: string } | null>(null);

  function openPicker(lang: 'zh' | 'en'): void {
    pickerLang = lang;
    pickerSlotError = null;
    previewError = null;
  }

  async function selectVoiceItem(lang: 'zh' | 'en', item: VoiceItem | 'system'): Promise<void> {
    const rowId = lang === 'zh' ? 'set-voice-zh' : 'set-voice-en';
    pickerBusy = true;
    pickerSlotError = null;
    try {
      if (item === 'system') {
        const engineKey = lang === 'zh' ? 'zh_engine' : 'en_engine';
        const ok = await patch('voice', { [engineKey]: 'system' }, rowId);
        if (ok === false) {
          pickerSlotError = t('voice.slot.save_failed');
          return;
        }
        pickerLang = null;
        return;
      }
      const row = modelRows.find((r) => r.id === item.model);
      if (!row) {
        pickerSlotError = t('voice.slot.save_failed');
        return;
      }
      const args = preferenceArgs(lang, row);
      const prevPref = getString(view, `models.preferences.${args.slot}`);
      const prevRows = modelRows;
      const runPref = async () => {
        const updated = await modelsSetPreference(args.slot, args.model);
        if (Array.isArray(updated)) {
          modelRows = updated;
          modelsPhase = 'ready';
        }
      };
      if (saves) {
        await saves.run(runPref, (e) => friendlyMessage(e), rowId);
      } else {
        await runPref();
      }
      const vp = voicePatch(lang, item);
      let ok = false;
      try {
        ok = (await patch('voice', vp.voice as Record<string, unknown>, rowId)) !== false;
      } catch (e) {
        if (prevPref) {
          try {
            await modelsSetPreference(args.slot, prevPref);
          } catch {
            // best-effort rollback
          }
        }
        modelRows = prevRows;
        throw e;
      }
      if (!ok) {
        if (prevPref) {
          try {
            await modelsSetPreference(args.slot, prevPref);
          } catch {
            // best-effort rollback
          }
        }
        modelRows = prevRows;
        pickerSlotError = t('voice.slot.save_failed');
        return;
      }
      pickerLang = null;
    } catch (e) {
      pickerSlotError = friendlyMessage(e) || t('voice.slot.save_failed');
    } finally {
      pickerBusy = false;
    }
  }

  async function startVoicePreview(
    key: string,
    target: { lang: 'zh' | 'en'; engine: string; voice: string | null },
  ): Promise<void> {
    previewError = null;
    playingKey = key;
    try {
      const res = await voicePreview(target);
      if (res && res.status === 'error') {
        playingKey = null;
        previewError = { key, message: res.error?.user_message ?? t('voice.slot.preview_failed') };
      }
    } catch {
      playingKey = null;
      previewError = { key, message: t('voice.slot.preview_failed') };
    }
  }

  async function stopVoicePreview(): Promise<void> {
    const key = playingKey;
    try {
      await stopPlayback();
      playingKey = null;
    } catch {
      if (key) previewError = { key, message: t('voice.slot.preview_failed') };
    }
  }

  function inlinePreviewKey(lang: 'zh' | 'en'): string {
    return `inline:${lang}`;
  }

  function num(path: string, fallback: number): number {
    const v = getPath(view, path);
    return typeof v === 'number' ? v : fallback;
  }

  const speed = $derived(Math.min(1.3, Math.max(0.8, num('voice.speed', 1))));
  let speedDraft = $state<number | null>(null);
  const speedShown = $derived(speedDraft ?? speed);
  const responseSpeed = $derived((getPath(view, 'listen.vad.response_speed') as string) ?? 'balanced');
  const subtitleDensity = $derived((getPath(view, 'listen.vad.subtitle_density') as string) ?? 'dense');
</script>

{#snippet speechContent()}
  {#snippet voiceSlotRow(lang: 'zh' | 'en', slot: VoiceSlotState, testid: string, path: string)}
    {@const rowPreviewKey = inlinePreviewKey(lang)}
    {@const isPlaying = playingKey === rowPreviewKey}
    <SettingRow title={lang === 'zh' ? t('voice.slot.zh') : t('voice.slot.en')} {testid} {path}>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <Button
          size="sm"
          variant="secondary"
          {disabled}
          class={slot.warning ? 'border-[var(--warn)]' : ''}
          data-testid="{testid}-trigger"
          onclick={() => openPicker(lang)}
        >
          {#if slot.warning}
            <AlertTriangle size={13} class="text-[var(--warn)]" aria-hidden="true" />
          {/if}
          <span>{slot.label}</span>
          <span class="text-[var(--ink-2)]">· {slot.engineLabel}</span>
          <ChevronDown size={13} class="text-[var(--ink-2)]" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled || (!isPlaying && !slot.previewTarget)}
          data-testid="{testid}-preview"
          onclick={() =>
            isPlaying
              ? void stopVoicePreview()
              : slot.previewTarget && void startVoicePreview(rowPreviewKey, slot.previewTarget)}
        >
          {#if isPlaying}
            <Square size={13} aria-hidden="true" />
            <span>{t('voice.picker.stop_preview')}</span>
          {:else}
            <Play size={13} aria-hidden="true" />
            <span>{t('voice.slot.preview')}</span>
          {/if}
        </Button>
      </div>
      {#snippet descriptionSnippet()}
        {#if slot.warning || previewError?.key === rowPreviewKey}
          <div class="flex flex-col gap-1">
            {#if slot.warning}
              <div class="flex flex-wrap items-center gap-2 text-small">
                <span class="text-[var(--warn)]" data-testid="{testid}-warning">
                  {slot.warning}
                </span>
                {#if slot.kind === 'failed'}
                  <Button size="sm" variant="ghost" onclick={() => void loadModels(true)}>
                    {t('voice.slot.retry')}
                  </Button>
                {:else if onOpenModels && (slot.kind === 'missing' || slot.kind === 'corrupt')}
                  <Button size="sm" variant="ghost" onclick={onOpenModels}>
                    {t('voice.slot.download')}
                  </Button>
                {/if}
              </div>
            {/if}
            {#if previewError?.key === rowPreviewKey}
              <p class="m-0 text-small text-[var(--bad)]" role="alert" data-testid="{testid}-preview-error">
                {previewError.message}
              </p>
            {/if}
          </div>
        {/if}
      {/snippet}
    </SettingRow>
  {/snippet}

  {#if part !== 'vad'}
    {@render voiceSlotRow('zh', zhSlot, 'set-voice-zh', 'voice.zh_engine,voice.zh_kokoro_voice')}
    {@render voiceSlotRow('en', enSlot, 'set-voice-en', 'voice.en_engine,voice.en_kokoro_voice,voice.vctk_sid')}

    <SettingRow title={t('settings.voice.speed.row')} testid="set-voice-speed" path="voice.speed">
      <div class="flex w-full min-w-[200px] max-w-xs items-center gap-3">
        <Slider
          label={t('settings.voice.speed.row')}
          hideLabel
          min={0.8}
          max={1.3}
          step={0.05}
          value={speedShown}
          format={(v: number) => `${v.toFixed(2)}×`}
          disabled={disabled}
          onchange={(v: number) => (speedDraft = v)}
          oncommit={(v: number) => {
            speedDraft = null;
            void patch('voice.speed', Math.round(v * 100) / 100, 'set-voice-speed');
          }}
          data-testid="set-voice-speed-slider"
        />
      </div>
    </SettingRow>
  {/if}

  {#if part !== 'voice'}
    <SettingRow
      title={t('settings.v3.row.response_speed')}
      help={t('settings.v3.row.response_speed_desc')}
      testid="set-more-response-speed"
      path="listen.vad.response_speed"
    >
      <Segmented
        label={t('settings.v3.row.response_speed')}
        options={[
          { value: 'fast', label: t('settings.v3.response_speed.fast') },
          { value: 'balanced', label: t('settings.v3.response_speed.balanced') },
          { value: 'accurate', label: t('settings.v3.response_speed.accurate') },
        ]}
        value={responseSpeed}
        controlled
        onchange={(v) => void patch('listen.vad.response_speed', v, 'set-more-response-speed')}
        data-testid="set-more-response-speed-seg"
        {disabled}
      />
    </SettingRow>

    <SettingRow
      title={t('settings.v3.row.subtitle_density')}
      help={t('settings.v3.row.subtitle_density_desc')}
      testid="set-more-subtitle-density"
      path="listen.vad.subtitle_density"
    >
      <Segmented
        label={t('settings.v3.row.subtitle_density')}
        options={[
          { value: 'dense', label: t('settings.v3.subtitle_density.dense') },
          { value: 'sparse', label: t('settings.v3.subtitle_density.sparse') },
        ]}
        value={subtitleDensity}
        controlled
        onchange={(v) => void patch('listen.vad.subtitle_density', v, 'set-more-subtitle-density')}
        data-testid="set-more-subtitle-density-seg"
        {disabled}
      />
    </SettingRow>
  {/if}
{/snippet}

{#if part === 'all'}
  <div class="border-t border-[var(--line)] pt-2" data-testid="set-local-speech-section">
    <div class="pb-1 text-small font-medium" style="color: var(--ink-2)">{t('settings.v3.devices.local_pipeline')}</div>
    {@render speechContent()}
  </div>
{:else}
  {@render speechContent()}
{/if}

{#if part !== 'vad' && pickerLang !== null}
  {@const activeSlot = pickerLang === 'zh' ? zhSlot : enSlot}
  <VoicePicker
    open={true}
    lang={pickerLang}
    selectedKey={activeSlot.key}
    rows={modelRows}
    phase={modelsPhase}
    busy={pickerBusy}
    {playingKey}
    {previewError}
    slotError={pickerSlotError}
    onClose={() => (pickerLang = null)}
    onSelect={(item) => selectVoiceItem(pickerLang!, item)}
    onPreview={(item) =>
      item === 'system'
        ? startVoicePreview('system', previewArgs(pickerLang!, { engine: 'system' }))
        : startVoicePreview(item.key, previewArgs(pickerLang!, item))}
    onStopPreview={() => stopVoicePreview()}
    onRetryModels={() => void loadModels(true)}
    onOpenModels={onOpenModels}
  />
{/if}
