import { describe, expect, it } from 'vitest';
import type { CloudStatusDto } from '$lib/bindings';
import {
  aiConfigured,
  cloudLinkReady,
  directionReadiness,
  textRouteConfigured,
} from './readiness';
import { translateInlineState } from '$lib/settings/ai/logic';

function cloudStatus(
  over: Partial<Record<'gemini' | 'doubao', { available: boolean; reason: string | null }>> = {},
): CloudStatusDto {
  return {
    providers: {
      gemini: over.gemini ?? { available: true, reason: null },
      doubao: over.doubao ?? { available: false, reason: 'key_missing' },
    },
  };
}

describe('readiness 4 个配置就绪 Bug 回归测试', () => {
  describe('Bug 1: cloud 音到音需校验 cloudStatus 与隐私告知同意', () => {
    const baseCloud = {
      link: {
        listen: { scheme: 'cloud' },
        speak: { scheme: 'cloud' },
        cloud: {
          provider: 'gemini',
          consent: { gemini: true, doubao: false },
        },
      },
      llm: { backends: {}, tasks: { translate: { mode: 'cloud', primary: '', fallback: null } } },
    };

    it('cloudLinkReady: 未知 cloudStatus、不可用、未同意隐私告知均返回 false', () => {
      expect(cloudLinkReady(baseCloud, null)).toBe(false);
      expect(cloudLinkReady(baseCloud, undefined)).toBe(false);
      expect(cloudLinkReady(baseCloud, cloudStatus({ gemini: { available: false, reason: 'api_key_missing' } }))).toBe(false);
      expect(
        cloudLinkReady(
          {
            ...baseCloud,
            link: { ...baseCloud.link, cloud: { provider: 'gemini', consent: { gemini: false } } },
          },
          cloudStatus(),
        ),
      ).toBe(false);
      expect(cloudLinkReady(baseCloud, cloudStatus())).toBe(true);
    });

    it('aiConfigured: 双方向 cloud 缺密钥或未同意告知时返回 false', () => {
      expect(aiConfigured(baseCloud, null)).toBe(false);
      expect(aiConfigured(baseCloud, cloudStatus({ gemini: { available: false, reason: 'api_key_missing' } }))).toBe(false);
      expect(
        aiConfigured(
          {
            ...baseCloud,
            link: { ...baseCloud.link, cloud: { provider: 'gemini', consent: { gemini: false } } },
          },
          cloudStatus(),
        ),
      ).toBe(false);
      expect(aiConfigured(baseCloud, cloudStatus())).toBe(true);
    });
  });

  describe('Bug 2: 结构化原因区分 local_unset / local_incomplete / cloud_text_missing_key / cloud_text_incomplete / cloud_realtime_unconfigured', () => {
    it('纯本地空 primary 返回 local_unset，Ollama 缺地址或模型返回 local_incomplete', () => {
      const localUnset = {
        link: { listen: { scheme: 'local' }, speak: { scheme: 'local' } },
        llm: { local: { primary: '' }, backends: {}, tasks: { translate: { mode: 'local', primary: '', fallback: null } } },
      };
      expect(directionReadiness(localUnset, null, 'listen')).toMatchObject({
        method: 'local',
        ready: false,
        reason: 'local_unset',
      });
      const inlineUnset = translateInlineState(localUnset, false, null);
      expect(inlineUnset?.kind).toBe('missing_key');
      expect(inlineUnset?.text).not.toBe('还没填密钥');

      const ollamaIncomplete = {
        link: { listen: { scheme: 'local' }, speak: { scheme: 'local' } },
        llm: {
          local: { primary: 'ollama' },
          backends: { ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: '' } },
          tasks: { translate: { mode: 'local', primary: 'ollama', fallback: null } },
        },
      };
      expect(directionReadiness(ollamaIncomplete, null, 'listen')).toMatchObject({
        method: 'local',
        ready: false,
        reason: 'local_incomplete',
      });
      const inlineIncomplete = translateInlineState(ollamaIncomplete, false, null);
      expect(inlineIncomplete?.kind).toBe('missing_key');
      expect(inlineIncomplete?.text).not.toBe('还没填密钥');
    });

    it('云端文字缺 Key 返回 cloud_text_missing_key，缺地址/模型返回 cloud_text_incomplete', () => {
      const noKey = {
        link: { listen: { scheme: 'text' }, speak: { scheme: 'text' } },
        llm: {
          backends: { deepseek: { kind: 'deepseek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '' } },
          tasks: { translate: { mode: 'cloud', primary: 'deepseek', fallback: null } },
        },
      };
      expect(directionReadiness(noKey, null, 'listen')).toMatchObject({
        method: 'text',
        ready: false,
        reason: 'cloud_text_missing_key',
      });

      const noModel = {
        link: { listen: { scheme: 'text' }, speak: { scheme: 'text' } },
        llm: {
          backends: { openai: { kind: 'openai_compat', base_url: 'https://api.openai.com/v1', model: '', api_key: '********' } },
          tasks: { translate: { mode: 'cloud', primary: 'openai', fallback: null } },
        },
      };
      expect(directionReadiness(noKey, null, 'speak')).toMatchObject({ reason: 'cloud_text_missing_key' });
      expect(directionReadiness(noModel, null, 'listen')).toMatchObject({
        method: 'text',
        ready: false,
        reason: 'cloud_text_incomplete',
      });
    });

    it('云端音到音不可用返回 cloud_realtime_unconfigured', () => {
      const cfg = {
        link: {
          listen: { scheme: 'cloud' },
          speak: { scheme: 'cloud' },
          cloud: { provider: 'gemini', consent: { gemini: true } },
        },
        llm: {},
      };
      expect(directionReadiness(cfg, cloudStatus({ gemini: { available: false, reason: 'api_key_missing' } }), 'listen')).toMatchObject({
        method: 'cloud',
        ready: false,
        reason: 'cloud_realtime_unconfigured',
      });
    });
  });

  describe('Bug 3: 双方向混搭独立判定', () => {
    it('listen=local(已配) + speak=text(未配) 时两个方向各自给出准确结果', () => {
      const cfg = {
        link: { listen: { scheme: 'local' }, speak: { scheme: 'text' } },
        llm: {
          local: { primary: 'ollama' },
          backends: {
            ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen3:4b' },
            deepseek: { kind: 'deepseek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '' },
          },
          tasks: { translate: { mode: 'cloud', primary: 'deepseek', fallback: null } },
        },
      };
      expect(directionReadiness(cfg, null, 'listen')).toMatchObject({ ready: true, reason: 'ready', backendId: 'ollama' });
      expect(directionReadiness(cfg, null, 'speak')).toMatchObject({ ready: false, reason: 'cloud_text_missing_key', backendId: 'deepseek' });
      expect(aiConfigured(cfg, null)).toBe(false);
      expect(translateInlineState(cfg, false, null)).toMatchObject({ kind: 'missing_key', text: '还没填密钥' });
    });

    it('listen=local(未配) + speak=text(已配) 时不因 speak 已配而误报就绪', () => {
      const cfg = {
        link: { listen: { scheme: 'local' }, speak: { scheme: 'text' } },
        llm: {
          local: { primary: '' },
          backends: {
            deepseek: { kind: 'deepseek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '********' },
          },
          tasks: { translate: { mode: 'cloud', primary: 'deepseek', fallback: null } },
        },
      };
      expect(directionReadiness(cfg, null, 'listen')).toMatchObject({ ready: false, reason: 'local_unset' });
      expect(directionReadiness(cfg, null, 'speak')).toMatchObject({ ready: true, reason: 'ready' });
      expect(aiConfigured(cfg, null)).toBe(false);
      const inline = translateInlineState(cfg, false, null);
      expect(inline?.kind).toBe('missing_key');
      expect(inline?.text).not.toBe('还没填密钥');
    });
  });

  describe('Bug 4: primary_fallback 且 primary 为空时不允许 system_mt 冒充云端文字就绪', () => {
    it('mode=primary_fallback, primary="", fallback=system_mt 返回 false', () => {
      const cfg = {
        link: { listen: { scheme: 'text' }, speak: { scheme: 'text' } },
        llm: {
          backends: { system_mt: { kind: 'system_mt' } },
          tasks: { translate: { mode: 'primary_fallback', primary: '', fallback: 'system_mt' } },
        },
      };
      expect(textRouteConfigured(cfg)).toBe(false);
      expect(aiConfigured(cfg, null)).toBe(false);
    });

    it('mode=primary_fallback, primary="", fallback=ollama 返回 false（无云端文字后端）', () => {
      const cfg = {
        link: { listen: { scheme: 'text' }, speak: { scheme: 'text' } },
        llm: {
          backends: { ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen3:4b' } },
          tasks: { translate: { mode: 'primary_fallback', primary: '', fallback: 'ollama' } },
        },
      };
      expect(textRouteConfigured(cfg)).toBe(false);
    });

    it('mode=primary_fallback, primary="", fallback=deepseek(有Key) 返回 true', () => {
      const cfg = {
        link: { listen: { scheme: 'text' }, speak: { scheme: 'text' } },
        llm: {
          backends: {
            deepseek: { kind: 'deepseek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '********' },
          },
          tasks: { translate: { mode: 'primary_fallback', primary: '', fallback: 'deepseek' } },
        },
      };
      expect(textRouteConfigured(cfg)).toBe(true);
    });
  });

  describe('边界 1: 纯旁听（speak.mode === "off"）不检查 speak 方向的翻译配置', () => {
    it('speak.mode=off 且 listen=local(已配) + speak=cloud(未配) 时，aiConfigured 与 translateInlineState 均就绪', () => {
      const cfg = {
        speak: { mode: 'off' },
        link: {
          listen: { scheme: 'local' },
          speak: { scheme: 'cloud' },
          cloud: { provider: 'gemini', consent: { gemini: false } },
        },
        llm: {
          local: { primary: 'ollama' },
          backends: {
            ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen3:4b' },
          },
          tasks: { translate: { mode: 'local', primary: 'ollama', fallback: null } },
        },
      };
      expect(aiConfigured(cfg, null)).toBe(true);
      expect(translateInlineState(cfg, false, null)).toMatchObject({
        kind: 'in_use',
        reason: 'ready',
      });
    });

    it('speak.mode=off 且 listen=text(已配) + speak=cloud(未配) 时就绪；speak.mode=hold 时仍拦住', () => {
      const base = {
        link: {
          listen: { scheme: 'text' },
          speak: { scheme: 'cloud' },
          cloud: { provider: 'gemini', consent: { gemini: false } },
        },
        llm: {
          backends: {
            deepseek: { kind: 'deepseek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '********' },
          },
          tasks: { translate: { mode: 'cloud', primary: 'deepseek', fallback: null } },
        },
      };
      expect(aiConfigured({ ...base, speak: { mode: 'off' } }, null)).toBe(true);
      expect(translateInlineState({ ...base, speak: { mode: 'off' } }, false, null)).toMatchObject({
        kind: 'in_use',
        reason: 'ready',
        text: '现在用：deepseek-chat',
      });
      expect(aiConfigured({ ...base, speak: { mode: 'hold' } }, null)).toBe(false);
    });
  });

  describe('边界 2: aiConfigured(config, cloudStatus) 区分 undefined（未传入）与 null/DTO', () => {
    it('未传 cloudStatus（undefined）时仅核对 consent，已同意则返回 true，未同意返回 false；显式传 null 时严格校验并阻断', () => {
      const consented = {
        link: {
          listen: { scheme: 'cloud' },
          speak: { scheme: 'cloud' },
          cloud: { provider: 'gemini', consent: { gemini: true } },
        },
        llm: {},
      };
      const unconsented = {
        link: {
          listen: { scheme: 'cloud' },
          speak: { scheme: 'cloud' },
          cloud: { provider: 'gemini', consent: { gemini: false } },
        },
        llm: {},
      };
      expect(aiConfigured(consented)).toBe(true);
      expect(aiConfigured(unconsented)).toBe(false);
      expect(aiConfigured(consented, null)).toBe(false);
      expect(aiConfigured(consented, cloudStatus({ gemini: { available: false, reason: 'api_key_missing' } }))).toBe(false);
      expect(aiConfigured(consented, cloudStatus({ gemini: { available: true, reason: null } }))).toBe(true);
    });
  });
});
