// 主窗口路由（07 §C-19 / G21，唯一定义）：`home | hist | settings[?modal=<id>][&section=<sec>][&focus=<f>]`。
// 左栏恒定三项「设备状态 / 历史记录 / 设置」；设置二级/高级页统一通过居中 Modal 打开。
// 旧 `status` / `prep` 深链一律解析为 `home`；旧 `settings/sub/<id>`、`settings/adv[/<section>]` 等深链一律归一到 `page: 'settings'` + `modal`。
import { isSettingsSubpage, SUBPAGES } from '$lib/settings/types';

export type MainPageId = 'home' | 'hist' | 'settings';

/** 高级设置固定二分区（主窗口 §4.6.6）：本机服务 / 通用。 */
export const ADV_SECTIONS = ['local', 'general'] as const;
export type AdvSection = (typeof ADV_SECTIONS)[number];

/** 设置页 Modal 标识（统一居中弹窗，不再使用全屏二级页/高级页）。 */
export const SETTINGS_MODALS = ['models', 'keys', 'scenes', 'terms', 'phrases', 'adv', 'about', 'privacy', 'diagnostics'] as const;
export type SettingsModalId = (typeof SETTINGS_MODALS)[number];
export function isSettingsModal(s: string): s is SettingsModalId {
  return (SETTINGS_MODALS as readonly string[]).includes(s);
}

/** 兼容旧类型名：仅 `adv`。 */
export const SETTINGS_TABS = ['adv'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export interface MainRoute {
  page: MainPageId;
  /** 仅 hist：`minutes` = 纪要标签。 */
  sub: 'minutes' | null;
  /** 仅 settings：当前打开的居中 Modal 弹窗。 */
  modal: SettingsModalId | null;
  /** 仅 settings：当 `modal === 'adv'` 时为 `'adv'`，其余为 `null`。 */
  tab: SettingsTab | null;
  /** 设置页分区锚点：`more` / `lang-pack` / `link-cloud` / `language` / `subtitle` 或高级弹窗内分区之一。 */
  section: string | null;
  /** 仅 hist：`hist?session=<id>` 直达并选中某一场（FT-106 菜单「本场已保存 · 查看」）。 */
  session: number | null;
  /**
   * `home?focus=<target>` 或 `settings?modal=models&focus=<models-listen|models-speak|models-helper>`。
   * 主窗口/弹窗滚到该行/组并短暂高亮；未识别的值只导航、不滚动、不报错。
   */
  focus: string | null;
}

const isAdvSection = (s: string): s is AdvSection => (ADV_SECTIONS as readonly string[]).includes(s);
const isAdvPage = (s: string): boolean => s === 'adv' || s === 'advanced';
/** 设置页分组锚点（`sec-<id>`）加上打开弹框的几个落点。 */
const PAGE_SECTIONS = new Set([
  'more',
  'language',
  'subtitle',
  'speak',
  'minutes',
  'content',
  'models',
  'data',
  'help',
  'lang-pack',
  'link-text',
  'link-cloud',
]);

const route = (page: MainPageId, over: Partial<MainRoute> = {}): MainRoute => ({
  page,
  sub: null,
  modal: null,
  tab: null,
  section: null,
  session: null,
  focus: null,
  ...over,
});

/** 旧高级分区 → 最接近的有效 Modal / 分区。不让深链 404。 */
function legacyAdvTarget(section: string, focus: string | null = null): MainRoute {
  if (section === 'keys') return route('settings', { modal: 'keys', focus });
  if (isAdvSection(section)) return route('settings', { modal: 'adv', tab: 'adv', section, focus });
  switch (section) {
    case 'hotkeys':
    case 'temp':
    case 'phrase':
      return route('settings', { modal: 'keys', focus });
    case 'subtitle':
    case 'content':
    case 'look':
    case 'position':
    case 'speakers':
      return route('settings', { section: 'subtitle', focus });
    case 'memory':
      return route('settings', { section: 'minutes', focus });
    case 'link-cloud':
    case 'cloud':
      return route('settings', { section: 'link-cloud', focus });
    case 'auto':
      return route('settings', { modal: 'adv', tab: 'adv', section: 'local', focus });
    case 'more':
    case 'devices':
      return route('settings', { section: 'more', focus });
    case 'about':
      return route('settings', { modal: 'about', focus });
    case 'capability':
    case 'diagnostics':
    case 'downloads':
      return route('home');
    default:
      return route('settings');
  }
}

/** 旧 14 子页 → 最接近的有效 Modal / 页面。 */
function legacySubTarget(sub: string, focus: string | null = null): MainRoute {
  switch (sub) {
    case 'ai':
      return route('settings', { section: 'language', focus });
    case 'terms':
    case 'phrases':
    case 'about':
    case 'scenes':
    case 'models':
      return route('settings', { modal: sub as SettingsModalId, focus });
    case 'mic-guide':
      return route('settings', { section: 'more', focus });
    case 'hotwords':
      return route('settings', { modal: 'terms', focus });
    case 'overlay':
    case 'speakers':
      return route('settings', { section: 'subtitle', focus });
    case 'hotkeys':
      return route('settings', { modal: 'keys', focus });
    case 'voice':
    case 'diagnostics':
      return route('home');
    case 'auto':
      return route('settings', { modal: 'adv', tab: 'adv', section: 'local', focus });
    default:
      return route('settings');
  }
}

/** 载荷是路由字符串（后端事件 / `location.hash`），也兼容 `{window, route}` 对象（QuickOpen）。带/不带 `#/` 均可。 */
export function parseRoute(payload: unknown): MainRoute | null {
  let raw =
    typeof payload === 'string'
      ? payload
      : payload && typeof payload === 'object' && typeof (payload as { route?: unknown }).route === 'string'
        ? (payload as { route: string }).route
        : '';
  raw = raw.trim().replace(/^#?\/?/, '');
  const q = raw.indexOf('?');
  const query = q >= 0 ? raw.slice(q + 1) : '';
  const path = (q >= 0 ? raw.slice(0, q) : raw).replace(/\/+$/, '');
  const params = new URLSearchParams(query);
  const rawSession = params.get('session');
  const session = rawSession && /^\d+$/.test(rawSession) ? Number(rawSession) : null;
  const rawFocus = (params.get('focus') ?? '').trim();
  const focus = rawFocus !== '' ? rawFocus : null;
  const seg = path.split('/');
  const head = seg[0] ?? '';
  if (head === 'home' || head === 'meeting') {
    return seg.length === 1 ? route('home', { focus }) : null;
  }
  if (head === 'hist' || head === 'history' || head === 'minutes') {
    const rest = head === 'minutes' ? 'minutes' : (seg[1] ?? '');
    if (seg.length > 2 || (head === 'minutes' && seg.length > 1)) return null;
    if (rest === 'minutes') return route('hist', { sub: 'minutes' });
    return rest === '' ? route('hist', { session }) : null;
  }
  if (head === 'status' || head === 'prep') return seg.length === 1 ? route('home') : null;
  if (head === 'settings') {
    const second = seg[1];
    if (second === undefined) {
      const modalParam = (params.get('modal') ?? '').trim();
      const section = params.get('section')?.trim() ?? null;
      if (modalParam === 'adv' && (section === 'link-cloud' || section === 'link-text')) {
        return route('settings', { section, focus });
      }
      if (isSettingsModal(modalParam)) {
        return route('settings', {
          modal: modalParam,
          tab: modalParam === 'adv' ? 'adv' : null,
          section: section && section !== '' ? section : null,
          focus,
        });
      }
      return route('settings', {
        section: section && PAGE_SECTIONS.has(section) ? section : null,
        focus,
      });
    }
    // 设置二级页 `settings/sub/<id>` → 映射为 settings + modal
    if (second === 'sub') {
      const id = seg[2];
      if (seg.length === 3 && id === 'shortcuts') return route('settings', { modal: 'keys', focus });
      if (seg.length === 3 && id === 'mic-guide') return route('settings', { section: 'more', focus });
      if (seg.length === 3 && id && isSettingsSubpage(id)) return route('settings', { modal: id as SettingsModalId, focus });
      return null;
    }
    // 高级设置：`settings/adv[/<section>]` → 映射为 settings + modal: 'adv'（或 keys）
    if (isAdvPage(second)) {
      const section = seg.slice(2).join('/');
      if (section === '') return route('settings', { modal: 'adv', tab: 'adv', focus });
      return legacyAdvTarget(section, focus);
    }
    // 旧标签深链
    if (second === 'keys') return route('settings', { modal: 'keys', focus });
    if (second === 'subtitle') return route('settings', { section: 'subtitle', focus });
    if (second === 'translate') return seg[2] === 'hotwords' ? route('settings', { modal: 'terms', focus }) : route('settings');
    if (second === 'speak') return route('settings');
    if (second === 'voice') return route('home');
    // 旧 14 子页（`settings/<子页>`）
    if (seg.length === 2 && (SUBPAGES as readonly string[]).includes(second)) return legacySubTarget(second, focus);
  }
  return null;
}

/** 路由 → 规范字符串（不带 `#/`）。 */
export function routeString(r: MainRoute): string {
  if (r.page === 'hist') {
    if (r.sub === 'minutes') return 'hist/minutes';
    return r.session !== null ? `hist?session=${r.session}` : 'hist';
  }
  if (r.page === 'settings') {
    const qs = new URLSearchParams();
    if (r.modal) {
      qs.set('modal', r.modal);
      if (r.section) qs.set('section', r.section);
      if (r.focus) qs.set('focus', r.focus);
      return `settings?${qs.toString()}`;
    }
    if (r.section && PAGE_SECTIONS.has(r.section)) qs.set('section', r.section);
    if (r.focus) qs.set('focus', r.focus);
    const s = qs.toString();
    return s ? `settings?${s}` : 'settings';
  }
  return r.focus ? `home?focus=${encodeURIComponent(r.focus)}` : 'home';
}

export const routeHash = (r: MainRoute): string => `#/${routeString(r)}`;

/** 主窗口导航：写 `location.hash`（`replace` = 标签切换，不堆历史）。已在该 hash 时不重复写，由调用方直接渲染。 */
export function navigateHash(r: MainRoute, replace = false): void {
  const h = routeHash(r);
  if (typeof location === 'undefined' || location.hash === h) return;
  if (replace) location.replace(h);
  else location.hash = h;
}

/** 当前 `location.hash` 解析；无 hash 或无法识别 = 首页。 */
export function currentRoute(): MainRoute {
  return (typeof location !== 'undefined' ? parseRoute(location.hash) : null) ?? route('home');
}
