// 虚拟麦一键安装 / 修复的前端状态与 E_DRIVER_INSTALL 错误映射（Issue #25）。
import { t, type MessageKey } from '$lib/i18n';
import { IpcError } from '$lib/ipc';
import { friendlyMessage } from './logic';

export type VmicOpPhase =
  | 'idle'
  | 'installing'
  | 'waiting_device'
  | 'testing'
  | 'repairing'
  | 'loopback_failed'
  | 'device_missing'
  | 'reboot_required'
  | 'failed';

export interface VmicOpState {
  phase: VmicOpPhase;
  error: string | null;
  /** 仅 `detail === 'driver.unsupported'` 时为 true，界面据此决定是否保留外部安装包降级入口。 */
  unsupported: boolean;
}

export const INITIAL_VMIC_OP: VmicOpState = {
  phase: 'idle',
  error: null,
  unsupported: false,
};

export function isVmicOpBusy(op: VmicOpState): boolean {
  return (
    op.phase === 'installing' ||
    op.phase === 'waiting_device' ||
    op.phase === 'testing' ||
    op.phase === 'repairing'
  );
}

const DETAIL_MESSAGE_KEY: Record<string, MessageKey> = {
  'driver.download': 'wizard.vmic.install_err.download',
  'driver.verify': 'wizard.vmic.install_err.verify',
  'driver.installer': 'wizard.vmic.install_err.installer',
  'driver.unsupported': 'wizard.vmic.install_err.unsupported',
};

/**
 * 将 `driverInstall` / `driverRepair` 抛出的 `E_DRIVER_INSTALL` 映射为 4 种标准白话文案，
 * 并标记是否为 `Unsupported`（仅此场景保留打开外部安装包的降级入口）。
 */
export function driverInstallErrorInfo(err: unknown): { message: string; unsupported: boolean } {
  const detail =
    err instanceof IpcError
      ? err.dto.detail
      : err && typeof err === 'object' && 'detail' in err
        ? (err as { detail?: unknown }).detail
        : null;
  const key = typeof detail === 'string' ? DETAIL_MESSAGE_KEY[detail] : undefined;
  if (key) {
    return {
      message: t(key),
      unsupported: detail === 'driver.unsupported',
    };
  }
  return {
    message: friendlyMessage(err),
    unsupported: false,
  };
}
