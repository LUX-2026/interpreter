import { afterEach, describe, expect, it } from 'vitest';
import { SUBPAGES } from '$lib/settings/types';
import {
  ADV_SECTIONS,
  SETTINGS_MODALS,
  SETTINGS_TABS,
  currentRoute,
  navigateHash,
  parseRoute,
  routeHash,
  routeString,
} from './navigation';

const R = (page: string, over: Record<string, unknown> = {}) => ({
  page,
  sub: null,
  modal: null,
  tab: null,
  section: null,
  session: null,
  focus: null,
  ...over,
});

afterEach(() => {
  location.hash = '';
});

describe('主窗口路由解析（07 §C-19 / G21）', () => {
  it('新路由全集（Modal 化：settings 默认单页 / 8 个居中弹窗 / adv 二分区）', () => {
    expect(parseRoute('home')).toEqual(R('home'));
    expect(parseRoute('hist')).toEqual(R('hist'));
    expect(parseRoute('hist/minutes')).toEqual(R('hist', { sub: 'minutes' }));
    // 独立体检页删除；旧 status / prep 深链一律归一到设备状态（home），旧后端落点不报错
    expect(parseRoute('status')).toEqual(R('home'));
    expect(parseRoute('status?selftest=run')).toEqual(R('home'));
    expect(parseRoute('prep')).toEqual(R('home'));
    expect(parseRoute('prep?selftest=run')).toEqual(R('home'));
    expect(parseRoute('settings')).toEqual(R('settings'));
    expect(SETTINGS_TABS).toEqual(['adv']);
    expect(SETTINGS_MODALS).toEqual(['models', 'keys', 'scenes', 'terms', 'phrases', 'adv', 'about', 'privacy', 'diagnostics']);

    // Modal 路由
    for (const m of SETTINGS_MODALS) {
      expect(parseRoute(`settings?modal=${m}`)).toEqual(
        R('settings', { modal: m, tab: m === 'adv' ? 'adv' : null }),
      );
    }
    expect(parseRoute('settings?modal=models&focus=models-speak')).toEqual(
      R('settings', { modal: 'models', focus: 'models-speak' }),
    );
    expect(parseRoute('settings?modal=adv&section=link-cloud')).toEqual(
      R('settings', { section: 'link-cloud' }),
    );

    // 旧高级设置路径归一到 modal
    expect(parseRoute('settings/adv')).toEqual(R('settings', { modal: 'adv', tab: 'adv' }));
    for (const section of ADV_SECTIONS) {
      expect(parseRoute(`settings/adv/${section}`)).toEqual(R('settings', { modal: 'adv', tab: 'adv', section }));
    }
    expect(parseRoute('settings/adv/keys')).toEqual(R('settings', { modal: 'keys' }));

    // 旧二级页路径归一到对应 modal / section
    for (const id of ['terms', 'phrases', 'models', 'about', 'scenes']) {
      expect(parseRoute(`settings/sub/${id}`)).toEqual(R('settings', { modal: id }));
    }
    expect(parseRoute('settings/sub/mic-guide')).toEqual(R('settings', { section: 'more' }));
    expect(parseRoute('settings/sub/models?focus=models-speak')).toEqual(
      R('settings', { modal: 'models', focus: 'models-speak' }),
    );
    expect(parseRoute('settings/sub/shortcuts')).toEqual(R('settings', { modal: 'keys' }));
    expect(parseRoute('settings?section=more')).toEqual(R('settings', { section: 'more' }));
    // PACK 横幅「下载语言包」直达默认设置页的语言包弹框。
    expect(parseRoute('settings?section=lang-pack')).toEqual(R('settings', { section: 'lang-pack' }));
    // 云端组的可寻址锚点（首页「去配置」/ 字幕窗「去填写 Key」）直达设置页并打开云端音到音弹框。
    expect(parseRoute('settings?section=link-cloud')).toEqual(
      R('settings', { section: 'link-cloud' }),
    );
    expect(parseRoute('settings/sub/nope')).toBeNull();
  });

  it('带/不带 #/ 都能解析（location.hash 与 quick://open 同一套）', () => {
    expect(parseRoute('#/prep?selftest=run')).toEqual(R('home'));
    expect(parseRoute('#/settings/keys')).toEqual(R('settings', { modal: 'keys' }));
    expect(parseRoute('/home')).toEqual(R('home'));
  });

  it('旧 status / prep 的查询串不再产生独立页或自测入口', () => {
    expect(parseRoute('status?selftest=nope&x=1')).toEqual(R('home'));
    expect(parseRoute('status?x=1&selftest=run')).toEqual(R('home'));
    expect(parseRoute('home?selftest=run')).toEqual(R('home'));
  });

  it('定位参数 focus（spec/ipc/09 / 票 A4）：home 携带原值；空串按未给；其余查询串忽略', () => {
    expect(parseRoute('home?focus=listen_source')).toEqual(R('home', { focus: 'listen_source' }));
    expect(parseRoute('home?focus=mic&x=1')).toEqual(R('home', { focus: 'mic' }));
    expect(parseRoute('home?focus=')).toEqual(R('home'));
    expect(parseRoute('home?focus=nope')).toEqual(R('home', { focus: 'nope' }));
    expect(parseRoute('hist?focus=mic')).toEqual(R('hist'));
  });

  it('旧值兼容：meeting→home、history→hist、history/minutes|minutes→hist/minutes', () => {
    expect(parseRoute('meeting')).toEqual(R('home'));
    expect(parseRoute('history')).toEqual(R('hist'));
    expect(parseRoute('history/minutes')).toEqual(R('hist', { sub: 'minutes' }));
    expect(parseRoute('minutes')).toEqual(R('hist', { sub: 'minutes' }));
  });

  it('旧标签深链：keys 归到 keys modal，subtitle 归到设置页字幕分区，translate / speak 回默认单页，voice 回设备状态', () => {
    expect(parseRoute('settings/keys')).toEqual(R('settings', { modal: 'keys' }));
    expect(parseRoute('settings/subtitle')).toEqual(R('settings', { section: 'subtitle' }));
    expect(parseRoute('settings/translate')).toEqual(R('settings'));
    expect(parseRoute('settings/translate/hotwords')).toEqual(R('settings', { modal: 'terms' }));
    expect(parseRoute('settings/speak')).toEqual(R('settings'));
    expect(parseRoute('settings/voice')).toEqual(R('home'));
  });

  it('旧高级分区：云端 / 本机 / 热键 / 字幕外观各有归一处；体检 / 模型等回设备状态', () => {
    expect(parseRoute('settings/adv/cloud')).toEqual(R('settings', { section: 'link-cloud' }));
    expect(parseRoute('settings/adv/memory')).toEqual(R('settings', { section: 'minutes' }));
    expect(parseRoute('settings/advanced/memory')).toEqual(R('settings', { section: 'minutes' }));
    for (const id of ['more', 'language', 'subtitle', 'speak', 'minutes', 'content', 'models', 'data', 'help']) {
      expect(parseRoute(`settings?section=${id}`)).toEqual(R('settings', { section: id }));
    }
    expect(parseRoute('settings/adv/auto')).toEqual(R('settings', { modal: 'adv', tab: 'adv', section: 'local' }));
    expect(parseRoute('settings/adv/hotkeys')).toEqual(R('settings', { modal: 'keys' }));
    expect(parseRoute('settings/adv/look')).toEqual(R('settings', { section: 'subtitle' }));
    expect(parseRoute('settings/adv/speakers')).toEqual(R('settings', { section: 'subtitle' }));
    expect(parseRoute('settings/adv/more')).toEqual(R('settings', { section: 'more' }));
    expect(parseRoute('settings/adv/about')).toEqual(R('settings', { modal: 'about' }));
    expect(parseRoute('settings/adv/devices')).toEqual(R('settings', { section: 'more' }));
    for (const old of ['capability', 'diagnostics', 'downloads']) {
      expect(parseRoute(`settings/adv/${old}`), old).toEqual(R('home'));
    }
    // 源层不做的旧分区（隐私 / 备份 / 会议检测 / 卸载 / 用量 / 场景…）回默认设置页，不 404。
    for (const old of ['privacy', 'backup', 'meeting', 'uninstall', 'usage', 'scenes']) {
      expect(parseRoute(`settings/adv/${old}`), old).toEqual(R('settings'));
    }
    // 后端旧落点 `settings/advanced` 与 `settings/adv` 同一页。
    expect(parseRoute('settings/advanced')).toEqual(R('settings', { modal: 'adv', tab: 'adv' }));
  });

  it('旧 14 子页落到最接近的有效页（不 404）', () => {
    const expectMap: Record<(typeof SUBPAGES)[number], ReturnType<typeof R>> = {
      ai: R('settings', { section: 'language' }),
      scenes: R('settings', { modal: 'scenes' }),
      voice: R('home'),
      overlay: R('settings', { section: 'subtitle' }),
      hotkeys: R('settings', { modal: 'keys' }),
      hotwords: R('settings', { modal: 'terms' }),
      phrases: R('settings', { modal: 'phrases' }),
      history: R('settings'),
      models: R('settings', { modal: 'models' }),
      speakers: R('settings', { section: 'subtitle' }),
      diagnostics: R('home'),
      auto: R('settings', { modal: 'adv', tab: 'adv', section: 'local' }),
      usage: R('settings'),
      uninstall: R('settings'),
    };
    for (const sub of SUBPAGES) {
      expect(parseRoute(`settings/${sub}`), sub).toEqual(expectMap[sub]);
    }
  });

  it('兼容 QuickOpen 对象形状（样例 quick_open.json）', () => {
    expect(parseRoute({ window: 'main', route: 'settings/scenes' })).toEqual(R('settings', { modal: 'scenes' }));
    expect(parseRoute({ window: 'main', route: 'settings/keys' })).toEqual(R('settings', { modal: 'keys' }));
  });

  it('未知或非法载荷返回 null（调用方只打开主窗口，不报错）', () => {
    for (const bad of ['settings/nope', '', 'diag', 'foo', 'home/x', 'hist/foo', 'prep/x', 'status/x', 42, null, undefined, {}]) {
      expect(parseRoute(bad)).toBeNull();
    }
  });

  it('routeString 与 parseRoute 往返一致（只写 canonical）', () => {
    for (const s of [
      'home',
      'home?focus=listen_source',
      'hist',
      'hist?session=7',
      'hist/minutes',
      'settings',
      'settings?modal=adv',
      'settings?section=link-cloud',
      'settings?modal=keys',
      'settings?section=subtitle',
      'settings?section=language',
      'settings?modal=terms',
      'settings?modal=phrases',
      'settings?modal=models',
      'settings?modal=models&focus=models-speak',
      'settings?modal=about',
      'settings?modal=scenes',
      'settings?section=more',
      'settings?section=lang-pack',
    ]) {
      const r = parseRoute(s);
      expect(r && routeString(r), s).toBe(s);
    }
  });
});

describe('location.hash 路由机制', () => {
  it('navigateHash 写 hash，currentRoute 读回；无 hash / 无法识别 = 首页', () => {
    expect(currentRoute().page).toBe('home');
    navigateHash(parseRoute('prep?selftest=run')!);
    expect(location.hash).toBe('#/home');
    expect(currentRoute()).toEqual(R('home'));
    location.hash = '#/whatever';
    expect(currentRoute().page).toBe('home');
  });

  it('routeHash 写 canonical（旧 keys 深链变 keys modal）；同一 hash 不重复写（不堆历史）', () => {
    const r = parseRoute('settings/keys')!;
    expect(routeHash(r)).toBe('#/settings?modal=keys');
    navigateHash(r);
    const len = history.length;
    navigateHash(r);
    expect(history.length).toBe(len);
  });
});
