// 设置二级页（票 32）：关于。
// N-1179：快捷键不再是独立二级页，入口跳到高级设置·快捷键标签（热键录入只剩一处）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import AboutPage from './AboutPage.svelte';
import type { SubpageServices } from './services';
import type { PackPlanDto, VirtualMicStatusDto } from '$lib/bindings';

afterEach(cleanup);

export function vmicDto(over: Partial<VirtualMicStatusDto> = {}): VirtualMicStatusDto {
  return {
    state: 'not_installed',
    display_name: 'BlackHole 2ch',
    device_id: null,
    device_name: null,
    target_uid: '',
    target_name: 'BlackHole 2ch',
    acknowledged: false,
    confirmation_pending: false,
    selected_target_missing: false,
    read_only: false,
    devices: [],
    suggestions: [],
    steps: ['安装虚拟麦克风（需要管理员密码）', '装好后重启一次'],
    needs_admin: true,
    official_url: 'https://example.test/driver.pkg',
    restarts: [],
    ...over,
  };
}

function subpageServices(over: Partial<SubpageServices> = {}): SubpageServices {
  return {
    virtualMicStatus: vi.fn(async () => vmicDto()),
    virtualMicSetTarget: vi.fn(async () => vmicDto({ state: 'ready' })),
    virtualMicAcknowledge: vi.fn(async () => vmicDto({ state: 'ready', acknowledged: true })),
    openInstaller: vi.fn(async () => {}),
    restartApp: vi.fn(async () => {}),
    openLicenses: vi.fn(async () => {}),
    buildInfo: vi.fn(async () => ({ version: '1.2.3', git_sha: 'abc1234', built_at: '2026-11-21T00:00:00Z' })),
    packPlan: vi.fn(async (): Promise<PackPlanDto> => ({
      pack: 'recommended',
      plan: 'recommended',
      slots: [
        { slot: 'vad', model_id: 'vad', origin: 'bundled', status: 'ready' },
        { slot: 'asr', model_id: 'asr', origin: 'bundled', status: 'ready' },
      ],
    })),
    ...over,
  };
}

describe('设置二级页·关于（§4.6.5）', () => {
  it('产品名、版本号、两句隐私声明与安装包/模型计划；没有检查更新/诊断包/用量', async () => {
    render(AboutPage, { services: subpageServices() });
    expect(screen.getByTestId('about-product')).toHaveTextContent('同传箱');
    expect(screen.getByTestId('about-version-loading')).toBeInTheDocument();
    expect(await screen.findByTestId('about-version')).toHaveTextContent('版本 1.2.3 (abc1234)');
    expect(screen.getByTestId('about-privacy')).toHaveTextContent('本地模式下，会议里的声音只在这台电脑上处理');
    expect(screen.getByTestId('about-privacy')).toHaveTextContent('翻译和生成总结时，只有文字会发给你选的翻译服务。');
    // 验收 41：关于页能看到包型、计划与每槽来源。
    expect(await screen.findByTestId('about-pack-plan-type')).toHaveTextContent('推荐包');
    expect(screen.getByTestId('about-pack-plan-plan')).toHaveTextContent('推荐计划');
    expect(screen.getByTestId('about-pack-plan-slot-vad')).toHaveTextContent('vad');
    expect(screen.getByTestId('about-pack-plan-slot-vad')).toHaveTextContent('随包');
    expect(screen.getByTestId('about-pack-plan-slot-vad')).toHaveTextContent('已就绪');
    const text = document.body.textContent ?? '';
    for (const banned of ['检查更新', '诊断包', '用量统计']) expect(text).not.toContain(banned);
  });

  it('版本号读取失败显示错误并支持重试', async () => {
    let calls = 0;
    const buildInfo = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('ipc failed');
      return { version: '1.2.3', git_sha: 'abc1234', built_at: '2026-11-21T00:00:00Z' };
    });
    render(AboutPage, { services: subpageServices({ buildInfo }) });
    expect(await screen.findByTestId('about-version-failed')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('about-version-retry'));
    expect(await screen.findByTestId('about-version')).toHaveTextContent('版本 1.2.3 (abc1234)');
  });

  it('包/计划读不到时不崩：显示“未知”', async () => {
    const packPlan = vi.fn(async () => null);
    render(AboutPage, { services: subpageServices({ packPlan }) });
    expect(await screen.findByTestId('about-pack-plan-type')).toHaveTextContent('未知');
    expect(screen.getByTestId('about-pack-plan-plan')).toHaveTextContent('未知');
  });

  it('有「第三方许可」入口：点击打开包内 notices，不发网络请求（验收 14）', async () => {
    const openLicenses = vi.fn(async () => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(AboutPage, { services: subpageServices({ openLicenses }) });
    const entry = screen.getByTestId('about-licenses');
    expect(entry).toHaveTextContent('第三方许可');
    await fireEvent.click(entry);
    expect(openLicenses).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
