/** 深链与设置搜索共用：展开外层折叠、滚到目标并短暂描边。 */
export function revealElement(target: HTMLElement, block: ScrollLogicalPosition): void {
  if (target instanceof HTMLDetailsElement) target.open = true;
  let parent = target.parentElement?.closest('details');
  while (parent) {
    parent.open = true;
    parent = parent.parentElement?.closest('details') ?? null;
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

/** 从已渲染的分组与设置行里找；不适用而未渲染的行不会出现在结果里。 */
export function searchSettings(root: ParentNode, query: string): SettingHit[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [];
  const hits: SettingHit[] = [];
  for (const section of root.querySelectorAll<HTMLElement>('[data-setting-group]')) {
    const group = section.querySelector(':scope > summary')?.textContent?.trim() ?? '';
    if (group.toLocaleLowerCase().includes(q)) hits.push({ group, title: group, target: section });
    for (const row of section.querySelectorAll<HTMLElement>('[data-setting-row]')) {
      const title = row.querySelector('[data-row-label]')?.firstElementChild?.textContent?.trim() ?? '';
      if (title.toLocaleLowerCase().includes(q)) hits.push({ group, title, target: row });
    }
  }
  return hits;
}
