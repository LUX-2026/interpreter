<script lang="ts">
  import { commands, type EraseItem } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import PrivacyPanel from '$lib/privacy/PrivacyPanel.svelte';

  async function erase(items: EraseItem[], confirmText: string) {
    return unwrap(await commands.runErase(items, confirmText));
  }
</script>

<PrivacyPanel onErase={erase} />
