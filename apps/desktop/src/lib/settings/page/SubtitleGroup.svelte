<script lang="ts">
  import type { Snippet } from 'svelte';
  import Alert from '$lib/components/Alert.svelte';
  import Button from '$lib/components/Button.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import Slider from '$lib/components/Slider.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import { t } from '$lib/i18n';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import { changedKeys, provideDefaultsScope, SETTING_DEFAULTS } from '../defaultsScope.svelte';
  import { getPath } from '../logic';
  import NumberField from '../NumberField.svelte';
  import { SUBTITLE_RANGES } from '../ranges';
  import SettingRow from '../SettingRow.svelte';
  import type { ConfigView, PatchFn } from '../types';
  import SettingsGroupSection from './SettingsGroupSection.svelte';

  let {
    view,
    ready,
    patch,
    controller = undefined,
    children = undefined,
  }: {
    children?: Snippet;
    view: ConfigView | null;
    ready: boolean;
    patch: PatchFn;
    controller?: QuickController;
    onNavigate?: (route: string) => void;
  } = $props();

  const disabled = $derived(!ready || view === null);
  const subOn = $derived(flag('subtitle.enabled', true));

  provideDefaultsScope(() => view);

  const SUBTITLE_DEFAULT_KEYS = [
    'subtitle.enabled',
    'subtitle.show',
    'subtitle.font_size',
    'subtitle.bg_mode',
    'subtitle.opacity',
    'subtitle.hide_when_sharing',
    'subtitle.screen_follow',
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

  const showMode = $derived(((getPath(view, 'subtitle.show') as string) ?? 'both') as string);
  const fontSize = $derived(Number(getPath(view, 'subtitle.font_size') ?? 20));
  const bg = $derived(((getPath(view, 'subtitle.bg_mode') as string) ?? 'dark_translucent') as string);
  const opacity = $derived(Math.min(1, Math.max(0.7, Number(getPath(view, 'subtitle.opacity') ?? 0.82))));
  let opacityDraft = $state<number | null>(null);
  const opacityShown = $derived(opacityDraft ?? opacity);

  const SIZES = [16, 20, 26] as const;
  const sizeSeg = $derived(SIZES.includes(fontSize as 16 | 20 | 26) ? String(fontSize) : '');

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
      {disabled}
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
      {disabled}
    />
    <NumberField
      value={fontSize}
      min={SUBTITLE_RANGES.fontSize.minimum}
      max={SUBTITLE_RANGES.fontSize.maximum}
      testid="set-subtitle-size-input"
      ariaLabel={t('settings.sub.size.custom')}
      inputClass="w-20"
      {disabled}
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
      {disabled}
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
        disabled={disabled || bg === 'none'}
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
      {disabled}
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
      {disabled}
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
    <Button size="sm" variant="secondary" disabled={disabled || !controller} onclick={() => void recover()} data-testid="set-subtitle-recover">{t('settings.sub.pos.recover')}</Button>
  </SettingRow>

  <SettingRow title={t('settings.sub.sr.row')} help={t('settings.sub.sr.desc')} testid="set-subtitle-announce" path="ui.announce_subtitles">
    <Switch
      label={t('settings.sub.sr.row')}
      checked={flag('ui.announce_subtitles', true)}
      controlled
      {disabled}
      data-testid="announce-switch"
      onchange={(v) => void patch('ui.announce_subtitles', v, 'set-subtitle-announce')}
    />
  </SettingRow>

  {@render children?.()}
</SettingsGroupSection>
