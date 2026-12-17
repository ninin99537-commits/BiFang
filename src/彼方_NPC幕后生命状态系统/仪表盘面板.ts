import { computed, inject, ref } from 'vue';
import type { ComputedRef, InjectionKey, Ref } from 'vue';
import { 显示台账, 台账字段 } from './事务台账';
import { 事实档案 } from './一致性面板';
import { 排列名单, 重排子集, 基准顺序 } from './面板顺序';
import { 待归档键, 是休眠, 是已故 } from './卡字段';
import type { NpcStateCard } from './卡字段';
import { 满足自动休眠条件 } from './提及';
import { 是否触发归档 } from './卡视图';
import { 设置面板顺序, 切换休眠 as 变更切换休眠, 撤销单人本轮变更, 清除主动交汇 as 变更清除交汇, 处理变更结果 } from './数据变更';

import type { 变更环境 } from './数据变更';
import type { 彼方数据 } from './快照';
import type { 世界书写入目标 } from './settings';
import type { 跳过记录 } from './日志仓';
import { 计算本轮变更摘要, 构建此刻切片, 提取主动交汇动态 } from './变更视图';
import type { 变更人物摘要, 此刻切片分组, 主动交汇动态项 } from './变更视图';

export type 卡片体检结果 = {沉寂名单: Array<{ 名: string; 距今楼层: number }>; 待归档名单: string[]; 总数: number};

export function 计算卡片体检(数据: 彼方数据, 沉寂阈值 = 60, 沉寂天数 = 0): 卡片体检结果 {
  const 沉寂名单: Array<{ 名: string; 距今楼层: number }> = [];
  const 待归档名单: string[] = [];
  const 剧情时间 = String(数据?.剧情时间 ?? '');
  const 当前楼层 = Number(数据?.处理到楼层 ?? 0);
  const 有效阈值 = Number.isFinite(沉寂阈值) && 沉寂阈值 > 0 ? Math.floor(沉寂阈值) : 0;
  const 有效天数 = Number.isFinite(沉寂天数) && 沉寂天数 > 0 ? 沉寂天数 : 0;

  for (const [名, 卡] of Object.entries(数据?.NPC ?? {})) {
    if (!卡 || 是休眠(卡) || 是已故(卡)) continue;
    if (有效阈值 > 0 && 当前楼层 > 0) {
      const 判定 = 满足自动休眠条件(卡, 当前楼层, 有效阈值, { 剧情时间, 阈值天数: 有效天数 });
      if (判定?.满足) 沉寂名单.push({ 名, 距今楼层: 判定.距今楼层 });
    }
    if (卡[待归档键] !== undefined && 是否触发归档(卡[待归档键], 剧情时间)) 待归档名单.push(名);
  }
  沉寂名单.sort((a, b) => b.距今楼层 - a.距今楼层);
  return { 沉寂名单, 待归档名单, 总数: 沉寂名单.length + 待归档名单.length };
}

export type 仪表盘面板 = {
  data: Ref<彼方数据>;
  npcEntries: ComputedRef<Array<[string, NpcStateCard]>>;
  npcList: ComputedRef<string[]>;
  拖动排序: (从: number, 到: number) => void;
  可拖动: ComputedRef<boolean>;
  stats: ComputedRef<{ 更新次数: number; 最后更新: number }>;
  待续事务数: ComputedRef<number>;
  过期事务数: ComputedRef<number>;
  本轮有变化人数: ComputedRef<number>;
  autoTrackEnabled: ComputedRef<boolean>;
  updating: ComputedRef<boolean>;
  头像色号: (名?: string | null) => number;
  newNpcName: Ref<string>;
  openAddDialog: () => void;
  removeNpc: (名: string) => void;
  openNpc: (名: string) => void;
  reload: () => void;
  clearAll: () => void;
  clearing: Ref<boolean>;
  体检: ComputedRef<卡片体检结果>;
  切换休眠: (名: string) => void;
  清除交汇: (名: string) => void;
  immersiveMode: ComputedRef<boolean>;
  本轮Diff列表: ComputedRef<变更人物摘要[]>;
  防全知拦截备注: ComputedRef<string[]>;
  撤销单人变更: (名: string) => void;
  此刻切片列表: ComputedRef<此刻切片分组[]>;
  主动交汇动态: ComputedRef<主动交汇动态项[]>;
  lastSkip: Ref<跳过记录 | null>;
  clearSkip: () => void;
  apiReady: ComputedRef<boolean>;
  worldbookTarget: ComputedRef<世界书写入目标>;
  goSettings: () => void;
  manualUpdate: () => void;
};

export function 建仪表盘面板(源: {
  数据: Ref<彼方数据>; 更新中: ComputedRef<boolean>; 自动建档: ComputedRef<boolean>;
  自动休眠楼层?: ComputedRef<number>; 自动休眠天数?: ComputedRef<number>; 头像色号: (名?: string | null) => number;
  newNpcName: Ref<string>; openAddDialog: () => void; removeNpc: (名: string) => void;
  openNpc: (名: string) => void; reload: () => void; clearAll: () => void;
  clearing: Ref<boolean>; 建变更: () => 变更环境;
  immersiveMode?: ComputedRef<boolean>;
  上一快照NPC?: ComputedRef<Record<string, Record<string, any>> | null>;
  日志备注?: ComputedRef<string[]>;
  主动交汇动态?: ComputedRef<主动交汇动态项[]>;
  lastSkip?: Ref<跳过记录 | null>;
  clearSkip?: () => void;
  apiReady?: ComputedRef<boolean>;
  worldbookTarget?: ComputedRef<世界书写入目标>;
  goSettings?: () => void;
  manualUpdate?: () => void;
}): 仪表盘面板 {
  const { 数据 } = 源;
  const npcEntries = computed(() => Object.entries(数据.value.NPC ?? {}) as Array<[string, NpcStateCard]>);
  const npcList = computed(() => 排列名单(数据.value));
  const stats = computed(() => 数据.value.统计 ?? { 更新次数: 0, 最后更新: 0 });
  const 待续事务数 = computed(() => Object.values(数据.value.NPC ?? {}).reduce(
    (sum, 卡) => sum + 显示台账((卡 as Record<string, any>)?.[台账字段]).filter(t => t.状态 === '进行中').length, 0,
  ));
  function 拖动排序(从: number, 到: number) {
    const 结果 = 设置面板顺序(数据.value, 重排子集(基准顺序(数据.value), npcList.value, 从, 到), 源.建变更());
    if (结果.kind !== '提交') 处理变更结果(结果);
  }
  const 可拖动 = computed(() => npcList.value.length >= 2);
  const 体检 = computed(() => {
    const 阈值 = 源.自动休眠楼层?.value;
    const 天数 = 源.自动休眠天数?.value;
    return 计算卡片体检(数据.value, 阈值 === undefined ? 60 : 阈值, 天数 === undefined ? 0 : 天数);
  });
  const 切换休眠 = (名: string) => 处理变更结果(变更切换休眠(数据.value, 名, 源.建变更()));
  const 清除交汇 = (名: string) => 处理变更结果(变更清除交汇(数据.value, 名, 源.建变更()));

  const immersiveMode = computed(() => !!源.immersiveMode?.value);
  const 主动交汇动态 = computed(() => 源.主动交汇动态 ? 源.主动交汇动态.value : 提取主动交汇动态(数据.value));
  const 本轮摘要 = computed(() => 计算本轮变更摘要(数据.value, 源.上一快照NPC?.value ?? null, 源.日志备注?.value ?? []));
  const 本轮Diff列表 = computed(() => 本轮摘要.value.人物);
  const 防全知拦截备注 = computed(() => 本轮摘要.value.防全知备注);
  const 可见Diff名集 = computed(() => {
    if (!源.上一快照NPC?.value) return undefined;
    const 列表 = immersiveMode.value
      ? 本轮Diff列表.value.filter(人 => 人.变更项.some(项 => !项.隐私))
      : 本轮Diff列表.value;
    return new Set(列表.map(x => x.名));
  });
  const 本轮有变化人数 = computed(() => {
    if (可见Diff名集.value) return 可见Diff名集.value.size;
    const 时刻 = Number(数据.value.统计?.最后更新 ?? 0);
    if (!时刻) return 0;
    return Object.values(数据.value.NPC ?? {}).filter(卡 => Number((卡 as Record<string, any>)?.['最后更新'] ?? 0) === 时刻).length;
  });
  const 此刻切片列表 = computed(() => 构建此刻切片(
    数据.value,
    主动交汇动态.value,
    可见Diff名集.value,
  ));
  const 撤销单人变更 = (名: string) => {
    处理变更结果(撤销单人本轮变更(数据.value, 名, 源.上一快照NPC?.value ?? null, 源.建变更()));
  };
  const lastSkip = 源.lastSkip ?? ref<跳过记录 | null>(null);
  const clearSkip = 源.clearSkip ?? (() => { lastSkip.value = null; });
  const apiReady = computed(() => 源.apiReady?.value ?? true);
  const worldbookTarget = computed<世界书写入目标>(() => 源.worldbookTarget?.value ?? '关闭');
  const goSettings = 源.goSettings ?? (() => {});
  const manualUpdate = 源.manualUpdate ?? (() => {});

  return {
    data: 数据, npcEntries, npcList,
    拖动排序,
    可拖动,
    stats, 待续事务数,
    过期事务数: computed(() => 事实档案(数据.value).过期数),
    本轮有变化人数,
    autoTrackEnabled: 源.自动建档, updating: 源.更新中, 头像色号: 源.头像色号,
    newNpcName: 源.newNpcName, openAddDialog: 源.openAddDialog, removeNpc: 源.removeNpc,
    openNpc: 源.openNpc, reload: 源.reload, clearAll: 源.clearAll, clearing: 源.clearing,
    体检, 切换休眠, 清除交汇,
    immersiveMode, 本轮Diff列表, 防全知拦截备注, 撤销单人变更,
    此刻切片列表, 主动交汇动态, lastSkip, clearSkip,
    apiReady, worldbookTarget, goSettings, manualUpdate,
  };
}

export const 仪表盘面板键: InjectionKey<仪表盘面板> = Symbol('bifang-仪表盘');
export function use仪表盘面板(): 仪表盘面板 {
  const 面板 = inject(仪表盘面板键);
  if (!面板) throw new Error('[彼方] 仪表盘面板上下文未提供(该页面必须在悬浮球界面壳内使用)');
  return 面板;
}
