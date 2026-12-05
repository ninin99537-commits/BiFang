// 彼方面板配色与圆角的唯一来源: 生成 CSS 变量, 并给跨 document 的提示条提供配色。
// 视觉母题: 「窗灯手札」—— 夜色墨砚暖灯 / 昼间宣纸晴窗。
export type 主题模式 = 'dark' | 'light';

/** 悬浮球尺寸(px): 宽 × 高, iframe 命中区与提示条贴球定位共用 */
export const 悬浮球直径 = 46;
export const 悬浮球高 = 58;

/** 拱窗球圆角(px): iframe 的命中区必须与视觉同尺寸 */
export const 悬浮球圆角 = { 上: 23, 下: 6 };

/** 面板 token: CSS 变量名 = `--bf-` + 驼峰转短横线 */
export const 深色 = {
  // 表面: 暖墨砚纸面（告别冷蓝灰后台感）
  canvas: '#0b0d12',
  shell: '#13151d',
  shellEdge: 'rgba(255, 243, 222, 0.065)',
  rail: '#13151d',
  paper: '#1a1d27',
  paperHover: '#212533',
  paperRaised: '#222634',
  fieldBg: '#0f1118',
  // 文字（四档明度分级, 配合降字重抗深色发胀）
  ink: '#f1eadc',
  secondary: '#c5beaf',
  muted: '#888a98',
  // ⚠ 对比度（2026-12-05 实测）：faint 用在底栏页名与拖动提示上，
  //   原值 #5f6272 在 --bf-shell(#13151d) 上只有 3.02（正文需 4.5）。
  //   #86889a 在同一张底上是 5.01。muted(#888a98) 本来就在 5.6 上下，不用动。
  faint: '#86889a',
  // 线（暖白半透明发丝线）
  line: 'rgba(239, 229, 210, 0.09)',
  lineSoft: 'rgba(239, 229, 210, 0.055)',
  controlLine: 'rgba(239, 229, 210, 0.16)',
  controlHover: 'rgba(239, 229, 210, 0.28)',
  // 窗灯琥珀 + 状态
  accent: '#e8b366',
  accentStrong: '#f2c47d',
  accentInk: '#1f1407',
  accentSoft: 'rgba(232, 179, 102, 0.14)',
  accentGlow: 'rgba(232, 179, 102, 0.24)',
  accentBorder: 'rgba(232, 179, 102, 0.28)',
  accentText: '#f3c887',
  success: '#86be9b',
  // 实心底上的文字色: 「实心底 + 文字」必须用 -ink, 不许在规则里写死深浅色
  successInk: '#0d2115',
  // 成功光效 / 发光描边(半透明, 只做辉光不做文字底)
  successSoft: 'rgba(134, 190, 155, 0.36)',
  warning: '#e5b363',
  warningSoft: 'rgba(229, 179, 99, 0.14)',
  danger: '#e48679',
  // 危险/失败实心底上的文字色
  dangerInk: '#270b07',
  dangerSoft: 'rgba(228, 134, 121, 0.15)',
  // 代码块 / 遮罩 / 阴影 / 球
  codeBg: '#0e1017',
  codeInk: '#c7c1b4',
  scrim: 'rgba(5, 6, 10, 0.66)',
  shadow: '0 32px 84px rgba(0, 0, 0, 0.62), 0 8px 24px rgba(0, 0, 0, 0.36), 0 0 0 1px rgba(255, 243, 222, 0.08)',
  orbBg: '#181b26',
  orbBgHover: '#212533',
  orbInk: '#e8b366',
  orbRing: 'rgba(232, 179, 102, 0.32)',
  orbShadow: '0 10px 26px rgba(0, 0, 0, 0.55), inset 0 0 0 1.5px rgba(232, 179, 102, 0.32)',
  orbErrGlyph: 'radial-gradient(75% 65% at 50% 72%, #ffd0c7 0%, #e48679 54%, #7a261e 100%)',
  // 恋爱/情欲/身体/私密字段: 各自独立色系, 不与窗灯琥珀抢
  love: '#e695a6',
  loveSoft: 'rgba(230, 149, 166, 0.14)',
  loveInk: '#f6beca',
  // 「已越过档位」细条: 必须给实色/高不透明度, 亮色下用 -soft 会看不见
  lovePast: 'rgba(230, 149, 166, 0.36)',
  desire: '#b995d8',
  desireSoft: 'rgba(185, 149, 216, 0.16)',
  desirePast: 'rgba(185, 149, 216, 0.38)',
  bodyTeal: '#7dbdb8',
  bodyTealSoft: 'rgba(125, 189, 184, 0.15)',
  secretBg: 'rgba(185, 149, 216, 0.08)',
  secretBorder: 'rgba(185, 149, 216, 0.24)',
  secretInk: '#cbb1e4',
  // 人物印章: 8 个低饱和小清新色对(按名字散列, 每个人一色)
  avatar1: '#243933',
  avatar1Ink: '#a7d5c2',
  avatar2: '#233346',
  avatar2Ink: '#a9c9e4',
  avatar3: '#362d47',
  avatar3Ink: '#cfbade',
  avatar4: '#3f3024',
  avatar4Ink: '#e8c4a2',
  avatar5: '#373724',
  avatar5Ink: '#dad49c',
  avatar6: '#402730',
  avatar6Ink: '#ebb4be',
  avatar7: '#2a3926',
  avatar7Ink: '#bad3a6',
  avatar8: '#2a2f46',
  avatar8Ink: '#b8bce0',
  // 右侧书签底色 5 套(每枚一层低饱和墨色, 从暗色纸面里分出来)
  tab1: '#1c202d',
  tab2: '#221c28',
  tab3: '#192425',
  tab4: '#241f1a',
  tab5: '#1d1e2a',
  tabInk: '#9798a8',
  tabLine: 'rgba(255, 243, 222, 0.08)',
  // 圆角体系: 控件 8 / 内容块 11 / 浮层 14 / 面板 16
  radiusSm: '8px',
  radius: '11px',
  radiusLg: '14px',
  radiusXl: '16px',
};
export type 主题Token = keyof typeof 深色;

/** 白天模式(昼间宣纸): 键必须和 深色 完全一致(这里的类型会强制, 少一个就编译不过) */
export const 白天: Record<主题Token, string> = {
  canvas: '#e5dfd5',
  shell: '#f7f3eb',
  shellEdge: 'rgba(255, 255, 255, 0.85)',
  rail: '#efe9de',
  paper: '#efe9de',
  paperHover: '#e7e0d3',
  paperRaised: '#fdfbf7',
  fieldBg: '#fcfaf5',
  ink: '#24201b',
  secondary: '#544d44',
  // ⚠ 对比度（2026-12-05 实测）：`muted` 同时用在 --bf-shell(#f7f3eb) 与 --bf-paper(#efe9de) 两种底上。
  //   原值 #787066 在 shell 上 4.40、paper 上 4.03 —— 两边都低于 WCAG AA 正文 4.5。
  //   #6b635a：shell 上 5.05、paper 上 4.66，两种底都过。
  //   夜间那套（#888a98）两种底都 ≥5.6，本来就够，不用动。
  muted: '#6b635a',
  // ⚠ 同上：faint 用在底栏页名、拖动提示、输入框占位符上。原值 #a1988c 在 shell 上只有 2.57。
  //   #7d746a 在 shell 上 4.62，但底栏那条实测是 4.14（它叠在 rail 的半透明底上，比纯 shell 暗一点）。
  //   #746b61 在 shell 上 5.0、在底栏实测底上 4.5 以上。
  faint: '#746b61',
  line: 'rgba(45, 36, 24, 0.11)',
  lineSoft: 'rgba(45, 36, 24, 0.065)',
  controlLine: 'rgba(45, 36, 24, 0.21)',
  controlHover: 'rgba(45, 36, 24, 0.36)',
  // ⚠ accent 既是主按钮底色也是焦点环颜色。原值 #9f6d2c 配 accentInk #fffaf0 只有 4.30。
  //   #8f5f22 配同一枚 #fffaf0 是 5.02。
  accent: '#8f5f22',
  accentStrong: '#87591f',
  accentInk: '#fffaf0',
  accentSoft: 'rgba(159, 109, 44, 0.12)',
  accentGlow: 'rgba(159, 109, 44, 0.18)',
  accentBorder: 'rgba(159, 109, 44, 0.28)',
  accentText: '#85581e',
  success: '#4d7459',
  successInk: '#f6fcf7',
  successSoft: 'rgba(77, 116, 89, 0.26)',
  warning: '#a06b22',
  warningSoft: 'rgba(160, 107, 34, 0.12)',
  // ⚠ danger 既是危险色文字也是实心底色。#ad5346 落在 --bf-paper(#efe9de) 上只有 4.24
  //   （「删除这一段」那种文字按钮就踩到了），#a0473b 在同一张底上 4.6 以上。
  danger: '#a0473b',
  dangerInk: '#fff7f5',
  dangerSoft: 'rgba(173, 83, 70, 0.12)',
  codeBg: '#eee8dc',
  codeInk: '#464038',
  scrim: 'rgba(32, 26, 18, 0.42)',
  shadow: '0 28px 70px rgba(36, 28, 18, 0.18), 0 4px 16px rgba(36, 28, 18, 0.08), 0 0 0 1px rgba(45, 36, 24, 0.09)',
  orbBg: '#efe7d9',
  orbBgHover: '#f5efe3',
  orbInk: '#9f6d2c',
  orbRing: 'rgba(159, 109, 44, 0.36)',
  orbShadow: '0 8px 22px rgba(46, 36, 22, 0.2), inset 0 0 0 1.5px rgba(159, 109, 44, 0.36)',
  orbErrGlyph: 'radial-gradient(75% 65% at 50% 72%, #f7c3ba 0%, #c85244 54%, #7c251c 100%)',
  love: '#bf5673',
  loveSoft: 'rgba(191, 86, 115, 0.11)',
  loveInk: '#8c3750',
  lovePast: '#e2a4b4',
  desire: '#825da1',
  desireSoft: 'rgba(130, 93, 161, 0.11)',
  desirePast: '#cab2de',
  bodyTeal: '#498580',
  bodyTealSoft: 'rgba(73, 133, 128, 0.13)',
  secretBg: 'rgba(130, 93, 161, 0.07)',
  secretBorder: 'rgba(130, 93, 161, 0.24)',
  secretInk: '#6a4887',
  avatar1: '#d6ebe2',
  avatar1Ink: '#295745',
  avatar2: '#d7e6f4',
  avatar2Ink: '#274a69',
  avatar3: '#e6dcf0',
  avatar3Ink: '#4b3661',
  avatar4: '#f5e2cf',
  avatar4Ink: '#6b4423',
  avatar5: '#eeead0',
  avatar5Ink: '#575126',
  avatar6: '#f5dae0',
  avatar6Ink: '#6e3240',
  avatar7: '#e0ecd2',
  avatar7Ink: '#425e2c',
  avatar8: '#dfe1f2',
  avatar8Ink: '#3b3f66',
  // 右侧书签底色 5 套(白昼宣纸版: 每枚一层浅色, 与暗色一一对应)
  tab1: '#e5dfd4',
  tab2: '#e7dfe6',
  tab3: '#dde6e2',
  tab4: '#eae2d4',
  tab5: '#e1e2ea',
  tabInk: '#686058',
  tabLine: 'rgba(45, 36, 24, 0.1)',
  radiusSm: '8px',
  radius: '11px',
  radiusLg: '14px',
  radiusXl: '16px',
};

export const 主题表: Record<主题模式, Record<主题Token, string>> = { dark: 深色, light: 白天 };

/**
 * 提示条的四个状态色。提示条底色随日夜切换, 所以这里取在两种纸面上都清楚的中间调。
 */
export const 提示条严重度: Record<'success' | 'info' | 'warning' | 'error', string> = {
  success: '#5b8c6a',
  info: '#7e98b3',
  warning: '#b78a48',
  error: '#b76d5f',
};

/** 贴边纸条不投影 */
export const 提示条阴影 = 'none';

/** 弹窗配色: 传给另一个 document 的 7 个值 */
export interface 弹窗配色 {
  bg: string;
  border: string;
  text: string;
  accent: string;
  errorBg: string;
  errorBorder: string;
  errorText: string;
}

/** 弹窗配色的键 → 传过去用的 CSS 变量名(设在弹窗容器上, 弹窗自己的样式里读) */
export const 弹窗变量: Record<keyof 弹窗配色, string> = {
  bg: '--bf-toast-bg',
  border: '--bf-toast-border',
  text: '--bf-toast-text',
  accent: '--bf-toast-accent',
  errorBg: '--bf-toast-error-bg',
  errorBorder: '--bf-toast-error-border',
  errorText: '--bf-toast-error-text',
};

/** 按当前主题给出弹窗配色 */
export function 取弹窗配色(mode: 主题模式): 弹窗配色 {
  const token = 主题表[mode] ?? 深色;
  return {
    bg: token.paper,
    border: token.line,
    text: token.ink,
    accent: token.accent,
    errorBg: token.dangerSoft,
    errorBorder: token.danger,
    errorText: token.ink,
  };
}

/** 主题变量还没送到弹窗时的兜底(深色) */
export const 弹窗兜底配色 = 取弹窗配色('dark');

/** token 名(驼峰) → CSS 变量名 */
function 变量名(token: string): string {
  return `--bf-${token.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`)}`;
}

/** 某个主题的全部 CSS 变量 */
export function 取主题变量(mode: 主题模式): Record<string, string> {
  const 结果: Record<string, string> = {};
  for (const [token, value] of Object.entries(主题表[mode]))
    结果[变量名(token)] = value;
  return 结果;
}

/** 生成主题 CSS 文本: 深色挂 .bf-root, 白天用 .bf-root[data-theme='light'] 覆盖 */
export function 主题样式文本(): string {
  const 一段 = (选择器: string, mode: 主题模式) => {
    const 声明 = Object.entries(取主题变量(mode)).map(([name, value]) => `  ${name}: ${value};`).join('\n');
    return `${选择器} {\n${声明}\n}`;
  };
  return `${一段('.bf-root', 'dark')}\n\n${一段(".bf-root[data-theme='light']", 'light')}\n`;
}

const 样式ID = 'bf-theme-vars';
/** 把主题变量注入当前文档(模块加载时执行一次) */
function 注入主题样式(): void {
  if (typeof document === 'undefined' || document.getElementById(样式ID))
    return;
  const style = document.createElement('style');
  style.id = 样式ID;
  style.textContent = 主题样式文本();
  (document.head ?? document.documentElement).appendChild(style);
}
注入主题样式();
