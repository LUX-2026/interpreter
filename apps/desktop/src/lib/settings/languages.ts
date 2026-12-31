import type { LangOption } from './types';

/** Local-verified languages (always selectable regardless of scheme). */
export const LANG_OPTIONS: LangOption[] = [
  { code: 'zh', name: '中文', enabled: true, verified: true, localVerified: true, cloudSupported: true },
  { code: 'en', name: 'English', enabled: true, verified: true, localVerified: true, cloudSupported: true },
];

/** All registered languages (local-verified + cloud-supported). */
export const LANG_OPTIONS_ALL: LangOption[] = [
  ...LANG_OPTIONS,
  { code: 'ja', name: '日本語', enabled: false, verified: false, localVerified: false, cloudSupported: true },
  { code: 'ko', name: '한국어', enabled: false, verified: false, localVerified: false, cloudSupported: true },
  { code: 'yue', name: '粤语', enabled: false, verified: false, localVerified: false, cloudSupported: true },
  { code: 'es', name: 'Español', enabled: false, verified: false, localVerified: false, cloudSupported: true },
  { code: 'fr', name: 'Français', enabled: false, verified: false, localVerified: false, cloudSupported: true },
  { code: 'de', name: 'Deutsch', enabled: false, verified: false, localVerified: false, cloudSupported: true },
];

/** Whether a language is selectable given whether a cloud scheme is active. */
export const langEnabled = (l: LangOption, cloudActive = false): boolean => {
  if (l.localVerified !== undefined || l.cloudSupported !== undefined) {
    return Boolean(l.localVerified) || (cloudActive && Boolean(l.cloudSupported));
  }
  return l.enabled !== false && l.verified !== false;
};
