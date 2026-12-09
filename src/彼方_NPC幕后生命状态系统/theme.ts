// 彼方面板配色与圆角的唯一来源: 生成 CSS 变量, 并给跨 document 的提示条提供配色。
// 视觉母题: 「窗灯手札」—— 夜色墨砚暖灯 / 昼间宣纸晴窗。
export type 主题模式 = 'dark' | 'light';

/** 悬浮球尺寸(px): 宽 × 高, iframe 命中区与提示条贴球定位共用 */
export const 悬浮球直径 = 46;
export const 悬浮球高 = 58;

/** 拱窗球圆角(px): iframe 的命中区必须与视觉同尺寸 */
export const 悬浮球圆角 = { 上: 23, 下: 6 };

type 头像色键 = `avatar${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}${'' | 'Ink'}`;
type 书签色键 = `tab${1 | 2 | 3 | 4 | 5}`;

const 共享圆角 = { radiusSm: '8px', radius: '11px', radiusLg: '14px', radiusXl: '16px' };

function 展开头像色(组: readonly (readonly [string, string])[]): Record<头像色键, string> {
  const 表 = {} as Record<头像色键, string>;
  组.forEach(([底, 字], i) => {
    const n = (i + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
    表[`avatar${n}`] = 底;
    表[`avatar${n}Ink`] = 字;
  });
  return 表;
}

function 展开书签色(组: readonly string[]): Record<书签色键, string> {
  const 表 = {} as Record<书签色键, string>;
  组.forEach((色, i) => { 表[`tab${(i + 1) as 1 | 2 | 3 | 4 | 5}`] = 色; });
  return 表;
}

/** 面板 token: CSS 变量名 = `--bf-` + 驼峰转短横线 */
export const 深色 = {
  // 表面与文字
  canvas: '#0b0d12', shell: '#13151d', shellEdge: 'rgba(255, 243, 222, 0.065)',
  rail: '#13151d', paper: '#1a1d27', paperHover: '#212533', paperRaised: '#222634', fieldBg: '#0f1118',
  ink: '#f1eadc', secondary: '#c5beaf', muted: '#888a98', faint: '#86889a',
  // 线条
  line: 'rgba(239, 229, 210, 0.09)', lineSoft: 'rgba(239, 229, 210, 0.055)',
  controlLine: 'rgba(239, 229, 210, 0.16)', controlHover: 'rgba(239, 229, 210, 0.28)',
  // 窗灯琥珀 + 状态（实心底上的文字统一用 -ink）
  accent: '#e8b366', accentStrong: '#f2c47d', accentInk: '#1f1407',
  accentSoft: 'rgba(232, 179, 102, 0.14)', accentGlow: 'rgba(232, 179, 102, 0.24)',
  accentBorder: 'rgba(232, 179, 102, 0.28)', accentText: '#f3c887',
  success: '#86be9b', successInk: '#0d2115', successSoft: 'rgba(134, 190, 155, 0.36)',
  warning: '#e5b363', warningSoft: 'rgba(229, 179, 99, 0.14)',
  danger: '#e48679', dangerInk: '#270b07', dangerSoft: 'rgba(228, 134, 121, 0.15)',
  // 代码块 / 遮罩 / 阴影 / 悬浮球
  codeBg: '#0e1017', codeInk: '#c7c1b4', scrim: 'rgba(5, 6, 10, 0.66)',
  shadow: '0 32px 84px rgba(0, 0, 0, 0.62), 0 8px 24px rgba(0, 0, 0, 0.36), 0 0 0 1px rgba(255, 243, 222, 0.08)',
  orbBg: '#181b26', orbBgHover: '#212533', orbInk: '#e8b366', orbRing: 'rgba(232, 179, 102, 0.32)',
  orbShadow: '0 10px 26px rgba(0, 0, 0, 0.55), inset 0 0 0 1.5px rgba(232, 179, 102, 0.32)',
  orbErrGlyph: 'radial-gradient(75% 65% at 50% 72%, #ffd0c7 0%, #e48679 54%, #7a261e 100%)',
  // 恋爱 / 情欲 / 身体 / 私密
  love: '#e695a6', loveSoft: 'rgba(230, 149, 166, 0.14)', loveInk: '#f6beca', lovePast: 'rgba(230, 149, 166, 0.36)',
  desire: '#b995d8', desireSoft: 'rgba(185, 149, 216, 0.16)', desirePast: 'rgba(185, 149, 216, 0.38)',
  bodyTeal: '#7dbdb8', bodyTealSoft: 'rgba(125, 189, 184, 0.15)',
  secretBg: 'rgba(185, 149, 216, 0.08)', secretBorder: 'rgba(185, 149, 216, 0.24)', secretInk: '#cbb1e4',
  // 人物印章 8 套与右侧书签 5 套
  ...展开头像色([
    ['#243933', '#a7d5c2'], ['#233346', '#a9c9e4'], ['#362d47', '#cfbade'], ['#3f3024', '#e8c4a2'],
    ['#373724', '#dad49c'], ['#402730', '#ebb4be'], ['#2a3926', '#bad3a6'], ['#2a2f46', '#b8bce0'],
  ]),
  ...展开书签色(['#1c202d', '#221c28', '#192425', '#241f1a', '#1d1e2a']),
  tabInk: '#9798a8', tabLine: 'rgba(255, 243, 222, 0.08)',
  ...共享圆角,
};
export type 主题Token = keyof typeof 深色;

/** 白天模式(昼间宣纸): 键必须与 深色 完全一致 */
export const 白天: Record<主题Token, string> = {
  canvas: '#e5dfd5', shell: '#f7f3eb', shellEdge: 'rgba(255, 255, 255, 0.85)',
  rail: '#efe9de', paper: '#efe9de', paperHover: '#e7e0d3', paperRaised: '#fdfbf7', fieldBg: '#fcfaf5',
  ink: '#24201b', secondary: '#544d44', muted: '#6b635a', faint: '#746b61',
  line: 'rgba(45, 36, 24, 0.11)', lineSoft: 'rgba(45, 36, 24, 0.065)',
  controlLine: 'rgba(45, 36, 24, 0.21)', controlHover: 'rgba(45, 36, 24, 0.36)',
  accent: '#8f5f22', accentStrong: '#87591f', accentInk: '#fffaf0',
  accentSoft: 'rgba(159, 109, 44, 0.12)', accentGlow: 'rgba(159, 109, 44, 0.18)',
  accentBorder: 'rgba(159, 109, 44, 0.28)', accentText: '#85581e',
  success: '#4d7459', successInk: '#f6fcf7', successSoft: 'rgba(77, 116, 89, 0.26)',
  warning: '#a06b22', warningSoft: 'rgba(160, 107, 34, 0.12)',
  danger: '#a0473b', dangerInk: '#fff7f5', dangerSoft: 'rgba(173, 83, 70, 0.12)',
  codeBg: '#eee8dc', codeInk: '#464038', scrim: 'rgba(32, 26, 18, 0.42)',
  shadow: '0 28px 70px rgba(36, 28, 18, 0.18), 0 4px 16px rgba(36, 28, 18, 0.08), 0 0 0 1px rgba(45, 36, 24, 0.09)',
  orbBg: '#efe7d9', orbBgHover: '#f5efe3', orbInk: '#9f6d2c', orbRing: 'rgba(159, 109, 44, 0.36)',
  orbShadow: '0 8px 22px rgba(46, 36, 22, 0.2), inset 0 0 0 1.5px rgba(159, 109, 44, 0.36)',
  orbErrGlyph: 'radial-gradient(75% 65% at 50% 72%, #f7c3ba 0%, #c85244 54%, #7c251c 100%)',
  love: '#bf5673', loveSoft: 'rgba(191, 86, 115, 0.11)', loveInk: '#8c3750', lovePast: '#e2a4b4',
  desire: '#825da1', desireSoft: 'rgba(130, 93, 161, 0.11)', desirePast: '#cab2de',
  bodyTeal: '#498580', bodyTealSoft: 'rgba(73, 133, 128, 0.13)',
  secretBg: 'rgba(130, 93, 161, 0.07)', secretBorder: 'rgba(130, 93, 161, 0.24)', secretInk: '#6a4887',
  ...展开头像色([
    ['#d6ebe2', '#295745'], ['#d7e6f4', '#274a69'], ['#e6dcf0', '#4b3661'], ['#f5e2cf', '#6b4423'],
    ['#eeead0', '#575126'], ['#f5dae0', '#6e3240'], ['#e0ecd2', '#425e2c'], ['#dfe1f2', '#3b3f66'],
  ]),
  ...展开书签色(['#e5dfd4', '#e7dfe6', '#dde6e2', '#eae2d4', '#e1e2ea']),
  tabInk: '#686058', tabLine: 'rgba(45, 36, 24, 0.1)',
  ...共享圆角,
};

export const 主题表: Record<主题模式, Record<主题Token, string>> = { dark: 深色, light: 白天 };

/** 提示条四档状态色(适配日夜纸面) */
export const 提示条严重度: Record<'success' | 'info' | 'warning' | 'error', string> = {
  success: '#5b8c6a', info: '#7e98b3', warning: '#b78a48', error: '#b76d5f',
};

/** 贴边纸条不投影 */
export const 提示条阴影 = 'none';

/** 弹窗配色: 传给另一个 document 的 7 个值 */
export interface 弹窗配色 {
  bg: string; border: string; text: string; accent: string;
  errorBg: string; errorBorder: string; errorText: string;
}

/** 弹窗配色的键 → 传过去用的 CSS 变量名 */
export const 弹窗变量: Record<keyof 弹窗配色, string> = {
  bg: '--bf-toast-bg', border: '--bf-toast-border', text: '--bf-toast-text', accent: '--bf-toast-accent',
  errorBg: '--bf-toast-error-bg', errorBorder: '--bf-toast-error-border', errorText: '--bf-toast-error-text',
};

/** 按当前主题给出弹窗配色 */
export function 取弹窗配色(mode: 主题模式): 弹窗配色 {
  const t = 主题表[mode] ?? 深色;
  return { bg: t.paper, border: t.line, text: t.ink, accent: t.accent, errorBg: t.dangerSoft, errorBorder: t.danger, errorText: t.ink };
}

/** 主题变量还没送到弹窗时的兜底(深色) */
export const 弹窗兜底配色 = 取弹窗配色('dark');

/** token 名(驼峰) → CSS 变量名 */
const 变量名 = (token: string) => `--bf-${token.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`;

/** 某个主题的全部 CSS 变量 */
export function 取主题变量(mode: 主题模式): Record<string, string> {
  const 结果: Record<string, string> = {};
  for (const [token, value] of Object.entries(主题表[mode])) 结果[变量名(token)] = value;
  return 结果;
}

/** 生成主题 CSS 文本: 深色挂 .bf-root, 白天用 .bf-root[data-theme='light'] 覆盖 */
export function 主题样式文本(): string {
  const 一段 = (选择器: string, mode: 主题模式) =>
    `${选择器} {\n${Object.entries(取主题变量(mode)).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`;
  return `${一段('.bf-root', 'dark')}\n\n${一段(".bf-root[data-theme='light']", 'light')}\n`;
}

const 样式ID = 'bf-theme-vars';
function 注入主题样式(): void {
  if (typeof document === 'undefined' || document.getElementById(样式ID)) return;
  const style = document.createElement('style');
  style.id = 样式ID;
  style.textContent = 主题样式文本();
  (document.head ?? document.documentElement).appendChild(style);
}
注入主题样式();
