<script lang="ts">
  import { onMount } from 'svelte';
  import { commands, type DataFlowReport, type EraseItem } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import PrivacyPanel from '$lib/privacy/PrivacyPanel.svelte';

  // 设置 → 隐私与数据：数据去向 + 清除数据。
  let report = $state<DataFlowReport | null>(null);
  let failed = $state(false);

  async function load(): Promise<void> {
    failed = false;
    try {
      report = unwrap(await commands.getDataFlow()) ?? null;
      failed = report === null;
    } catch {
      report = null;
      failed = true;
    }
  }
  onMount(() => void load());

  async function erase(items: EraseItem[], confirmText: string) {
    const result = unwrap(await commands.runErase(items, confirmText));
    void load();
    return result;
  }
</script>

<PrivacyPanel {report} reportFailed={failed} onErase={erase} onRetry={() => void load()} />
