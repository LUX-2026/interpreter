<script lang="ts">
  import { tick } from 'svelte';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { t, tf, type MessageKey } from '$lib/i18n';
  import SelectField from '$lib/components/SelectField.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import Button from '$lib/components/Button.svelte';
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import { LANG_OPTIONS, langEnabled } from '../languages';
  import { getPath, getString } from '../logic';
  import { realAiServices } from '../ai/services';
  import type { AiServices } from '../ai/types';
  import type { ConfigView, LangOption, PatchFn } from '../types';
  import type { CloudStatusDto } from '$lib/bindings';
  import { backends } from './translateRouteMatch';
  import { realTranslateRouteServices, type TranslateRouteServices } from './translateRoute';
  import SettingRow from '../SettingRow.svelte';
  import SettingsGroupSection from './SettingsGroupSection.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import { useSaveStates } from '../saveState.svelte';
  import { sessionLock } from '../lock';
  import { providerLabel, type Direction } from '$lib/link/scheme';
  import { providerForDisplay } from '../ai/logic';
  import { peerDisplay, peerLangCode, peerLangPatch, swapLangPatch } from '$lib/lang/swap';
  import { cloudStatusKnown } from '$lib/link/readiness';
  import {
    cloudConfigured,
    cloudDraft,
    localDraft,
    localMethodState,
    localSavePatch,
    methodOf,
    selectMethodPatch,
    textConfigured,
    textDraft,
    textSavePatch,
    cloudSavePatch,
    type CloudConfigDraft,
    type LocalConfigDraft,
    type TextConfigDraft,
    type TranslateMethod,
  } from './translateSettings';
  import type { SystemMtStatusDto } from '../ai/types';
  import LocalConfigDialog from '../dialogs/LocalConfigDialog.svelte';
  import CloudTextConfigDialog from '../dialogs/CloudTextConfigDialog.svelte';
  import CloudS2SDialog from '../dialogs/CloudS2SDialog.svelte';
  import SessionMemorySection from '../tabs/adv/SessionMemorySection.svelte';

  // 组一「语言与翻译」（主窗口 §4.3，票 09 改版）：
  // - 语言对（我说 / 对方说 / 对调）不变；
  // - 翻译方式只剩两行三选一切换 + 三个全局配置按钮；听和说各自选，切换只写本方向的 scheme；
  // - 三种方式各一份全局配置，弹框内只改草稿，保存才一次写入；取消 / Esc / 点遮罩不写任何键。
  let {
    view,
    ready,
    patch,
    languages = [],
    services = realAiServices,
    routeServices = realTranslateRouteServices,
    sessionRunning = false,
    cloudStatus = null,
    onRecheckCloud,
    section = null,
    onNavigate = undefined,
  }: {
    view: ConfigView | null;
    ready: boolean;
    patch: PatchFn;
    languages?: LangOption[];
    services?: AiServices;
    routeServices?: TranslateRouteServices;
    sessionRunning?: boolean;
    cloudStatus?: CloudStatusDto | null;
    /** 云端配置保存后重查 `cloud_status`，让状态点与切换可用性即时刷新。 */
    onRecheckCloud?: () => void | Promise<void>;
    /** 默认页锚点（票 19 PACK 深链）：`lang-pack` = 打开纯本地弹框并定位语言包行。 */
    section?: string | null;
    onNavigate?: (route: string) => void;
  } = $props();

  const disabled = $derived(!ready);
  const saves = useSaveStates();
  // 票 10 起 `link.*` 已热切：会话进行中方式行照常可切，只多一行「切换在下一句生效」说明。
  const interactive = $derived(ready);
  const list = $derived(languages.length > 0 ? languages : LANG_OPTIONS);

  const METHOD_LABEL: Record<TranslateMethod, MessageKey> = {
    local: 'settings.v3.method.local',
    text: 'settings.v3.method.text',
    cloud: 'settings.v3.method.s2s',
  };
  const CONFIG_LABEL: Record<TranslateMethod, MessageKey> = {
    local: 'settings.v3.config.local',
    text: 'settings.v3.config.text',
    cloud: 'settings.v3.config.cloud',
  };
  const CONFIG_ORDER: readonly TranslateMethod[] = ['local', 'text', 'cloud'];

  // 票 13：cloud_status 没读到 / 读失败 = unknown，不等于「未配置」，更不等于可用。
  const cloudUnknown = $derived(!cloudStatusKnown(cloudStatus));
  // P2-5：纯本地主后端为空 = 运行时会落到系统翻译，按语言包状态判可用性；没读到 = unknown（不冒充未配置）。
  let sysmt = $state<SystemMtStatusDto | null>(null);
  let sysmtSeq = 0;
  async function loadSysmt(): Promise<void> {
    if (getString(view, 'llm.local.primary') !== '') return;
    const my = ++sysmtSeq;
    try {
      const st = await services.systemMtStatus();
      if (my === sysmtSeq) sysmt = st;
    } catch {
      if (my === sysmtSeq) sysmt = null;
    }
  }
  const localState = $derived(localMethodState(view, sysmt === null ? null : sysmt.state === 'installed'));
  const configured = $derived({
    // unknown 不当作未配置：不误禁用默认可用路径（读不到 ≠ 不能用）。
    local: localState !== 'unconfigured',
    text: textConfigured(view),
    cloud: cloudConfigured(view, cloudStatus),
  });
  /** 云端方式的状态点三态：unknown 与「未配置」在文案与视觉上必须可区分。 */
  const cloudDot = $derived(cloudUnknown ? 'unknown' : configured.cloud ? 'configured' : 'unconfigured');
  const dotState = (m: TranslateMethod): string =>
    m === 'local' ? localState : m === 'cloud' ? cloudDot : configured.text ? 'configured' : 'unconfigured';
  /** P2-18：形状也承载状态——实心 = 已配置，空心 = 未配置，斜线 = 无法确认（不只靠颜色）。 */
  const dotShape = (state: string): string => (state === 'configured' ? 'filled' : state === 'unknown' ? 'slash' : 'hollow');
  const dotLabel = (m: TranslateMethod): MessageKey =>
    dotState(m) === 'unknown'
      ? 'settings.v3.config.unknown'
      : dotState(m) === 'configured'
        ? 'settings.v3.config.configured'
        : 'settings.v3.config.unconfigured';
  const methodOptions = $derived(
    CONFIG_ORDER.map((m) => ({
      value: m,
      label: t(METHOD_LABEL[m]),
      disabled: !interactive || !configured[m],
    })),
  );
  const listenMethod = $derived(methodOf(view, 'listen'));
  const speakMethod = $derived(methodOf(view, 'speak'));
  const textOverview = $derived(textDraft(view));
  const listenDirKey = $derived(
    listenMethod === 'cloud'
      ? 'settings.v3.dir.listen.s2s'
      : listenMethod === 'text'
        ? 'settings.v3.dir.listen.text'
        : 'settings.v3.dir.listen.local',
  );
  const speakDirKey = $derived(
    speakMethod === 'cloud'
      ? 'settings.v3.dir.speak.s2s'
      : speakMethod === 'text'
        ? textOverview.speakCloudAsr && textOverview.asrMode !== 'off'
          ? 'settings.v3.dir.speak.text_cloud_asr'
          : 'settings.v3.dir.speak.text_local_asr'
        : 'settings.v3.dir.speak.local',
  );
  const anyLocal = $derived(listenMethod === 'local' || speakMethod === 'local');
  const textPrimaryId = $derived(getString(view, 'llm.tasks.translate.primary'));
  const textPrimaryLocal = $derived(backends(view).some((b) => b.id === textPrimaryId && b.local));
  const showNeverCloudFallback = $derived(
    anyLocal || textPrimaryLocal || getPath(view, 'llm.never_cloud_fallback') === true,
  );
  const methodActive = (m: TranslateMethod): boolean => listenMethod === m || speakMethod === m;
  const lock = $derived(sessionLock(sessionRunning));
  /** 弹框保存写到的键都属于会话中不重建的链路类（llm.*）；link.* 云端配置照常可存。 */
  const localLocked = $derived(lock.locked('llm.local.primary'));
  const textLocked = $derived(lock.locked('llm.tasks.translate.primary'));

  let hint = $state<string | null>(null);
  let applyHint = $state<TranslateMethod | null>(null);
  let applyingBoth = $state(false);

  // 系统翻译语言包状态只在「纯本地主后端为空」时需要（决定状态点是与否）；回窗后重读，不沿用旧值。
  $effect(() => {
    const primary = getString(view, 'llm.local.primary');
    void pair;
    if (primary !== '') {
      sysmt = null;
      return;
    }
    void loadSysmt();
    const onFocus = () => void loadSysmt();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  // 票 19 PACK：`settings?section=lang-pack` = 打开纯本地配置并定位语言包行；
  // 同一次进入只处理一次，用户手动关掉后不再强弹。
  let packSeen = '';
  $effect(() => {
    const id = section;
    if (id !== 'lang-pack' || !ready) return;
    if (packSeen === id) return;
    packSeen = id;
    localError = null;
    localOpen = true;
    void (async () => {
      await tick();
      await tick();
      const el = document.getElementById('set-lang-sysmt-anchor');
      if (!el) return;
      el.scrollIntoView?.({ block: 'center' });
      el.classList.add('settings-section-hl');
      setTimeout(() => el.classList.remove('settings-section-hl'), 1200);
    })();
  });

  // `settings?section=link-text`：直接打开云端模型配置弹框。
  let textSeen = '';
  $effect(() => {
    const id = section;
    if (id !== 'link-text') {
      textSeen = '';
      return;
    }
    if (!ready) return;
    if (textSeen === id) return;
    textSeen = id;
    textError = null;
    textOpen = true;
  });

  // `settings?section=link-cloud`：直接打开云端音到音配置弹框（关闭或离开 section 后重置，支持二次跳转打开）。
  let cloudSeen = '';
  $effect(() => {
    const id = section;
    if (id !== 'link-cloud') {
      cloudSeen = '';
      return;
    }
    if (!ready) return;
    if (cloudSeen === id) return;
    cloudSeen = id;
    cloudError = null;
    cloudOpen = true;
  });

  let hintMethod = $state<TranslateMethod | null>(null);
  function configSummary(m: TranslateMethod): string | null {
    if (!view) return null;
    if (m === 'local') {
      const id = getString(view, 'llm.local.primary');
      return id ? providerForDisplay(view, id).display : null;
    }
    if (m === 'text') {
      if (!configured.text) return null;
      const id = getString(view, 'llm.tasks.translate.primary');
      return id ? providerForDisplay(view, id).display : null;
    }
    if (!configured.cloud) return null;
    const prov = getString(view, 'link.cloud.provider') === 'doubao' ? 'doubao' : 'gemini';
    return providerLabel(prov);
  }
  function noteDisabled(method: TranslateMethod): void {
    if (!ready) {
      hint = t('common.not_ready');
      hintMethod = null;
      return;
    }
    if (method === 'cloud' && cloudUnknown) {
      hint = t('scheme.cloud.unknown');
      hintMethod = null;
      return;
    }
    hint = tf('settings.v3.methods.need_config', { name: t(CONFIG_LABEL[method]) });
    hintMethod = method;
  }

  async function chooseMethod(direction: Direction, next: TranslateMethod): Promise<void> {
    const current = direction === 'listen' ? listenMethod : speakMethod;
    if (next === current) return;
    if (!interactive) {
      noteDisabled(next);
      return;
    }
    if (!configured[next]) {
      noteDisabled(next);
      return;
    }
    hint = null;
    applyHint = null;
    const p = selectMethodPatch(direction, next);
    const rowId = direction === 'listen' ? 'set-lang-method-listen' : 'set-lang-method-speak';
    await patch(p.path, p.value, rowId);
  }

  // ---- 语言对 ----
  const mine = $derived(getString(view, 'lang.mine', 'zh'));
  const peerBase = $derived(getString(view, 'lang.peer', 'en'));
  // 自动识别只认 per_sentence；旧配置里的 peer='auto' 也按自动识别显示，下一次写入归回真实语言码。
  const peerAuto = $derived(getPath(view, 'lang.per_sentence') === true || peerBase === 'auto');
  const peerValue = $derived(peerDisplay(peerAuto, peerBase));
  const pair = $derived(`${mine}>${peerLangCode(peerBase)}`);

  function options(): { value: string; label: string; disabled?: boolean }[] {
    return list.map((l) => ({
      value: l.code,
      label: langEnabled(l) ? l.name : tf('settings.lang.unverified', { lang: l.name }),
      disabled: !langEnabled(l),
    }));
  }
  const peerOptions = $derived([{ value: 'auto', label: t('settings.v3.value.auto') }, ...options()]);

  async function changePeer(e: Event) {
    const value = e.currentTarget instanceof HTMLSelectElement ? e.currentTarget.value : '';
    await patch('lang', peerLangPatch(value, peerBase).lang, 'set-lang-peer');
  }

  async function swap() {
    await patch('lang', swapLangPatch(mine, peerBase).lang, 'set-lang-swap');
  }

  // ---- 三个配置弹框（全局一套，听说共用） ----
  let localOpen = $state(false);
  let textOpen = $state(false);
  let cloudOpen = $state(false);
  let localSaving = $state(false);
  let textSaving = $state(false);
  let cloudSaving = $state(false);
  let localError = $state<string | null>(null);
  let textError = $state<string | null>(null);
  let cloudError = $state<string | null>(null);

  const emptyLocalInit = localDraft(null);
  const emptyTextInit = textDraft(null);
  const emptyCloudInit = cloudDraft(null);
  const localInit = $derived(localOpen ? localDraft(view) : emptyLocalInit);
  const textInit = $derived(textOpen ? textDraft(view) : emptyTextInit);
  const cloudInit = $derived(cloudOpen ? cloudDraft(view) : emptyCloudInit);

  function openConfig(which: TranslateMethod): void {
    if (disabled) return;
    hint = null;
    if (which === 'local') {
      localError = null;
      localOpen = true;
    } else if (which === 'text') {
      textError = null;
      textOpen = true;
    } else {
      cloudError = null;
      cloudOpen = true;
    }
  }

  function failReason(rowId: string): string {
    return saves?.map[rowId]?.reason ?? t('common.not_ready');
  }

  async function saveLocal(draft: LocalConfigDraft, close = true): Promise<boolean> {
    if (localSaving) return false;
    localSaving = true;
    localError = null;
    try {
      const p = localSavePatch(draft);
      const rowId = 'set-lang-config-local';
      const ok = await patch(p.path, p.value, rowId);
      if (ok === false) {
        localError = failReason(rowId);
        return false;
      }
      if (close) {
        localOpen = false;
        applyHint = listenMethod !== 'local' || speakMethod !== 'local' ? 'local' : null;
      }
      return true;
    } catch {
      localError = t('common.not_ready');
      return false;
    } finally {
      localSaving = false;
    }
  }

  async function saveText(draft: TextConfigDraft, close = true): Promise<boolean> {
    if (textSaving) return false;
    textSaving = true;
    textError = null;
    try {
      const p = textSavePatch(view, draft);
      const rowId = 'set-lang-config-text';
      const ok = await patch(p.path, p.value, rowId);
      if (ok === false) {
        textError = failReason(rowId);
        return false;
      }
      const prevCloudAsr = getPath(view, 'speak.cloud_asr') !== false;
      if (draft.speakCloudAsr !== prevCloudAsr) {
        const okAsr = await patch('speak.cloud_asr', draft.speakCloudAsr, rowId);
        if (okAsr === false) {
          textError = failReason(rowId);
          return false;
        }
      }
      if (close) {
        textOpen = false;
        applyHint = listenMethod !== 'text' || speakMethod !== 'text' ? 'text' : null;
      }
      return true;
    } catch {
      textError = t('common.not_ready');
      return false;
    } finally {
      textSaving = false;
    }
  }

  async function saveCloud(
    draft: CloudConfigDraft,
    extra?: { fallbackLocal: boolean; keepaliveMs: number | null },
  ): Promise<void> {
    if (cloudSaving) return;
    cloudSaving = true;
    cloudError = null;
    try {
      const p = cloudSavePatch(draft);
      if (extra) {
        const cloud = p.value.cloud as Record<string, unknown>;
        cloud.fallback_local = extra.fallbackLocal;
        if (draft.provider === 'gemini') {
          cloud.keepalive_ms = extra.keepaliveMs;
        }
      }
      const rowId = 'set-lang-config-cloud';
      const ok = await patch(p.path, p.value, rowId);
      if (ok === false) {
        cloudError = failReason(rowId);
        return;
      }
      cloudOpen = false;
      applyHint = listenMethod !== 'cloud' || speakMethod !== 'cloud' ? 'cloud' : null;
      void onRecheckCloud?.();
    } catch {
      cloudError = t('common.not_ready');
    } finally {
      cloudSaving = false;
    }
  }

  async function applyMethodToBoth(target: TranslateMethod): Promise<void> {
    if (applyingBoth) return;
    if (!interactive) {
      noteDisabled(target);
      return;
    }
    if (!configured[target]) {
      noteDisabled(target);
      return;
    }
    applyingBoth = true;
    try {
      const linkPatch: Record<string, { scheme: TranslateMethod }> = {};
      if (listenMethod !== target) linkPatch.listen = { scheme: target };
      if (speakMethod !== target) linkPatch.speak = { scheme: target };
      if (Object.keys(linkPatch).length > 0) {
        const ok = await patch('link', linkPatch, 'set-lang-apply-both');
        if (ok === false) {
          hint = failReason('set-lang-apply-both');
          return;
        }
      }
      applyHint = null;
    } finally {
      applyingBoth = false;
    }
  }
</script>

<SettingsGroupSection title={t('settings.v3.group.language')} testid="settings-group-language" id="sec-language">
  <SettingRow title={t('settings.v3.row.mine')} testid="set-lang-mine" path="lang.mine">
    <SelectField
      class="w-40"
      aria-label={t('settings.v3.row.mine')}
      data-testid="set-lang-mine-select"
      {disabled}
      value={mine}
      options={options()}
      onchange={(e) => void patch('lang.mine', e.currentTarget.value, 'set-lang-mine')}
    />
  </SettingRow>

  <SettingRow title={t('settings.v3.row.peer')} testid="set-lang-peer" path="lang.peer,lang.per_sentence">
    <SelectField
      class="w-40"
      aria-label={t('settings.v3.row.peer')}
      data-testid="set-lang-peer-select"
      {disabled}
      value={peerValue}
      options={peerOptions}
      onchange={(e) => void changePeer(e)}
    />
  </SettingRow>

  <SettingRow title={t('settings.v3.row.swap')} testid="set-lang-swap">
    <Button size="sm" variant="secondary" data-testid="set-lang-swap-btn" {disabled} onclick={swap}>{t('settings.v3.row.swap')}</Button>
  </SettingRow>

  <div class="border-t border-[var(--line)] pt-3" data-testid="set-lang-methods">
    <h3 class="m-0 text-title-sm font-medium">{t('settings.v3.methods.title')}</h3>
    <p class="m-0 mt-1 mb-2 text-small" style="color: var(--ink-2)" data-testid="set-lang-methods-note">
      {t('settings.v3.methods.note')}
    </p>
    {#if view !== null && cloudUnknown}
      <!-- 票 13：读不到 ≠ 未配置；云端方式先不可选，给同一句 unknown + 重试，恢复后回真实态。 -->
      <p class="m-0 mb-2 text-small" style="color: var(--ink-2)" role="status" data-testid="set-lang-cloud-unknown">
        <span>{t('scheme.cloud.unknown')}</span>
        {#if onRecheckCloud}
          <button type="button" class="cloud-retry" data-testid="set-lang-cloud-retry" onclick={() => void onRecheckCloud?.()}>
            {t('common.retry')}
          </button>
        {/if}
      </p>
    {/if}

    <!-- 票 10：link.* 热切，保存后立即按新 scheme 重建对应链路；会话中切换在下一句生效。 -->
    <SettingRow title={t('settings.v3.methods.listen')} testid="set-lang-method-listen" path="link.listen.scheme" applies="next">
      {#snippet descriptionSnippet()}
        <span class="text-small" style="color: var(--ink-2)" data-testid="set-lang-method-listen-mechanism">
          {t(listenDirKey)}
        </span>
        {#if view !== null && dotState(listenMethod) === 'unconfigured'}
          <!-- P2-16/17：文字用 ink-2，警告语义交给行首状态点；文案补对象，和上方 cloud unknown 行区分。 -->
          <span class="unconfigured-note" data-testid="set-lang-method-listen-warning">
            <span class="warn-dot" aria-hidden="true" data-testid="set-lang-method-listen-warning-dot"></span>
            {tf('settings.v3.methods.current_unconfigured_named', { name: t(METHOD_LABEL[listenMethod]) })}
          </span>
        {/if}
      {/snippet}
      <Segmented
        label={t('settings.v3.methods.listen')}
        options={methodOptions}
        value={listenMethod}
        controlled
        onchange={(v) => void chooseMethod('listen', v)}
        ondisabled={noteDisabled}
      />
    </SettingRow>

    <SettingRow title={t('settings.v3.methods.speak')} testid="set-lang-method-speak" path="link.speak.scheme" applies="next">
      {#snippet descriptionSnippet()}
        <span class="text-small" style="color: var(--ink-2)" data-testid="set-lang-method-speak-mechanism">
          {t(speakDirKey)}
        </span>
        {#if view !== null && dotState(speakMethod) === 'unconfigured'}
          <span class="unconfigured-note" data-testid="set-lang-method-speak-warning">
            <span class="warn-dot" aria-hidden="true" data-testid="set-lang-method-speak-warning-dot"></span>
            {tf('settings.v3.methods.current_unconfigured_named', { name: t(METHOD_LABEL[speakMethod]) })}
          </span>
        {/if}
      {/snippet}
      <Segmented
        label={t('settings.v3.methods.speak')}
        options={methodOptions}
        value={speakMethod}
        controlled
        onchange={(v) => void chooseMethod('speak', v)}
        ondisabled={noteDisabled}
      />
    </SettingRow>

    <div class="configs" data-testid="set-lang-configs">
      {#each CONFIG_ORDER as m (m)}
        <button
          type="button"
          class="config-btn"
          data-testid={`set-lang-config-${m}`}
          data-in-use={methodActive(m) ? 'true' : 'false'}
          aria-label={`${t(CONFIG_LABEL[m])} · ${t(dotLabel(m))}`}
          disabled={disabled}
          onclick={() => openConfig(m)}
        >
          <Settings2 size={15} aria-hidden="true" />
          <span class="config-name">{t(CONFIG_LABEL[m])}</span>
          {#if configSummary(m)}
            <span class="text-small" style="color: var(--ink-2)" data-testid={`set-lang-config-${m}-summary`}>· {configSummary(m)}</span>
          {/if}
          <span
            class="dot"
            class:on={dotState(m) === 'configured'}
            class:unknown={dotState(m) === 'unknown'}
            role="img"
            aria-label={t(dotLabel(m))}
            data-testid={`set-lang-config-${m}-dot`}
            data-configured={dotState(m) === 'configured' ? 'true' : dotState(m) === 'unknown' ? 'unknown' : 'false'}
            data-shape={dotShape(dotState(m))}
          ></span>
        </button>
      {/each}
    </div>

    {#if hint}
      <div class="mt-2 flex flex-wrap items-center gap-2 text-small" style="color: var(--ink-2)" role="status" data-testid="set-lang-method-hint">
        <span>{hint}</span>
        {#if hintMethod}
          <button type="button" class="cloud-retry" data-testid="set-lang-method-hint-open" onclick={() => hintMethod && openConfig(hintMethod)}>
            {t('settings.v3.methods.open_config_now')}
          </button>
        {/if}
      </div>
    {/if}
    {#if applyHint && (listenMethod !== applyHint || speakMethod !== applyHint)}
      <div
        class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--line-strong)] bg-[var(--surface-2)] px-3 py-2 text-small"
        role="status"
        data-testid="set-lang-apply-hint"
      >
        <span style="color: var(--ink)">
          {tf('settings.v3.methods.apply_hint', { name: t(CONFIG_LABEL[applyHint]) })}
        </span>
        <div class="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            data-testid="set-lang-apply-both"
            loading={applyingBoth}
            disabled={applyingBoth || disabled}
            onclick={() => applyHint && void applyMethodToBoth(applyHint)}
          >
            {t('settings.v3.methods.apply_both')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            data-testid="set-lang-apply-dismiss"
            disabled={applyingBoth}
            onclick={() => (applyHint = null)}
          >
            {t('settings.v3.methods.apply_dismiss')}
          </Button>
        </div>
      </div>
    {/if}
  </div>

  <details class="adv-fold border-t border-[var(--line)]" data-testid="set-lang-advanced">
    <summary class="adv-summary flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 py-2 text-title-sm font-medium text-[var(--ink-2)]">
      <span>{t('settings.cloud.advanced')}</span>
      <span class="adv-chev inline-flex text-[var(--ink-2)]" aria-hidden="true"><ChevronRight size={15} /></span>
    </summary>
    <div class="flex flex-col gap-3 pb-2">
      <SettingRow title={t('settings.tr.lang.uncertain.row')} help={t('settings.tr.lang.uncertain.desc')} testid="set-adv-subtitle-uncertain" path="lang.uncertain">
        <SelectField
          class="w-56"
          aria-labelledby="lbl-set-adv-subtitle-uncertain"
          {disabled}
          value={(getPath(view, 'lang.uncertain') as string) ?? 'ask'}
          options={[
            { value: 'ask', label: t('settings.tr.lang.uncertain.ask') },
            { value: 'keep_source', label: t('settings.tr.lang.uncertain.keep') },
            { value: 'drop', label: t('settings.tr.lang.uncertain.drop') },
          ]}
          onchange={(e) => void patch('lang.uncertain', e.currentTarget.value, 'set-adv-subtitle-uncertain')}
          data-testid="set-adv-subtitle-uncertain-select"
        />
      </SettingRow>

      {#if showNeverCloudFallback}
        <SettingRow title={t('settings.tr.never_cloud.row')} description={t('settings.tr.never_cloud.desc')} help={t('settings.tr.never_cloud.help')} testid="set-adv-local-never-cloud" path="llm.never_cloud_fallback">
          <Switch
            label={t('settings.tr.never_cloud.row')}
            checked={getPath(view, 'llm.never_cloud_fallback') === true}
            controlled
            {disabled}
            data-testid="set-adv-local-never-cloud-switch"
            onchange={(v) => void patch('llm.never_cloud_fallback', v, 'set-adv-local-never-cloud')}
          />
        </SettingRow>
      {/if}

      <SessionMemorySection {view} {ready} {patch} {languages} />
    </div>
  </details>
</SettingsGroupSection>

<LocalConfigDialog
  bind:open={localOpen}
  initial={localInit}
  view={view}
  {services}
  langPair={pair}
  saving={localSaving}
  saveError={localError}
  locked={localLocked}
  onOpenModels={onNavigate ? () => { localOpen = false; localError = null; onNavigate('settings?modal=models'); } : undefined}
  onsave={(d) => void saveLocal(d, true)}
  onautosave={(d) => saveLocal(d, false)}
  onclose={() => (localError = null)}
/>
<CloudTextConfigDialog
  bind:open={textOpen}
  initial={textInit}
  view={view}
  {services}
  {routeServices}
  saving={textSaving}
  saveError={textError}
  locked={textLocked}
  onsave={(d) => void saveText(d, true)}
  onautosave={(d) => saveText(d, false)}
  onclose={() => {
    textError = null;
    textSeen = '';
  }}
/>
<CloudS2SDialog
  bind:open={cloudOpen}
  initial={cloudInit}
  view={view}
  status={cloudStatus}
  saving={cloudSaving}
  saveError={cloudError}
  locked={false}
  onRecheck={onRecheckCloud}
  onsave={saveCloud}
  onclose={() => {
    cloudError = null;
    cloudSeen = '';
  }}
/>

<style>
  .configs {
    display: grid;
    gap: 8px;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding-top: 4px;
  }
  @media (max-width: 560px) {
    .configs {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .config-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 34px;
    padding: 0 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--ink);
    font: inherit;
    font-size: var(--fs-small, 12px);
    text-align: left;
    cursor: pointer;
  }
  .config-btn:hover:not(:disabled) {
    background: var(--surface);
    border-color: var(--accent);
  }
  .config-btn:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .config-btn:disabled {
    color: var(--ink-3);
    cursor: not-allowed;
  }
  .config-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cloud-retry {
    /* P2-19：行内文字按钮的命中区不小于 28×28，不靠视觉放大。 */
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    margin-left: 6px;
    padding: 0 6px;
    border: 0;
    border-radius: var(--radius-sm, 4px);
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: var(--fs-small, 12px);
    cursor: pointer;
  }
  .cloud-retry:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  /* 行内「当前方式还没配置」：文字用正文色，警告语义由行首小点承担（P2-16/17）。 */
  .unconfigured-note {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--ink-2);
  }
  .warn-dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 2px;
    background: var(--state-warn);
  }
  /* 状态点只表示「已配置 / 未配置 / 暂时无法确认」，不承担按钮可用性（无论状态都可点进去改）。
     P2-18：6px 方形（圆角 2px），实心 / 空心 / 斜线三种形状各自可辨，不只靠颜色。 */
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    margin-left: auto;
    border-radius: 2px;
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--ink-3);
  }
  .dot.on {
    background: var(--ok);
    box-shadow: none;
  }
  /* 票 13 / P2-18：unknown = 空心 + 斜线，和空心「未配置」、实心「已配置」都能区分。 */
  .dot.unknown {
    background: linear-gradient(
      135deg,
      transparent 42%,
      var(--ink-3) 42%,
      var(--ink-3) 58%,
      transparent 58%
    );
    box-shadow: inset 0 0 0 1px var(--ink-3);
  }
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
