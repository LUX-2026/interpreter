import { describe, expect, it } from 'vitest';
import { LANG_OPTIONS, LANG_OPTIONS_ALL, langEnabled } from './languages';

const files = import.meta.glob('../../../../../spec/languages.json', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

describe('语言下拉数据', () => {
  it('与 spec/languages.json 里已启用的语言一致（新增语言只改 spec 与此镜像）', () => {
    const text = Object.values(files)[0];
    expect(text).toBeTruthy();
    const spec = JSON.parse(text ?? '{}') as {
      languages: { code: string; name_native: string; enabled: boolean; verified: boolean; local_verified: boolean; cloud_supported: boolean }[];
    };
    const enabled = spec.languages.filter((l) => l.enabled).map((l) => ({ code: l.code, name: l.name_native }));
    expect(LANG_OPTIONS.map((l) => ({ code: l.code, name: l.name }))).toEqual(enabled);
  });

  it('全量镜像与 spec/languages.json 的两层能力标志一致', () => {
    const text = Object.values(files)[0];
    expect(text).toBeTruthy();
    const spec = JSON.parse(text ?? '{}') as {
      languages: { code: string; name_native: string; enabled: boolean; verified: boolean; local_verified: boolean; cloud_supported: boolean }[];
    };
    const all = spec.languages.map((l) => ({
      code: l.code,
      name: l.name_native,
      enabled: l.enabled,
      verified: l.verified,
      localVerified: l.local_verified,
      cloudSupported: l.cloud_supported,
    }));
    expect(LANG_OPTIONS_ALL).toEqual(all);
    const ja = LANG_OPTIONS_ALL.find((l) => l.code === 'ja')!;
    expect(langEnabled(ja, false)).toBe(false);
    expect(langEnabled(ja, true)).toBe(true);
  });
});
