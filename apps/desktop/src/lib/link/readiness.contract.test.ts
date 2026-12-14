import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import defaults from '$lib/settings/defaults.generated.json';
import {
  aiConfigured,
  localRouteConfigured,
  textRouteConfigured,
} from './readiness';

interface ContractCase {
  id: string;
  description: string;
  apply_schema_defaults?: boolean;
  config: Record<string, unknown>;
  expected: {
    ai_configured: boolean;
    local_text_configured: boolean;
    cloud_text_configured: boolean;
    translate_router_ok: boolean;
    minutes_router_ok: boolean;
  };
}

interface ContractFixture {
  version: number;
  cases: ContractCase[];
}

function loadFixture(): ContractFixture {
  const hit = [
    join(process.cwd(), 'spec/fixtures/llm_readiness_contract.json'),
    join(process.cwd(), '../../spec/fixtures/llm_readiness_contract.json'),
  ].find(existsSync);
  expect(hit, `找不到 spec/fixtures/llm_readiness_contract.json（cwd=${process.cwd()}）`).toBeTruthy();
  return JSON.parse(readFileSync(hit as string, 'utf8')) as ContractFixture;
}

function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const prev = out[k];
    if (
      v !== null &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      prev !== null &&
      typeof prev === 'object' &&
      !Array.isArray(prev)
    ) {
      out[k] = deepMerge(prev as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

describe('llm_readiness_contract.json', () => {
  const fixture = loadFixture();

  it.each(fixture.cases)('$id: $description', (c) => {
    const config = c.apply_schema_defaults
      ? deepMerge(defaults as Record<string, unknown>, c.config)
      : c.config;

    expect(aiConfigured(config), `${c.id}: aiConfigured`).toBe(c.expected.ai_configured);
    expect(localRouteConfigured(config), `${c.id}: localRouteConfigured`).toBe(c.expected.local_text_configured);
    expect(textRouteConfigured(config), `${c.id}: textRouteConfigured`).toBe(c.expected.cloud_text_configured);
    // `minutes_router_ok` is a router-level fact asserted by the Rust side
    // (quick_run/tests/tray_state.rs); the UI-side `minutesRouteConfigured` has its own
    // unit tests in readiness.minutes.test.ts.
  });
});
