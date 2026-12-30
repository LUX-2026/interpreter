<script lang="ts">
  import { t, tf } from '$lib/i18n';
  // 已选设备不在时，单独说明此刻实际用的是哪台（后端按运行时规则解析）。
  let { inUse, testid }: { inUse: string | null; testid: string } = $props();
</script>

<p class="fallback" role="status" data-testid={testid}>
  {inUse ? tf('device.in_use', { name: inUse }) : t('device.in_use_none')}
</p>

<style>
  .fallback {
    margin: 0;
    width: 100%;
    color: var(--warn);
    font-size: var(--fs-small);
  }
</style>
