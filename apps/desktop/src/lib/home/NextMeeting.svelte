<script lang="ts">
  import { onMount } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import { commands } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import type { SceneDto } from '$lib/quick/types';
  import HelpTip from '$lib/components/HelpTip.svelte';
  import { summarizeSetup } from '$lib/scenes/changes';
  import { LANG_OPTIONS_ALL } from '$lib/settings/languages';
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

  const langName = (code: unknown): string => LANG_OPTIONS_ALL.find((l) => l.code === code)?.name ?? String(code ?? '');
  const mine = $derived(getPath(config, 'lang.mine'));
  const peer = $derived(getPath(config, 'lang.peer'));
  const auto = $derived(getPath(config, 'lang.per_sentence') === true);
  const direction = $derived(auto ? tf('home.next.lang_auto', { mine: langName(mine) }) : `${langName(mine)} ⇄ ${langName(peer)}`);
  const schemeLabel = (v: unknown): string =>
    v === 'cloud' ? t('settings.v3.method.s2s') : v === 'text' ? t('settings.v3.method.text') : t('settings.v3.method.local');
  const methodSummary = $derived(
    tf('home.next.method_summary', {
      listen: schemeLabel(getPath(config, 'link.listen.scheme')),
      speak: schemeLabel(getPath(config, 'link.speak.scheme')),
    }),
  );
  const micLabel = $derived(String(getPath(config, 'devices.mic') || t('home.device.follow_input')));
  const outLabel = $derived(String(getPath(config, 'devices.tts_out') || t('home.device.follow_output')));
  const deviceSummary = $derived(`${micLabel} → ${outLabel}`);

  let setups = $state<SceneDto[]>([]);
  let last = $state<SessionRow | null>(null);
  let currentId = $state<string | null>(null);

  // 「当前」只标套用后没再改过的那一套。
  async function loadSetups(): Promise<void> {
    const list = await controller.api.sceneList();
    setups = list ? [...list.user, ...list.builtin] : [];
    currentId = list && !list.state.dirty ? list.state.current_id : null;
  }
  async function apply(id: string): Promise<void> {
    await controller.run(`scene.${id}`);
    await loadSetups().catch(() => {});
  }
  function help(values: unknown): string {
    const { listen, speak, extra } = summarizeSetup(values);
    const more = extra > 0 ? tf('scene.help.extra', { n: String(extra) }) : '';
    return `${t('scene.help.col_listen')}：${listen}\n${t('scene.help.col_speak')}：${speak}${more}`;
  }

  // 撤销、托盘、热键和手动改设置都会让「当前」变化，跟着后端状态重读。
  const sceneKey = $derived(`${controller.state.sceneId}:${controller.state.tray?.scene.dirty}`);
  $effect(() => {
    void sceneKey;
    void loadSetups().catch(() => {});
  });

  onMount(() => {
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
  <div class="line" data-testid="home-next-method">
    <span class="key">{t('home.next.method_label')}</span>
    <span class="value">{methodSummary}</span>
    <Button size="sm" variant="ghost" onclick={() => navigate('settings?section=language')}>{t('home.next.change')}</Button>
  </div>
  <div class="line" data-testid="home-next-devices">
    <span class="key">{t('home.next.devices_label')}</span>
    <span class="value">{deviceSummary}</span>
    <Button size="sm" variant="ghost" onclick={() => navigate('settings?section=devices')}>{t('home.next.change')}</Button>
  </div>
  {#if setups.length > 0}
    <div class="line" data-testid="home-next-setups">
      <span class="key">{t('home.next.setup')}</span>
      <span class="value chips">
        {#each setups as s (s.id)}
          <span class="chip">
            <button type="button" class="chip-name" data-testid={`home-next-setup-${s.id}`} onclick={() => void apply(s.id)}
              >{s.id === currentId ? tf('home.next.current', { name: s.name }) : s.name}</button
            >
            <HelpTip text={help(s.values)} label={tf('home.next.setup_help', { name: s.name })} testid={`home-next-setup-help-${s.id}`} />
          </span>
        {/each}
      </span>
    </div>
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
    gap: 8px;
  }
  /* 名称与问号同在一个框里：点名称套用，点问号看说明。 */
  .chip {
    display: inline-flex;
    align-items: center;
    padding-right: 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
  }
  .chip:hover {
    background: var(--surface-2);
  }
  .chip-name {
    min-height: 28px;
    padding: 0 6px 0 12px;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: var(--fs-small);
    cursor: pointer;
  }
  .chip-name:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
</style>
