/** 保留期判定：与后端 `ptt_store::retention::sweep` 同口径（按结束时间，进行中不动，恰好到期算到期）。 */
export interface RetentionSession {
  started_at: number;
  ended_at: number | null;
  status: string;
}

const DAY_MS = 86_400_000;

export const RETENTION_CHOICES = [30, 90, 180, 365] as const;

export function expiredCount(sessions: readonly RetentionSession[], days: number, now: number): number {
  return sessions.filter((s) => s.status !== 'running' && now - (s.ended_at ?? s.started_at) >= days * DAY_MS).length;
}

/** 新值比当前值短（会删掉原本保留的记录）。`null` = 永久。 */
export function shortens(current: number | null, next: number | null): boolean {
  return next !== null && (current === null || next < current);
}
