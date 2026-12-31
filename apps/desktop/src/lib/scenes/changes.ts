import { t, type MessageKey } from '$lib/i18n';
import type { Change } from '$lib/bindings';

/** 方案能改的键 = `scenes[].values` 白名单；列在这里的给人话名，新键落到原键名上，不藏掉改动。 */
const LABELS: Record<string, MessageKey> = {
  'lang.peer': 'scene.key.lang_peer',
  'lang.mine': 'scene.key.lang_mine',
  'listen.enabled': 'scene.key.listen',
  'listen.voice': 'scene.key.listen_voice',
  'speak.trigger': 'scene.key.speak_trigger',
  'speak.confirm': 'scene.key.speak_confirm',
  'speak.output': 'scene.key.speak_output',
  'speak.voice': 'scene.key.speak_voice',
  'voice.fixed_voice': 'scene.key.voice',
  'voice.speed': 'scene.key.speed',
  'llm.tasks.translate.mode': 'scene.key.translate_mode',
  'llm.tasks.translate.primary': 'scene.key.translate_primary',
  'llm.tasks.translate.fallback': 'scene.key.translate_fallback',
  'link.listen.scheme': 'scene.key.listen_scheme',
  'link.speak.scheme': 'scene.key.speak_scheme',
  'link.cloud.provider': 'scene.key.cloud_provider',
  'subtitle.mode': 'scene.key.subtitle_mode',
  'subtitle.show': 'scene.key.subtitle_show',
  'subtitle.font_size': 'scene.key.font_size',
  'subtitle.font_size_raw': 'scene.key.font_size_raw',
  'subtitle.opacity': 'scene.key.opacity',
  'subtitle.max_lines': 'scene.key.max_lines',
  'subtitle.speaker_style': 'scene.key.speaker_style',
};

const VALUES: Record<string, MessageKey> = {
  'link.listen.scheme:local': 'scene.value.local',
  'link.listen.scheme:text': 'scene.value.text',
  'link.listen.scheme:cloud': 'scene.value.cloud',
  'link.speak.scheme:local': 'scene.value.local',
  'link.speak.scheme:text': 'scene.value.text',
  'link.speak.scheme:cloud': 'scene.value.cloud',
  'speak.trigger:off': 'settings.val.off',
  'speak.trigger:hold': 'settings.val.hold',
  'speak.trigger:toggle': 'settings.val.toggle',
  'speak.trigger:live': 'settings.val.live',
  'speak.output:subtitle': 'settings.val.subtitle',
  'speak.output:voice': 'settings.val.voice',
  'speak.output:both': 'settings.val.both',
  'llm.tasks.translate.mode:cloud': 'scene.value.translate_cloud',
  'llm.tasks.translate.mode:local': 'scene.value.local',
  'llm.tasks.translate.mode:primary_fallback': 'scene.value.translate_fallback',
  'link.cloud.provider:gemini': 'scheme.provider.gemini',
  'link.cloud.provider:doubao': 'scheme.provider.doubao',
  'subtitle.mode:overlay': 'scene.value.overlay',
  'subtitle.mode:bar': 'scene.value.bar',
  'subtitle.show:both': 'settings.sub.show.both',
  'subtitle.show:orig': 'settings.sub.show.orig',
  'subtitle.show:trans': 'settings.sub.show.trans',
  'subtitle.speaker_style:color': 'settings.overlay.speaker.color',
  'subtitle.speaker_style:letter': 'settings.overlay.speaker.letter',
  'subtitle.speaker_style:color+letter': 'settings.overlay.speaker.color+letter',
};

export function formatValue(key: string, value: unknown): string {
  if (typeof value === 'boolean') return t(value ? 'scene.value.on' : 'scene.value.off');
  if (value === null || value === undefined || value === '') return t('scene.value.none');
  const named = VALUES[`${key}:${String(value)}`];
  return named ? t(named) : String(value);
}

export interface ChangeLine {
  key: string;
  label: string;
  before: string;
  after: string;
}

export function changeLines(changes: readonly Change[]): ChangeLine[] {
  return changes.map((c) => {
    const label = LABELS[c.key];
    return { key: c.key, label: label ? t(label) : c.key, before: formatValue(c.key, c.before), after: formatValue(c.key, c.after) };
  });
}

function leaves(value: unknown, prefix = ''): [string, unknown][] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return prefix ? [[prefix, value]] : [];
  return Object.entries(value).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}

export interface SetupSummary {
  listen: string;
  speak: string;
  /** 这两列之外还设了几项（自定义方案常见）。 */
  extra: number;
}

/** 首页问号里的对照行：只说分得出方案的两件事。 */
export function summarizeSetup(values: unknown): SetupSummary {
  const set = new Map(leaves(values));
  const enabled = set.get('listen.enabled');
  const voice = set.get('listen.voice');
  const trigger = set.get('speak.trigger');
  const confirm = set.get('speak.confirm');
  // 朗读开着就一定在翻译对方（`run.rs`），所以先看它。
  const listen = voice === true ? 'scene.help.listen_voice' : enabled === false ? 'scene.help.listen_off' : voice === false ? 'scene.help.listen_text' : null;
  const triggers: Record<string, MessageKey> = {
    off: 'scene.help.speak_off',
    hold: 'settings.val.hold',
    toggle: 'settings.val.toggle',
    live: 'settings.val.live',
  };
  const how = typeof trigger === 'string' ? triggers[trigger] : undefined;
  let speak = how ? t(how) : t('scene.help.unchanged');
  // 只有写进这两句话的设置才不再计数。
  const described = new Set<string>(listen ? ['listen.enabled', 'listen.voice'] : []);
  if (how) described.add('speak.trigger');
  if (how && trigger !== 'off') {
    if (typeof confirm === 'boolean') {
      speak += `，${t(confirm ? 'scene.help.confirm' : 'scene.help.direct')}`;
      described.add('speak.confirm');
    }
    if (set.get('speak.output') === 'voice') described.add('speak.output');
  }
  return {
    listen: listen ? t(listen) : t('scene.help.unchanged'),
    speak,
    extra: [...set.keys()].filter((k) => !described.has(k)).length,
  };
}
