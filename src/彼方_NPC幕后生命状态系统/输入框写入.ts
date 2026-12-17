import { toastSuccess } from './toast';

/** 将【引子】等文本写入酒馆输入框，无接口时自动回退剪贴板 */
export async function 写入酒馆输入框(rawText: string): Promise<void> {
  const 文本 = rawText.replace(/\p{Cc}+/gu, ' ').trim();
  const 安全 = 文本.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\{(?=\{)/g, '{ ').replace(/\}(?=\})/g, '} ');
  const g = globalThis as Record<string, any>;
  const slash: ((c: string) => Promise<unknown>) | undefined = g.triggerSlash ?? g.TavernHelper?.triggerSlash ?? g.parent?.TavernHelper?.triggerSlash;
  try {
    if (typeof slash === 'function') { await slash(`/setinput ${安全}`); toastSuccess('已写入输入框'); return; }
  } catch { /* 回退剪贴板 */ }
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(文本); toastSuccess('已复制到剪贴板'); } } catch { /* 静默 */ }
}
