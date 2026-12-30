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
