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
  import LanCaptionsSettingsRow from '$lib/lan-captions/LanCaptionsSettingsRow.svelte';
  import SessionMemorySection from '../tabs/adv/SessionMemorySection.svelte';

  // 设置页按任务分九组（spec/ui/01 §1）：左侧目录 + 搜索，顺序即下面的 GROUPS。
  const GROUPS = [
    { id: 'more', title: 'settings.v3.group.devices' },
    { id: 'language', title: 'settings.v3.group.language' },
    { id: 'subtitle', title: 'settings.v3.group.subtitle' },
    { id: 'speak', title: 'settings.v3.group.speak' },
    { id: 'minutes', title: 'settings.v3.group.minutes' },
    { id: 'content', title: 'settings.v3.group.content' },
    { id: 'models', title: 'settings.v3.group.models' },
    { id: 'data', title: 'settings.v3.group.data' },
    { id: 'help', title: 'settings.v3.group.help' },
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
    /** 发言方式三态（N-1164）；缺省回落到 `patch('speak.mode')`。 */
    onSpeakMode?: SpeakModeFn;
    /** 切「一直说」被虚拟麦前置门拦下：就地说明原因。 */
    speakModeBlocked?: boolean;
    languages?: LangOption[];
    onNavigate?: (route: string) => void;
    /** 会话进行中：票 10 起 `link.*` 热切、照常可改，文案「切换在下一句生效」；只有 `perf.*` 仍需重开应用。 */
    sessionRunning?: boolean;
    /** `cloud_status`（票 05 只读命令）：默认页只读它显示云端实时「未配置 / 已配置」。 */
    cloudStatus?: CloudStatusDto | null;
    /** 云端配置保存后重查 `cloud_status`（票 09：状态点即时刷新）。 */
    onRecheckCloud?: () => void | Promise<void>;
    /** 默认页锚点（票 19 PACK 深链）：`lang-pack` = 打开纯本地弹框并定位语言包行。 */
    section?: string | null;
    controller?: QuickController;
    modelsEpoch?: number;
    /** 导入备份成功后把新配置交回外壳。 */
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
      <MoreGroup part="devices" {view} {ready} {patch} {onNavigate} {modelsEpoch} {sharedDevices} {sharedDevicesPhase} />
      <LanguageGroup {view} {ready} {patch} {languages} {sessionRunning} {cloudStatus} {onRecheckCloud} {section} {onNavigate}>
        <SessionMemorySection part="context" {view} {ready} {patch} />
      </LanguageGroup>
      <SubtitleGroup {view} {ready} {patch} {controller} {onNavigate}>
        <!-- 票 09：同网络看字幕（ADR-0022）。放在朗读小节之前，它管的是字幕。 -->
        <LanCaptionsSettingsRow />
        <MoreGroup part="readaloud" {view} {ready} {patch} {onNavigate} {modelsEpoch} />
      </SubtitleGroup>
      <SpeakGroup {view} {ready} {patch} {onSpeakMode} {speakModeBlocked} {sharedDevices} {sharedDevicesPhase}>
        <MoreGroup part="entries" entries={['shortcuts']} {view} {ready} {patch} {onNavigate} />
      </SpeakGroup>
      <SettingsGroupSection title={t('settings.v3.group.minutes')} testid="settings-group-minutes" id="sec-minutes" open={false}>
        <SessionMemorySection part="minutes" {view} {ready} {patch} {languages} />
      </SettingsGroupSection>
      <SettingsGroupSection title={t('settings.v3.group.content')} testid="settings-group-content" id="sec-content">
        <MoreGroup part="entries" entries={['scenes', 'terms', 'phrases']} {view} {ready} {patch} {onNavigate} />
      </SettingsGroupSection>
      <SettingsGroupSection title={t('settings.v3.group.models')} testid="settings-group-models" id="sec-models" open={false}>
        <MoreGroup part="entries" entries={['models']} {view} {ready} {patch} {onNavigate} />
        <MoreGroup part="recognition" {view} {ready} {patch} {onNavigate} />
        <MoreGroup part="entries" entries={['advanced']} {view} {ready} {patch} {onNavigate} />
      </SettingsGroupSection>
      <SettingsGroupSection title={t('settings.v3.group.data')} testid="settings-group-data" id="sec-data">
        <HistoryDataRows {view} {ready} {patch} />
        <MoreGroup part="entries" entries={['privacy']} {view} {ready} {patch} {onNavigate} />
        <GeneralSection part="backup" {view} {ready} {patch} {onConfig} />
      </SettingsGroupSection>
      <SettingsGroupSection title={t('settings.v3.group.help')} testid="settings-group-help" id="sec-help">
        <GeneralSection part="onboard" {view} {ready} {patch} {controller} />
        <MoreGroup part="entries" entries={['about']} {view} {ready} {patch} {onNavigate} />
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
