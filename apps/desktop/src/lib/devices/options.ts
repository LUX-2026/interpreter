// 设备下拉的唯一口径：按 UID 区分（同名设备常见），保存的设备掉线时仍显示它，
// 不悄悄改选另一台。写回配置时名称与 UID 成对。
import { tf } from '$lib/i18n';

export interface DeviceLike {
  readonly name: string;
  readonly uid?: string | null;
}

export interface DeviceChoice {
  value: string;
  label: string;
}

export interface DeviceChoices {
  options: DeviceChoice[];
  /** 下拉当前值；`''` = 跟随系统。 */
  selected: string;
  /** 已选的那一台此刻不在清单里（实际用谁由后端 `in_use_*` 说）。 */
  offline: boolean;
  pick(value: string): { name: string | null; uid: string };
}

export function deviceChoices(
  list: readonly DeviceLike[],
  savedName: string | null,
  savedUid: string | null,
): DeviceChoices {
  const entries = list.map((d) => ({ value: d.uid || d.name, name: d.name, uid: d.uid ?? '' }));
  const count = (name: string) => entries.filter((e) => e.name === name).length;
  const nth = new Map<string, number>();
  const options: DeviceChoice[] = entries.map((e) => {
    if (count(e.name) < 2) return { value: e.value, label: e.name };
    const n = (nth.get(e.name) ?? 0) + 1;
    nth.set(e.name, n);
    return { value: e.value, label: `${e.name} (${n})` };
  });

  let selected = '';
  let offline = false;
  if (savedName) {
    // 存了 UID 就只认 UID：同名的另一台不是“已选的那台”。只存了名称的旧配置才按名称。
    const hit = savedUid ? entries.find((e) => e.uid === savedUid) : entries.find((e) => e.name === savedName);
    if (hit) {
      selected = hit.value;
    } else {
      offline = true;
      selected = savedUid || savedName;
      entries.push({ value: selected, name: savedName, uid: savedUid ?? '' });
      options.push({ value: selected, label: tf('device.choice.offline', { name: savedName }) });
    }
  }

  return {
    options,
    selected,
    offline,
    pick: (value) => {
      const hit = entries.find((e) => e.value === value);
      return hit ? { name: hit.name, uid: hit.uid } : { name: null, uid: '' };
    },
  };
}
