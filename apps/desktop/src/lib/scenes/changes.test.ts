import { describe, expect, it } from 'vitest';
import { formatValue } from './changes';

interface NodeFs {
  readFileSync(p: URL, enc: 'utf8'): string;
}
const nodeFs = (await import(/* @vite-ignore */ 'node:fs'.slice(0))) as unknown as NodeFs;
const here = import.meta.url;
type Node = { enum?: unknown[]; properties?: Record<string, Node> };
const schema = JSON.parse(nodeFs.readFileSync(new URL('../../../../../spec/config.schema.json', here), 'utf8')) as Node;
const sceneRs = nodeFs.readFileSync(new URL('../../../../../crates/core/src/scene.rs', here), 'utf8');

/** 方案白名单 = `Group::keys` 里的字符串字面量。 */
const whitelist = [...sceneRs.split('pub const fn keys')[1]!.split('pub fn whitelist')[0]!.matchAll(/"([a-z_.]+)"/g)].map((m) => m[1]!);

function enumOf(key: string): unknown[] {
  let node: Node | undefined = schema;
  for (const part of key.split('.')) node = node?.properties?.[part];
  return node?.enum ?? [];
}

describe('常用方案预览的取值', () => {
  it('每个可改键的每个枚举值都给人话，不露原始值', () => {
    expect(whitelist.length).toBeGreaterThan(20);
    const raw = whitelist.flatMap((key) =>
      enumOf(key).filter((v) => typeof v === 'string' && formatValue(key, v) === v).map((v) => `${key}=${String(v)}`),
    );
    expect(raw).toEqual([]);
  });
});
