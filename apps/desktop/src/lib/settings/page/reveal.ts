/** Expand enclosing CollapsibleSections, scroll to target, and briefly highlight. */
export function revealElement(target: HTMLElement, block: ScrollLogicalPosition): void {
  if (target.hasAttribute('data-setting-group')) {
    const trigger = target.querySelector<HTMLElement>('[data-collapsible-trigger][aria-expanded="false"]');
    trigger?.click();
  }
  let collapsible = target.closest<HTMLElement>('.ptt-collapsible');
  while (collapsible) {
    const trigger = collapsible.querySelector<HTMLElement>(':scope > [data-collapsible-trigger][aria-expanded="false"]');
    trigger?.click();
    collapsible = collapsible.parentElement?.closest<HTMLElement>('.ptt-collapsible') ?? null;
  }
  target.scrollIntoView?.({ block });
  target.classList.add('settings-section-hl');
  setTimeout(() => target.classList.remove('settings-section-hl'), 1200);
}

export interface SettingHit {
  group: string;
  title: string;
  target: HTMLElement;
}

/** Search rendered setting groups and rows. */
export function searchSettings(root: ParentNode, query: string): SettingHit[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [];
  const hits: SettingHit[] = [];
  for (const section of root.querySelectorAll<HTMLElement>('[data-setting-group]')) {
    const group = section.querySelector('[data-collapsible-trigger]')?.textContent?.trim() ?? '';
    if (group.toLocaleLowerCase().includes(q)) hits.push({ group, title: group, target: section });
    for (const row of section.querySelectorAll<HTMLElement>('[data-setting-row]')) {
      const title = row.querySelector('[data-row-label]')?.firstElementChild?.textContent?.trim() ?? '';
      if (title.toLocaleLowerCase().includes(q)) hits.push({ group, title, target: row });
    }
  }
  return hits;
}
