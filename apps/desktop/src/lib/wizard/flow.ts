// 首次引导的纯逻辑：4 步（1 欢迎 / 2 权限 / 3 翻译服务 / 4 语言对；完成页不占步骤编号，票 35）、
// 旧步骤号兜底、四项地基与 `onboarding.done` 判定、权限/BlackHole/Key 的判定。
// `done` 只看四项地基（系统声音、麦克风、翻译服务、随包组件），虚拟麦不参与（WA-1 / WA-3）。
// 不含 IO、不含 Svelte：组件只做渲染与调用 `WizardServices`。
import { aiConfigured, backendEntry, currentTranslateName, initialProviderId, translatePrimary, wizardTranslateName } from '$lib/settings/ai/logic';
import { DEFAULT_PROVIDER_ID, providerById } from '$lib/settings/ai/providers';
import { providerLabel, readLinkConfig } from '$lib/link/scheme';
import { getPath } from '$lib/settings/logic';
import type { ConfigView } from '$lib/settings/types';
import type { ModelsController } from '$lib/settings/models/controller.svelte';
import type { VmicState } from '$lib/vmic/logic';
import type {
  AdcState,
  AiChoice,
  AiTestOutcome,
  PackStatus,
  PermEntry,
  PermKind,
  PermState,
  Persisted,
  RealtimeAuth,
  RealtimeProvider,
  RealtimeSaved,
  WizardServices,
} from './types';

export const WIZARD_TOTAL_STEPS = 4 as const;
export type WizardStepNo = 1 | 2 | 3 | 4;

/** 四个步骤的稳定标识（与 Rust `OnboardingStep::as_str` 一致）。 */
export const WIZARD_STEP_IDS = ['welcome', 'permissions', 'language_pair', 'translate'] as const;
export type WizardStepId = (typeof WIZARD_STEP_IDS)[number];

/** 旧 V1 步骤号 → 四步号（02 §5.3；`onboarding.step` 迁移，v3→v4 在 Rust 侧做一次，这里只用于兜底与测试对照）。 */
export function mapLegacyOnboardingStep(old: number): 1 | 2 | 3 | 4 | null {
  switch (old) {
    case 1:
      return 4;
    case 2:
      return 1;
    case 3:
      return 2;
    case 4:
      return 3;
    default:
      return null;
  }
}

/** 落盘的 `onboarding.step` → 界面步骤；缺省/非法 = 第 1 步（不凭空跳步）。
 *  合法取值 1..4；更大/更小的旧值一律回到欢迎页。 */
export function clampStepNo(n: unknown): WizardStepNo {
  return n === 2 ? 2 : n === 3 ? 3 : n === 4 ? 4 : 1;
}

/** 进度「第 N 步，共 4 步」的 N：按实际到达步数，跳过或未走的不计入；越界收敛到 1。 */
export function reachedStep(reached: number): number {
  return Number.isFinite(reached) ? Math.min(WIZARD_TOTAL_STEPS, Math.max(1, Math.trunc(reached))) : 1;
}

/** 四项地基（与 Rust `Foundations` 同义）。 */
export interface Foundations {
  systemAudio: boolean;
  microphone: boolean;
  translate: boolean;
  models: boolean;
}

export type FoundationKey = 'system_audio' | 'microphone' | 'translate' | 'models';

/**
 * 完成页「试一试」的实况出口（票 22）：只看看说话相关的地基。
 * 系统声音只影响字幕，不影响说一句试试；多缺口按说话链路取第一个真实出口。
 */
export type TrialState = 'ready' | 'need_microphone' | 'need_translate' | 'need_models';

export function trialState(missing: readonly FoundationKey[]): TrialState {
  if (missing.includes('microphone')) return 'need_microphone';
  if (missing.includes('translate')) return 'need_translate';
  if (missing.includes('models')) return 'need_models';
  return 'ready';
}

export interface OnboardingCompletion {
  /** 四项地基全通：写 `onboarding.done`；虚拟麦装没装都不参与（WA-1 / WA-3）。 */
  done: boolean;
  missing: FoundationKey[];
  /** 下次启动的续走步骤：第一个未满足的地基所在步；全通则回到最后一步翻译服务。 */
  resume: WizardStepNo;
}

/** 完成判定：只看四项地基；`virtualMicInstalled` 仅为调用方显式说明“不参与”，不进入判定。 */
export function foundationCompletion(f: Foundations, _virtualMicInstalled = false): OnboardingCompletion {
  // 第二参数只为在调用点显式声明“虚拟麦不参与”，判定里不读它（WA-1 / WA-3 / WA-14）。
  void _virtualMicInstalled;
  const pairs: [FoundationKey, boolean][] = [
    ['system_audio', f.systemAudio],
    ['microphone', f.microphone],
    ['translate', f.translate],
    ['models', f.models],
  ];
  const missing = pairs.filter(([, ok]) => !ok).map(([k]) => k);
  const first = missing[0];
  const resume: WizardStepNo = first === 'translate' || !first ? 4 : 2;
  return { done: missing.length === 0, missing, resume };
}

/** 完成页的呈现分支（WA-9 / WA-10 / WA-12，票 37）。 */
export interface CompletionView {
  /** 四项地基全通：主结论「可以开会了」。 */
  ready: boolean;
  /** 按固定顺序（系统声音 → 麦克风 → 翻译 → 组件）只列缺失的地基。 */
  rows: FoundationKey[];
  /** 「试一试」的实况出口（票 22）：麦克风 → 翻译 → 组件；系统声音不参与。 */
  trial: TrialState;
  /** 同传箱麦克风未装：能力提示行（不改主结论）；驱动在盘 / 读取失败不出这句。 */
  vmicHint: boolean;
  /** 第 1 步选了发言，但发言方式此刻还是关的。 */
  speakOff?: boolean;
  /** 仅虚拟麦未装分支：会前建议 + 就地安装入口。 */
  vmicSuggestion: boolean;
  /** 驱动已在盘、系统未加载：完成页给重启后再检查，不给安装。 */
  vmicRestart: boolean;
  /** 设备读取失败：状态待确认，不冒充未装。 */
  vmicUnknown: boolean;
  /** 模型行是否为「损坏到无法识别」的重新安装分支。 */
  reinstallModels: boolean;
  /** 系统声音刚授权、还没重启：系统声音行给「重启同传箱」而不是重复授权。 */
  systemAudioRestart: boolean;
  /** 当前翻译服务商显示名（运行事实卡只读行）；稍后再填 / 没配置为 null。 */
  translateProvider: string | null;
  /** 翻译缺口若来自本机 AI：具体缺口（去装 / 去启动 / 去下模型 / 重检）；云端或未配置为 null。 */
  localGap: LocalGap | null;
  /** 本机 AI 后端（给安装 / 启动 / 下载说明选命令）。 */
  localKind: 'ollama' | 'lmstudio' | null;
  /** 本机 AI 已可用时的当前模型名。 */
  localModel: string | null;
}

// ───── 本机 AI 探测（2026-11-25） ─────
// 只在渲染层把 `local_llm_probe` 的真实结果收成「可行动状态」；不新造探测通道。

export type LocalProbeState = 'not_installed' | 'not_running' | 'no_model' | 'loading' | 'ready' | 'unknown';
/** 每种状态唯一的下一步动作。 */
export type LocalAction = 'install' | 'start' | 'download_model' | 'recheck' | 'wait';
/** 完成页需要区分、且可行动的本地缺口。 */
export type LocalGap = Exclude<LocalProbeState, 'loading' | 'ready'>;

/** `local_llm_probe` 的最小前端形状（与 bindings 的 LocalLlmProbe 同形，便于测试注入）。 */
export interface LocalProbeResult {
  state: string;
  hint?: string;
  reachable?: boolean;
  models?: { name: string; load?: string }[];
}

export interface LocalProbeView {
  state: LocalProbeState;
  /** 真可用：连得上且有模型。 */
  ready: boolean;
  /** 可用时的第一个模型名。 */
  model: string | null;
  /** 该状态下唯一该做的一步；可用时为 null。 */
  action: LocalAction | null;
}

const LOCAL_STATES: readonly LocalProbeState[] = ['not_installed', 'not_running', 'no_model', 'loading', 'ready', 'unknown'];

/** 把后端探测结果收成三态 + 未启动 / 加载中 / 未知的可行动视图。后端给不认识的值按未知处理，不冒充可用。 */
export function localProbeView(p: LocalProbeResult | null | undefined): LocalProbeView {
  if (!p) return { state: 'unknown', ready: false, model: null, action: 'recheck' };
  const state: LocalProbeState = (LOCAL_STATES as readonly string[]).includes(p.state) ? (p.state as LocalProbeState) : 'unknown';
  if (state === 'ready') return { state, ready: true, model: p.models?.[0]?.name ?? null, action: null };
  const action: LocalAction =
    state === 'not_installed'
      ? 'install'
      : state === 'not_running'
        ? 'start'
        : state === 'no_model'
          ? 'download_model'
          : state === 'loading'
            ? 'wait'
            : 'recheck';
  return { state, ready: false, model: null, action };
}

/** 动作 → 按钮文案键（引导与完成页共用一套词）。加载中 / 未知 / 重检都落到「重新检测」。 */
export function localActionLabelKey(action: LocalAction | null): string | null {
  switch (action) {
    case 'install':
      return 'wizard.tr.local.action.install';
    case 'start':
      return 'wizard.tr.local.action.start';
    case 'download_model':
      return 'wizard.tr.local.action.download_model';
    case 'recheck':
    case 'wait':
      return 'wizard.tr.local.action.recheck';
    default:
      return null;
  }
}

/** 动作 + 后端 → 就地说明键（官网 / 终端命令 / 下载方式）；不可行动作返回 null。 */
export function localGuideKey(
  kind: 'ollama' | 'lmstudio' | null | undefined,
  action: LocalAction | null,
): string | null {
  if (!kind) return null;
  const step = action === 'install' ? 'install' : action === 'start' ? 'start' : action === 'download_model' ? 'model' : null;
  return step ? `local.guide.${step}.${kind}` : null;
}

/** 本机探测结果 → 完成页缺口；可用 / 加载中 → null（加载中按未知缺口处理，让用户能重检）。 */
export function localGapOf(view: LocalProbeView | null | undefined): LocalGap | null {
  // 选了本机却还没拿到结果（探测失败 / 尚未返回）也算缺口：不能冒充「已就绪」。
  if (!view) return 'unknown';
  if (view.ready) return null;
  return view.state === 'not_installed' || view.state === 'not_running' || view.state === 'no_model'
    ? view.state
    : 'unknown';
}

const FOUNDATION_ORDER: readonly FoundationKey[] = ['system_audio', 'microphone', 'translate', 'models'];

export function completionView(input: {
  missing: readonly FoundationKey[];
  /** 同传箱麦克风四态快照；null = 还没读到（不冒充未装）。 */
  vmicState: VmicState | null;
  /** 模型清单读不出来（无法识别），只能重新安装整包。 */
  modelsUnreadable?: boolean;
  /** 系统声音刚授权、还没重启：完成页给重启动作。 */
  systemAudioRestart?: boolean;
  /** 当前翻译服务商显示名；稍后再填 / 没配置为 null（完成页写「当前翻译：还没设置」）。 */
  translateProviderName?: string | null;
  /** 选的是本机 AI 且未就绪：按真实探测结果给出具体缺口。 */
  localGap?: LocalGap | null;
  /** 本机 AI 后端；给安装 / 启动 / 下载说明选命令。 */
  localKind?: 'ollama' | 'lmstudio' | null;
  /** 本机 AI 已可用时的当前模型名。 */
  localModel?: string | null;
  /** 是否开启了发言（`speak.mode !== 'off'`）；纯旁听时完成页不误报虚拟麦阻塞。 */
  speakEnabled?: boolean;
}): CompletionView {
  const rows = FOUNDATION_ORDER.filter((k) => input.missing.includes(k));
  const ready = rows.length === 0;
  const speakActive = input.speakEnabled !== false;
  const vmicNotInstalled = speakActive && input.vmicState === 'not_installed';
  return {
    ready,
    rows,
    trial: trialState(rows),
    // 只有四态里的「未装」才出能力提示；驱动在盘 / 读取失败都不能冒充未装；纯旁听不报虚拟麦。
    vmicHint: vmicNotInstalled,
    // 只有「四项全通、仅虚拟麦未装」这一支才提前建议装机（WA-9 / WA-12）。
    vmicSuggestion: ready && vmicNotInstalled,
    // 驱动在盘但系统未加载：重启后再检查，不给安装（spec/ipc/05a:28、errors.md:62）。
    vmicRestart: speakActive && ready && input.vmicState === 'driver_on_disk_not_visible',
    // 读设备失败：状态待确认，给重新检查，不写未安装。
    vmicUnknown: speakActive && ready && input.vmicState === 'read_failed',
    reinstallModels: rows.includes('models') && input.modelsUnreadable === true,
    systemAudioRestart: input.systemAudioRestart === true,
    translateProvider: input.translateProviderName ?? null,
    // 只有翻译服务确实缺失、且选的是本机 AI 时才带本地缺口；可用或云端不参与。
    localGap: rows.includes('translate') ? (input.localGap ?? null) : null,
    localKind: rows.includes('translate') && input.localGap ? (input.localKind ?? null) : null,
    localModel: input.localModel ?? null,
  };
}

/** 从权限列表派生两项权限地基（`not_applicable` 视为通）。 */
export function permFoundation(perms: readonly PermEntry[], kind: PermKind): boolean {
  const st: PermState | undefined = perms.find((p) => p.kind === kind)?.state;
  return st === 'granted' || st === 'not_applicable';
}

/** 被拒绝（或需去系统设置）的权限，用于显示红底"系统拒绝了…"块；已允许/未请求不算。 */
export function deniedPerms(perms: readonly PermEntry[]): PermKind[] {
  return perms
    .filter((p) => p.state === 'denied' || p.state === 'needs_system_settings')
    .map((p) => p.kind);
}

/** 一次系统授权请求（WA-4）后的界面走向，与 Rust `ptt_capability::permission::PermFollowUp` 同口径。 */
export type PermFollowUp = 'restart' | 'done' | 'open_settings' | 'retry';

export function permFollowUp(kind: PermKind, before: PermState, after: PermState): PermFollowUp {
  // 与 crates/capability/src/permission.rs 的 `follow_up_after_request` 同口径。
  if (after === 'not_applicable') return 'done';
  if (after === 'granted') return kind === 'system_audio' && before !== 'granted' ? 'restart' : 'done';
  if (after === 'denied' || after === 'needs_system_settings') return 'open_settings';
  return 'retry';
}

/** 权限行的两态词（界面只说「正常 / 需处理」，不出现权限系统名）。 */
export function permIsOk(st: PermState): boolean {
  return st === 'granted' || st === 'not_applicable';
}

/** 云端 Key：粘贴后的规整（去空白/换行/引号、去掉误粘的 `Bearer ` 前缀）。与 `logic.sanitizeApiKey` 同义，这里独立给向导第 2 步用。 */
export function normalizeKeyInput(raw: string): string {
  let s = raw.replace(/[\s\u200B]+/g, '').replace(/^["'\u201C\u201D\u2018\u2019]+|["'\u201C\u201D\u2018\u2019]+$/g, '');
  s = s.replace(/^Bearer/i, '');
  return s;
}

/**
 * 「服务商 + Key」的截断指纹（不存明文、不进日志）：用于判断已保存 Key 的「测试通过」是否还能沿用。
 * 同一输入稳定；换服务商或换 Key 即变化。FNV-1a 双通道只是本地对账，不当作密码学哈希。
 */
export function keyFingerprint(provider: string, apiKey: string): string {
  const data = `${provider}\u0000${apiKey}`;
  const fnv = (seed: number): string => {
    let h = seed >>> 0;
    for (let i = 0; i < data.length; i++) {
      h ^= data.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  };
  return fnv(0x811c9dc5) + fnv(0x9e3779b9);
}

/** 满 8 位才自动验证（02 §5.5 / 05 `wizard.tr.key_hint`）。 */
export const KEY_MIN_LEN = 8;

/** Key 行的四种呈现（A-WIZ-04：空 / 验证中 / 通过 / 三类失败）。 */
export type KeyState =
  | { kind: 'empty' }
  | { kind: 'typing' }
  | { kind: 'busy' }
  | { kind: 'ok' }
  | { kind: 'fail'; reason: 'connect' | 'auth' | 'empty_result' };

/** 把一次真翻测试结果归类为 Key 失败原因（连不上 / 被拒绝 / 翻译为空）。 */
export function keyFailReason(o: AiTestOutcome): 'connect' | 'auth' | 'empty_result' {
  if (o.stage === 'connect') return 'connect';
  if (o.stage === 'auth') return 'auth';
  return 'empty_result';
}

export function keyStateOf(input: { key: string; busy: boolean; verified: boolean | null; reason?: 'connect' | 'auth' | 'empty_result' }): KeyState {
  if (input.busy) return { kind: 'busy' };
  if (input.verified === true) return { kind: 'ok' };
  if (input.verified === false) return { kind: 'fail', reason: input.reason ?? 'connect' };
  if (input.key.length === 0) return { kind: 'empty' };
  return { kind: 'typing' };
}

/** 失败原因 → 文案键（05：连不上/被拒绝/翻译为空；被拒绝的文案即"这个 Key 不对"）。 */
export const KEY_FAIL_KEY: Record<'connect' | 'auth' | 'empty_result', string> = {
  connect: 'wizard.tr.fail_connect',
  auth: 'wizard.tr.verify_failed',
  empty_result: 'wizard.tr.fail_empty',
};

/** 第 2 步能否"下一步"：选了本地 / 系统翻译（语言包已装）/ 云端同传（凭据可用 + 已告知）/ 稍后再填，或云端 Key 已验证通过。 */
export function translateReady(
  choice: 'cloud' | 'local' | 'system_mt' | 'realtime' | 'later' | null,
  keyVerified: boolean,
  systemMtInstalled = false,
  realtimeUsable = false,
): boolean {
  if (choice === 'local' || choice === 'later') return true;
  if (choice === 'system_mt') return systemMtInstalled;
  if (choice === 'realtime') return realtimeUsable;
  return choice === 'cloud' && keyVerified;
}

export type RealtimeProblem = 'project' | 'key' | 'adc' | null;

export interface RealtimeCredentialInput {
  provider: RealtimeProvider;
  auth: RealtimeAuth;
  project: string;
  keys: { geminiKey: string; doubaoApiKey: string; doubaoAppKey: string; doubaoAccessKey: string };
  saved: RealtimeSaved;
  adc: AdcState;
}

const filled = (draft: string, saved: boolean): boolean => draft.trim() !== '' || saved;

/**
 * 云端同传凭据还缺什么：`null` = 凭据齐全。只按界面可见事实判断，不联网、不冒充可用。
 * Gemini：项目必填；ADC 必须本机已登录；API Key 必须非空（新填或已保存）。
 * 豆包：API Key，或 App Key + Access Key 成对。
 */
export function realtimeCredentialProblem(input: RealtimeCredentialInput): RealtimeProblem {
  if (input.provider === 'doubao') {
    const key = filled(input.keys.doubaoApiKey, input.saved.doubaoApi);
    const pair =
      filled(input.keys.doubaoAppKey, input.saved.doubaoApp) &&
      filled(input.keys.doubaoAccessKey, input.saved.doubaoAccess);
    return key || pair ? null : 'key';
  }
  if (input.auth === 'adc') {
    if (input.project.trim() === '') return 'project';
    return input.adc === 'logged_in' ? null : 'adc';
  }
  return filled(input.keys.geminiKey, input.saved.gemini) ? null : 'key';
}

/** 「下一步」条件：凭据可用且已完成首次告知。 */
export function realtimeReady(input: RealtimeCredentialInput, consented = true): boolean {
  void consented;
  return realtimeCredentialProblem(input) === null;
}

/** 末步的完成结论（D61⑤：模型未就绪 / 翻译未设置 / 权限没开时不得显示绿色“可以开会了”）。
 *  依据只有三件：权限状态、所选翻译服务、必需模型是否备齐；向导里不跑自测（体检在“状态与诊断”）。 */
export type FinishVerdict =
  | { kind: 'ready' }
  | { kind: 'todo'; problem: 'model' | 'translate' | 'perms' };

export function finishVerdict(input: {
  permsOk: boolean;
  modelReady: boolean;
  translateChosen: 'cloud' | 'local' | 'system_mt' | 'realtime' | 'later' | null;
}): FinishVerdict {
  if (!input.modelReady) return { kind: 'todo', problem: 'model' };
  if (!input.permsOk) return { kind: 'todo', problem: 'perms' };
  if (
    input.translateChosen !== 'cloud' &&
    input.translateChosen !== 'local' &&
    input.translateChosen !== 'system_mt' &&
    input.translateChosen !== 'realtime'
  ) {
    return { kind: 'todo', problem: 'translate' };
  }
  return { kind: 'ready' };
}

/** 完成时写入 `onboarding.done_steps` 的新值（只增不改：旧值保留，新值并入去重）。被“稍后”的项不记为完成。 */
export function doneStepsAfterFinish(prev: readonly string[], later: readonly string[] = []): string[] {
  const add = ['perms', 'ai'].filter((k) => !later.includes(k));
  return [...new Set([...prev, ...add])];
}

/** 示例字幕的"演示"标记键（A-WIZ-11）。 */
export const DEMO_BADGE_KEY = 'wizard.preview.demo_badge';

// ───── 第 2 步模型块（工单 07） ─────
// 包型判据只来自后端 `pack_status`；推荐包不出现组合选择/下载入口，最小包未就绪才出现。
export type PackType = 'recommended' | 'minimal' | 'broken';

/** 模型块的呈现分支（`hidden` = 不出现在第 2 步）。 */
export type ModelBlockKind =
  | 'hidden'
  | 'incomplete'
  | 'unreadable'
  | 'downloading'
  | 'failed'
  | 'paused'
  | 'found'
  | 'choose'
  | 'later';

export function modelBlock(input: {
  pack: PackType;
  coreReady: boolean;
  /** 推荐包缺必需成员：只报“安装包不完整”，不给下载入口。 */
  incomplete?: boolean;
  /** 模型清单读不出来：推荐包也不能静默隐藏（spec 05:25 / 05:37）。 */
  unreadable?: boolean;
  /** 有下载/校验在跑：可继续后续步骤，这里只显示进度。 */
  busy?: boolean;
  /** 失败模型数：逐条列原因与动作。 */
  failed?: number;
  /** 重启后无任务但有 `.part` 字节：恢复「已暂停 / 继续」。 */
  paused?: boolean;
  /** 用户在本步选了「稍后」：仍给出下载入口，不挡下一步。 */
  later?: boolean;
  /** 用户目录已有可用模型产物：确认后写计划即可用。 */
  found?: boolean;
}): ModelBlockKind {
  if (input.pack === 'broken' || input.unreadable === true) return 'unreadable';
  if (input.pack === 'recommended') return input.incomplete === true ? 'incomplete' : 'hidden';
  if (input.busy === true) return 'downloading';
  if ((input.failed ?? 0) > 0) return 'failed';
  if (input.coreReady) return 'hidden';
  if (input.paused === true) return 'paused';
  if (input.found === true) return 'found';
  if (input.later === true) return 'later';
  return 'choose';
}

// ───── 向导外壳与步骤共用的纯函数（从 WizardWindow 抽出，便于测试与瘦身） ─────

const KEY_PROOF_STORAGE = 'ptt.wizard.key_proof';
export type KeyProof = { provider: string; fingerprint: string };

export function readKeyProof(): KeyProof | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEY_PROOF_STORAGE);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<KeyProof>;
    return typeof o.provider === 'string' && typeof o.fingerprint === 'string'
      ? { provider: o.provider, fingerprint: o.fingerprint }
      : null;
  } catch {
    return null;
  }
}

export function writeKeyProof(provider: string, key: string): void {
  if (key === '') return;
  try {
    globalThis.localStorage?.setItem(
      KEY_PROOF_STORAGE,
      JSON.stringify({ provider, fingerprint: keyFingerprint(provider, key) }),
    );
  } catch {
    // 存不了只是下次重测，不影响本次通过。
  }
}

export function savedApiKey(cfg: ConfigView | null, pid: string): string {
  const raw = getPath(cfg, `llm.backends.${pid}.api_key`);
  return typeof raw === 'string' ? raw : '';
}

export function savedKeyTrusted(doneSteps: readonly string[], cfg: ConfigView | null, pid: string): boolean {
  if (!doneSteps.includes('ai')) return false;
  const key = savedApiKey(cfg, pid);
  const proof = readKeyProof();
  return key !== '' && proof !== null && proof.provider === pid && proof.fingerprint === keyFingerprint(pid, key);
}

/** 20 秒封顶（P2-5）：超时按「Key 没用通」处理，不跟随全局翻译超时。 */
export function withTimeout<T>(p: Promise<T>, timeoutMessage: string, ms = 20_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** 完成页「当前翻译」按方向 scheme 反解（票 14），与实际逐句选路同一口径。 */
export function configuredTranslateName(cfg: ConfigView | null, realtimeLabel: (provider: string) => string): string | null {
  if (!cfg) return null;
  const linkRaw = getPath(cfg, 'link');
  if (linkRaw === null || typeof linkRaw !== 'object') return null;
  const link = readLinkConfig(cfg);
  if (link.listenScheme === 'cloud' || link.speakScheme === 'cloud') {
    return realtimeLabel(providerLabel(link.provider));
  }
  if (link.listenScheme === 'local' || link.speakScheme === 'local') {
    const primary = getPath(cfg, 'llm.local.primary');
    if (typeof primary !== 'string' || primary.trim() === '') return null;
    const id = primary.trim();
    return providerById(id)?.display ?? id;
  }
  return currentTranslateName(cfg);
}

export type WizardLangPick = 'zh' | 'en' | 'auto';

export function langPatch(which: 'mine' | 'peer', value: WizardLangPick): { mine?: string; peer?: string; per_sentence?: boolean } {
  if (which === 'mine') return { mine: value };
  return value === 'auto' ? { per_sentence: true } : { peer: value, per_sentence: false };
}

export function parseLangFromConfig(
  cfg: ConfigView | null,
  opts: { originalDone: boolean; reviewMode: boolean; langUserTouched: boolean },
): { mine: WizardLangPick; peer: WizardLangPick; seedAuto: boolean } {
  const lang = (cfg?.lang ?? {}) as Record<string, unknown>;
  const mine: WizardLangPick = lang.mine === 'en' ? 'en' : 'zh';
  const peer: WizardLangPick = lang.per_sentence === true ? 'auto' : lang.peer === 'zh' ? 'zh' : 'en';
  const atSchemaDefault =
    cfg !== null && (lang.mine ?? 'zh') === 'zh' && (lang.peer ?? 'en') === 'en' && lang.per_sentence !== true;
  const seedAuto = atSchemaDefault && !opts.originalDone && !opts.reviewMode && !opts.langUserTouched;
  return { mine, peer: seedAuto ? 'auto' : peer, seedAuto };
}

export function deriveModelBlockKind(input: {
  packStatus: PackStatus | null;
  loadError: string | null;
  modelReady: boolean;
  modelState: 'ready' | 'working' | 'failed' | 'idle' | 'unreadable';
  modelPausedBytes: number;
  recommendedIncomplete: boolean;
  foundExisting: boolean;
  busy: boolean;
  failedCount: number;
  modelLater: boolean;
}): ModelBlockKind {
  if (input.packStatus === null) {
    if (input.loadError !== null) return 'unreadable';
    if (input.modelReady) return 'hidden';
    if (input.modelState === 'failed') return 'failed';
    if (input.modelPausedBytes > 0) return 'paused';
    return 'choose';
  }
  return modelBlock({
    pack: input.packStatus.pack as PackType,
    coreReady: input.packStatus.coreReady,
    incomplete: input.recommendedIncomplete,
    unreadable: input.loadError !== null,
    busy: input.busy,
    failed: input.failedCount,
    paused: input.modelPausedBytes > 0,
    later: input.modelLater,
    found: input.foundExisting,
  });
}

/** 尝试在系统默认浏览器打开外部 URL；被拦截或环境不支持时返回 false 以便就地展示兜底提示。 */
export function openExternalUrl(url: string): boolean {
  try {
    const win = globalThis.window?.open?.(url, '_blank', 'noopener,noreferrer');
    return Boolean(win);
  } catch {
    return false;
  }
}

export function deriveModelSummary(mctl: ModelsController, packStatus: PackStatus | null, modelLater: boolean, fallbackReason: string) {
  const modelState: 'ready' | 'working' | 'failed' | 'idle' | 'unreadable' =
    mctl.loadError !== null
      ? 'unreadable'
      : mctl.required.kind === 'ready' || mctl.required.kind === 'none'
        ? 'ready'
        : mctl.required.failed.length > 0 && mctl.required.kind !== 'working'
          ? 'failed'
          : mctl.required.kind === 'working'
            ? 'working'
            : 'idle';
  const modelReady = modelState === 'ready' && mctl.loadError === null;
  const recommendedIncomplete =
    packStatus?.pack === 'recommended' && mctl.rows.some((r) => r.source === 'bundled' && r.status !== 'ready');
  const foundExisting =
    packStatus?.pack === 'minimal' &&
    packStatus.plan === 'recommended' &&
    mctl.rows.some((r) => r.source === 'installed' && r.core && r.status === 'ready');
  const modelPausedBytes = mctl.rows.reduce(
    (sum, r) => (r.job?.state === 'cancelled' ? sum + (r.job.done_bytes ?? 0) : sum),
    0,
  );
  const modelBlockKind = deriveModelBlockKind({
    packStatus,
    loadError: mctl.loadError,
    modelReady,
    modelState,
    modelPausedBytes,
    recommendedIncomplete,
    foundExisting,
    busy: mctl.busy,
    failedCount: mctl.required.failed.length,
    modelLater,
  });
  const modelFailures = mctl.rows
    .filter((r) => r.status === 'corrupt' || r.job?.state === 'failed')
    .map((r) => ({ id: r.id, name: r.name, reason: r.job?.failure?.message ?? r.reason ?? fallbackReason }));
  return { modelReady, modelPausedBytes, modelBlockKind, modelFailures };
}

export function deriveWizardCompletion(input: {
  perms: readonly PermEntry[];
  sysAudioRestart: boolean;
  micRequired: boolean;
  trChoice: AiChoice | null;
  trProvider: string;
  trLocalProvider: string;
  localProbe: LocalProbeView | null;
  sysmtState: 'checking' | 'installed' | 'supported' | 'unsupported' | 'error';
  realtimeUsable: boolean;
  rtBothCloud: boolean;
  rtProvider: RealtimeProvider;
  keyVerified: boolean | null;
  config: ConfigView | null;
  modelReady: boolean;
  modelsUnreadable: boolean;
  vmicState: VmicState | null;
  realtimeLabel: (provider: string) => string;
}) {
  const configPrimary = translatePrimary(input.config);
  const configEntry = configPrimary ? backendEntry(input.config, configPrimary) : null;
  const configConfigured = input.config !== null && aiConfigured(input.config);
  const localKind: 'ollama' | 'lmstudio' = input.trLocalProvider === 'lmstudio' ? 'lmstudio' : 'ollama';
  const foundations: Foundations = {
    // 后端按向导任务与开关给 `required`；不是必需时系统声音不进缺口。
    systemAudio:
      input.perms.some((p) => p.kind === 'system_audio' && !p.required) ||
      (permFoundation(input.perms, 'system_audio') && !input.sysAudioRestart),
    microphone: !input.micRequired || permFoundation(input.perms, 'microphone'),
    translate:
      input.trChoice === 'local'
        ? input.localProbe?.ready === true
        : input.trChoice === 'system_mt'
          ? input.sysmtState === 'installed'
          : input.trChoice === 'realtime'
            ? input.realtimeUsable && input.rtBothCloud
            : input.trChoice === 'cloud'
              ? input.keyVerified === true ||
                (input.keyVerified === null && configPrimary === input.trProvider && configEntry?.hasKey === true)
              : configConfigured,
    models: input.modelReady,
  };
  const completion = foundationCompletion(foundations);
  const task = input.config ? getPath(input.config, 'onboarding.task') : undefined;
  const speakOn = task === 'listen' ? false : task === 'speak' || task === 'both' || !input.config || getPath(input.config, 'speak.mode') !== 'off';
  const view = completionView({
    missing: completion.missing,
    vmicState: input.vmicState,
    speakEnabled: speakOn,
    modelsUnreadable: input.modelsUnreadable,
    translateProviderName:
      configuredTranslateName(input.config, input.realtimeLabel) ??
      wizardTranslateName(
        input.trChoice,
        input.trChoice === 'local'
          ? input.trLocalProvider
          : input.trChoice === 'system_mt'
            ? 'system_mt'
            : input.trChoice === 'realtime'
              ? input.rtProvider
              : input.trProvider,
      ),
    systemAudioRestart: input.sysAudioRestart,
    localGap: input.trChoice === 'local' ? localGapOf(input.localProbe) : null,
    localKind: input.trChoice === 'local' ? localKind : null,
    localModel: input.trChoice === 'local' ? (input.localProbe?.model ?? null) : null,
  });
  const speakOff =
    (task === 'speak' || task === 'both') && input.config !== null && getPath(input.config, 'speak.mode') === 'off';
  return { completion, view: { ...view, speakOff } };
}

export async function fetchSystemMtView(
  services: Pick<WizardServices, 'systemMtStatus'>,
  shortLabel: (s: string) => string,
  formatDetail: (speak: string, listen: string) => string,
): Promise<{ state: 'installed' | 'supported' | 'unsupported' | 'error'; detail: string | null }> {
  if (!services.systemMtStatus) return { state: 'error', detail: null };
  try {
    const r = await services.systemMtStatus();
    const state = r.state === 'installed' || r.state === 'supported' || r.state === 'unsupported' ? r.state : 'error';
    const detail = r.forward_state !== r.reverse_state ? formatDetail(shortLabel(r.forward_state), shortLabel(r.reverse_state)) : null;
    return { state, detail };
  } catch {
    return { state: 'error', detail: null };
  }
}

export function defaultCloudDefaults() {
  return providerById(DEFAULT_PROVIDER_ID)!;
}

export function initialWizardSlices() {
  const dc = defaultCloudDefaults();
  return {
    tr: {
      choice: null as AiChoice | 'realtime' | null,
      provider: dc.id,
      baseUrl: dc.baseUrl,
      model: dc.model,
      localProvider: 'ollama',
      localProbe: null as LocalProbeView | null,
      localProbing: false,
      keyValue: '',
      keySaved: false,
      keyBusy: false,
      keyVerified: null as boolean | null,
      keyFail: null as 'connect' | 'auth' | 'empty_result' | null,
      sysmtState: 'checking' as 'checking' | 'installed' | 'supported' | 'unsupported' | 'error',
      sysmtDetail: null as string | null,
      sysmtBusy: false,
      sysmtOutcome: null as 'installed' | 'cancelled' | 'unsupported' | 'failed' | null,
    },
    rt: {
      provider: 'gemini' as RealtimeProvider,
      auth: 'adc' as RealtimeAuth,
      project: '',
      keys: { geminiKey: '', doubaoApiKey: '', doubaoAppKey: '', doubaoAccessKey: '' },
      saved: { gemini: false, doubaoApi: false, doubaoApp: false, doubaoAccess: false },
      adc: 'unknown' as AdcState,
      consent: { gemini: false, doubao: false },
      bothCloud: false,
      clones: false,
      confirmedProvider: null as RealtimeProvider | null,
      loaded: false,
    },
    lang: {
      mine: 'zh' as WizardLangPick,
      peer: 'auto' as WizardLangPick,
      saved: { mine: 'zh' as WizardLangPick, peer: 'auto' as WizardLangPick },
      pending: null as { which: 'mine' | 'peer'; value: WizardLangPick } | null,
      saving: null as Promise<void> | null,
      saveFailed: false,
      needsAutoWrite: false,
      userTouched: false,
    },
  };
}

export function buildPersistedState(input: {
  step: WizardStepNo;
  reviewMode: boolean;
  originalDone: boolean;
  done: boolean;
  aiChoice: AiChoice | 'realtime' | null;
  doneSteps: readonly string[];
  laterSteps: readonly string[];
  flowFinished: boolean;
  guided: boolean;
  missing: readonly FoundationKey[];
}): Persisted {
  return {
    step: input.step,
    done: input.reviewMode ? input.originalDone || input.done : input.done,
    ai_choice: input.aiChoice,
    done_steps: input.doneSteps as Persisted['done_steps'],
    later_steps: input.laterSteps as Persisted['later_steps'],
    flow_finished: input.flowFinished,
    guided: input.guided ? true : undefined,
    pending: input.flowFinished ? ([...input.missing] as FoundationKey[]) : undefined,
  };
}

export function resolvePersistedBootstrap(
  p: Persisted | null | undefined,
  pending: string | null,
) {
  if (!p) return null;
  const aiChoice =
    p.ai_choice === 'cloud' || p.ai_choice === 'local' || p.ai_choice === 'system_mt' || p.ai_choice === 'realtime' || p.ai_choice === 'later'
      ? (p.ai_choice as AiChoice | 'realtime')
      : null;
  let step: WizardStepNo = !p.done ? clampStepNo(p.step) : 1;
  let maxReached: WizardStepNo = step;
  let onCompletion = false;
  let reviewMode = false;
  if (p.flow_finished === true && p.guided !== true && !pending) {
    step = clampStepNo(p.step);
    maxReached = step;
    onCompletion = true;
  }
  if ((p.guided === true || (p.guided == null && p.done === true)) && !pending) {
    reviewMode = true;
    step = 1;
    maxReached = 1;
  }
  return {
    step,
    maxReached,
    onCompletion,
    reviewMode,
    originalDone: p.done,
    doneSteps: [...p.done_steps],
    laterSteps: [...p.later_steps],
    modelLater: p.later_steps.includes('models'),
    aiChoice,
  };
}

export async function verifySavedCloudKey(
  services: Pick<WizardServices, 'testAi'>,
  pid: string,
  cfg: ConfigView | null,
  timeoutMsg: string,
): Promise<{ verified: boolean; fail: 'connect' | 'auth' | 'empty_result' | null }> {
  try {
    const o = await withTimeout(services.testAi({ choice: 'cloud', provider: pid, apiKey: '' }), timeoutMsg);
    const verified = o.ok && o.translated_nonempty;
    const fail = verified ? null : keyFailReason(o);
    if (verified) writeKeyProof(pid, savedApiKey(cfg, pid));
    return { verified, fail };
  } catch {
    return { verified: false, fail: 'connect' };
  }
}

export async function fetchRealtimeView(services: Pick<WizardServices, 'realtimeState'>) {
  if (!services.realtimeState) return null;
  return services.realtimeState();
}

export const WIZARD_TITLES = {
  1: 'wizard.welcome.title',
  2: 'wizard.perm.heading',
  3: 'wizard.lang.heading',
  4: 'wizard.tr.heading',
} as const;

export const WIZARD_DESCS = {
  1: 'wizard.welcome.tip',
  2: 'wizard.perm.desc',
  3: 'wizard.lang.desc',
  4: 'wizard.tr.desc',
} as const;

export async function attachWindowCloseGuard(
  isClosing: () => boolean,
  onCloseRequest: () => void,
): Promise<(() => void) | undefined> {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return await getCurrentWindow().onCloseRequested((e) => {
      if (isClosing()) return;
      e.preventDefault();
      onCloseRequest();
    });
  } catch {
    return undefined;
  }
}

export function devWizardOverrides(search: string) {
  const params = new URLSearchParams(search);
  const wp = params.get('wizprov');
  const prov = wp ? providerById(wp) : undefined;
  const wl = params.get('wizlocal');
  const local = wl ? providerById(wl) : undefined;
  const wc = params.get('wizchoice');
  const choice = wc === 'cloud' || wc === 'local' || wc === 'system_mt' || wc === 'realtime' || wc === 'later' ? wc : null;
  return {
    wizdone: params.get('wizdone') === '1',
    provider: prov ? { id: prov.id, baseUrl: prov.baseUrl, model: prov.model } : null,
    localProviderId: local?.local ? local.id : null,
    choice,
  };
}

export function resolveConfigForm(
  cfg: ConfigView,
  opts: { applyForm: boolean; currentProvider: string; currentLocalProvider: string; doneSteps: readonly string[] },
) {
  const defaultCloud = providerById(DEFAULT_PROVIDER_ID)!;
  const pid = initialProviderId(cfg);
  const entry = backendEntry(cfg, pid);
  const p = providerById(pid);
  const localProvider = p?.local ? pid : opts.currentLocalProvider;
  const provider = opts.applyForm ? pid : opts.currentProvider;
  const baseUrl = opts.applyForm ? (entry?.baseUrl ?? p?.baseUrl ?? defaultCloud.baseUrl) : null;
  const model = opts.applyForm ? (entry?.model ?? p?.model ?? defaultCloud.model) : null;
  const keySaved = backendEntry(cfg, provider)?.hasKey ?? false;
  const trusted = provider === pid && keySaved && savedKeyTrusted(opts.doneSteps, cfg, pid);
  return { pid, localProvider, provider, baseUrl, model, keySaved, trusted };
}
