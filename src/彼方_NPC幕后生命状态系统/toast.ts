import { 建提示条, 提示条模式列表, 提示条模式默认, 放行提示条 } from '../共用/提示条';
import type { ToastType, 提示条模式, 提示条配色, 提示条状态事件 } from '../共用/提示条';
import { 弹窗兜底配色, 弹窗变量, 悬浮球直径, 提示条严重度, 提示条阴影 } from './theme';

export type { ToastType, 提示条模式, 提示条状态事件 };
export { 提示条模式列表, 提示条模式默认 };
export type ToastColors = 提示条配色;

type 状态监听 = (事件: 提示条状态事件 | null) => void;
let 当前模式: 提示条模式 = 提示条模式默认;
const 状态监听们 = new Set<状态监听>();
const 派发状态 = (事件: 提示条状态事件 | null) => {
  for (const 监听 of 状态监听们) { try { 监听(事件); } catch { /* 忽略单个监听异常 */ } }
};

export function 设提示条模式(值: unknown): void {
  if ((提示条模式列表 as readonly string[]).includes(String(值))) 当前模式 = 值 as 提示条模式;
}
export function 取提示条模式(): 提示条模式 { return 当前模式; }
export function 订阅提示条状态(监听: 状态监听): () => void {
  状态监听们.add(监听);
  return () => 状态监听们.delete(监听);
}
export function 重置提示条状态(): void { 派发状态(null); }

const 提示条 = 建提示条({
  前缀: 'bf',
  配色变量: 弹窗变量,
  配色兜底: 弹窗兜底配色,
  严重度色: { success: 提示条严重度.success, info: 提示条严重度.info, warning: 提示条严重度.warning, error: 提示条严重度.error },
  球半径: 悬浮球直径 / 2,
  堆栈层序: 2147483003,
  兜底锚点: (视口宽, 视口高) => ({ x: 视口宽 - 悬浮球直径, y: 视口高 - 110 }),
  允许顶层: true,
  放行: type => 放行提示条(当前模式, type),
  通知状态: 派发状态,
  外观: {
    圆角: 10, 阴影: 提示条阴影, 边线宽: 3, 内边距: '11px 16px 11px 18px',
    字体: '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif',
    错误整块换色: false, 错误大标记: false,
    入场动画: 'bfToastIn .18s ease-out', 错误动画: 'bfToastIn .18s ease-out', 退场动画: 'bfToastOut .16s ease forwards',
  },
});

const {
  showToast, toastSuccess, toastInfo, toastWarning, toastError,
  setToastColors, setToastAnchor, setToastSuppressed,
} = 提示条;
export {
  showToast, toastSuccess, toastInfo, toastWarning, toastError,
  setToastColors, setToastAnchor, setToastSuppressed,
};
