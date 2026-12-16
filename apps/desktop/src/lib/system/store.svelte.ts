import type { SystemSnapshotDto } from '$lib/bindings';
import { createDefaultSystemAdapter, type SystemAdapter } from './adapter';
import { deriveViewModel, EMPTY_VIEW_MODEL, type SystemViewModel } from './view-model';

export class SystemStore {
  snapshot = $state<SystemSnapshotDto | null>(null);
  viewModel = $derived<SystemViewModel>(
    this.snapshot ? deriveViewModel(this.snapshot) : EMPTY_VIEW_MODEL,
  );
  displaySeq = $state(0);

  #adapter: SystemAdapter;
  #localConfigSeq = 0;
  #localPendingConfigSeq = 0;
  #offs: Array<() => void> = [];
  #onChange?: (snap: SystemSnapshotDto) => void;

  constructor(
    adapter: SystemAdapter = createDefaultSystemAdapter(),
    onChange?: (snap: SystemSnapshotDto) => void,
  ) {
    this.#adapter = adapter;
    this.#onChange = onChange;
  }

  get localPendingConfigSeq(): number {
    return this.#localPendingConfigSeq;
  }

  /** 开始一次本地配置写入，返回严格高于当前服务端水位线的 `localConfigSeq` 以防止在途旧快照回弹闪烁。 */
  beginConfigWrite(): number {
    const floor = this.snapshot?.applied_config_seq ?? 0;
    this.#localConfigSeq = Math.max(this.#localConfigSeq, floor) + 1;
    this.#localPendingConfigSeq = this.#localConfigSeq;
    return this.#localConfigSeq;
  }

  /** 写入失败时回滚未提交的 `localPendingConfigSeq`，防止后续快照被永久阻塞。 */
  rollbackConfigWrite(seq: number): void {
    if (this.#localPendingConfigSeq === seq) {
      this.#localPendingConfigSeq = 0;
    }
  }

  /** 提交带因果序号的配置写入。 */
  async writeConfigWithSeq(patch: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const seq = this.beginConfigWrite();
    if (this.#adapter.setConfigWithSeq) {
      try {
        return await this.#adapter.setConfigWithSeq(patch, seq);
      } catch (e) {
        this.rollbackConfigWrite(seq);
        throw e;
      }
    }
    this.rollbackConfigWrite(seq);
    return null;
  }

  /** 应用一次快照：丢弃乱序旧包与 `applied_config_seq < localPendingConfigSeq` 的陈旧包。 */
  applySnapshot(snap: SystemSnapshotDto): boolean {
    if (this.snapshot !== null && snap.seq < this.snapshot.seq) {
      return false;
    }
    if (snap.applied_config_seq < this.#localPendingConfigSeq) {
      return false;
    }
    if (snap.applied_config_seq >= this.#localPendingConfigSeq) {
      this.#localPendingConfigSeq = 0;
    }
    this.snapshot = snap;
    this.#onChange?.(snap);
    return true;
  }

  async init(): Promise<boolean> {
    this.#offs.push(await this.#adapter.onSnapshot((s) => this.applySnapshot(s)));
    if (this.#adapter.onFocus) {
      this.#offs.push(
        await this.#adapter.onFocus(() => {
          this.displaySeq += 1;
          void this.refresh();
        }),
      );
    }
    const snap = await this.#adapter.getSnapshot();
    if (snap) {
      this.applySnapshot(snap);
      return true;
    }
    return false;
  }

  async refresh(): Promise<void> {
    const snap = await this.#adapter.getSnapshot();
    if (snap) this.applySnapshot(snap);
  }

  dispose(): void {
    this.#offs.forEach((off) => off());
    this.#offs = [];
  }

  reset(): void {
    this.dispose();
    this.snapshot = null;
    this.#localConfigSeq = 0;
    this.#localPendingConfigSeq = 0;
    this.displaySeq = 0;
  }
}

let shared: SystemStore | null = null;
export function getSystemStore(): SystemStore {
  return (shared ??= new SystemStore());
}

export function createSystemStore(
  adapter: SystemAdapter = createDefaultSystemAdapter(),
  onChange?: (snap: SystemSnapshotDto) => void,
): SystemStore {
  return new SystemStore(adapter, onChange);
}
