<script lang="ts">
  import { t, tf } from '$lib/i18n';
  import type { PillLive } from '$lib/pill/live.svelte';
  import DisplayPopover from '../DisplayPopover.svelte';
  import OverlayChrome from '../OverlayChrome.svelte';
  import SubtitleTopBar from '../SubtitleTopBar.svelte';
  import type { SubtitleShow } from '../config';
  import type { OverlayQuick } from '../quick';
  import type { TopSlot, TopStatusTone } from '../topbar';

  let {
    chrome = $bindable<OverlayChrome | undefined>(undefined),
    pillState,
    announce,
    collapsed,
    barMode = false,
    latestText,
    latestIsDraft = false,
    hotkeys,
    listenActive,
    schemeLabel,
    phaseLine,
    phaseWord,
    translateOn,
    voiceOn,
    minutesOn,
    aiConfigured = true,
    recordOn,
    narrow,
    switchesIdle,
    statusTone,
    sceneName,
    sceneFlash,
    displayOpen,
    unreadCount = 0,
    show,
    fontSize,
    opacity,
    voiceVolume = 1,
    quick,
    minutesBadge,
    slots,
    failedCount,
    sharing = false,
    speakMode = 'off',
    onExpand,
    onToggleListen,
    onCopyCollapsed,
    onPopoverChange,
    onTranslate,
    onVoice,
    onMinutes,
    onRecord,
    onCollapse,
    onTurnOffAll,
    onFailed,
    onDisplay,
    onIconMinutes,
    onFocusIn,
    onPickShow,
    onCollapseDisplay,
    onResetPos,
    onResetSize,
    onOpenMore,
  }: {
    chrome?: OverlayChrome | undefined;
    pillState: PillLive['state'];
    announce: string;
    collapsed: boolean;
    barMode?: boolean;
    latestText: string;
    latestIsDraft?: boolean;
    hotkeys: Record<string, string>;
    listenActive: boolean;
    schemeLabel: string;
    phaseLine: string | null;
    phaseWord: string;
    translateOn: boolean;
    voiceOn: boolean;
    minutesOn: boolean;
    aiConfigured?: boolean;
    recordOn: boolean;
    sharing?: boolean;
    speakMode?: 'off' | 'hold' | 'auto';
    narrow: boolean;
    switchesIdle: boolean;
    statusTone: TopStatusTone;
    sceneName: string | null;
    sceneFlash: boolean;
    displayOpen: boolean;
    unreadCount?: number;
    show: SubtitleShow;
    fontSize: number;
    opacity: number;
    voiceVolume?: number;
    quick?: OverlayQuick;
    minutesBadge: number | null;
    slots: TopSlot[];
    failedCount: number;
    onExpand: () => void;
    onToggleListen?: () => void;
    onCopyCollapsed?: () => void;
    onPopoverChange: (open: boolean) => void;
    onTranslate: (on: boolean) => void;
    onVoice: (on: boolean) => void;
    onMinutes: (on: boolean) => void;
    onRecord: () => void;
    onCollapse: () => void;
    onTurnOffAll: () => void;
    onFailed: () => void;
    onDisplay: () => void;
    onIconMinutes: () => void;
    onFocusIn: () => void;
    onPickShow: (m: SubtitleShow) => void;
    onCollapseDisplay: () => void;
    onResetPos: () => void;
    onResetSize: () => void;
    onOpenMore: () => void;
  } = $props();
</script>

<div class="topbar-anchor">
  <OverlayChrome
    bind:this={chrome}
    state={pillState}
    {announce}
    {collapsed}
    {barMode}
    {latestText}
    {latestIsDraft}
    {listenActive}
    {recordOn}
    {sharing}
    {speakMode}
    speakHotkey={hotkeys.hold ?? ''}
    showResizeGrip={!!quick}
    onexpand={onExpand}
    ontogglelisten={onToggleListen}
    oncopy={onCopyCollapsed}
    onopensettings={onOpenMore}
    onpopoverchange={onPopoverChange}
  >
    <SubtitleTopBar
      title={t('overlay.region')}
      {schemeLabel}
      {phaseLine}
      {phaseWord}
      {translateOn}
      {voiceOn}
      {minutesOn}
      {aiConfigured}
      {recordOn}
      {sharing}
      {narrow}
      {switchesIdle}
      {listenActive}
      {statusTone}
      {sceneName}
      {sceneFlash}
      {displayOpen}
      displayDisabled={false}
      {minutesBadge}
      {slots}
      {onTranslate}
      {onVoice}
      {onMinutes}
      {onRecord}
      {onCollapse}
      {onTurnOffAll}
      {failedCount}
      {onFailed}
      {onDisplay}
      {onIconMinutes}
      {onFocusIn}
      onPopoverChange={onPopoverChange}
    />
  </OverlayChrome>
  {#if displayOpen && !collapsed && !barMode}
    <div
      class="hud-pop display-popover-anchor"
      data-testid="display-popover-anchor"
      data-anchored
      role="region"
      aria-label={t('hud.display')}
    >
      {#if unreadCount > 0}
        <span class="display-unread" data-testid="bottom-unread">{tf('overlay.unspoken.count', { n: String(unreadCount) })}</span>
      {/if}
      <DisplayPopover
        {show}
        {fontSize}
        {opacity}
        {voiceVolume}
        writable={!!quick}
        saveFailed={quick?.settings.saveFailed ?? false}
        onshow={onPickShow}
        onfont={(px) => void quick?.settings.setFontSize(px)}
        onopacity={(pct) => void quick?.settings.setOpacity(pct / 100)}
        onvolume={(pct) => void quick?.settings.setVoiceVolume(pct / 100)}
        oncollapse={onCollapseDisplay}
        onresetpos={onResetPos}
        onresetsize={onResetSize}
        onmore={onOpenMore}
        onretry={() => void quick?.settings.retryFailed()}
      />
    </div>
  {/if}
</div>

<style>
  .topbar-anchor {
    position: relative;
    flex: none;
  }
  .display-popover-anchor {
    position: absolute;
    right: 0;
    top: 100%;
    z-index: 30;
    margin-top: 4px;
    max-height: calc(100vh - 48px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border-radius: var(--hud-r-lg);
    background: var(--hud-pop-bg);
    box-shadow: var(--shadow-hud);
  }
  .display-unread {
    font-size: var(--hud-fs);
    color: var(--hud-ink-2);
  }
</style>
