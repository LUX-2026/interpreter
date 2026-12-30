<script lang="ts">
  import { hasLocalPreview, tauriTrialApi, type TrialApi } from '$lib/trial/TrialCard.svelte';
  import { onMount } from 'svelte';
  import Button from '$lib/components/Button.svelte';
  import HelpTip from '$lib/components/HelpTip.svelte';
  import SettingGroup from '../SettingGroup.svelte';
  import { t, tf } from '$lib/i18n';
  import { events } from '$lib/bindings';
  import { tauriQuickApi, type QuickApi } from '$lib/quick/api';
  import QuickPhrasePanel from '$lib/quick-phrases/QuickPhrasePanel.svelte';
  import { MAX_PHRASES, type CacheStatus, type Phrase } from '$lib/quick-phrases/types';
  import { addPhrase, newPhraseId, parseSpeakCfg, phrasesPatch, removePhrase, updatePhrase } from './config';

  // 设置 → 常用语：增删改 `speak.phrases`（经 set_config 整体替换数组），[发言] 走 speak_phrase（仍遵守发送前确认），[试听] 只在本机播放译文。
  // 挂载方式见 PRODUCT.md「常用语设置页」：主窗口设置里新增子页 `phrases` 渲染本组件。
  let {
    api = tauriQuickApi,
    statuses: statusesProp,
    trial = tauriTrialApi,
  }: {
    trial?: TrialApi;
    api?: Pick<QuickApi, 'getConfig' | 'setConfig' | 'speakPhrase'> &
      Partial<Pick<QuickApi, 'trayState'>>;
    statuses?: Record<string, CacheStatus>;
  } = $props();

  /** 试听：按对方语言译一遍，只在本机播放，不进会议。 */
  async function preview(id: string): Promise<void> {
    const phrase = phrases.find((p) => p.id === id);
    if (!phrase) return;
    const r = await trial.translate(phrase.text);
    if (!r.result.ok || !r.result.sample) throw new Error(r.result.error?.user_message ?? t('trial.failed'));
    if (!hasLocalPreview(r.lang)) throw new Error(t('trial.no_voice'));
    await trial.listen(r.lang, r.result.sample);
  }

  let phrases = $state<Phrase[]>([]);
  let loading = $state(true);
  let loadError = $state(false);
  /** 成功读到过盘上的常用语才允许编辑；否则保存会用空数组覆盖盘上的。 */
  let loaded = $state(false);
  let liveStatuses = $state<Record<string, CacheStatus>>({});

  const effectiveStatuses = $derived(statusesProp ?? liveStatuses);

  async function load() {
    if (!loaded) loading = true;
    try {
      const c = await api.getConfig();
      if (!c) throw new Error('no config');
      phrases = parseSpeakCfg(c).phrases;
      loadError = false;
      loaded = true;
      if (api.trayState) {
        try {
          const tray = await api.trayState();
          if (tray) {
            const next: Record<string, CacheStatus> = {};
            for (const p of tray.phrases ?? []) {
              next[p.id] = p.state as CacheStatus;
            }
            liveStatuses = next;
          }
        } catch {
          // 托盘状态读不到不影响常用语编辑。
        }
      }
    } catch {
      loadError = true;
      loaded = false;
    } finally {
      loading = false;
    }
  }
  onMount(() => {
    void load();
    let unlisten: (() => void) | undefined;
    let disposed = false;
    try {
      void events.phraseCache
        .listen((e) => {
          const d = e.payload.data;
          liveStatuses = { ...liveStatuses, [d.id]: d.state as CacheStatus };
        })
        .then((fn) => {
          if (disposed) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // 非 Tauri 测试环境忽略事件监听。
    }
    return () => {
      disposed = true;
      unlisten?.();
    };
  });

  // 写入串行：连点时后一次基于前一次落盘后的结果，避免互相覆盖
  let chain: Promise<unknown> = Promise.resolve();
  function write(make: (cur: Phrase[]) => Phrase[]): Promise<void> {
    const job = async () => {
      if (!loaded) throw { user_message: t('settings.phrases.load_failed') };
      const next = make(phrases);
      try {
        const after = await api.setConfig(phrasesPatch(next));
        phrases = after ? parseSpeakCfg(after).phrases : next;
      } catch {
        await load(); // 以盘上的为准
        throw { user_message: t('settings.phrases.save_failed') };
      }
    };
    const run = chain.then(job, job);
    chain = run.catch(() => {});
    return run;
  }
</script>

<section class="flex flex-col gap-3" data-testid="phrases-page">
  <SettingGroup title={t('settings.sub.phrases')} description={tf('settings.phrases.desc', { max: String(MAX_PHRASES) })}>
    {#snippet actions()}<HelpTip text={t('settings.phrases.help')} testid="help-phrases" />{/snippet}
    {#if loading}
      <p class="m-0 text-small" style="color: var(--ink-2)" role="status" data-testid="phrases-loading">{t('common.loading')}</p>
    {:else if loadError}
      <p role="alert" class="m-0 mb-2" data-testid="phrases-load-error" style="color: var(--bad)">{t('settings.phrases.load_failed')}</p>
      <Button size="sm" class="w-fit" data-testid="phrases-retry" onclick={() => void load()}>{t('common.retry')}</Button>
    {:else}
      <QuickPhrasePanel
        heading={false}
        {phrases}
        statuses={effectiveStatuses}
        onAdd={(label, text) => write((cur) => addPhrase(cur, label, text, newPhraseId))}
        onUpdate={(id, label, text) => write((cur) => updatePhrase(cur, id, label, text))}
        onRemove={(id) => write((cur) => removePhrase(cur, id))}
        onSend={async (id) => {
          await api.speakPhrase(id);
        }}
        onPreview={preview}
      />
    {/if}
  </SettingGroup>
</section>
