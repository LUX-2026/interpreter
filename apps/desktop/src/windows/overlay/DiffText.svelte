<script lang="ts">
  // 差异重绘：文本被拆成稳定块，以块 id 为 key；更新时公共前缀内的块 DOM 节点不动，只重绘差异段（T-0041）。
  import { SegmentList } from './diff';

  let { text = '', stableLen = null }: { text?: string; stableLen?: number | null } = $props();
  const list = new SegmentList();
  const segs = $derived(list.update(text));
</script>

{#if stableLen !== null && text !== ''}
  <span class="karaoke" data-testid="karaoke"
    ><span class="karaoke-stable">{text.slice(0, stableLen)}</span><span
      class="karaoke-rest">{text.slice(stableLen)}</span
    ></span
  >
{:else}
  {#each segs as s (s.id)}<span data-seg={s.id}>{s.text}</span>{/each}
{/if}
