<script lang="ts">
  import type { Snippet } from 'svelte';
  import { untrack } from 'svelte';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Alert from '$lib/components/Alert.svelte';
  import Button from '$lib/components/Button.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import Slider from '$lib/components/Slider.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import { t, type MessageKey } from '$lib/i18n';
  import { commands } from '$lib/bindings';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import { changedKeys, provideDefaultsScope, SETTING_DEFAULTS } from '../defaultsScope.svelte';
  import { getPath } from '../logic';
  import NumberField from '../NumberField.svelte';
  import { SPEAKER_STYLES, speakerStyle } from '../overlay/logic';
  import { SUBTITLE_RANGES } from '../ranges';
  import SettingRow from '../SettingRow.svelte';
  import type { ConfigView, PatchFn } from '../types';
  import SettingsGroupSection from './SettingsGroupSection.svelte';

  let {
    view,
    ready,
    patch,
    controller = undefined,
    onNavigate = undefined,
    children = undefined,
  }: {
    /** 同一任务组里的其余行。 */
    children?: Snippet;
    view: ConfigView | null;
    ready: boolean;
    patch: PatchFn;
    controller?: QuickController;
    onNavigate?: (route: string) => void;
  } = $props();

  const disabled = $derived(!ready);
  const subOn = $derived(flag('subtitle.enabled', true));
  const subDisabled = $derived(disabled || !subOn);
  provideDefaultsScope(() => view);

  const SUBTITLE_DEFAULT_KEYS = [
    'subtitle.show',
    'subtitle.font_size',
    'subtitle.bg_mode',
    'subtitle.opacity',
    'subtitle.hide_when_sharing',
    'subtitle.screen_follow',
    'subtitle.speaker_style',
    'subtitle.rhythm.listen',
    'subtitle.rhythm.speak',
    'listen.draft_asr',
    'subtitle.trans_stream',
    'subtitle.read_cps_zh',
    'subtitle.read_cps_en',
    'subtitle.max_lines',
    'subtitle.show_raw_lines',
    'subtitle.font_size_raw',
    'subtitle.max_cpl',
    'subtitle.bar.font',
    'subtitle.blur',
    'subtitle.auto_fade',
    'subtitle.speaker_colors',
    'ui.announce_subtitles',
  ] as const;
  const changedSubKeys = $derived(changedKeys(view, SUBTITLE_DEFAULT_KEYS));

  async function resetSubtitleDefaults(): Promise<void> {
    if (changedSubKeys.length === 0 || disabled) return;
    const byRoot: Record<string, Record<string, unknown>> = {};
    for (const fullKey of changedSubKeys) {
      const defVal = SETTING_DEFAULTS[fullKey];
      const parts = fullKey.split('.');
      const root = parts[0]!;
      byRoot[root] ??= {};
      if (parts.length === 2) {
        byRoot[root][parts[1]!] = defVal;
      } else if (parts.length === 3) {
        const sub = (byRoot[root][parts[1]!] as Record<string, unknown> | undefined) ?? {};
        sub[parts[2]!] = defVal;
        byRoot[root][parts[1]!] = sub;
      }
    }
    for (const [root, value] of Object.entries(byRoot)) {
      await patch(root, value, 'set-subtitle-enabled');
    }
  }

  function flag(path: string, fallback = false): boolean {
    const v = getPath(view, path);
    return typeof v === 'boolean' ? v : fallback;
  }
  function num(path: string, fallback: number): number {
    const v = getPath(view, path);
    return typeof v === 'number' ? v : fallback;
  }

  const showMode = $derived(((getPath(view, 'subtitle.show') as string) ?? 'both') as string);
  const fontSize = $derived(Number(getPath(view, 'subtitle.font_size') ?? 20));
  const rawSize = $derived(Number(getPath(view, 'subtitle.font_size_raw') ?? 13));
  const barFont = $derived(Number(getPath(view, 'subtitle.bar.font') ?? 18));
  const bg = $derived(((getPath(view, 'subtitle.bg_mode') as string) ?? 'dark_translucent') as string);
  const rhythmListen = $derived(((getPath(view, 'subtitle.rhythm.listen') as string) ?? 'word') as string);
  const rhythmSpeak = $derived(((getPath(view, 'subtitle.rhythm.speak') as string) ?? 'word') as string);
  const draftMode = $derived(((getPath(view, 'listen.draft_asr') as string) ?? 'auto') as string);

  const opacity = $derived(Math.min(1, Math.max(0.7, Number(getPath(view, 'subtitle.opacity') ?? 0.82))));
  let opacityDraft = $state<number | null>(null);
  const opacityShown = $derived(opacityDraft ?? opacity);

  const SIZES = [16, 20, 26] as const;
  const sizeSeg = $derived(SIZES.includes(fontSize as 16 | 20 | 26) ? String(fontSize) : '');

  const CPS = { slow: [7, 13], normal: [9, 17], fast: [12, 22] } as const;
  const cpsSeg = $derived.by(() => {
    const zh = num('subtitle.read_cps_zh', 9);
    const en = num('subtitle.read_cps_en', 17);
    const hit = (Object.keys(CPS) as (keyof typeof CPS)[]).find((k) => CPS[k][0] === zh && CPS[k][1] === en);
    return hit ?? '';
  });

  // 找回字幕位置：先回默认位置，再幂等显示
  let recovered = $state(false);
  let recoverFailed = $state(false);
  async function recover() {
    recovered = false;
    recoverFailed = false;
    try {
      const r1 = await controller?.run('cmd.overlay.reset_pos');
      const r2 = await controller?.run('cmd.overlay.show');
      if (r1?.ok && r2?.ok) {
        recovered = true;
        setTimeout(() => (recovered = false), 3000);
      } else {
        recoverFailed = true;
      }
    } catch {
      recoverFailed = true;
    }
  }

  // 说话人数提示
  let speakerCount = $state<number | null>(null);

  $effect(() => {
    if (!ready) return;
    untrack(() => {
      void (async () => {
        try {
          const list = await commands.speakersKnown();
          speakerCount = Array.isArray(list) ? list.length : null;
        } catch {
          speakerCount = null;
        }
      })();
    });
  });
</script>

<SettingsGroupSection title={t('settings.v3.group.subtitle')} testid="settings-group-subtitle" id="sec-subtitle">
  <SettingRow title={t('settings.sub.enabled.row')} description={t('settings.sub.enabled.short')} help={t('settings.sub.enabled.desc')} testid="set-subtitle-enabled" path="subtitle.enabled">
    {#if changedSubKeys.length > 0}
      <Button
        size="sm"
        variant="ghost"
        {disabled}
        data-testid="set-subtitle-reset-defaults"
        onclick={() => void resetSubtitleDefaults()}
      >
        {t('settings.sub.reset_defaults')}
      </Button>
    {/if}
    <Switch
      label={t('settings.sub.enabled.row')}
      checked={subOn}
      controlled
      {disabled}
      data-testid="subtitle-enabled"
      onchange={(v) => void patch('subtitle.enabled', v, 'set-subtitle-enabled')}
    />
  </SettingRow>
  {#if !subOn}
    <p class="m-0 pb-2 text-small" style="color: var(--ink-2)" role="status" data-testid="set-subtitle-disabled-note">
      {t('settings.sub.disabled_note')}
    </p>
  {/if}

  <div class:opacity-60={!subOn} inert={!subOn ? true : undefined}>

  <SettingRow title={t('settings.sub.show.row')} help={t('settings.sub.show.desc')} testid="set-subtitle-show-mode" path="subtitle.show">
    <Segmented
      label={t('settings.sub.show.row')}
      options={[
        { value: 'both', label: t('settings.sub.show.both') },
        { value: 'trans', label: t('settings.sub.show.trans') },
        { value: 'orig', label: t('settings.sub.show.orig') },
      ]}
      value={showMode}
      controlled
      onchange={(v) => void patch('subtitle.show', v, 'set-subtitle-show-mode')}
      data-testid="set-subtitle-show-seg"
      disabled={subDisabled}
    />
  </SettingRow>

  <SettingRow title={t('settings.sub.size.row')} help={t('settings.sub.size.desc')} testid="set-subtitle-font-size" path="subtitle.font_size">
    <Segmented
      label={t('settings.sub.size.row')}
      options={[
        { value: '16', label: t('settings.sub.size.s') },
        { value: '20', label: t('settings.sub.size.m') },
        { value: '26', label: t('settings.sub.size.l') },
      ]}
      value={sizeSeg}
      controlled
      onchange={(v) => void patch('subtitle.font_size', Number(v), 'set-subtitle-font-size')}
      data-testid="set-subtitle-size-seg"
      disabled={subDisabled}
    />
    <NumberField
      value={fontSize}
      min={SUBTITLE_RANGES.fontSize.minimum}
      max={SUBTITLE_RANGES.fontSize.maximum}
      testid="set-subtitle-size-input"
      ariaLabel={t('settings.sub.size.custom')}
      inputClass="w-20"
      disabled={subDisabled}
      onSave={(n) => void patch('subtitle.font_size', n, 'set-subtitle-font-size')}
    />
  </SettingRow>

  <SettingRow title={t('settings.sub.bg.row')} help={t('settings.sub.bg.desc')} testid="set-subtitle-bg" path="subtitle.bg_mode">
    <Segmented
      label={t('settings.sub.bg.row')}
      options={[
        { value: 'dark_translucent', label: t('settings.sub.bg.dark') },
        { value: 'solid', label: t('settings.sub.bg.solid') },
        { value: 'none', label: t('settings.sub.bg.none') },
      ]}
      value={bg}
      controlled
      onchange={(v) => void patch('subtitle.bg_mode', v, 'set-subtitle-bg')}
      data-testid="set-subtitle-bg-seg"
      disabled={subDisabled}
    />
  </SettingRow>
  {#if bg === 'none'}
    <Alert tone="warn" class="mb-2" data-testid="set-subtitle-bg-warn">{t('settings.sub.bg.none_warn')}</Alert>
  {/if}

  <SettingRow title={t('settings.sub.opacity.row')} help={t('settings.sub.opacity.desc')} testid="set-subtitle-opacity" path="subtitle.opacity">
    {#snippet descriptionSnippet()}
      {#if bg === 'none'}
        <span style="color: var(--ink-2)">{t('settings.sub.bg.none_disabled')}</span>
      {:else if opacityShown <= 0.7}
        <span style="color: var(--ink-2)" data-testid="set-subtitle-opacity-min">{t('settings.sub.opacity.min')}</span>
      {/if}
    {/snippet}
    <div class="flex w-full min-w-[200px] max-w-xs items-center gap-3">
      <Slider
        label={t('settings.sub.opacity.row')}
        hideLabel
        min={0.7}
        max={1}
        step={0.01}
        value={opacityShown}
        format={(v: number) => `${Math.round(v * 100)}%`}
        disabled={subDisabled || bg === 'none'}
        onchange={(v: number) => (opacityDraft = v)}
        oncommit={(v: number) => {
          opacityDraft = null;
          void patch('subtitle.opacity', Math.round(v * 100) / 100, 'set-subtitle-opacity');
        }}
      />
    </div>
  </SettingRow>

  <SettingRow title={t('settings.sub.share.row')} help={t('settings.sub.share.desc')} testid="set-subtitle-share" path="subtitle.hide_when_sharing">
    <Switch
      label={t('settings.sub.share.row')}
      checked={flag('subtitle.hide_when_sharing', true)}
      controlled
      disabled={subDisabled}
      data-testid="share-hide"
      onchange={(v) => void patch('subtitle.hide_when_sharing', v, 'set-subtitle-share')}
    />
  </SettingRow>

  <SettingRow title={t('settings.sub.screen.row')} help={t('settings.sub.screen.desc')} testid="set-subtitle-screen" path="subtitle.screen_follow">
    <Segmented
      label={t('settings.sub.screen.row')}
      options={[
        { value: 'fixed', label: t('settings.sub.screen.fixed') },
        { value: 'follow_cursor', label: t('settings.sub.screen.cursor') },
        { value: 'follow_meeting', label: t('settings.sub.screen.meeting') },
      ]}
      value={(getPath(view, 'subtitle.screen_follow') as string) ?? 'fixed'}
      controlled
      onchange={(v) => void patch('subtitle.screen_follow', v, 'set-subtitle-screen')}
      data-testid="set-subtitle-screen-seg"
      disabled={subDisabled}
    />
  </SettingRow>

  <SettingRow title={t('settings.sub.pos.row')} help={t('settings.sub.pos.desc')} testid="set-subtitle-pos">
    {#snippet descriptionSnippet()}
      {#if !controller}
        <span>{t('settings.sub.pos.no_ctl')}</span>
      {:else if recovered}
        <span style="color: var(--ink-2)" role="status" data-testid="set-subtitle-recovered">{t('settings.sub.pos.recovered')}</span>
      {:else if recoverFailed}
        <span style="color: var(--bad)" role="alert" data-testid="set-subtitle-recover-failed">{t('quick.toast.generic_fail')}</span>
      {/if}
    {/snippet}
    <Button size="sm" variant="secondary" disabled={subDisabled || !controller} onclick={() => void recover()} data-testid="set-subtitle-recover">{t('settings.sub.pos.recover')}</Button>
  </SettingRow>

  <SettingRow title={t('settings.sub.diar.mark.row')} help={t('settings.sub.diar.mark.desc')} testid="set-subtitle-speaker-style" path="subtitle.speaker_style">
    <Segmented
      label={t('settings.sub.diar.mark.row')}
      options={SPEAKER_STYLES.map((s) => ({ value: s, label: t(`settings.overlay.speaker.${s}` as MessageKey) }))}
      value={speakerStyle(view)}
      controlled
      onchange={(v) => void patch('subtitle.speaker_style', v, 'set-subtitle-speaker-style')}
      data-testid="speaker-style"
      disabled={subDisabled}
    />
  </SettingRow>

  <details class="adv-fold border-t border-[var(--line)]" data-testid="set-subtitle-advanced">
    <summary class="adv-summary flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 py-2 text-title-sm font-medium text-[var(--ink)]">
      <span>{t('settings.cloud.advanced')}</span>
      <span class="adv-chev inline-flex text-[var(--ink-2)]" aria-hidden="true"><ChevronRight size={15} /></span>
    </summary>
    <div class="pb-1">
      <div class="border-b border-[var(--line)] pb-1 pt-2 text-small font-semibold" style="color: var(--ink)">
        {t('settings.sub.adv.rhythm_group')}
      </div>
      <SettingRow title={t('settings.sub.rhythm.row')} help={t('settings.sub.rhythm.desc')} testid="set-subtitle-rhythm" path="subtitle.rhythm.listen,subtitle.rhythm.speak">
        <div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
          <label class="flex items-center gap-2 text-small" style="color: var(--ink-2)">
            {t('settings.sub.rhythm.listen')}
            <SelectField
              class="w-24"
              aria-label={t('settings.sub.rhythm.listen')}
              disabled={subDisabled}
              value={rhythmListen}
              options={[
                { value: 'word', label: t('settings.sub.rhythm.word') },
                { value: 'sentence', label: t('settings.sub.rhythm.sentence') },
              ]}
              onchange={(e) => void patch('subtitle.rhythm.listen', e.currentTarget.value, 'set-subtitle-rhythm')}
              data-testid="set-subtitle-rhythm-listen"
            />
          </label>
          <label class="flex items-center gap-2 text-small" style="color: var(--ink-2)">
            {t('settings.sub.rhythm.speak')}
            <SelectField
              class="w-24"
              aria-label={t('settings.sub.rhythm.speak')}
              disabled={subDisabled}
              value={rhythmSpeak}
              options={[
                { value: 'word', label: t('settings.sub.rhythm.word') },
                { value: 'sentence', label: t('settings.sub.rhythm.sentence') },
              ]}
              onchange={(e) => void patch('subtitle.rhythm.speak', e.currentTarget.value, 'set-subtitle-rhythm')}
              data-testid="set-subtitle-rhythm-speak"
            />
          </label>
        </div>
      </SettingRow>

      <SettingRow title={t('settings.sub.draft.row')} description={t('settings.sub.draft.short')} help={t('settings.sub.draft.desc')} testid="set-subtitle-draft" path="listen.draft_asr">
        <Segmented
          label={t('settings.sub.draft.row')}
          options={[
            { value: 'auto', label: t('settings.sub.draft.auto') },
            { value: 'on', label: t('settings.sub.draft.on') },
            { value: 'off', label: t('settings.sub.draft.off') },
          ]}
          value={draftMode}
          controlled
          onchange={(v) => void patch('listen.draft_asr', v, 'set-subtitle-draft')}
          data-testid="draft-mode"
          disabled={subDisabled}
        />
      </SettingRow>

      <SettingRow title={t('settings.sub.stream.row')} description={t('settings.sub.stream.short')} help={t('settings.sub.stream.desc')} testid="set-subtitle-stream" path="subtitle.trans_stream">
        <Switch label={t('settings.sub.stream.row')} checked={flag('subtitle.trans_stream', true)} controlled disabled={subDisabled} onchange={(v) => void patch('subtitle.trans_stream', v, 'set-subtitle-stream')} />
      </SettingRow>

      <SettingRow title={t('settings.sub.cps.row')} help={t('settings.sub.cps.desc')} testid="set-subtitle-cps" path="subtitle.read_cps_zh,subtitle.read_cps_en">
        <Segmented
          label={t('settings.sub.cps.row')}
          options={[
            { value: 'slow', label: t('settings.sub.cps.slow') },
            { value: 'normal', label: t('settings.sub.cps.normal') },
            { value: 'fast', label: t('settings.sub.cps.fast') },
          ]}
          value={cpsSeg}
          controlled
          onchange={(v) => void patch('subtitle', { read_cps_zh: CPS[v as keyof typeof CPS][0], read_cps_en: CPS[v as keyof typeof CPS][1] }, 'set-subtitle-cps')}
          data-testid="set-subtitle-cps-seg"
          disabled={subDisabled}
        />
      </SettingRow>

      <div class="border-b border-[var(--line)] pb-1 pt-3 text-small font-semibold" style="color: var(--ink)">
        {t('settings.sub.adv.layout_group')}
      </div>
      <SettingRow title={t('settings.sub.lines.row')} help={t('settings.sub.lines.desc')} testid="set-subtitle-max-lines" path="subtitle.max_lines">
        <SelectField
          class="w-24"
          aria-labelledby="lbl-set-subtitle-max-lines"
          disabled={subDisabled}
          value={String(num('subtitle.max_lines', 2))}
          options={[2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))}
          onchange={(e) => void patch('subtitle.max_lines', Number(e.currentTarget.value), 'set-subtitle-max-lines')}
        />
      </SettingRow>

      {#if showMode === 'both'}
        <SettingRow title={t('settings.sub.raw_lines.row')} help={t('settings.sub.raw_lines.desc')} testid="set-subtitle-raw-lines" path="subtitle.show_raw_lines">
          <SelectField
            class="w-24"
            aria-labelledby="lbl-set-subtitle-raw-lines"
            disabled={subDisabled}
            value={String(num('subtitle.show_raw_lines', 1) || 1)}
            options={[1, 2].map((n) => ({ value: String(n), label: String(n) }))}
            onchange={(e) => void patch('subtitle.show_raw_lines', Number(e.currentTarget.value), 'set-subtitle-raw-lines')}
          />
        </SettingRow>
      {/if}

      {#if showMode !== 'trans'}
        <SettingRow title={t('settings.sub.raw_size.row')} help={t('settings.sub.raw_size.desc')} testid="set-subtitle-raw-size" path="subtitle.font_size_raw">
          <NumberField
            value={rawSize}
            min={SUBTITLE_RANGES.fontSizeRaw.minimum}
            max={SUBTITLE_RANGES.fontSizeRaw.maximum}
            testid="set-subtitle-raw-size-input"
            ariaLabelledby="lbl-set-subtitle-raw-size"
            disabled={subDisabled}
            onSave={(n) => void patch('subtitle.font_size_raw', n, 'set-subtitle-raw-size')}
          />
        </SettingRow>
      {/if}

      <SettingRow title={t('settings.sub.cpl.row')} help={t('settings.sub.cpl.desc')} testid="set-subtitle-cpl" path="subtitle.max_cpl">
        <NumberField
          value={num('subtitle.max_cpl', 26)}
          min={SUBTITLE_RANGES.maxCpl.minimum}
          max={SUBTITLE_RANGES.maxCpl.maximum}
          testid="set-subtitle-cpl-input"
          ariaLabelledby="lbl-set-subtitle-cpl"
          disabled={subDisabled}
          onSave={(n) => void patch('subtitle.max_cpl', n, 'set-subtitle-cpl')}
        />
      </SettingRow>

      <SettingRow title={t('settings.sub.bar_font.row')} help={t('settings.sub.bar_font.desc')} testid="set-subtitle-bar-font" path="subtitle.bar.font">
        <NumberField
          value={barFont}
          min={12}
          max={32}
          testid="set-subtitle-bar-font-input"
          ariaLabel={t('settings.sub.bar_font.row')}
          inputClass="w-20"
          disabled={subDisabled}
          onSave={(n) => void patch('subtitle.bar.font', n, 'set-subtitle-bar-font')}
        />
      </SettingRow>

      <SettingRow
        title={t('settings.sub.blur.row')}
        description={bg === 'none' ? t('settings.sub.bg.none_disabled') : undefined}
        help={t('settings.sub.blur.desc')}
        testid="set-subtitle-blur"
        path="subtitle.blur"
      >
        <Switch label={t('settings.sub.blur.row')} checked={flag('subtitle.blur', true)} controlled disabled={subDisabled || bg === 'none'} onchange={(v) => void patch('subtitle.blur', v, 'set-subtitle-blur')} />
      </SettingRow>

      <SettingRow title={t('settings.sub.fade.row')} help={t('settings.sub.fade.desc')} testid="set-subtitle-fade" path="subtitle.auto_fade">
        <Switch label={t('settings.sub.fade.row')} checked={flag('subtitle.auto_fade', false)} controlled disabled={subDisabled} onchange={(v) => void patch('subtitle.auto_fade', v, 'set-subtitle-fade')} />
      </SettingRow>

      <div class="border-b border-[var(--line)] pb-1 pt-3 text-small font-semibold" style="color: var(--ink)">
        {t('settings.sub.adv.speaker_group')}
      </div>
      <SettingRow title={t('settings.sub.color.row')} help={t('settings.sub.color.desc')} testid="set-subtitle-speaker-colors" path="subtitle.speaker_colors">
        <Segmented
          label={t('settings.sub.color.row')}
          options={[
            { value: 'auto', label: t('settings.sub.color.auto') },
            { value: 'off', label: t('settings.sub.color.off') },
          ]}
          value={(getPath(view, 'subtitle.speaker_colors') as string) ?? 'auto'}
          controlled
          onchange={(v) => void patch('subtitle.speaker_colors', v, 'set-subtitle-speaker-colors')}
          data-testid="set-subtitle-speaker-colors-seg"
          disabled={subDisabled}
        />
      </SettingRow>

      {#if onNavigate}
        <SettingRow
          title={t('settings.sub.diar.manage')}
          description={speakerCount === 0 ? t('speakers.empty') : undefined}
          testid="set-subtitle-manage-speakers"
        >
          <Button size="sm" variant="ghost" disabled={subDisabled} data-testid="set-subtitle-manage-speakers-go" onclick={() => onNavigate?.('hist')}>{t('settings.sub.diar.manage.go')}</Button>
        </SettingRow>
      {/if}

      <SettingRow title={t('settings.sub.sr.row')} help={t('settings.sub.sr.desc')} testid="set-subtitle-announce" path="ui.announce_subtitles">
        <Switch
          label={t('settings.sub.sr.row')}
          checked={flag('ui.announce_subtitles', true)}
          controlled
          disabled={subDisabled}
          data-testid="announce-switch"
          onchange={(v) => void patch('ui.announce_subtitles', v, 'set-subtitle-announce')}
        />
      </SettingRow>
    </div>
  </details>
  </div>
  {@render children?.()}
</SettingsGroupSection>

<style>
  .adv-summary::-webkit-details-marker {
    display: none;
  }
  .adv-summary:hover {
    color: var(--ink);
  }
  .adv-summary:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
    border-radius: var(--radius-sm);
  }
  .adv-chev {
    transition: transform var(--dur-fast, 140ms) var(--ease, ease);
  }
  details[open] > .adv-summary .adv-chev {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .adv-chev {
      transition: none;
    }
  }
</style>
