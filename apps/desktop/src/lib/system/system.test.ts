import { describe, expect, it } from 'vitest';
import type { SystemSnapshotDto } from '$lib/bindings';
import idleFixture from '../../../../../tests/fixtures/system_snapshot/idle.json';
import listeningFixture from '../../../../../tests/fixtures/system_snapshot/listening_active.json';
import silentGrantedFixture from '../../../../../tests/fixtures/system_snapshot/silent_frames_granted.json';
import sharingHiddenFixture from '../../../../../tests/fixtures/system_snapshot/sharing_hidden.json';
import cloudGeminiFixture from '../../../../../tests/fixtures/system_snapshot/cloud_gemini.json';
import { MockSystemAdapter } from './adapter';
import { SystemStore } from './store.svelte';
import { deriveViewModel } from './view-model';

const FIXTURES = {
  idle: idleFixture as SystemSnapshotDto,
  listening: listeningFixture as SystemSnapshotDto,
  silentGranted: silentGrantedFixture as SystemSnapshotDto,
  sharingHidden: sharingHiddenFixture as SystemSnapshotDto,
  cloudGemini: cloudGeminiFixture as SystemSnapshotDto,
};

describe('SystemStore + MockSystemAdapter + shared JSON fixtures', () => {
  it('loads and derives all 5 shared JSON fixtures consistently', () => {
    const idleVm = deriveViewModel(FIXTURES.idle);
    expect(idleVm.shared.runEnabled).toBe(false);
    expect(idleVm.shared.listen.active).toBe(false);
    expect(idleVm.shared.conclusion.level).toBe('ready');

    const listenVm = deriveViewModel(FIXTURES.listening);
    expect(listenVm.shared.listen.active).toBe(true);
    expect(listenVm.shared.listen.reasons).toEqual(['subtitle']);
    expect(listenVm.subtitleCtl.activeSessionId).toBe(42);

    const silentVm = deriveViewModel(FIXTURES.silentGranted);
    expect(silentVm.runtime.captureOk).toBe(true);
    expect(silentVm.runtime.permissionMissing).toBe(false);
    expect(silentVm.shared.conclusion.level).toBe('ready');

    const sharingVm = deriveViewModel(FIXTURES.sharingHidden);
    expect(sharingVm.subtitleCtl.sharingHidden).toBe(true);
    expect(sharingVm.shared.listen.active).toBe(true);
    expect(sharingVm.shared.conclusion.level).toBe('sharing');

    const cloudVm = deriveViewModel(FIXTURES.cloudGemini);
    expect(cloudVm.channels.listenScheme).toBe('cloud');
    expect(cloudVm.channels.diarization).toBe(false);
    expect(cloudVm.channels.glossary).toBe(false);
    expect(cloudVm.shared.onAir).toBe(true);
  });

  it('drops stale snapshots with applied_config_seq < localPendingConfigSeq (anti-toggle-bounce)', async () => {
    const adapter = new MockSystemAdapter(FIXTURES.idle);
    const store = new SystemStore(adapter);
    await store.init();
    expect(store.snapshot?.seq).toBe(1);

    const pendingSeq = store.beginConfigWrite();
    expect(pendingSeq).toBe(1);

    // Stale snapshot from before config commit (applied_config_seq = 0 < 1) must be dropped
    const stale: SystemSnapshotDto = { ...FIXTURES.idle, seq: 2, applied_config_seq: 0 };
    expect(store.applySnapshot(stale)).toBe(false);
    expect(store.snapshot?.seq).toBe(1);

    // Snapshot with applied_config_seq >= 1 is accepted and clears pending seq
    const fresh: SystemSnapshotDto = { ...FIXTURES.listening, seq: 3, applied_config_seq: 1 };
    expect(store.applySnapshot(fresh)).toBe(true);
    expect(store.snapshot?.seq).toBe(3);
    expect(store.localPendingConfigSeq).toBe(0);

    // Out-of-order lower seq is also dropped
    expect(store.applySnapshot({ ...FIXTURES.idle, seq: 2, applied_config_seq: 1 })).toBe(false);
    expect(store.snapshot?.seq).toBe(3);

    // Newly opened panel starting at server watermark 5 writes with seq 6 and rejects pre-commit 5
    const store2 = new SystemStore(new MockSystemAdapter({ ...FIXTURES.listening, seq: 10, applied_config_seq: 5 }));
    await store2.init();
    const nextSeq = store2.beginConfigWrite();
    expect(nextSeq).toBe(6);
    expect(store2.applySnapshot({ ...FIXTURES.idle, seq: 11, applied_config_seq: 5 })).toBe(false);
    expect(store2.applySnapshot({ ...FIXTURES.idle, seq: 12, applied_config_seq: 6 })).toBe(true);
    store2.dispose();

    store.dispose();
  });
});
