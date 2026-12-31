import { currentMonitor } from '@tauri-apps/api/window';
import { commands } from '$lib/bindings';
import { OVERLAY_DEFAULT } from '$lib/layout';
import { mountApp } from '../mount';
import OverlayWindow from './OverlayWindow.svelte';
import { tauriSubtitleFeed } from './feed';
import { OverlayCollapse } from './collapse';
import { OverlayFit, OverlayFrame, tauriWindowDriver } from './fit';
import { createOverlayQuick } from './quick';

async function resolveExpandedSize(): Promise<{ w: number; h: number }> {
  try {
    const [res, mon] = await Promise.all([commands.getConfig(), currentMonitor().catch(() => null)]);
    if (res.status === 'ok') {
      const sub = (res.data as { subtitle?: Record<string, unknown> })?.subtitle;
      const monId = mon?.name ?? undefined;
      const screens = sub?.screen_sizes as Record<string, { w?: number; h?: number }> | undefined;
      const fromScreen = monId && screens ? screens[monId] : undefined;
      if (fromScreen && typeof fromScreen.w === 'number' && typeof fromScreen.h === 'number') {
        return { w: fromScreen.w, h: fromScreen.h };
      }
      const size = sub?.size as { w?: number; h?: number } | undefined;
      if (size && typeof size.w === 'number' && typeof size.h === 'number') {
        return { w: size.w, h: size.h };
      }
    }
  } catch {
    // ignore and fall back to OVERLAY_DEFAULT
  }
  return { w: OVERLAY_DEFAULT.w, h: OVERLAY_DEFAULT.h };
}

export default mountApp(OverlayWindow, {
  feed: tauriSubtitleFeed,
  quick: createOverlayQuick(),
  fit: new OverlayFit(tauriWindowDriver()),
  collapse: new OverlayCollapse(tauriWindowDriver(), resolveExpandedSize),
  frame: new OverlayFrame(tauriWindowDriver()),
});
