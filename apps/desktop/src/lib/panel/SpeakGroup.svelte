<script lang="ts">
  // 快捷面板 · 说组（票 16 / 票 47 / 快捷面板 §4.3）：
  // 发言方式是互斥三态分段控件，唯一真值是 `speak.mode`（off / hold / auto），与字幕窗底栏、设置页同一份值；
  // 不再用「一直说」布尔掩盖 hold，也不允许两态同时成立。
  import '../../styles/panel.css';
  import { t, tf } from '$lib/i18n';
  import Segmented from '$lib/components/Segmented.svelte';
  import Group from '$lib/panel/Group.svelte';
  import { panelPhrases, phraseCount } from '$lib/panel/panel-model';
  import SchemePicker from '$lib/link/SchemePicker.svelte';
  import type { CloudStatusDto } from '$lib/bindings';
  import { modeOf, type LinkConfigView, type MethodScheme, type Provider, type Scheme } from '$lib/link/scheme';
  import VmicConfirmCard from '$lib/vmic/VmicConfirmCard.svelte';
  import { showConfirmCard, type VmicStatus } from '$lib/vmic/logic';
  import { speakModeBlockedByVmic } from '$lib/speak/vmic';

  export type SpeakMode = 'off' | 'hold' | 'auto';

  let {
    mode,
    /** 面板重新显示计数；每次隐藏→可见递增，用来重置「以后再说」。 */
    displaySeq = 0,
    /** 真正发言过（`speak_mic_state`）才给一次性确认卡，避免开面板就提前写 ack。 */
    speakAttempted = false,
    holdKeys = '',
    toggleKeys = '',
    vmicMissing,
    vmicStatus = null,
    onSetMode,
    onInstall,
    onVmicAcknowledge,
    link = null,
    linkConsent = { gemini: false, doubao: false },
    cloudStatus = null,
    onRetryCloudStatus = undefined,
    config = null,
    onSetLinkScheme,
    onSetLinkProvider,
    onSetLinkMode,
    onConfirmLinkConsent,
    onConfigureLink,
    sessionRunning = false,
    onOpenPhrases,
    onSpeakPhrase = undefined,
    roomBlocked = false,
    micDenied = false,
    onGrantMic = undefined,
    onSwitchToSystem = undefined,
  }: {
    mode: SpeakMode;
    /** 面板重新显示计数；隐藏→可见递增时重置「以后再说」。 */
    displaySeq?: number;
    /** `speak_mic_state` 出现过 = 真正发过言；确认卡只在此时出现。 */
    speakAttempted?: boolean;
    /** 按住说话当前键位（只读提示）。 */
    holdKeys?: string;
    /** 一直说当前键位（只读提示）。 */
    toggleKeys?: string;
    /** 同传箱麦克风没装（`tray_state.banner.kind === "vmic"`）。 */
    vmicMissing: boolean;
    /** 后端四态快照；可用且未确认时给一次性确认卡。 */
    vmicStatus?: VmicStatus | null;
    /** 切换发言方式（写 `speak.mode`）。 */
    onSetMode: (mode: SpeakMode) => void;
    /** 打开安装器（去安装）。 */
    onInstall: () => void;
    /** 确认卡「知道了」：写 `devices.virtual_mic_ack`。 */
    onVmicAcknowledge?: () => void;
    /** 双同传方案（票 05）：null = 不渲染方案控件。 */
    link?: LinkConfigView | null;
    linkConsent?: Record<Provider, boolean>;
    cloudStatus?: CloudStatusDto | null;
    /** 票 13：`cloud_status` unknown 时就地重试。 */
    onRetryCloudStatus?: () => void;
    /** 票 76：只读 `link.cloud.*` 模型名，内联「现在用」。 */
    config?: Record<string, unknown> | null;
    onSetLinkScheme?: (next: MethodScheme) => void;
    onSetLinkProvider?: (next: Provider) => void;
    onSetLinkMode?: (next: string) => void;
    onConfirmLinkConsent?: (provider: Provider, scheme: Scheme | null) => void;
    onConfigureLink?: (method?: MethodScheme) => void;
    /** 会话进行中（票 10）：方案类控件（`link.*`）照常可切，写「切换在下一句生效」；只有 `perf.*` 仍需重开应用。 */
    sessionRunning?: boolean;
    /** 票 76：打开常用语列表（⌃⌥1–6 与托盘子菜单不变）。 */
    onOpenPhrases?: () => void;
    /** 点一条常用语直接发言（仍过发送前确认）。 */
    onSpeakPhrase?: (id: string) => void;
    /** 同室收音（ADR-0023 / 票 A4）：听源 room/both 时三态整组不可用，只留只读事实与出路。 */
    roomBlocked?: boolean;
    /** 麦克风权限被拒（票 132 PERM-3）：发言整组不可用并写明原因；旁听侧照常。 */
    micDenied?: boolean;
    onGrantMic?: () => void;
    onSwitchToSystem?: () => void;
  } = $props();

  /** 「以后再说」只收起本次，不写 ack；重新打开面板或换目标后仍会提醒。 */
  let confirmDismissed = $state(false);
  /** 用户最近一次点的档位：后端拒绝时 mode 不变，用请求 vs 实际判定被拦。 */
  let requestedMode = $state<SpeakMode | null>(null);
  let lastSeq = -1;
  let lastTarget: string | null = null;

  // 面板每次重新显示、或目标设备变化后，重置本次收起；不把「以后再说」写死成整进程。
  $effect(() => {
    const seq = displaySeq;
    const target = vmicStatus?.target_uid ?? '';
    if (seq !== lastSeq || target !== lastTarget) {
      confirmDismissed = false;
      lastSeq = seq;
      lastTarget = target;
    }
  });

  const blockedByVmic = $derived(
    vmicMissing &&
      (mode === 'auto' ||
        (requestedMode !== null && speakModeBlockedByVmic(requestedMode, mode))),
  );

  /** 发言整组不可用：同室收音占用麦克风，或麦克风权限被拒（票 132 PERM-3）。 */
  const blocked = $derived(roomBlocked || micDenied);
  /** 常用语条数：面板只决定入口形态（空态一行 vs 入口链接），编辑留在设置。 */
  const phrases = $derived(phraseCount(config));
  const quickPhrases = $derived(panelPhrases(config));

  function requestMode(next: SpeakMode): void {
    // 置灰时不吃点击：同室收音 / 麦克风被拒都不该从这里改发言方式。
    if (blocked) return;
    requestedMode = next;
    onSetMode(next);
  }

  const modeOptions = $derived([
    { value: 'off' as SpeakMode, label: t('panel.speak.mode_off'), disabled: blocked },
    { value: 'hold' as SpeakMode, label: t('panel.speak.mode_hold'), disabled: blocked },
    { value: 'auto' as SpeakMode, label: t('panel.speak.mode_auto'), disabled: blocked },
  ]);
</script>

<Group id="speak" title={t('panel.speak.card_title')}>
  <div class="controls" inert={blocked}>
    {#if link}
      <SchemePicker
        direction="speak"
        scheme={link.speakScheme}
        provider={link.provider}
        mode={modeOf(link)}
        consented={linkConsent}
        anyCloudActive={link.listenScheme === 'cloud' || link.speakScheme === 'cloud'}
        status={cloudStatus}
        {config}
        onScheme={(next) => onSetLinkScheme?.(next)}
        onProvider={(next) => onSetLinkProvider?.(next)}
        onMode={(next) => onSetLinkMode?.(next)}
        onConfirm={(provider, scheme) => onConfirmLinkConsent?.(provider, scheme)}
        onConfigure={(method) => onConfigureLink?.(method)}
        onRetryStatus={onRetryCloudStatus}
        {sessionRunning}
        compact
      />
    {/if}
    <div class="mode-row" data-testid="panel-speak-mode">
      <span class="label">{t('panel.speak.title')}</span>
      <Segmented
        value={mode}
        options={modeOptions}
        label={t('panel.speak.title')}
        controlled
        onchange={(v) => requestMode(v)}
      />
    </div>
    {#if (mode === 'hold' && holdKeys) || (mode === 'auto' && toggleKeys)}
      <div class="row">
        <span class="tail">
          {#if mode === 'hold' && holdKeys}
            <kbd class="key">{holdKeys}</kbd>
          {:else if mode === 'auto' && toggleKeys}
            <kbd class="key">{toggleKeys}</kbd>
          {/if}
        </span>
      </div>
    {/if}

    {#if blockedByVmic}
      <div class="guide" data-testid="panel-speak-guide-install">
        <p class="hint">{t('panel.speak.install_step')}</p>
        <button type="button" class="link panel-link" data-testid="panel-speak-install" onclick={onInstall}>
          {t('panel.speak.install_action')}
        </button>
      </div>
    {/if}

    {#if mode !== 'off' && speakAttempted && showConfirmCard(vmicStatus) && !confirmDismissed}
      <VmicConfirmCard
        name={vmicStatus.display_name}
        onAcknowledge={() => onVmicAcknowledge?.()}
        onDismiss={() => (confirmDismissed = true)}
      />
    {/if}
  </div>

  {#if roomBlocked}
    <!-- 同室收音（ADR-0023）：只读事实 + 一键切回系统声音。 -->
    <p class="room-note" data-testid="panel-speak-room-blocked">
      <span>{t('listen.source.speak_blocked')}</span>
      {#if onSwitchToSystem}
        <button type="button" class="link panel-link" data-testid="panel-speak-switch-system" onclick={onSwitchToSystem}>
          {t('listen.source.speak_blocked_outlet')}
        </button>
      {:else}
        <span class="room-outlet">{t('listen.source.speak_blocked_outlet')}</span>
      {/if}
    </p>
  {/if}

  {#if micDenied}
    <!-- 票 132 PERM-3：麦克风被拒时说组置灰；就地提供去授权入口。 -->
    <p class="room-note" data-testid="panel-speak-mic-denied">
      <span>{t('panel.speak.mic_denied')}</span>
      {#if onGrantMic}
        <button type="button" class="link panel-link" data-testid="panel-speak-grant-mic" onclick={onGrantMic}>
          {t('quick.guide.perm.go')}
        </button>
      {/if}
    </p>
  {/if}

  {#if onOpenPhrases}
    {#if phrases > 0}
      {#if onSpeakPhrase}
        <div class="phrase-chips">
          {#each quickPhrases as phrase (phrase.id)}
            <button
              type="button"
              class="phrase-chip"
              data-testid="panel-phrase"
              aria-label={tf('panel.phrase.speak', { name: phrase.label })}
              disabled={blocked}
              onclick={() => onSpeakPhrase(phrase.id)}>{phrase.label}</button
            >
          {/each}
        </div>
      {/if}
      <button type="button" class="link phrases panel-link" data-testid="panel-speak-phrases" onclick={onOpenPhrases}>
        {t('panel.phrases')}
      </button>
    {:else}
      <!-- 还没有常用语：一行 28px 说明 + 文字链，不铺卡片、不画插画。 -->
      <p class="phrases-empty" data-testid="panel-speak-phrases-empty">
        <span>{t('quick.speak.phrases_empty')}</span>
        <button type="button" class="link panel-link" data-testid="panel-speak-phrases-add" onclick={onOpenPhrases}>
          {t('quick.speak.phrases_add')}
        </button>
      </p>
    {/if}
  {/if}
</Group>

<style>
  .phrase-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .phrase-chip {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface);
    padding: 4px 10px;
    color: var(--ink);
    font-size: var(--fs-small);
  }
  .phrase-chip:disabled {
    opacity: 0.5;
  }
  .phrase-chip:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .room-note {
    margin: 0;
    color: var(--ink-2);
    font-size: var(--fs-small);
  }
  .room-outlet {
    margin-left: 8px;
    color: var(--ink-2);
  }
  .controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .controls > :global(.link-scheme) {
    margin-top: 0;
  }
  .mode-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    min-height: 28px;
  }
  .label {
    flex: 0 1 auto;
    min-width: 0;
    font-size: var(--fs-body);
    color: var(--ink-2);
  }
  .mode-row > :global(.ptt-seg) {
    flex: 0 0 auto;
    max-width: 100%;
  }
  .mode-row > :global(.ptt-seg .ptt-seg-item) {
    min-height: 28px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    min-height: 20px;
  }
  .tail {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .key {
    padding: 1px 5px;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    color: var(--ink-2);
    font-family: ui-monospace, 'SF Mono', Menlo, monospace;
    font-size: var(--fs-small);
  }
  .hint {
    margin: 0;
    color: var(--ink-2);
    font-size: var(--fs-small);
  }
  /* 常用语空态：一行 28px，说明用 ink-2，动作用 accent 文字链；不做卡片。 */
  .phrases-empty {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-height: 28px;
    margin: 0;
    color: var(--ink-2);
    font-size: var(--fs-small);
  }
  /* 命中区与皮肤在 styles/panel.css 的 .panel-link（票 18）；这里只留本组布局差异。 */
  .link {
    align-self: flex-start;
  }
</style>
