// 票 13：云端状态与配置读取的 unknown 态，四处界面共用这一份判据与读取入口。
// 原则：显示 = 真值；读不到（尚未返回 / 命令失败 / 超时）= unknown，不冒充「可用 / 未配置 / 默认值 / 旧值」。
import type { CloudStatusDto } from '$lib/bindings';
import { asProvider, cloudConsent, providerStatus } from './scheme';

/** 读取态：loading = 还没返回；ready = 读到真值；failed = 读失败 / 未返回。 */
export type ReadState = 'loading' | 'ready' | 'failed';

/** 云端状态是否有真值：null / undefined = unknown（后端 `cloud_status` 命令本身返回 DTO，不是 Result）。 */
export function cloudStatusKnown(status: CloudStatusDto | null | undefined): status is CloudStatusDto {
  return status !== null && status !== undefined;
}

/** 配置快照是否有真值：只有非 null 的对象才算读到；null / 非对象都不是真值。 */
export function configKnown<T extends Record<string, unknown>>(config: T | null | undefined): config is T {
  return config !== null && config !== undefined && typeof config === 'object';
}

/** 一次 `cloud_status` 读取：失败 / 未返回统一降为 null（unknown），不保留旧值。 */
export async function readCloudStatus(
  read: () => Promise<CloudStatusDto | null | undefined>,
): Promise<CloudStatusDto | null> {
  try {
    return (await read()) ?? null;
  } catch {
    return null;
  }
}

/**
 * 一次 `get_config` 读取：成功且返回对象 = ready；失败 / 未返回 = failed（配置为 null）。
 * 调用方据此决定是否渲染配置区；不得把 null 交给组件当 schema 缺省值。
 */
export async function readConfigOnce(
  read: () => Promise<Record<string, unknown> | null | undefined>,
): Promise<{ state: 'ready'; config: Record<string, unknown> } | { state: 'failed'; config: null }> {
  try {
    const config = await read();
    return configKnown(config) ? { state: 'ready', config } : { state: 'failed', config: null };
  } catch {
    return { state: 'failed', config: null };
  }
}

// ---------------------------------------------------------------------------
// 文字翻译「是否已配置」的唯一判据（P2-4 / P2-5）。
//
// 运行时按方向读 `link.<dir>.scheme`：
// - `local`  → 只读 `llm.local.primary`（空 = 系统翻译兜底），不碰云端文字路由；
// - `text`   → 只读 `llm.tasks.translate`（主 / 备任一可用）；
// - `cloud`  → 音频云腿，不使用文字后端（可用性由 `cloud_status` 单独把关）。
// 首页横幅、托盘、设置页状态点、`现在用` 行都必须复用这里的判据，禁止各写一套。
// 后端 `quick_run.rs::ai_configured` 与这里的 `aiConfigured` 同口径（F 车道同步实现）。
// ---------------------------------------------------------------------------

type ConfigLike = Record<string, unknown> | null | undefined;
type Direction = 'listen' | 'speak';

export type TextMethod = 'local' | 'text' | 'cloud';

export interface BackendFacts {
  id: string;
  kind: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
}

function node(config: ConfigLike, path: string): unknown {
  let cur: unknown = config;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function stringAt(config: ConfigLike, path: string, fallback = ''): string {
  const v = node(config, path);
  return typeof v === 'string' ? v : fallback;
}

/** `llm.backends.<id>` 的真值；不存在返回 null（按完整 key 索引，保留含 `.` 的后端名）。 */
export function backendFacts(config: ConfigLike, id: string): BackendFacts | null {
  if (id === '') return null;
  const backends = node(config, 'llm.backends');
  if (backends === null || typeof backends !== 'object' || Array.isArray(backends)) return null;
  const raw = (backends as Record<string, unknown>)[id];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  return { id, kind: str(o.kind), baseUrl: str(o.base_url), model: str(o.model), hasKey: str(o.api_key).trim() !== '' };
}

/** 某方向当前方式；缺失 / 旧值一律按默认 `local`（与运行时分派一致）。 */
export function textMethodOf(config: ConfigLike, direction: Direction): TextMethod {
  const scheme = stringAt(config, `link.${direction}.scheme`, 'local');
  if (scheme === 'cloud') return 'cloud';
  if (scheme === 'text') return 'text';
  return 'local';
}

/** 显式配置的纯本地主后端；空 = 没有显式选择（运行时落到系统翻译）。 */
export function localPrimaryId(config: ConfigLike): string {
  return stringAt(config, 'llm.local.primary').trim();
}

/** 纯本地方向运行时实际会用的后端：显式主后端，空则系统翻译。 */
export function localRouteBackendId(config: ConfigLike): string {
  return localPrimaryId(config) || 'system_mt';
}

/** 某后端是否可作为纯本地来源：系统翻译内置可用；Ollama / LM Studio 需地址与模型都填。 */
export function localBackendUsable(config: ConfigLike, id: string): boolean {
  if (id === '') return false;
  const f = backendFacts(config, id);
  if (!f) return id === 'system_mt';
  if (f.kind === 'system_mt') return true;
  if (f.kind === 'ollama' || f.kind === 'lmstudio') return f.baseUrl.trim() !== '' && f.model.trim() !== '';
  return false;
}

const CLOUD_TEXT_KINDS: ReadonlySet<string> = new Set([
  'openai',
  'openai_compat',
  'anthropic',
  'gemini',
  'deepseek',
  'bigmodel',
  'aliyun',
  'cohere',
]);

/** 某后端是否可作为云端文字来源：云端协议 + 地址 / 模型 / 已存 Key 都有。 */
export function cloudTextBackendUsable(config: ConfigLike, id: string): boolean {
  const f = backendFacts(config, id);
  if (!f) return false;
  if (!CLOUD_TEXT_KINDS.has(f.kind)) return false;
  return f.baseUrl.trim() !== '' && f.model.trim() !== '' && f.hasKey;
}

/** 纯本地方向是否已显式配置好（空主后端不算「用户已配置」，运行时兜底见 `localRouteBackendId`）。 */
export function localRouteConfigured(config: ConfigLike): boolean {
  return localBackendUsable(config, localPrimaryId(config));
}

/** 云端文字方向是否已配置好：按 mode 判定（local 不是云端文字 -> false，cloud 只查 primary，primary_fallback 查主/备并尊重 never_cloud_fallback）。 */
export function textRouteConfigured(config: ConfigLike, taskPath = 'llm.tasks.translate'): boolean {
  const mode = stringAt(config, `${taskPath}.mode`, 'cloud') || 'cloud';
  if (mode === 'local') return false;
  const primary = stringAt(config, `${taskPath}.primary`).trim();
  if (mode !== 'primary_fallback') {
    return primary !== '' && cloudTextBackendUsable(config, primary);
  }
  if (primary !== '' && (cloudTextBackendUsable(config, primary) || localBackendUsable(config, primary))) {
    return true;
  }
  const fallback = stringAt(config, `${taskPath}.fallback`).trim();
  if (fallback === '' || fallback === primary) return false;
  // Bug 4 修复：primary 为空时只允许可用的云端文字后端作为 fallback，不允许 system_mt/本机后端冒充「云端文字已配好」。
  if (primary === '') {
    return cloudTextBackendUsable(config, fallback);
  }
  const primaryKind = backendFacts(config, primary)?.kind ?? '';
  const primaryIsOffline =
    primaryKind === 'ollama' || primaryKind === 'lmstudio' || primaryKind === 'system_mt';
  const neverCloudFallback = node(config, 'llm.never_cloud_fallback') === true;
  if (neverCloudFallback && primaryIsOffline && cloudTextBackendUsable(config, fallback)) {
    return false;
  }
  return cloudTextBackendUsable(config, fallback) || localBackendUsable(config, fallback);
}

/** 某后端是否可作为本地 LLM（Ollama / LM Studio 需地址与模型都填；system_mt 不可用于总结等 LLM 任务）。 */
export function localLlmBackendUsable(config: ConfigLike, id: string): boolean {
  if (id === '') return false;
  const f = backendFacts(config, id);
  if (!f) return false;
  if (f.kind === 'ollama' || f.kind === 'lmstudio') return f.baseUrl.trim() !== '' && f.model.trim() !== '';
  return false;
}

/** 某后端是否可用于纪要/即时总结（云端文字后端，或本机 Ollama / LM Studio；system_mt 不可用）。 */
export function minutesBackendUsable(config: ConfigLike, id: string): boolean {
  return cloudTextBackendUsable(config, id) || localLlmBackendUsable(config, id);
}

function taskRouteConfigured(config: ConfigLike, taskPath: string): boolean {
  const mode = stringAt(config, `${taskPath}.mode`, 'cloud') || 'cloud';
  const primaryId = stringAt(config, `${taskPath}.primary`).trim();
  const fallbackId = stringAt(config, `${taskPath}.fallback`).trim();
  const primaryKind = backendFacts(config, primaryId)?.kind ?? '';

  if (mode === 'local') {
    const localId = primaryKind === 'ollama' || primaryKind === 'lmstudio' ? primaryId : localPrimaryId(config);
    return localLlmBackendUsable(config, localId);
  }
  if (mode === 'primary_fallback') {
    if (minutesBackendUsable(config, primaryId)) return true;
    if (primaryId === '' && localLlmBackendUsable(config, localPrimaryId(config))) return true;
    const primaryIsOffline =
      primaryKind === 'ollama' || primaryKind === 'lmstudio' || primaryKind === 'system_mt';
    const neverCloudFallback = node(config, 'llm.never_cloud_fallback') === true;
    if (neverCloudFallback && primaryIsOffline && cloudTextBackendUsable(config, fallbackId)) return false;
    return minutesBackendUsable(config, fallbackId);
  }
  if (primaryKind === 'ollama' || primaryKind === 'lmstudio') {
    return localLlmBackendUsable(config, primaryId);
  }
  return cloudTextBackendUsable(config, primaryId) || (primaryId === '' && cloudTextBackendUsable(config, fallbackId));
}

/**
 * 纪要/即时总结（`llm.tasks.minutes`）是否已配置可用 LLM：
 * - `follow === false` 时优先按 `llm.tasks.minutes` 自身的 `mode` / `primary` / `fallback` 判定；
 *   若其自身未显式配好（如仍停在未填 Key 的默认后端），自动回退检查 `llm.tasks.translate` 与 `llm.local.primary`
 *   （与后端 `MinutesAdapter` 兜底一致，确保已配云端文字或本机 LLM 时均可解锁总结）。
 * - `follow !== false`：沿用 `llm.tasks.translate` 的模式与主/备后端。
 * 无论哪种模式，Ollama / LM Studio 均可用，`system_mt` 不可用于总结。
 */
export function minutesRouteConfigured(config: ConfigLike): boolean {
  if (!configKnown(config)) return false;
  const follow = node(config, 'llm.tasks.minutes.follow') === true;
  if (!follow && taskRouteConfigured(config, 'llm.tasks.minutes')) return true;
  if (taskRouteConfigured(config, 'llm.tasks.translate')) return true;
  return textRouteConfigured(config) || localLlmBackendUsable(config, localPrimaryId(config));
}

/**
 * 与后端 `LlmHub::summary_provider()` 同口径的会后总结/纪要后端 id：
 * `minutes` 独立路由 → `translate` 路由 → 本地 LLM（Ollama / LM Studio，不含 `system_mt`）。
 */
export function summaryProviderId(config: ConfigLike): string | null {
  if (!configKnown(config)) return null;
  const minutesEnabled = node(config, 'llm.tasks.minutes.enabled') === true;
  const follow = node(config, 'llm.tasks.minutes.follow') === true;
  if (minutesEnabled && !follow && taskRouteConfigured(config, 'llm.tasks.minutes')) {
    const p = stringAt(config, 'llm.tasks.minutes.primary').trim();
    if (p !== '' && minutesBackendUsable(config, p)) return p;
  }
  if (taskRouteConfigured(config, 'llm.tasks.translate')) {
    const p = stringAt(config, 'llm.tasks.translate.primary').trim();
    if (p !== '' && minutesBackendUsable(config, p)) return p;
  }
  const localId = localPrimaryId(config);
  if (localLlmBackendUsable(config, localId)) return localId;
  return null;
}

export type ReadinessReason =
  | 'ready'
  | 'config_unknown'
  | 'local_unset'
  | 'local_incomplete'
  | 'cloud_text_missing_key'
  | 'cloud_text_incomplete'
  | 'cloud_realtime_unconfigured'
  | 'cloud_realtime_no_consent'
  | 'cloud_status_unknown';

export interface DirectionReadiness {
  direction: Direction;
  method: TextMethod;
  ready: boolean;
  reason: ReadinessReason;
  backendId: string;
}

/** Bug 1 修复：云端音到音链路就绪判据（cloudStatus 已知 + 当前 provider 可用 + 用户已同意隐私告知）。 */
export function cloudLinkReady(
  config: ConfigLike,
  cloudStatus: CloudStatusDto | null | undefined,
): boolean {
  if (!configKnown(config)) return false;
  if (!cloudStatusKnown(cloudStatus)) return false;
  const provider = asProvider(node(config, 'link.cloud.provider'));
  if (!cloudConsent(config)[provider]) return false;
  return providerStatus(cloudStatus, provider)?.available === true;
}

function activeTextBackendId(config: ConfigLike, taskPath = 'llm.tasks.translate'): string {
  const mode = stringAt(config, `${taskPath}.mode`, 'cloud') || 'cloud';
  const primary = stringAt(config, `${taskPath}.primary`).trim();
  if (mode !== 'primary_fallback') return primary;
  if (primary !== '' && (cloudTextBackendUsable(config, primary) || localBackendUsable(config, primary))) {
    return primary;
  }
  const fallback = stringAt(config, `${taskPath}.fallback`).trim();
  return fallback || primary;
}

function unconfiguredTextReason(config: ConfigLike, taskPath = 'llm.tasks.translate'): ReadinessReason {
  const mode = stringAt(config, `${taskPath}.mode`, 'cloud') || 'cloud';
  if (mode === 'local') return 'cloud_text_incomplete';
  const primary = stringAt(config, `${taskPath}.primary`).trim();
  const checkBackend = (id: string): ReadinessReason | null => {
    if (id === '') return null;
    const f = backendFacts(config, id);
    if (!f) return 'cloud_text_incomplete';
    if (CLOUD_TEXT_KINDS.has(f.kind)) {
      return f.hasKey ? 'cloud_text_incomplete' : 'cloud_text_missing_key';
    }
    return null;
  };
  const primaryReason = checkBackend(primary);
  if (primaryReason) return primaryReason;
  if (mode === 'primary_fallback') {
    const fallback = stringAt(config, `${taskPath}.fallback`).trim();
    const fbReason = checkBackend(fallback);
    if (fbReason) return fbReason;
  }
  return 'cloud_text_incomplete';
}

/** 是否开启了发言（`speak.mode !== 'off'`）；缺省时按开启处理（兼容未带 speak 段的最小配置夹具）。 */
export function speakEnabled(config: ConfigLike): boolean {
  return stringAt(config, 'speak.mode', 'hold') !== 'off';
}

/** Bug 2 & 3 修复：按方向独立评估翻译就绪状态并返回结构化原因。 */
export function directionReadiness(
  config: ConfigLike,
  cloudStatus: CloudStatusDto | null | undefined,
  direction: Direction,
): DirectionReadiness {
  if (!configKnown(config)) {
    return { direction, method: 'local', ready: false, reason: 'config_unknown', backendId: '' };
  }
  const method = textMethodOf(config, direction);
  if (method === 'cloud') {
    const provider = asProvider(node(config, 'link.cloud.provider'));
    const consented = cloudConsent(config)[provider];
    // 未传 cloudStatus（undefined）时仅核对 consent，兼容单参数旧调用方；显式传 null 或 DTO 时严格校验 cloudStatus。
    if (cloudStatus === undefined) {
      if (!consented) {
        return { direction, method, ready: false, reason: 'cloud_realtime_no_consent', backendId: provider };
      }
      return { direction, method, ready: true, reason: 'ready', backendId: provider };
    }
    if (!cloudStatusKnown(cloudStatus)) {
      return { direction, method, ready: false, reason: 'cloud_status_unknown', backendId: provider };
    }
    if (providerStatus(cloudStatus, provider)?.available !== true) {
      return { direction, method, ready: false, reason: 'cloud_realtime_unconfigured', backendId: provider };
    }
    if (!consented) {
      return { direction, method, ready: false, reason: 'cloud_realtime_no_consent', backendId: provider };
    }
    return { direction, method, ready: true, reason: 'ready', backendId: provider };
  }
  if (method === 'local') {
    const primary = localPrimaryId(config);
    if (primary === '') {
      return { direction, method, ready: false, reason: 'local_unset', backendId: '' };
    }
    if (localBackendUsable(config, primary)) {
      return { direction, method, ready: true, reason: 'ready', backendId: primary };
    }
    return { direction, method, ready: false, reason: 'local_incomplete', backendId: primary };
  }
  const activeId = activeTextBackendId(config);
  if (textRouteConfigured(config)) {
    return { direction, method, ready: true, reason: 'ready', backendId: activeId };
  }
  return {
    direction,
    method,
    ready: false,
    reason: unconfiguredTextReason(config),
    backendId: activeId,
  };
}

/**
 * AI 是否已配置（首页「去设置 AI」横幅、托盘 `ai_unconfigured` 的共同判据）：
 * - 纯旁听（`speak.mode === 'off'`）只检查 `listen` 方向；否则双方向都检查；
 * - 未传 `cloudStatus`（`undefined`）时仅核对 `consent`；显式传入 `null`/DTO 时严格校验 `cloudStatus`。
 */
export function aiConfigured(
  config: ConfigLike,
  cloudStatus?: CloudStatusDto | null,
): boolean {
  if (!configKnown(config)) return false;
  if (!directionReadiness(config, cloudStatus, 'listen').ready) return false;
  return !speakEnabled(config) || directionReadiness(config, cloudStatus, 'speak').ready;
}

/**
 * 「现在用」应显示的文字后端：优先非云端方向；双方向都云端时沿用旧文字主后端（只作信息展示）。
 * 纯本地方向空主后端时返回 `system_mt`，与运行时一致。
 */
export function primaryTextBackendId(config: ConfigLike): string {
  for (const direction of ['listen', 'speak'] as const) {
    const method = textMethodOf(config, direction);
    if (method === 'local') return localRouteBackendId(config);
    if (method === 'text') return stringAt(config, 'llm.tasks.translate.primary');
  }
  return stringAt(config, 'llm.tasks.translate.primary');
}
