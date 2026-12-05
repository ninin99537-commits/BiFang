// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)。
// .vue 用**默认导入**: 组件本身就是它的默认导出(原先写成从命名空间取 ["default"])。
import { pinia } from './pinia';
import 悬浮球界面 from './悬浮球界面.vue';
import { createApp } from 'vue';
import type { Host } from './host';
import { 悬浮球直径, 悬浮球高 } from './theme';

const SRCDOC = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>彼方</title><style>*,*::before,*::after{box-sizing:border-box;}html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent;}body:focus,html:focus{outline:none;}</style></head><body></body></html>`;
/**
 * 把样式搬进嵌套 iframe。
 *
 * ⚠ 主题变量块（`#bf-theme-vars`，由 `theme.ts` 生成）必须**最后**进 head。
 *   组件样式（vue-loader 注入的 `<style>`）里也写了 `.bf-root { --bf-* }` —— 那是 SFC 编译时
 *   把 `<style>` 里的变量声明一并打进来的结果，与主题块**同优先级**。谁在后面谁赢，
 *   所以主题块若先到，`.bf-root[data-theme='light']` 那一整段覆盖就被组件样式压掉，
 *   日间模式实际跑的是夜间色（2026-12-05 实测：`data-theme=light` 时
 *   `--bf-tab-ink` 仍是夜间的 #9798a8，日间侧栏文字对比度只有 2.2）。
 *   ⇒ 搬完所有样式后把主题块挪到 head 末尾（后面的 300ms / 1200ms 两次补搬也一样）。
 */
function copyStylesTo(nestedDoc: Document) {
    const existing = new Set([...nestedDoc.head.querySelectorAll('style')].map(style => style.textContent));
    document.head.querySelectorAll('style').forEach(style => {
        if (style.textContent && !existing.has(style.textContent)) {
            nestedDoc.head.appendChild(style.cloneNode(true));
        }
    });
    const 主题块 = nestedDoc.getElementById('bf-theme-vars');
    if (主题块 && nestedDoc.head.lastElementChild !== 主题块)
        nestedDoc.head.appendChild(主题块);
}
/** 界面挂载器: 边界函数, 由 index.ts 传入真实宿主(约定见 host.ts 顶部) */
function mountFloatingOrb(host: Host) {
    /** 打开面板: 空实现占位, iframe 建好后指向真实入口(脚本按钮用) */
    let 打开面板 = () => { };
    $(() => {
        const app = createApp(悬浮球界面, { host }).use(pinia);
        // 强制父页面不给悬浮球 iframe 画任何边框/焦点框（Chrome 会对聚焦的 iframe 显示默认外框）
        if (!document.getElementById('bf-orb-force-style')) {
            const style = document.createElement('style');
            style.id = 'bf-orb-force-style';
            style.textContent = `
      iframe[script_id] {
        border: none !important;
        outline: none !important;
        box-shadow: none !important;
        background: transparent !important;
      }
      iframe[script_id]:focus,
      iframe[script_id]:focus-visible,
      iframe[script_id]:focus-within {
        outline: none !important;
      }`;
            document.head.appendChild(style);
        }
        const $app = $(`<iframe>`)
            // title：读屏念框架名（没有它就是「未命名框架」）；lang 在 srcdoc 里给了 zh-CN
            .attr({ script_id: host.vars.scriptId(), frameborder: 0, tabindex: -1, title: '彼方', srcdoc: SRCDOC })
            .css({
            position: 'fixed',
            left: '0px',
            top: '0px',
            width: `${悬浮球直径}px`,
            height: `${悬浮球高}px`,
            border: 'none',
            outline: 'none',
            boxShadow: 'none',
            // 挂载成功前绝不吃指针事件：壳一插进 DOM 就停在 [0,0] 且 44×44，
            // 挂载一旦抛错它就永久钉在那里吃掉左上角全部指针事件，压住别的插件。
            pointerEvents: 'none',
            zIndex: '2147483000',
        })
            .appendTo('body');
        // 脚本按钮的入口: 直接调用挂载在 iframe window 上的 __bfOpenPanel。
        // 不能用 dispatchEvent —— 组件代码跑在脚本 iframe 的 JS 上下文里,
        // 派发到嵌套 iframe window 上的事件它永远收不到(2026-10-23 真机踩过)。
        打开面板 = () => {
            try {
                const win = ($app[0] as HTMLIFrameElement).contentWindow as any;
                win?.__bfOpenPanel?.();
            }
            catch {
                // iframe 未就绪 / 被跨域策略拦下: 静默
            }
        };
        const styleCopyTimers: Array<ReturnType<typeof window.setTimeout>> = [];
        function clearStyleCopyTimers() {
            while (styleCopyTimers.length > 0) {
                window.clearTimeout(styleCopyTimers.pop());
            }
        }
        $app.on('load', () => {
            const nestedDoc = ($app[0] as HTMLIFrameElement).contentDocument;
            if (!nestedDoc)
                return;
            copyStylesTo(nestedDoc);
            app.mount(nestedDoc.body);
            // mount 走通 ⇒ onMounted 已把球迁走，此刻才接管指针事件
            $app[0].style.pointerEvents = 'auto';
            clearStyleCopyTimers();
            styleCopyTimers.push(
                window.setTimeout(() => copyStylesTo(nestedDoc), 300),
                window.setTimeout(() => copyStylesTo(nestedDoc), 1200),
            );
        });
        $(window).on('pagehide', () => {
            clearStyleCopyTimers();
            app.unmount();
            $app.remove();
            // 清理脚本当前 iframe document 上的强制样式
            document.getElementById('bf-orb-force-style')?.remove();
            // 清理彼方写到酒馆页面(父文档)上的元素: 弹窗容器/锚点/更新弹窗/样式,
            // 脚本停用后不留残迹(重载时会重新创建, 不影响热重载)
            try {
                const pdoc = window.parent !== window ? window.parent.document : null;
                if (pdoc) {
                    ['bf-toast-stack', 'bf-toast-anchor', '彼方_更新弹窗', 'bf-orb-force-style', 'bf-panel-dim', 'bf-panel-status'].forEach(id => {
                        pdoc.getElementById(id)?.remove();
                    });
                    pdoc.querySelector('style[data-bf-pop]')?.remove();
                }
            }
            catch {
                // 跨域等异常忽略
            }
        });
    });
    return { 打开面板: () => 打开面板() };
}

export { mountFloatingOrb };
