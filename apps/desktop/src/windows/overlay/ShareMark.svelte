<script lang="ts">
  import Share2 from '@lucide/svelte/icons/share-2';
  import { t } from '$lib/i18n';
  // 字幕窗三种布局（顶栏 / 单行条 / 收起条）共用的「正在分享」标记：图标 + 文字，不只靠颜色。
</script>

<span class="share-mark" data-testid="topbar-sharing"><Share2 size={12} aria-hidden="true" />{t('overlay.status.sharing')}</span>

<style>
  .share-mark {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    color: var(--hud-ink, var(--ink));
    font-size: var(--fs-small);
  }
</style>
