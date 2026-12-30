// 一场记录 → 导出用数据：单场、当天全部与清空前备份共用，保证三处装的是同样的内容。
import { t } from '$lib/i18n';
import type { HistorySessionExport } from '$lib/export/history-export';
import type { createHistoryServices } from '$lib/settings/history/services';
import type { SessionSummary } from '$lib/settings/history/types';

export async function loadSessionExport(
  svc: ReturnType<typeof createHistoryServices>,
  s: SessionSummary,
  title: string,
): Promise<HistorySessionExport> {
  const r = await svc.loadSession(s.id);
  const mins = await svc.minutesSnapshot(s.id);
  return {
    startedAt: s.started_at,
    endedAt: s.ended_at,
    title,
    status: s.status ?? '',
    endedReason: s.ended_reason ?? null,
    lastAliveAt: s.last_alive_at ?? null,
    lines: r.lines,
    summary: r.summary?.text ?? null,
    minutes: (mins?.items ?? []).map((i) => `${t(`minutes.kind.${i.kind}` as 'minutes.kind.point')}：${i.text}`),
  };
}
