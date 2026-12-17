import { pinia } from './pinia';
import 悬浮球界面 from './悬浮球界面.vue';
import { createApp } from 'vue';
import type { Host } from './host';
import { 悬浮球直径, 悬浮球高 } from './theme';

const SRCDOC = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>彼方</title><style>*,*::before,*::after{box-sizing:border-box;}html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent;}body:focus,html:focus{outline:none;}</style></head><body></body></html>`;
const FORCE_CSS = `iframe[script_id]{border:none!important;outline:none!important;box-shadow:none!important;background:transparent!important;}iframe[script_id]:focus,iframe[script_id]:focus-visible,iframe[script_id]:focus-within{outline:none!important;}`;
const CLEANUP_IDS = ['bf-toast-stack', 'bf-toast-anchor', '彼方_更新弹窗', 'bf-orb-force-style', 'bf-panel-dim', 'bf-panel-status'];

/** 搬运样式进嵌套 iframe，并保证 #bf-theme-vars 位于 head 末尾 */
function copyStylesTo(nestedDoc: Document) {
  const existing = new Set([...nestedDoc.head.querySelectorAll('style')].map(s => s.textContent));
  document.head.querySelectorAll('style').forEach((s) => {
    const 文本 = s.textContent ?? '';
    if (!文本 || existing.has(文本)) return;
    // 原生扩展与酒馆共用同一个 document.head：只搬彼方自己的样式，别把别的扩展/酒馆主题样式搬进面板 iframe。
    const 是彼方样式 = s.id.startsWith('bf-') || 文本.includes('.bf-') || 文本.includes('bfToast');
    if (是彼方样式) nestedDoc.head.appendChild(s.cloneNode(true));
  });
  const 主题块 = nestedDoc.getElementById('bf-theme-vars');
  if (主题块 && nestedDoc.head.lastElementChild !== 主题块) nestedDoc.head.appendChild(主题块);
}

/** 界面挂载器: 边界函数, 由 index.ts 传入真实宿主 */
function mountFloatingOrb(host: Host) {
  let 打开面板 = () => {};
  $(() => {
    const app = createApp(悬浮球界面, { host }).use(pinia);
    if (!document.getElementById('bf-orb-force-style')) {
      const style = document.createElement('style');
      style.id = 'bf-orb-force-style';
      style.textContent = FORCE_CSS;
      document.head.appendChild(style);
    }
    const $app = $('<iframe>')
      .attr({ script_id: host.vars.scriptId(), frameborder: 0, tabindex: -1, title: '彼方', srcdoc: SRCDOC })
      .css({
        position: 'fixed', left: '0px', top: '0px', width: `${悬浮球直径}px`, height: `${悬浮球高}px`,
        border: 'none', outline: 'none', boxShadow: 'none', pointerEvents: 'none', zIndex: '2147483000',
      })
      .appendTo('body');
    打开面板 = () => {
      try {
        const win = ($app[0] as HTMLIFrameElement).contentWindow as any;
        win?.__bfOpenPanel?.();
      } catch { /* 忽略跨帧打开失败 */ }
    };
    const styleCopyTimers: Array<ReturnType<typeof window.setTimeout>> = [];
    const clearStyleCopyTimers = () => { while (styleCopyTimers.length > 0) window.clearTimeout(styleCopyTimers.pop()); };
    $app.on('load', () => {
      const nestedDoc = ($app[0] as HTMLIFrameElement).contentDocument;
      if (!nestedDoc) return;
      copyStylesTo(nestedDoc);
      app.mount(nestedDoc.body);
      $app[0].style.pointerEvents = 'auto';
      clearStyleCopyTimers();
      styleCopyTimers.push(window.setTimeout(() => copyStylesTo(nestedDoc), 300), window.setTimeout(() => copyStylesTo(nestedDoc), 1200));
    });
    $(window).on('pagehide', () => {
      clearStyleCopyTimers();
      app.unmount();
      $app.remove();
      document.getElementById('bf-orb-force-style')?.remove();
      const 文档们 = new Set<Document>([document]);
      try { if (window.parent !== window) 文档们.add(window.parent.document); } catch { /* 忽略跨域父文档 */ }
      for (const doc of 文档们) {
        try {
          CLEANUP_IDS.forEach(id => doc.getElementById(id)?.remove());
          doc.querySelector('style[data-bf-pop]')?.remove();
        } catch { /* 忽略清理异常 */ }
      }
    });
  });
  return { 打开面板: () => 打开面板() };
}

export { mountFloatingOrb };
