// 复制到剪贴板与保存为文件。保存走后端 `export_save`（写进「下载」文件夹并回报路径），不依赖 WebView 的下载行为。
import { commands } from '$lib/bindings';

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落到下面的兜底
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 存进「下载」文件夹；成功返回完整路径（保存回执），失败返回 null。 */
export async function saveAsFile(filename: string, content: string): Promise<string | null> {
  try {
    const r = await commands.exportSave(filename, content);
    return r.status === 'ok' ? r.data : null;
  } catch {
    return null;
  }
}

/** 在访达中显示刚导出的文件。 */
export async function revealExport(path: string): Promise<boolean> {
  try {
    const r = await commands.exportReveal(path);
    return r.status === 'ok' && r.data;
  } catch {
    return false;
  }
}
