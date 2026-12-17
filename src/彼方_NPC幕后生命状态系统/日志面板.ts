import { computed, inject, ref } from 'vue';
import type { ComputedRef, InjectionKey, Ref } from 'vue';
import type { useConsoleStore, useDebugStore, 更新日志, 主提示词统计 } from './日志仓';
import { 超建议线 } from './规模';
import type { 规模数据 } from './规模';

export type 日志面板 = {
  debugLog: Ref<更新日志 | null>;
  mainPrompt: Ref<string>;
  mainPromptTime: Ref<number>;
  mainPromptCount: Ref<number>;
  mainPromptStats: Ref<主提示词统计 | null>;
  consoleLines: Ref<Array<Record<string, any>>>;
  consoleStore: ReturnType<typeof useConsoleStore>;
  fmtTime: (ts?: number) => string;
  copyErrorReport: () => Promise<void>;
  /** 20 个 NPC 或 60000 字超线提醒 */
  规模超线: ComputedRef<boolean>;
  token口径: string;
  /** 空日志时复制按钮 disabled */
  可复制: ComputedRef<boolean>;
  代码标签: Ref<代码标签名>;
  代码标签表: ReadonlyArray<{ key: 代码标签名; 标签: string }>;
  当前代码: ComputedRef<string>;
  已复制: Ref<boolean>;
  复制当前代码: () => Promise<void>;
  控制台等级: Ref<控制台等级>;
  控制台等级表: ReadonlyArray<{ key: 控制台等级; 标签: string }>;
  控制台显示: ComputedRef<Array<Record<string, any>>>;
  复制排障头: () => Promise<void>;
  复制返回开头: () => Promise<void>;
  清空全部日志: () => void;
  本轮失败: ComputedRef<boolean>;
};

export type 代码标签名 = 'request' | 'response' | 'worldbook' | 'error';
export type 控制台等级 = 'all' | 'error' | 'warn' | 'info';
export const 规模警示属性 = { 'data-bf-scale-warn': '1' };

const 代码标签表: ReadonlyArray<{ key: 代码标签名; 标签: string }> = [
  { key: 'request', 标签: '发出的内容' }, { key: 'response', 标签: 'AI 返回原文' },
  { key: 'worldbook', 标签: '世界书快照' }, { key: 'error', 标签: '错误详情' },
];
const 控制台等级表: ReadonlyArray<{ key: 控制台等级; 标签: string }> = [
  { key: 'all', 标签: '全部' }, { key: 'error', 标签: '错误' },
  { key: 'warn', 标签: '警告' }, { key: 'info', 标签: '信息' },
];

export function 建日志面板(源: {
  debugLog: 日志面板['debugLog']; debugStore: ReturnType<typeof useDebugStore>;
  mainPrompt: 日志面板['mainPrompt']; mainPromptTime: 日志面板['mainPromptTime'];
  mainPromptCount: 日志面板['mainPromptCount']; mainPromptStats: 日志面板['mainPromptStats'];
  consoleLines: 日志面板['consoleLines']; consoleStore: 日志面板['consoleStore'];
  fmtTime: 日志面板['fmtTime']; copyText: (text: string, 静默成功?: boolean) => Promise<boolean>;
  copyErrorReport: 日志面板['copyErrorReport'];
  清空落盘日志?: () => void;
  代码标签?: Ref<代码标签名>;
}): 日志面板 {
  const 规模超线 = computed(() => 超建议线(源.debugLog.value?.规模 as 规模数据 | null | undefined));
  const 可复制 = computed(() => !!源.debugLog.value);
  const 代码标签 = 源.代码标签 ?? ref<代码标签名>('request');
  const 当前代码 = computed(() => {
    const 日志 = 源.debugLog.value;
    if (代码标签.value === 'request') return 日志?.request ?? '';
    if (代码标签.value === 'response') return 日志?.response ?? '';
    if (代码标签.value === 'worldbook') return 源.mainPrompt.value ?? '';
    return 代码标签.value === 'error' ? (日志?.error ?? '') : '';
  });

  const 已复制 = ref(false);
  let 已复制定时器: ReturnType<typeof setTimeout> | null = null;
  async function 复制当前代码() {
    if (!当前代码.value) return;
    const ok = await 源.copyText(当前代码.value);
    if (!ok) return;
    if (已复制定时器 !== null) clearTimeout(已复制定时器);
    已复制.value = true;
    已复制定时器 = setTimeout(() => { 已复制.value = false; 已复制定时器 = null; }, 1400);
  }
  const 控制台等级 = ref<控制台等级>('all');
  const 控制台显示 = computed(() => {
    const 倒序 = [...源.consoleLines.value].reverse();
    return 控制台等级.value === 'all' ? 倒序 : 倒序.filter(行 => String(行.type) === 控制台等级.value);
  });
  const 本轮失败 = computed(() => !!源.debugLog.value?.error);
  const 清空全部日志 = () => {
    if (源.清空落盘日志) 源.清空落盘日志();
    else 源.debugStore.clear();
  };
  async function 复制排障头() {
    const 日志 = 源.debugLog.value;
    if (!日志) return;
    await 源.copyText([
      '【彼方 · 排障头】', `时间: ${源.fmtTime(日志.time)}`,
      `楼层: ${日志.replyIds.length > 0 ? `#${日志.replyIds.join('、#')}` : '—'}`, `模型: ${日志.model || '—'}`,
      `更新人物: ${日志.updatedNpcs.join('、') || '—'}`, `移除人物: ${日志.removedNpcs.join('、') || '—'}`,
      日志.规模行 ? `规模: ${日志.规模行}` : '', `错误: ${日志.error ? 日志.error.split('\n')[0] : '(无)'}`,
    ].filter(Boolean).join('\n'));
  }
  async function 复制返回开头() {
    const 返回 = 源.debugLog.value?.response ?? '';
    if (返回) await 源.copyText(返回.slice(0, 600));
  }

  return {
    debugLog: 源.debugLog, mainPrompt: 源.mainPrompt,
    mainPromptTime: 源.mainPromptTime, mainPromptCount: 源.mainPromptCount, mainPromptStats: 源.mainPromptStats,
    consoleLines: 源.consoleLines, consoleStore: 源.consoleStore, fmtTime: 源.fmtTime,
    copyErrorReport: 源.copyErrorReport, 规模超线, 可复制,
    token口径: '中日韩字符 1 字≈1 token, 其余 4 字符≈1 token(粗估)',
    代码标签, 代码标签表, 当前代码, 已复制, 复制当前代码,
    控制台等级, 控制台等级表, 控制台显示, 复制排障头, 复制返回开头, 清空全部日志, 本轮失败,
  };
}

export const 日志面板键: InjectionKey<日志面板> = Symbol('bifang-日志');
export function use日志面板(): 日志面板 {
  const 面板 = inject(日志面板键);
  if (!面板) throw new Error('[彼方] 日志面板上下文未提供(该页面必须在悬浮球界面壳内使用)');
  return 面板;
}
