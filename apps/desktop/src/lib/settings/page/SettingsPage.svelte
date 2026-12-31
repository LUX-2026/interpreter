<script lang="ts">
  import { onMount } from 'svelte';
  import { commands, events, type AudioDevicesDto, type CloudStatusDto } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import { t } from '$lib/i18n';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import type { ConfigView, LangOption, PatchFn, SpeakModeFn } from '../types';
  import LanguageGroup from './LanguageGroup.svelte';
  import SubtitleGroup from './SubtitleGroup.svelte';
  import SpeakGroup from './SpeakGroup.svelte';
  import MoreGroup from './MoreGroup.svelte';
  import SettingsGroupSection from './SettingsGroupSection.svelte';
  import SettingsNav from './SettingsNav.svelte';
  import GeneralSection from '../tabs/adv/GeneralSection.svelte';
  import HistoryDataRows from '../tabs/data/HistoryDataRows.svelte';
  import SessionMemorySection from '../tabs/adv/SessionMemorySection.svelte';

  // Consolidated 6 task groups (spec/ui/01 §1):
  // 1. 音频与设备  2. 语言与翻译  3. 声音与朗读  4. 字幕与发言  5. 词库与纪要  6. 通用与数据
  const GROUPS = [
    { id: 'more', title: 'settings.v3.group.devices' },
    { id: 'language', title: 'settings.v3.group.language' },
    { id: 'voice', title: 'settings.v3.group.voice' },
    { id: 'subtitle', title: 'settings.v3.group.subtitle' },
    { id: 'content', title: 'settings.v3.group.content' },
    { id: 'general', title: 'settings.v3.group.general' },
  ] as const;
  let pageRoot = $state<HTMLElement>();
  let {
    view,
    ready,
    patch,
    onSpeakMode,
    speakModeBlocked = false,
    languages = [],
    onNavigate,
    sessionRunning = false,
    cloudStatus = null,
    onRecheckCloud = undefined,
    section = null,
    controller = undefined,
    modelsEpoch = 0,
    onConfig = undefined,
  }: {
    view: ConfigView | null;
    ready: boolean;
    patch: PatchFn;
    onSpeakMode?: SpeakModeFn;
    speakModeBlocked?: boolean;
    languages?: LangOption[];
    onNavigate?: (route: string) => void;
    sessionRunning?: boolean;
    cloudStatus?: CloudStatusDto | null;
    onRecheckCloud?: () => void | Promise<void>;
    section?: string | null;
    controller?: QuickController;
    modelsEpoch?: number;
    onConfig?: (config: ConfigView) => void;
  } = $props();

  let sharedDevices = $state<AudioDevicesDto | null>(null);
  let sharedDevicesPhase = $state<'loading' | 'ready' | 'failed'>('loading');
  async function loadSharedDevices(): Promise<void> {
    try {
      const next = unwrap(await commands.audioDevicesList()) ?? null;
      sharedDevices = next;
      sharedDevicesPhase = next ? 'ready' : 'failed';
    } catch {
      sharedDevices = null;
      sharedDevicesPhase = 'failed';
    }
  }
  onMount(() => {
    void loadSharedDevices();
    let off: (() => void) | undefined;
    let gone = false;
    void events.deviceChanged
      .listen(() => void loadSharedDevices())
      .then((u) => (gone ? u() : (off = u)))
      .catch(() => {});
    return () => {
      gone = true;
      off?.();
    };
  });
</script>

<div class="settings-layout">
  <div class="settings-grid">
    <SettingsNav groups={GROUPS} root={pageRoot} />
    <div class="flex min-w-0 flex-col gap-4" data-testid="settings-page" data-group-count={GROUPS.length} bind:this={pageRoot}>
      {#if sessionRunning}
        <p class="m-0 px-1 text-small" style="color: var(--ink-2)" role="status" data-testid="settings-session-note">{t('settings.lock.hot_switch')}</p>
      {/if}
      <!-- 1. 音频与设备 -->
      <MoreGroup part="devices" {view} {ready} {patch} {onNavigate} {modelsEpoch} {sharedDevices} {sharedDevicesPhase} />

      <!-- 2. 语言与翻译 -->
      <LanguageGroup {view} {ready} {patch} {languages} {sessionRunning} {cloudStatus} {onRecheckCloud} {section} {onNavigate} />

      <!-- 3. 声音与朗读 -->
      <SettingsGroupSection title={t('settings.v3.group.voice')} testid="settings-group-voice" id="sec-voice">
        <MoreGroup part="readaloud" {view} {ready} {patch} {onNavigate} {modelsEpoch} />
      </SettingsGroupSection>

      <!-- 4. 字幕与发言 -->
      <SubtitleGroup {view} {ready} {patch} {controller} {onNavigate}>
        <SpeakGroup bare {view} {ready} {patch} {onSpeakMode} {speakModeBlocked} {sharedDevices} {sharedDevicesPhase}>
          <MoreGroup part="entries" entries={['shortcuts']} {view} {ready} {patch} {onNavigate} />
        </SpeakGroup>
      </SubtitleGroup>

      <!-- 5. 词库与纪要 -->
      <SettingsGroupSection title={t('settings.v3.group.content')} testid="settings-group-content" id="sec-content">
        <MoreGroup part="entries" entries={['terms', 'phrases']} {view} {ready} {patch} {onNavigate} />
        <SessionMemorySection part="minutes" {view} {ready} {patch} {languages} />
        <SessionMemorySection part="context" {view} {ready} {patch} />
        <MoreGroup part="recognition" {view} {ready} {patch} {onNavigate} />
      </SettingsGroupSection>

      <!-- 6. 通用与数据 -->
      <SettingsGroupSection title={t('settings.v3.group.general')} testid="settings-group-general" id="sec-general">
        <GeneralSection part="general" {view} {ready} {patch} />
        <MoreGroup part="entries" entries={['models']} {view} {ready} {patch} {onNavigate} />
        <MoreGroup part="memory" {view} {ready} {patch} {onNavigate} />
        <HistoryDataRows {view} {ready} {patch} />
        <MoreGroup part="entries" entries={['privacy']} {view} {ready} {patch} {onNavigate} />
        <GeneralSection part="backup" {view} {ready} {patch} {onConfig} />
        <GeneralSection part="onboard" {view} {ready} {patch} {controller} />
        <MoreGroup part="entries" entries={['diagnostics', 'about']} {view} {ready} {patch} {onNavigate} />
      </SettingsGroupSection>
    </div>
  </div>
</div>

<style>
  .settings-layout {
    container: settings / inline-size;
  }
  .settings-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
  }
  @container settings (min-width: 660px) {
    .settings-grid {
      grid-template-columns: 10rem minmax(0, 1fr);
    }
  }
</style>
