<script lang="ts">
  import StepLanguage, { type LangPick } from '$lib/wizard/StepLanguage.svelte';
  import { langPatch } from '$lib/wizard/flow';
  import { friendlyMessage } from '$lib/wizard/logic';
  import type { WizardServices } from '$lib/wizard/types';

  export interface LangState {
    mine: LangPick;
    peer: LangPick;
    saved: { mine: LangPick; peer: LangPick };
    pending: { which: 'mine' | 'peer'; value: LangPick } | null;
    saving: Promise<void> | null;
    saveFailed: boolean;
    needsAutoWrite: boolean;
    userTouched: boolean;
  }

  let {
    services,
    lang = $bindable(),
    onNotice,
    onLanguageChanged,
  }: {
    services: WizardServices;
    lang: LangState;
    onNotice: (msg: string | null) => void;
    onLanguageChanged: () => void;
  } = $props();

  async function flushLanguage(): Promise<void> {
    if (lang.saving) return lang.saving;
    lang.saving = (async () => {
      while (lang.pending !== null) {
        const nextItem = lang.pending;
        lang.pending = null;
        try {
          await services.setLanguages?.(langPatch(nextItem.which, nextItem.value));
          lang.saved =
            nextItem.which === 'mine'
              ? { ...lang.saved, mine: nextItem.value }
              : { ...lang.saved, peer: nextItem.value };
          lang.saveFailed = false;
          onLanguageChanged();
        } catch (e) {
          lang.pending = null;
          lang.mine = lang.saved.mine;
          lang.peer = lang.saved.peer;
          lang.saveFailed = true;
          onNotice(friendlyMessage(e));
        }
      }
    })();
    try {
      await lang.saving;
    } finally {
      lang.saving = null;
    }
  }

  function pickLang(which: 'mine' | 'peer', value: LangPick) {
    lang.userTouched = true;
    if (which === 'mine') lang.mine = value;
    else {
      lang.peer = value;
      lang.needsAutoWrite = false;
    }
    lang.saveFailed = false;
    onNotice(null);
    lang.pending = { which, value };
    void flushLanguage();
  }

  export async function commit(): Promise<boolean> {
    await flushLanguage();
    if (lang.saveFailed) return false;
    if (lang.needsAutoWrite) {
      try {
        await services.setLanguages?.({ per_sentence: true });
        lang.needsAutoWrite = false;
        lang.saved = { ...lang.saved, peer: 'auto' };
      } catch (e) {
        lang.saveFailed = true;
        onNotice(friendlyMessage(e));
        return false;
      }
    }
    return true;
  }
</script>

<StepLanguage mine={lang.mine} peer={lang.peer} onPick={pickLang} />
