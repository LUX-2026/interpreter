<script lang="ts">
  import { t, tf } from '$lib/i18n';
  import type { CloudStatusDto } from '$lib/bindings';
  import Segmented from '$lib/components/Segmented.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import { cloudStatusKnown } from './readiness';
  import {
    MODE_OPTIONS,
    asProvider,
    asScheme,
    canConfigure,
    isCloudTextConfigured,
    modeLabel,
    modeNote,
    linkCloudModel,
    providerLabel,
    providerStatus,
    unavailableReason,
    type Direction,
    type MethodScheme,
    type Provider,
    type Scheme,
  } from './scheme';

  // 双同传方案选择（ADR-0020 / 票 05）：一个方向的方案 + 服务商 + 模式 + 未配置原因 + 成本一行。
  // 批 D：两个方向都是本地时，服务商 / 模式 / 原因整段不渲染；云端口永不置灰，点它就地展开原因。
  // 首次选云端 / 云端在跑时换到未告知的服务商 → 就地一次性告知卡；确认前不调用写入。
  let {
    direction,
    scheme,
    provider,
    mode,
    anyCloudActive,
    status,
    config = null,
    onScheme,
    onProvider,
    onMode,
    onConfigure,
    onRetryStatus = undefined,
    compact = false,
    sessionRunning = false,
    reserveLockLine = false,
  }: {
    direction: Direction;
    /** 三值（local / text / cloud）：text 是设置页票 09 的新值，面板 compact 仍按「音频不上云」显示本地。 */
    scheme: MethodScheme;
    provider: Provider;
    mode: string;
    consented?: Record<Provider, boolean>;
    /** 任一方向当前是云端。 */
    anyCloudActive: boolean;
    status: CloudStatusDto | null;
    /** 票 76：只读 `link.cloud.*` 的模型名，给服务商选项内联「现在用：{模型}」。 */
    config?: Record<string, unknown> | null;
    /** 三选一只写本方向 scheme（local / text / cloud），改内容去对应配置弹框。 */
    onScheme: (next: MethodScheme) => void;
    onProvider: (next: Provider) => void;
    onMode: (next: string) => void;
    onConfirm?: (provider: Provider, scheme: Scheme | null) => void;
    onConfigure: (method?: MethodScheme) => void;
    /** 票 13：`cloud_status` 还没读到 / 读失败 / 超时——统一 unknown，就地重试。 */
    onRetryStatus?: () => void;
    compact?: boolean;
    /** 会话进行中（票 22 / M9）：方案 / 服务商 / 模式与设置页同锁。 */
    sessionRunning?: boolean;
    /** 固定占位「会话进行中」那一行（票 05）：首页按住说话时按下试说卡不能让下方按钮因状态行插入而位移。 */
    reserveLockLine?: boolean;
  } = $props();

  let showUnavailable = $state(false);
  let showTextUnavailable = $state(false);
  let shownScheme = $derived(asScheme(scheme));
  const current = $derived(providerStatus(status, provider));
  // 票 13：status=null = 还没读到 / 读失败 / 超时，是 unknown，不是「可用」也不是「未配置」。
  const cloudUnknown = $derived(!cloudStatusKnown(status));
  const reason = $derived(unavailableReason(current?.reason));
  const cloudAvailable = $derived(current?.available === true);
  const showConfigure = $derived(reason !== null && canConfigure(current?.reason));
  const showUnconfigured = $derived(reason !== null && current?.reason !== 'not_wired');
  /** 本地用户的首页 / 面板不出现云端噪音；任一方向云端或点过云端口才渲染。 */
  const showCloud = $derived(anyCloudActive || showUnavailable);
  const providerOptions = $derived(
    (['gemini', 'doubao'] as const).map((p) => {
      const st = providerStatus(status, p);
      // 票 76：每个服务商选项内联一句真实状态，不只在不可用时才写原因。
      let inline: string | null = null;
      if (st?.available === false) {
        // 票 76 三态里的「还没填 Key / 没用通」；缺 Key 的原因归为一类，其余不可用统一「没用通」。
        const missingKey =
          st.reason === 'adc_missing' ||
          st.reason === 'api_key_missing' ||
          st.reason === 'key_missing' ||
          st.reason === 'credential_incomplete';
        inline = missingKey ? t('translate.inline.missing_key') : t('translate.inline.unusable');
      } else if (p === provider && shownScheme === 'cloud') {
        const model = linkCloudModel(config, p);
        inline = model
          ? tf('translate.inline.in_use', { model })
          : tf('translate.inline.in_use_provider', { provider: providerLabel(p) });
      }
      return {
        value: p,
        label: inline ? `${providerLabel(p)} · ${inline}` : providerLabel(p),
        // 票 10 热切：服务商在会话中照常可切（下一句生效）；只保留「云腿在跑且该服务商不可用」。
        disabled: anyCloudActive && st?.available === false,
      };
    }),
  );
  const modeOptions = $derived(
    MODE_OPTIONS[provider].map((m) => ({ value: m, label: modeLabel(provider, m) })),
  );
  const note = $derived(modeNote(provider, mode));

  $effect(() => {
    if (showTextUnavailable && isCloudTextConfigured(config)) {
      showTextUnavailable = false;
    }
  });
  $effect(() => {
    if (showUnavailable && cloudAvailable) {
      showUnavailable = false;
    }
  });

  // 票 10：link.* 热切换——会话中也可就地切，后端按句边界收尾（在途句明确取消/定稿），说明行写「下一句生效」。
  function chooseScheme(next: MethodScheme): void {
    if (next === 'local') {
      // 纯本地永远不拦截：清掉未配置提示并切回 local。
      showUnavailable = false;
      showTextUnavailable = false;
      onScheme('local');
      return;
    }
    if (next === 'text') {
      showUnavailable = false;
      if (!isCloudTextConfigured(config)) {
        showTextUnavailable = true;
        return;
      }
      showTextUnavailable = false;
      onScheme('text');
      return;
    }
    showTextUnavailable = false;
    if (!cloudAvailable) {
      // 云端口永不置灰：点它不写配置，只展开原因 +「去配置」。
      showUnavailable = true;
      return;
    }
    showUnavailable = false;
    onScheme('cloud');
  }

  function chooseProvider(next: Provider): void {
    if (next === provider) return;
    onProvider(next);
  }
</script>

<div class="link-scheme" class:compact data-testid={`scheme-${direction}`}>
  <div class="row">
    <span class="label">{t('scheme.label')}</span>
    <Segmented
      label={t('scheme.label')}
      value={scheme}
      controlled
      options={[
        { value: 'local', label: t('scheme.method.local') },
        { value: 'text', label: t('scheme.method.text') },
        { value: 'cloud', label: t('scheme.method.s2s') },
      ]}
      data-testid={`scheme-${direction}-scheme`}
      onchange={(v) => chooseScheme(v as MethodScheme)}
    />
  </div>

  {#if compact}
    {#if showUnavailable && cloudUnknown}
      <p class="note compact-unconfigured" data-testid={`scheme-${direction}-unknown`}>
        <span>{t('scheme.unknown')}</span>
        {#if onRetryStatus}
          <span aria-hidden="true">·</span>
          <button type="button" class="link" data-testid={`scheme-${direction}-retry-status`} onclick={onRetryStatus}>
            {t('common.retry')}
          </button>
        {/if}
      </p>
    {:else if showUnavailable || showTextUnavailable}
      <p class="note compact-unconfigured" data-testid={`scheme-${direction}-compact-unconfigured`}>
        <span>{t('scheme.unconfigured')}</span>
        <span aria-hidden="true">·</span>
        <button type="button" class="link" data-testid={`scheme-${direction}-configure`} onclick={() => onConfigure(showTextUnavailable ? 'text' : 'cloud')}>
          {t('scheme.rebuild.go')}
        </button>
      </p>
    {/if}
  {:else}
    {#if showCloud}
      <div class="row">
        <span class="label">{t('scheme.provider.shared')}</span>
        <SelectField
          class="max-w-60"
          aria-label={t('scheme.provider')}
          data-testid={`scheme-${direction}-provider`}
          value={provider}
          onchange={(e) => chooseProvider(asProvider((e.currentTarget as HTMLSelectElement).value))}
        >
          {#each providerOptions as o (o.value)}
            <option value={o.value} disabled={o.disabled}>{o.label}</option>
          {/each}
        </SelectField>
      </div>

      <div class="row">
        <span class="label">{t('scheme.mode.shared')}</span>
        <Segmented
          label={t('scheme.mode')}
          value={mode}
          options={modeOptions}
          data-testid={`scheme-${direction}-mode`}
          onchange={(v) => onMode(v)}
        />
      </div>
    {/if}

    {#if showCloud && note}
      <p class="note" data-testid={`scheme-${direction}-mode-note`}>{note}</p>
    {/if}
    {#if showCloud && cloudUnknown}
      <!-- 票 13：读不到 ≠ 可用，也 ≠ 未配置；不显示可用/未配置/去配置，只写 unknown 并就地重试。 -->
      <p class="note" data-testid={`scheme-${direction}-unknown`}>
        <span>{t('scheme.cloud.unknown')}</span>
        {#if onRetryStatus}
          <button type="button" class="link" data-testid={`scheme-${direction}-retry-status`} onclick={onRetryStatus}>
            {t('common.retry')}
          </button>
        {/if}
      </p>
    {:else if showTextUnavailable}
      <p class="note" data-testid={`scheme-${direction}-text-unconfigured`}>
        <span class="badge" data-testid={`scheme-${direction}-unconfigured`}>{t('scheme.unconfigured')}</span>
        <button type="button" class="link" data-testid={`scheme-${direction}-configure`} onclick={() => onConfigure('text')}>
          {t('scheme.configure')}
        </button>
      </p>
    {:else if showCloud && reason}
      <p class="note" data-testid={`scheme-${direction}-reason`}>
        {#if showUnconfigured}
          <span class="badge" data-testid={`scheme-${direction}-unconfigured`}>{t('scheme.unconfigured')}</span>
        {/if}
        <span>{reason}</span>
        {#if showConfigure}
          <button type="button" class="link" data-testid={`scheme-${direction}-configure`} onclick={() => onConfigure('cloud')}>
            {t('scheme.configure')}
          </button>
        {/if}
      </p>
    {/if}
  {/if}
  {#if sessionRunning}
    <p class="note lock" role="status" data-testid={`scheme-${direction}-session-lock`}>{t('settings.lock.hot_switch')}</p>
  {:else if !compact && shownScheme === 'cloud'}
    <!-- 票 10：云端腿热切换，不再要求重开应用；常驻说明切换立即生效。 -->
    <p class="note lock" role="status" data-testid={`scheme-${direction}-restart-note`}>{t('scheme.restart_note')}</p>
  {:else if reserveLockLine}
    <!-- 票 05：与上面两行同字体同行的固定占位，会话开始/结束时整段高度不变（首页试说卡不被推走）。 -->
    <p class="note lock" aria-hidden="true" data-testid={`scheme-${direction}-lock-slot`}>&nbsp;</p>
  {/if}
  {#if !compact && scheme === 'cloud'}
    <p class="note cost" data-testid={`scheme-${direction}-cost`}>{t('scheme.cost')}</p>
  {/if}
</div>

<style>
  .link-scheme {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 8px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    /* 控件行最小命中高 28（spacing.hit-min）；不再按 compact 压到 26。 */
    min-height: 28px;
  }
  .label {
    /* 宽行：标签可收缩换行，控件保持自身宽度；放不下时控件整体落到下一行，永不溢出内边距。 */
    flex: 0 1 auto;
    min-width: 0;
    font-size: var(--fs-body, 13px);
    color: var(--ink-2);
  }
  .row > :global(.ptt-seg),
  .row > :global([data-slot='native-select-wrapper']) {
    flex: 0 0 auto;
    max-width: 100%;
  }
  .note {
    margin: 0;
    color: var(--ink-2);
    font-size: var(--fs-small, 12px);
  }
  .cost {
    color: var(--ink-2);
  }
  .badge {
    margin-right: 6px;
    padding: 0 5px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    color: var(--ink-2);
    font-size: var(--fs-small, 12px);
  }
  .link {
    display: inline-flex;
    align-items: center;
    min-width: 28px;
    min-height: 28px;
    margin-left: 6px;
    padding: 4px 6px;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: var(--fs-small, 12px);
    cursor: pointer;
  }
  .link:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  /* 面板组内已由 8 段间距分隔；方案在组首，不再叠一层上边距（票 06 密度）。
     票 21：紧凑态再压一档行距，首屏留给动作。 */
  .link-scheme.compact {
    margin-top: 0;
    gap: 4px;
  }
  .link-scheme.compact .note {
    line-height: 1.35;
  }
  .compact-unconfigured {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .compact-unconfigured .link {
    margin-left: 0;
    padding: 4px 2px;
  }
</style>
