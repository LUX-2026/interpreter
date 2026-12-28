// AI 服务页的真实 IPC 实现（commands 来自生成的 bindings）。Key 只会随用户在输入框里敲入的那一次 set_config 发往后端；
// 读回来的配置里密钥永远是占位 `********`（后端 `get_config` 脱敏），前端从不拿到明文。
import { commands } from '$lib/bindings';
import { unwrap } from '$lib/ipc';
import { getSharedConfigStore } from '$lib/stores/config.svelte';
import type { ConfigView } from '../types';
import type { AiServices, SetupState, TranslateResponseInfo } from './types';
import { aiConfigured } from './logic';
import { readCloudStatus } from '$lib/link/readiness';
import { getPath } from '../logic';

const isGrade = (v: string | null | undefined): v is TranslateResponseInfo['grade'] => v === 'fast' || v === 'normal' || v === 'slow';

export const realAiServices: AiServices = {
  getConfig: async () => {
    const store = getSharedConfigStore();
    const cfg = await store.load();
    if (!cfg) throw new Error(store.error ?? 'Failed to load config');
    return cfg as ConfigView;
  },
  patchConfig: async (patch) => {
    const store = getSharedConfigStore();
    const cfg = await store.patch(patch);
    if (!cfg) throw new Error(store.error ?? 'Failed to save config');
    return cfg as ConfigView;
  },
  testBackend: async (backend) => unwrap(await commands.llmTest(backend)),
  testCloudAsr: async (backend) => unwrap(await commands.llmAudioTest(backend)),
  listModels: async (backend) => unwrap(await commands.llmListModels(backend)),
  probeLocal: async (kind, baseUrl) => unwrap(await commands.localLlmProbe(kind, baseUrl)),
  translateResponse: async () => {
    const r = unwrap(await commands.capabilityReport());
    return {
      grade: isGrade(r.translate_response) ? r.translate_response : null,
      firstTokenMs: r.translate_first_token_ms ?? null,
    };
  },
  memoryInfo: async () => {
    const r = unwrap(await commands.capabilityReport());
    return { memGb: r.mem_gb ?? null, headroomGb: r.headroom_gb ?? null };
  },
  systemMtStatus: async () => unwrap(await commands.systemMtStatus()),
  systemMtPrepare: async () => unwrap(await commands.systemMtPrepare()),
};

/** 首页“去设置 AI”横幅的数据（`MainWindow` 的 `loadSetup` 默认实现）：引导流程是否走完 + AI 是否已配好。 */
export async function loadSetupState(
  services: Pick<AiServices, 'getConfig'> = realAiServices,
  readCloud: () => Promise<import('$lib/bindings').CloudStatusDto | null | undefined> = () => commands.cloudStatus(),
): Promise<SetupState> {
  const [cfg, cloudStatus] = await Promise.all([
    services.getConfig(),
    readCloudStatus(readCloud),
  ]);
  return {
    onboardingGuided: getPath(cfg, 'onboarding.guided') === true,
    aiConfigured: aiConfigured(cfg, cloudStatus),
  };
}
