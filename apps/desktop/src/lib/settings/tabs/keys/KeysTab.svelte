<script lang="ts">
  import HelpTip from '$lib/components/HelpTip.svelte';
  // 高级设置·快捷键（03 §5，N-837B 重排）：一句说明 → 会中必备 / 常用方案与常用语 / 高级（完整录入、冲突检测、[测试]；HotkeysPanel 沿用既有录入规则）→
  // 折叠「等你确认时的临时键」（只读，随配置显示）→ 快捷短语（⌃⌥1…6 固定，去「发言」标签管理）。
  // N-924：原来的“常用快捷键”只读行与下面的完整录入器重复，已删；简单设置里的 3 个键现在可直接改。
  // N-1179：这里是全应用唯一的热键录入处；设置 · 更多 · 快捷键只是跳到本标签（旧 ShortcutsPage 已删）。
  // 静音键 hotkeys.mute 与已知冲突清单属后续批次（待后续评估）。
  import Alert from '$lib/components/Alert.svelte';
  import PageSection from '$lib/components/PageSection.svelte';
  import { t } from '$lib/i18n';
  import type { ConfigView } from '$lib/settings/types';
  import HotkeysPanel from '../../hotkeys/HotkeysPanel.svelte';

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  let { view: _view, section: _section = null }: { view: ConfigView | null; section?: string | null } = $props();
</script>

<div class="flex flex-col gap-6" data-testid="set-keys-body">
  <p class="m-0 -mb-2 text-body" style="color: var(--ink-2)" data-testid="set-keys-must">{t('settings.keys.intro')}</p>

  <section id="sec-more" data-section="more" data-testid="set-keys-more">
    <HotkeysPanel />
  </section>

  <section id="sec-phrase" data-section="phrase" data-testid="set-keys-phrase">
    <PageSection title={t('settings.keys.phrase.heading')}>
      <Alert tone="info" role="none"><span class="inline-flex items-center gap-1">{t('settings.keys.phrase.desc')}<HelpTip text={t('settings.keys.phrase.desc.tip')} testid="keys-phrase-tip" /></span></Alert>
    </PageSection>
  </section>
</div>
