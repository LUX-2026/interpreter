// 一个功能一个名字、文案只指向真实存在的控件（spec/ui/01 §3「统一术语」）。
import { describe, expect, it } from 'vitest';
import zh from './zh-CN.json';

const msgs = zh as Record<string, string>;

/** 旧叫法 → 现在唯一的名字。 */
const RETIRED = /旁听|听译|听对方|收听|短语键|重播/;

// 后端直接产出的界面文案不经 zh-CN.json，同一套名字也要守住。
const rust = import.meta.glob(['../../../src-tauri/src/**/*.rs', '../../../../../crates/*/src/**/*.rs'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** 产品代码部分：去掉测试文件、测试模块与行注释。 */
function productLines(path: string, source: string): string[] {
  if (/(\/tests\/|tests?\.rs$)/.test(path)) return [];
  const body = source.split(/#\[cfg\(test\)\]\s*(?=(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))? )?mod \w+\s*\{)/)[0] ?? '';
  return body.split('\n').map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1'));
}

describe('统一叫法', () => {
  it('只截掉内联测试模块；`mod x;` 声明之后的产品代码照查', () => {
    const declared = '#[cfg(test)]\nmod helpers;\nlet a = "甲";';
    const inline = 'let b = "乙";\n#[cfg(test)]\nmod tests {\n  let c = "丙";\n}';
    expect(productLines('src/lib.rs', declared).join()).toContain('甲');
    expect(productLines('src/lib.rs', inline).join()).not.toContain('丙');
  });

  it('zh-CN.json 不再出现旧叫法', () => {
    expect(Object.entries(msgs).filter(([, v]) => RETIRED.test(v))).toEqual([]);
  });

  it('后端文案不再出现旧叫法', () => {
    expect(Object.keys(rust).length).toBeGreaterThan(100);
    const bad = Object.entries(rust).flatMap(([path, source]) =>
      productLines(path, source)
        .filter((l) => RETIRED.test(l))
        .map((l) => `${path}: ${l.trim()}`),
    );
    expect(bad).toEqual([]);
  });
});

describe('文案只指向真实存在的控件', () => {
  it('全停后的两条提示引用恢复按钮的实际标签', () => {
    for (const key of ['quick.toast.panic_done', 'passthrough.next.panic']) {
      expect(msgs[key], key).toContain(`「${msgs['common.resume']}」`);
    }
  });

  it('换回原麦克风的提示引用设置里的麦克风与跟随系统默认', () => {
    expect(msgs['notify.revert_hint']).toContain(`「${msgs['home.device.input']}」`);
    expect(msgs['notify.revert_hint']).toContain(`「${msgs['home.device.follow_input']}」`);
  });
});
