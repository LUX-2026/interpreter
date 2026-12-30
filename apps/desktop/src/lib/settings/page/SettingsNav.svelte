<script lang="ts">
  import { t, type MessageKey } from '$lib/i18n';
  import { revealElement, searchSettings, type SettingHit } from './reveal';

  // 设置任务目录 + 搜索：目录跳到分组，搜索跳到具体行。全部是原生按钮与输入框，键盘可达。
  let {
    groups,
    root,
  }: {
    groups: readonly { id: string; title: MessageKey }[];
    root: HTMLElement | undefined;
  } = $props();

  let query = $state('');
  let hits = $state<SettingHit[]>([]);

  function search(value: string): void {
    query = value;
    hits = root ? searchSettings(root, value) : [];
  }

  function focusFirst(el: HTMLElement): void {
    el.querySelector<HTMLElement>('summary, input, select, button:not([disabled]), [tabindex="0"]')?.focus({ preventScroll: true });
  }

  function jump(target: HTMLElement, block: ScrollLogicalPosition): void {
    revealElement(target, block);
    focusFirst(target);
  }

  function pick(hit: SettingHit): void {
    jump(hit.target, hit.target.matches('[data-setting-group]') ? 'start' : 'center');
    search('');
  }

  function goGroup(id: string): void {
    const el = root?.querySelector<HTMLElement>(`#sec-${id}`);
    if (el) jump(el, 'start');
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (e.key === 'Enter' && hits[0]) {
      e.preventDefault();
      pick(hits[0]);
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      e.stopPropagation();
      search('');
    }
  }
</script>

<div class="settings-nav flex flex-col gap-2" data-testid="settings-nav">
  <input
    type="search"
    class="nav-search"
    aria-label={t('settings.nav.search')}
    placeholder={t('settings.nav.search')}
    data-testid="settings-search"
    value={query}
    oninput={(e) => search(e.currentTarget.value)}
    onkeydown={onKeydown}
  />
  {#if query.trim()}
    <ul class="m-0 flex list-none flex-col p-0" data-testid="settings-search-results">
      {#each hits as hit, i (i)}
        <li>
          <button type="button" class="nav-item" data-testid="settings-search-hit" onclick={() => pick(hit)}>
            <span>{hit.title}</span>
            {#if hit.title !== hit.group}
              <span class="text-small" style="color: var(--ink-2)">{hit.group}</span>
            {/if}
          </button>
        </li>
      {:else}
        <li class="px-2 py-1 text-small" style="color: var(--ink-2)" role="status" data-testid="settings-search-empty">
          {t('settings.nav.empty')}
        </li>
      {/each}
    </ul>
  {:else}
    <nav aria-label={t('settings.nav.label')}>
      <ul class="nav-list m-0 list-none p-0">
        {#each groups as g (g.id)}
          <li>
            <button type="button" class="nav-item" data-testid={`settings-nav-${g.id}`} onclick={() => goGroup(g.id)}>
              {t(g.title)}
            </button>
          </li>
        {/each}
      </ul>
    </nav>
  {/if}
</div>

<style>
  .nav-search {
    width: 100%;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface);
    padding: 0.35rem 0.5rem;
    color: var(--ink);
  }
  .nav-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  .nav-item {
    display: flex;
    width: 100%;
    flex-direction: column;
    align-items: flex-start;
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    text-align: left;
    color: var(--ink);
  }
  .nav-item:hover {
    background: var(--mute-soft);
  }
  .nav-item:focus-visible,
  .nav-search:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
  /* 宽到放得下两栏时，目录竖排并跟随滚动。 */
  @container settings (min-width: 660px) {
    .settings-nav {
      position: sticky;
      top: 0;
      align-self: start;
    }
    .nav-list {
      flex-direction: column;
      flex-wrap: nowrap;
    }
  }
</style>
