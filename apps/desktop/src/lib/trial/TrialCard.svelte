<script lang="ts" module>
  import { commands, type TrialTranslation } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';

  export interface TrialApi {
    translate(text: string): Promise<TrialTranslation>;
    /** 用麦克风录一小段并在本机识别；不落库、不送会议。`ticket` 是发起时刻毫秒。 */
    hear(ticket: number): Promise<string>;
    /** 放弃发起时刻不晚于 `ticket` 的录音：立即关麦。 */
    cancel(ticket: number): Promise<void>;
    /** 本机试听译文；只放到自己的耳机 / 扬声器。 */
    listen(lang: string, text: string): Promise<void>;
  }

  /** 试听用的默认内置声音；其它语言没有本机试听。 */
  const PREVIEW_ENGINE: Record<string, string> = { zh: 'melo', en: 'vctk' };

  export const hasLocalPreview = (lang: string): boolean => lang in PREVIEW_ENGINE;

  export const tauriTrialApi: TrialApi = {
    translate: async (text) => unwrap(await commands.trialTranslate(text)),
    hear: async (ticket) => unwrap(await commands.trialHear(ticket)),
    cancel: async (ticket) => {
      unwrap(await commands.trialCancel(ticket));
    },
    listen: async (lang, text) => {
      unwrap(await commands.voicePreview(lang, PREVIEW_ENGINE[lang] ?? 'system', null, text));
    },
  };
</script>

<script lang="ts">
  // 试一句（隔离）：打字或用麦克风说，只翻译、只在本机试听；不写配置、不记历史、不送进会议。
  import { onDestroy } from 'svelte';
  import Button from '$lib/components/Button.svelte';
  import { t } from '$lib/i18n';
  import { friendlyMessage } from '$lib/wizard/logic';
  import { IpcError } from '$lib/ipc';

  let {
    api = tauriTrialApi,
    epoch = 0,
  }: {
    api?: TrialApi;
    /** 宿主每表示一次“要走了”就加一；之前发起的试说到这里作废。 */
    epoch?: number;
  } = $props();

  let text = $state(t('trial.sample'));
  let busy = $state(false);
  let done = $state<{ source: string; translation: string; lang: string } | null>(null);
  let error = $state<string | null>(null);

  // 后端的拒绝原因在 `IpcError.dto` 里；拿不到才给通用文案。
  const reason = (e: unknown): string => (e instanceof IpcError && e.dto.user_message ? e.dto.user_message : friendlyMessage(e));

  async function run(at: number = epoch): Promise<void> {
    const source = text.trim();
    if (busy || source === '') return;
    busy = true;
    error = null;
    done = null;
    try {
      const r = await api.translate(source);
      if (gone || at !== epoch) return;
      if (r.result.ok && r.result.sample) done = { source, translation: r.result.sample, lang: r.lang };
      else error = r.result.error?.user_message ?? t('trial.failed');
    } catch (e) {
      error = reason(e);
    } finally {
      busy = false;
    }
  }

  let hearing = $state(false);
  let ticket = 0;
  let gone = false;
  onDestroy(() => {
    gone = true;
    // 换步或关掉卡片时还在收音：马上关麦；关麦结果由后端处理，这里已经没有界面可报。
    if (hearing) void api.cancel(ticket).catch(() => {});
  });
  async function hear(): Promise<void> {
    if (busy || hearing) return;
    hearing = true;
    error = null;
    done = null;
    let heard = '';
    const at = epoch;
    ticket = Date.now();
    try {
      heard = await api.hear(ticket);
    } catch (e) {
      error = reason(e);
    } finally {
      hearing = false;
    }
    if (heard && !gone && at === epoch) {
      text = heard;
      await run(at);
    }
  }

  async function listen(): Promise<void> {
    if (!done) return;
    error = null;
    try {
      await api.listen(done.lang, done.translation);
    } catch (e) {
      error = reason(e);
    }
  }
</script>

<div class="trial" data-testid="trial-card">
  <textarea class="input" rows="2" aria-label={t('trial.input')} data-testid="trial-input" bind:value={text}></textarea>
  <div class="actions">
    <Button size="sm" variant="secondary" disabled={busy || hearing} data-testid="trial-hear" onclick={() => void hear()}>
      {hearing ? t('trial.hearing') : t('trial.hear')}
    </Button>
    <Button size="sm" variant="secondary" disabled={busy || hearing || text.trim() === ''} data-testid="trial-run" onclick={() => void run()}>
      {busy ? t('trial.running') : error ? t('common.retry') : t('trial.run')}
    </Button>
    {#if done && done.lang in PREVIEW_ENGINE}
      <Button size="sm" variant="ghost" data-testid="trial-listen" onclick={() => void listen()}>{t('trial.listen')}</Button>
    {/if}
  </div>
  {#if done}
    <div class="result" role="status" data-testid="trial-result">
      <p>{done.source}</p>
      <p class="translation">{done.translation}</p>
    </div>
  {/if}
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
</div>

<style>
  .trial {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
  }
  .input {
    width: 100%;
    resize: vertical;
    padding: 6px 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: var(--fs-body);
  }
  .input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .result p,
  .error {
    margin: 0;
    font-size: var(--fs-body);
    overflow-wrap: anywhere;
  }
  .result p {
    color: var(--ink-2);
  }
  .result .translation {
    color: var(--ink);
    font-weight: 600;
  }
  .error {
    color: var(--bad);
    font-size: var(--fs-small);
  }
</style>
