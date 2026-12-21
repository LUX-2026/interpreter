<script lang="ts">
  import type { CloudStatusDto } from '$lib/bindings';
  import { t } from '$lib/i18n';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import type { ConfigView, LangOption, PatchFn, SpeakModeFn } from '../types';
  import LanguageGroup from './LanguageGroup.svelte';
  import SubtitleGroup from './SubtitleGroup.svelte';
  import SpeakGroup from './SpeakGroup.svelte';
  import MoreGroup from './MoreGroup.svelte';

  // 设置页六组排序（全弹窗化与顺序重排）：
  // 1. 设备与声音 → 2. 语言与翻译 → 3. 字幕与显示 → 4. 说话方式 → 5. 工具与高级设置 → 6. 关于与网络。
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
  } = $props();
</script>

<div class="flex flex-col gap-4" data-testid="settings-page" data-group-count="6">
  {#if sessionRunning}
    <p class="m-0 px-1 text-small" style="color: var(--ink-2)" role="status" data-testid="settings-session-note">{t('settings.lock.hot_switch')}</p>
  {/if}
  <MoreGroup part="devices" {view} {ready} {patch} {onNavigate} {modelsEpoch} />
  <LanguageGroup {view} {ready} {patch} {languages} {sessionRunning} {cloudStatus} {onRecheckCloud} {section} />
  <SubtitleGroup {view} {ready} {patch} {controller} {onNavigate} />
  <SpeakGroup {view} {ready} {patch} {onSpeakMode} {speakModeBlocked} />
  <MoreGroup part="tools" {view} {ready} {patch} {onNavigate} />
  <MoreGroup part="about" {view} {ready} {patch} {onNavigate} />
</div>
