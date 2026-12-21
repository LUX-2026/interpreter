import { describe, expect, it } from 'vitest';
import { minutesRouteConfigured, summaryProviderId } from './readiness';

// `minutesRouteConfigured` 的四种来源：minutes 自身路由、translate 路由兜底、本机 LLM、null 配置。
// 契约夹具里的 `minutes_router_ok` 是路由器层事实（Rust 侧断言），不是本函数的镜像，故在此单测。

const cloud = { kind: 'openai', base_url: 'https://api.example.com/v1', model: 'gpt-x', api_key: 'k' };
const cloudNoKey = { kind: 'openai', base_url: 'https://api.example.com/v1', model: 'gpt-x', api_key: '' };
const ollama = { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen' };

function cfg(over: Record<string, unknown>): Record<string, unknown> {
  return {
    llm: {
      backends: { c1: cloud, o1: ollama },
      tasks: {
        translate: { mode: 'cloud', primary: 'c1', fallback: '' },
        minutes: { follow: false, mode: 'cloud', primary: 'c1', fallback: '' },
      },
      local: { primary: '' },
    },
    ...over,
  };
}

describe('minutesRouteConfigured', () => {
  it('null 配置不可用', () => {
    expect(minutesRouteConfigured(null)).toBe(false);
    expect(minutesRouteConfigured(undefined)).toBe(false);
  });

  it('minutes 自身路由已配好（follow=false）时可用', () => {
    expect(minutesRouteConfigured(cfg({}))).toBe(true);
  });

  it('minutes 自身未配好时回退到 translate 路由', () => {
    const config = cfg({
      llm: {
        backends: { c1: cloud, o1: ollama },
        tasks: {
          translate: { mode: 'cloud', primary: 'c1', fallback: '' },
          minutes: { follow: false, mode: 'cloud', primary: 'c9', fallback: '' },
        },
        local: { primary: '' },
      },
    });
    expect(minutesRouteConfigured(config)).toBe(true);
  });

  it('minutes 与 translate 都未配好时回退到本机 LLM', () => {
    const config = cfg({
      llm: {
        backends: { c1: cloudNoKey, o1: ollama },
        tasks: {
          translate: { mode: 'cloud', primary: 'c1', fallback: '' },
          minutes: { follow: false, mode: 'cloud', primary: 'c1', fallback: '' },
        },
        local: { primary: 'o1' },
      },
    });
    expect(minutesRouteConfigured(config)).toBe(true);
  });

  it('follow=true 时只看 translate 路由，minutes 自身配好也不算', () => {
    const config = cfg({
      llm: {
        backends: { c1: cloud, o1: ollama },
        tasks: {
          translate: { mode: 'cloud', primary: 'c9', fallback: '' },
          minutes: { follow: true, mode: 'cloud', primary: 'c1', fallback: '' },
        },
        local: { primary: '' },
      },
    });
    expect(minutesRouteConfigured(config)).toBe(false);
  });

  it('全未配置时不可用', () => {
    const config = cfg({
      llm: {
        backends: { c1: cloudNoKey, o1: ollama },
        tasks: {
          translate: { mode: 'cloud', primary: 'c1', fallback: '' },
          minutes: { follow: false, mode: 'cloud', primary: 'c1', fallback: '' },
        },
        local: { primary: '' },
      },
    });
    expect(minutesRouteConfigured(config)).toBe(false);
  });

  it('summaryProviderId 按 minutes -> translate -> local 顺序解析并排除 system_mt', () => {
    const dedicated = cfg({
      llm: {
        backends: { c1: cloud, o1: ollama },
        tasks: {
          translate: { mode: 'cloud', primary: 'c1', fallback: '' },
          minutes: { enabled: true, follow: false, mode: 'local', primary: 'o1', fallback: '' },
        },
        local: { primary: 'o1' },
      },
    });
    expect(summaryProviderId(dedicated)).toBe('o1');

    const minutesOff = cfg({
      llm: {
        backends: { c1: cloud, o1: ollama },
        tasks: {
          translate: { mode: 'cloud', primary: 'c1', fallback: '' },
          minutes: { enabled: false, follow: false, mode: 'local', primary: 'o1', fallback: '' },
        },
        local: { primary: 'o1' },
      },
    });
    expect(summaryProviderId(minutesOff)).toBe('c1');

    const sysMtFallback = cfg({
      llm: {
        backends: { o1: ollama, sys: { kind: 'system_mt', model: '' } },
        tasks: {
          translate: { mode: 'local', primary: 'sys', fallback: '' },
          minutes: { follow: true, mode: 'cloud', primary: 'c1', fallback: '' },
        },
        local: { primary: 'o1' },
      },
    });
    expect(summaryProviderId(sysMtFallback)).toBe('o1');

    const onlySysMt = cfg({
      llm: {
        backends: { sys: { kind: 'system_mt', model: '' } },
        tasks: {
          translate: { mode: 'local', primary: 'sys', fallback: '' },
          minutes: { follow: true, mode: 'cloud', primary: 'c1', fallback: '' },
        },
        local: { primary: 'sys' },
      },
    });
    expect(summaryProviderId(onlySysMt)).toBeNull();
  });
});
