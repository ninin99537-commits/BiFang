import { ref, watch } from 'vue';
import { 建偏好会话 } from '../共用/界面偏好';
import type { 偏好会话, 偏好存储, 偏好主题, 界面偏好 } from '../共用/界面偏好';
import type { Host } from './host';

export type 面板主题 = 偏好主题;
export type 球位置 = { x: number; y: number };
type 偏好宿主 = Pick<Host, 'vars'>;

const 偏好键 = '彼方_界面偏好';
const 旧主题键 = '彼方_主题';
const 旧位置键 = '彼方_悬浮球';

type 彼方偏好存储 = 偏好存储 & { 上次读全局失败: () => boolean };

function 建存储(host: 偏好宿主): 彼方偏好存储 {
  let 读全局失败 = false;
  return {
    读全局: () => {
      try {
        const res = host.vars.get({ type: 'global' })?.[偏好键];
        读全局失败 = false;
        return res;
      } catch {
        读全局失败 = true;
        return null;
      }
    },
    上次读全局失败: () => 读全局失败,
    写全局: (值: 界面偏好) => { try { host.vars.insertOrAssign({ [偏好键]: 值 }, { type: 'global' }); } catch { /* 忽略全局存储写入失败 */ } },
    读本地: () => { try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(偏好键); } catch { return null; } },
    写本地: (文本: string) => { try { if (typeof localStorage !== 'undefined') localStorage.setItem(偏好键, 文本); } catch { /* 忽略本地存储写入失败 */ } },
  };
}

function 迁移旧偏好(host: 偏好宿主, 存: 偏好存储): 界面偏好 | null {
  try {
    const 全局 = host.vars.get({ type: 'global' });
    const 旧主题 = 全局?.[旧主题键];
    const 旧位置 = 全局?.[旧位置键];
    const 主题: 偏好主题 | undefined = 旧主题 === 'light' || 旧主题 === 'dark' ? 旧主题 : undefined;
    const 位置合法 = !!旧位置 && typeof 旧位置.x === 'number' && typeof 旧位置.y === 'number';
    if (主题 === undefined && !位置合法) return null;
    const 偏好: 界面偏好 = { x: 位置合法 ? 旧位置.x : 0, y: 位置合法 ? 旧位置.y : 0, 主题: 主题 ?? 'dark' };
    存.写全局(偏好);
    存.写本地(JSON.stringify(偏好));
    return 偏好;
  } catch {
    return null;
  }
}

const 会话表 = new WeakMap<object, { 会话: 偏好会话; 存: 彼方偏好存储 }>();

function 取会话(host: 偏好宿主): { 会话: 偏好会话; 存: 彼方偏好存储 } {
  const 键 = host as unknown as object;
  let 项 = 会话表.get(键);
  if (!项) {
    const 存 = 建存储(host);
    项 = { 会话: 建偏好会话(存), 存 };
    会话表.set(键, 项);
  }
  return 项;
}

function 读偏好(host: 偏好宿主): 界面偏好 | null {
  const { 会话, 存 } = 取会话(host);
  const 现成 = 会话.读();
  if (现成) return 现成;
  return 迁移旧偏好(host, 存) ? 会话.读() : null;
}

function 存偏好(host: 偏好宿主, 补丁: Partial<界面偏好>): void {
  const { 会话, 存 } = 取会话(host);
  const 现 = 读偏好(host);
  const 新值: 界面偏好 = { ...(现 ?? { x: 0, y: 0, 主题: 'dark' as 偏好主题 }), ...补丁 };
  if (!现) {
    if (!存.上次读全局失败()) 存.写全局(新值);
    存.写本地(JSON.stringify(新值));
    会话.读();
    return;
  }
  会话.写(新值);
}

export function use面板主题(host: 偏好宿主) {
  const theme = ref<面板主题>(读偏好(host)?.主题 === 'light' ? 'light' : 'dark');
  const toggleTheme = () => { theme.value = theme.value === 'dark' ? 'light' : 'dark'; };
  watch(theme, 值 => 存偏好(host, { 主题: 值 }));
  return { theme, toggleTheme };
}

function 球位有效(x: unknown, y: unknown, vw: number, vh: number, 球直径: number): boolean {
  const 半 = 球直径 / 2;
  return typeof x === 'number' && typeof y === 'number'
    && Number.isFinite(x) && Number.isFinite(y)
    && x >= 半 && y >= 半 && x <= vw - 半 && y <= vh - 半;
}

function 视口可用(vw: number, vh: number): boolean {
  return vw >= 200 && vh >= 200;
}

export function 读球位置(host: 偏好宿主, 视口?: { w: number; h: number }, 球直径 = 44): 球位置 | null {
  const 偏好 = 读偏好(host);
  if (!偏好 || typeof 偏好.x !== 'number' || typeof 偏好.y !== 'number') return null;
  if (偏好.x === 0 && 偏好.y === 0) return null;
  if (视口) {
    if (!视口可用(视口.w, 视口.h) || !球位有效(偏好.x, 偏好.y, 视口.w, 视口.h, 球直径)) return null;
  } else if (!Number.isFinite(偏好.x) || !Number.isFinite(偏好.y)) {
    return null;
  }
  return { x: 偏好.x, y: 偏好.y };
}

export function 存球位置(host: 偏好宿主, pos: 球位置): void {
  存偏好(host, { x: pos.x, y: pos.y });
}

export { 球位有效, 视口可用 };
