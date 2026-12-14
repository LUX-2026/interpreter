// 双同传方案（ADR-0020 / 票 05）：两方向独立、运行中 link_state 优先、字幕窗标识四种形态、原因映射。
import { describe, expect, it } from 'vitest';
import type { LinkStateData } from '$lib/bindings';
import {
  DEFAULT_LINK_CONFIG,
  badgeText,
  canConfigure,
  consentPatch,
  directionScheme,
  isMinutesAiConfigured,
  modePatch,
  providerPatch,
  readLinkConfig,
  schemePatch,
  textMethodFromConfig,
  translateCoverage,
  unavailableReason,
} from './scheme';
import { backendFacts, cloudTextBackendUsable, textRouteConfigured } from './readiness';

const cfg = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  link: {
    listen: { scheme: 'local' },
    speak: { scheme: 'local' },
    cloud: {
      provider: 'gemini',
      gemini: { mode: 'translate' },
      doubao: { mode: 's2s' },
    },
    ...over,
  },
});

const state = (over: Partial<LinkStateData>): LinkStateData => ({
  direction: 'listen',
  scheme: 'cloud',
  provider: 'gemini',
  mode: 'translate',
  phase: 'live',
  ...over,
});

describe('link 配置读取', () => {
  it('两方向各读各的 scheme，互不串', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' }, speak: { scheme: 'local' } }));
    expect(view.listenScheme).toBe('cloud');
    expect(view.speakScheme).toBe('local');
  });

  it('缺省 = 本地 / Gemini / translate / s2s', () => {
    expect(readLinkConfig(null)).toEqual(DEFAULT_LINK_CONFIG);
  });
});

describe('翻译方案覆盖（N-1298）', () => {
  it('两方向都本地 / 单方向云端 / 双方向云端', () => {
    expect(translateCoverage(DEFAULT_LINK_CONFIG)).toBe('local');
    expect(translateCoverage({ ...DEFAULT_LINK_CONFIG, listenScheme: 'cloud' })).toBe('listen_cloud');
    expect(translateCoverage({ ...DEFAULT_LINK_CONFIG, speakScheme: 'cloud' })).toBe('speak_cloud');
    expect(translateCoverage({ ...DEFAULT_LINK_CONFIG, listenScheme: 'cloud', speakScheme: 'cloud' })).toBe('both_cloud');
  });
});

describe('两方向独立写入（破坏性自检锚点）', () => {
  it('听写云端只产生 link.listen.scheme，不碰说', () => {
    const p = schemePatch('listen', 'cloud');
    expect(JSON.stringify(p)).not.toContain('speak');
    expect(p).toEqual({ link: { listen: { scheme: 'cloud' } } });
  });

  it('说写本地只产生 link.speak.scheme，不碰听', () => {
    const p = schemePatch('speak', 'local');
    expect(JSON.stringify(p)).not.toContain('listen');
    expect(p).toEqual({ link: { speak: { scheme: 'local' } } });
  });

  it('告知确认一次写入记账 + 本方向，不改另一方向', () => {
    const p = consentPatch('listen', 'gemini', 'cloud');
    expect(p).toEqual({
      link: {
        listen: { scheme: 'cloud' },
        cloud: { provider: 'gemini', consent: { gemini: true } },
      },
    });
    expect(JSON.stringify(p)).not.toContain('speak');
  });

  it('provider / 模式只写链路级键', () => {
    expect(providerPatch('doubao')).toEqual({ link: { cloud: { provider: 'doubao' } } });
    expect(modePatch('doubao', 's2t')).toEqual({ link: { cloud: { doubao: { mode: 's2t' } } } });
  });
});

describe('运行中方案以 link_state 为准', () => {
  it('配置云端但链路已降级为本地 → 显示本地（不停留在配置值）', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' } }));
    expect(directionScheme(view, 'listen', { listen: state({ scheme: 'local', phase: 'live' }) })).toBe('local');
  });

  it('stopped 不算在跑：回落到配置', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' } }));
    expect(directionScheme(view, 'listen', { listen: state({ scheme: 'local', phase: 'stopped' }) })).toBe('cloud');
  });
});

describe('字幕窗方案标识（唯一一处常驻结论）', () => {
  it('两方向都本地 → 本地方案；两方向都云端文字 → 云端文字', () => {
    expect(badgeText(DEFAULT_LINK_CONFIG)).toBe('本地方案');
    expect(badgeText(readLinkConfig(cfg({ listen: { scheme: 'text' }, speak: { scheme: 'text' } })))).toBe('云端文字');
  });

  it('听/说方案不同（本地 vs 云端文字）→ 并列标明两方向', () => {
    expect(badgeText(readLinkConfig(cfg({ listen: { scheme: 'local' }, speak: { scheme: 'text' } })))).toBe(
      '听: 本地 · 说: 云端文字',
    );
    expect(badgeText(readLinkConfig(cfg({ listen: { scheme: 'text' }, speak: { scheme: 'local' } })))).toBe(
      '听: 云端文字 · 说: 本地',
    );
  });

  it('仅旁听云端但本场还没开始 → 听: 云端待开始 · 说: 本地', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' } }));
    expect(badgeText(view)).toBe('听: 云端待开始 · 说: 本地');
  });

  it('仅发言云端但本场还没开始 → 听: 本地 · 说: 云端待开始', () => {
    const view = readLinkConfig(cfg({ speak: { scheme: 'cloud' } }));
    expect(badgeText(view)).toBe('听: 本地 · 说: 云端待开始');
  });

  it('两方向都配置云端但都没开始 → 云端 · 待开始', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' }, speak: { scheme: 'cloud' } }));
    expect(badgeText(view)).toBe('云端 · 待开始');
  });

  it('旁听云端已在跑、说为本地或云端文字 → 并列标明两方向', () => {
    const viewLocal = readLinkConfig(cfg({ listen: { scheme: 'cloud' } }));
    expect(badgeText(viewLocal, { listen: state({}), speak: null })).toBe('听: Gemini · 翻译 · 说: 本地');
    const viewText = readLinkConfig(cfg({ listen: { scheme: 'cloud' }, speak: { scheme: 'text' } }));
    expect(badgeText(viewText, { listen: state({}), speak: null })).toBe('听: Gemini · 翻译 · 说: 云端文字');
  });

  it('两方向都在跑云端 → 云端 · 服务商 · 模式', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' }, speak: { scheme: 'cloud' } }));
    expect(
      badgeText(view, { listen: state({}), speak: state({ direction: 'speak' }) }),
    ).toBe('云端 · Gemini · 翻译');
  });

  it('运行中的 provider / mode 覆盖配置（如换到豆包字幕）', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' } }));
    expect(
      badgeText(view, {
        listen: state({ provider: 'doubao', mode: 's2t' }),
        speak: null,
      }),
    ).toBe('听: 豆包 · 字幕 · 说: 本地');
  });

  it('配置云端但运行时已回本地 → 显示本地，不停留在云端待开始', () => {
    const view = readLinkConfig(cfg({ listen: { scheme: 'cloud' } }));
    expect(badgeText(view, { listen: state({ scheme: 'local', phase: 'live' }), speak: null })).toBe('本地方案');
  });

  it('发言运行时报了云端、听为本地 → 并列标明两方向', () => {
    const view = readLinkConfig(cfg({ speak: { scheme: 'cloud' } }));
    expect(badgeText(view, { listen: null, speak: state({ direction: 'speak' }) })).toBe('听: 本地 · 说: Gemini · 翻译');
  });
});

describe('云端不可用原因', () => {
  it('ADC / Key / 项目 / 模型各有白话', () => {
    expect(unavailableReason('adc_missing')).toBe('未登录 ADC / 未填 Key');
    expect(unavailableReason('api_key_missing')).toBe('未登录 ADC / 未填 Key');
    expect(unavailableReason('project_missing')).toBe('未填写 Gemini 项目');
    expect(unavailableReason('model_missing')).toBe('通用模式需要填写模型');
    expect(unavailableReason('key_missing')).toBe('还没填 Key');
    expect(unavailableReason('not_wired')).toBe('当前版本还没接通');
    expect(unavailableReason(null)).toBeNull();
  });

  it('豆包凭据齐后的配置错误不再冒充缺 Key（批 D 补充）', () => {
    expect(unavailableReason('credential_incomplete')).toBe('豆包凭据没填全：App Key 和 Access Key 要一起填');
    expect(unavailableReason('lang_invalid')).toBe('语言对不支持，请检查我说 / 对方说');
    expect(unavailableReason('s2s_needs_chinese')).toBe('译音模式要求中文在一侧，可改用字幕模式');
    expect(unavailableReason('voice_unsupported')).toBe('该目标语言不支持固定音色，留空即可');
    expect(unavailableReason('voice_unknown')).toBe('音色不认识，请在云端设置里重选');
    expect(unavailableReason('config_invalid')).toBe('云端配置有误，请在云端设置里检查');
    for (const code of ['lang_invalid', 's2s_needs_chinese', 'voice_unsupported', 'voice_unknown', 'config_invalid']) {
      expect(unavailableReason(code)).not.toBe(unavailableReason('key_missing'));
    }
  });

  it('只有凭据 / 项目 / 模式缺口给「去配置」；未接通与语言对没有可配置项', () => {
    expect(canConfigure('adc_missing')).toBe(true);
    expect(canConfigure('key_missing')).toBe(true);
    expect(canConfigure('model_missing')).toBe(true);
    expect(canConfigure('voice_unknown')).toBe(true);
    expect(canConfigure('config_invalid')).toBe(true);
    expect(canConfigure('lang_invalid')).toBe(false);
    expect(canConfigure('not_wired')).toBe(false);
    expect(canConfigure(null)).toBe(false);
  });
});

describe('isMinutesAiConfigured', () => {
  const cloudBackend = { kind: 'openai', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini', api_key: 'sk-1' };
  const ollamaBackend = { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen2.5:7b', api_key: '' };

  it('follow=false 且 minutes 自身未配好时，自动回退检查 translate / 本机 LLM（与后端一致）', () => {
    expect(
      isMinutesAiConfigured({
        llm: {
          backends: {
            deepseek: { kind: 'openai_compat', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '' },
            c1: cloudBackend,
          },
          tasks: {
            translate: { mode: 'cloud', primary: 'c1', fallback: '' },
            minutes: { follow: false, mode: 'cloud', primary: 'deepseek', fallback: '' },
          },
        },
      }),
    ).toBe(true);

    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { ol: ollamaBackend },
          local: { primary: 'ol' },
          tasks: {
            translate: { mode: 'local', primary: 'system_mt', fallback: '' },
            minutes: { follow: false, mode: 'cloud', primary: '', fallback: '' },
          },
        },
      }),
    ).toBe(true);

    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { c1: cloudBackend },
          tasks: {
            translate: { mode: 'local', primary: 'system_mt', fallback: '' },
            minutes: { follow: false, mode: 'cloud', primary: '', fallback: 'c1' },
          },
        },
      }),
    ).toBe(true);
  });

  it('follow=false 且 mode=local / primary_fallback 时支持本机 Ollama/LMStudio 并拒绝 system_mt', () => {
    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { ol: ollamaBackend },
          local: { primary: 'ol' },
          tasks: {
            translate: { mode: 'cloud', primary: '', fallback: '' },
            minutes: { follow: false, mode: 'local', primary: 'ol', fallback: '' },
          },
        },
      }),
    ).toBe(true);

    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { sys: { kind: 'system_mt', base_url: '', model: '', api_key: '' } },
          local: { primary: 'sys' },
          tasks: {
            minutes: { follow: false, mode: 'local', primary: 'sys', fallback: '' },
          },
        },
      }),
    ).toBe(false);

    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { ol: ollamaBackend },
          tasks: {
            minutes: { follow: false, mode: 'primary_fallback', primary: '', fallback: 'ol' },
          },
        },
      }),
    ).toBe(true);
  });

  it('follow=true 时按 translate 任务判定（云端或本机 Ollama，拒绝 system_mt）', () => {
    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { c1: cloudBackend },
          tasks: {
            translate: { mode: 'cloud', primary: 'c1', fallback: '' },
            minutes: { follow: true },
          },
        },
      }),
    ).toBe(true);

    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { ol: ollamaBackend },
          tasks: {
            translate: { mode: 'local', primary: 'ol', fallback: '' },
            minutes: { follow: true },
          },
        },
      }),
    ).toBe(true);

    expect(
      isMinutesAiConfigured({
        llm: {
          backends: {},
          tasks: {
            translate: { mode: 'local', primary: 'system_mt', fallback: '' },
            minutes: { follow: true },
          },
        },
      }),
    ).toBe(false);
  });

  it('follow 缺省（undefined）时按 false 处理：优先查 minutes 自身，未配好时仍回退 translate', () => {
    expect(
      isMinutesAiConfigured({
        llm: {
          backends: { c1: cloudBackend },
          tasks: {
            translate: { mode: 'local', primary: 'system_mt', fallback: '' },
            minutes: { mode: 'cloud', primary: 'c1', fallback: '' },
          },
        },
      }),
    ).toBe(true);
  });
});

describe('readiness 与 scheme 对齐', () => {
  it('空白 api_key 不算 hasKey；空/未知 kind 不算可用云端后端', () => {
    const c = {
      llm: {
        backends: {
          ws: { kind: 'openai_compat', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: '   ' },
          unknownKind: { kind: 'mystery', base_url: 'https://x.test/v1/', model: 'm', api_key: 'sk-1' },
          emptyKind: { kind: '', base_url: 'https://x.test/v1/', model: 'm', api_key: 'sk-1' },
        },
      },
    };
    expect(backendFacts(c, 'ws')?.hasKey).toBe(false);
    expect(cloudTextBackendUsable(c, 'ws')).toBe(false);
    expect(cloudTextBackendUsable(c, 'unknownKind')).toBe(false);
    expect(cloudTextBackendUsable(c, 'emptyKind')).toBe(false);
  });

  it('textRouteConfigured 按 mode 判定：cloud 只看 primary，primary_fallback 看主/备，local 返回 false', () => {
    const cloud = { kind: 'openai_compat', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: 'sk-1' };
    const noKey = { kind: 'openai_compat', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: '' };
    expect(
      textRouteConfigured({
        llm: { backends: { p: noKey, f: cloud }, tasks: { translate: { mode: 'cloud', primary: 'p', fallback: 'f' } } },
      }),
    ).toBe(false);
    expect(
      textRouteConfigured({
        llm: { backends: { p: noKey, f: cloud }, tasks: { translate: { mode: 'primary_fallback', primary: 'p', fallback: 'f' } } },
      }),
    ).toBe(true);
    expect(
      textRouteConfigured({
        llm: { backends: { p: cloud }, tasks: { translate: { mode: 'local', primary: 'p', fallback: '' } } },
      }),
    ).toBe(false);
  });

  it('textMethodFromConfig：mode=local 时不被 primary.kind 盖成 text', () => {
    expect(
      textMethodFromConfig({
        llm: {
          backends: { c1: { kind: 'openai_compat', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: 'sk-1' } },
          tasks: { translate: { mode: 'local', primary: 'c1' } },
        },
      }),
    ).toBe('local');
  });
});
