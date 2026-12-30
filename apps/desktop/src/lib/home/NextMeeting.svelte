<script lang="ts">
  import { onMount } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import { commands } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import type { SceneDto } from '$lib/quick/types';
  import SetupPreview from '$lib/scenes/SetupPreview.svelte';
  import { LANG_OPTIONS } from '$lib/settings/languages';
  import { getPath } from '$lib/settings/logic';
  import type { ConfigView } from '$lib/settings/types';

  // 开会前要确认的三件事：说什么语言、用哪套常用方案、上一场在哪。
  interface SessionRow {
    id: number;
    title: string | null;
    started_at: number;
    ended_at: number | null;
    status: string;
  }

  let {
    controller,
    config,
    navigate,
    listSessions = async () => unwrap(await commands.listSessions(null, null)) ?? [],
  }: {
    controller: QuickController;
    config: ConfigView | null;
    navigate: (route: string) => void;
    listSessions?: () => Promise<SessionRow[]>;
  } = $props();

  const langName = (code: unknown): string => LANG_OPTIONS.find((l) => l.code === code)?.name ?? String(code ?? '');
  const mine = $derived(getPath(config, 'lang.mine'));
  const peer = $derived(getPath(config, 'lang.peer'));
  const auto = $derived(getPath(config, 'lang.per_sentence') === true);
  const direction = $derived(auto ? tf('home.next.lang_auto', { mine: langName(mine) }) : `${langName(mine)} ⇄ ${langName(peer)}`);

  let setups = $state<SceneDto[]>([]);
  let last = $state<SessionRow | null>(null);
  let previewing = $state<SceneDto | null>(null);

  onMount(() => {
    void controller.api
      .sceneList()
      .then((list) => (setups = list ? [...list.user, ...list.builtin] : []))
      .catch(() => {});
    void listSessions()
      .then((rows) => {
        last =
          rows
            .filter((r) => r.status !== 'running' && r.ended_at !== null)
            .sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0))[0] ?? null;
      })
      .catch(() => {});
  });

  const when = (ms: number): string => new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
</script>

<section class="next" aria-label={t('home.next.label')} data-testid="home-next">
  <div class="line" data-testid="home-next-languages">
    <span class="key">{t('home.next.languages')}</span>
    <span class="value">{direction}</span>
    <Button size="sm" variant="ghost" data-testid="home-next-languages-edit" onclick={() => navigate('settings?section=language')}>{t('home.next.change')}</Button>
  </div>
  {#if setups.length > 0}
    <div class="line" data-testid="home-next-setups">
      <span class="key">{t('home.next.setup')}</span>
      <span class="value chips">
        {#each setups as s (s.id)}
          <Button
            size="sm"
            variant="secondary"
            aria-pressed={previewing?.id === s.id}
            data-testid={`home-next-setup-${s.id}`}
            onclick={() => (previewing = previewing?.id === s.id ? null : s)}>{s.name}</Button
          >
        {/each}
      </span>
    </div>
    {#if previewing}
      {#key previewing.id}
        <SetupPreview {controller} id={previewing.id} name={previewing.name} onClose={() => (previewing = null)} />
      {/key}
    {/if}
  {/if}
  {#if last}
    <div class="line" data-testid="home-next-last">
      <span class="key">{t('home.next.last')}</span>
      <span class="value">{last.title || when(last.started_at)}</span>
      <Button size="sm" variant="ghost" data-testid="home-next-last-open" onclick={() => navigate(`hist?session=${last?.id}`)}>{t('home.next.open')}</Button>
    </div>
  {/if}
</section>

<style>
  .next {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    min-width: 0;
  }
  .key {
    min-width: 4.5em;
    color: var(--ink-2);
    font-size: var(--fs-small);
  }
  .value {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--ink);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
</style>
