import { computed, inject } from 'vue';
import type { ComputedRef, InjectionKey, Ref } from 'vue';
import { 显示台账, 读取台账, 台账字段 } from './事务台账';
import { 事实档案 } from './一致性面板';
import { 排列名单, 重排子集, 基准顺序 } from './面板顺序';
import { 设置面板顺序, 切换休眠 as 变更切换休眠, 处理变更结果 } from './数据变更';
import type { 变更环境 } from './数据变更';
import type { 彼方数据 } from './快照';
import { 待归档键, 是休眠, 是已故, 是恋爱对象 } from './卡字段';
import type { NpcStateCard } from './卡字段';
import { 提及键 } from './提及';
import { 是否触发归档 } from './卡视图';

export type 卡片体检结果 = {沉寂名单: Array<{ 名: string; 距今楼层: number }>; 待归档名单: string[]; 总数: number};

export function 计算卡片体检(数据: 彼方数据, 沉寂阈值 = 60): 卡片体检结果 {
  const 沉寂名单: Array<{ 名: string; 距今楼层: number }> = [];
  const 待归档名单: string[] = [];
  const 剧情时间 = String(数据?.剧情时间 ?? '');
  const 当前楼层 = Number(数据?.处理到楼层 ?? 0);
  const 有效阈值 = Number.isFinite(沉寂阈值) && 沉寂阈值 > 0 ? Math.floor(沉寂阈值) : 0;

  for (const [名, 卡] of Object.entries(数据?.NPC ?? {})) {
    if (!卡 || 是休眠(卡) || 是已故(卡)) continue;
    if (有效阈值 > 0 && 当前楼层 > 0 && !是恋爱对象(卡)) {
      const 有进行中 = 读取台账(卡[台账字段]).some(事务 => 事务.状态 === '进行中');
      const 上次提及 = 卡[提及键];
      if (!有进行中 && typeof 上次提及 === 'number' && Number.isFinite(上次提及) && 当前楼层 - 上次提及 >= 有效阈值)
        沉寂名单.push({ 名, 距今楼层: 当前楼层 - 上次提及 });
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
};

export function 建仪表盘面板(源: {
  数据: Ref<彼方数据>; 更新中: ComputedRef<boolean>; 自动建档: ComputedRef<boolean>;
  自动休眠楼层?: ComputedRef<number>; 头像色号: (名?: string | null) => number;
  newNpcName: Ref<string>; openAddDialog: () => void; removeNpc: (名: string) => void;
  openNpc: (名: string) => void; reload: () => void; clearAll: () => void;
  clearing: Ref<boolean>; 建变更: () => 变更环境;
}): 仪表盘面板 {
  const { 数据 } = 源;
  const npcEntries = computed(() => Object.entries(数据.value.NPC ?? {}) as Array<[string, NpcStateCard]>);
  const npcList = computed(() => 排列名单(数据.value));
  const stats = computed(() => 数据.value.统计 ?? { 更新次数: 0, 最后更新: 0 });
  const 待续事务数 = computed(() => Object.values(数据.value.NPC ?? {}).reduce(
    (sum, 卡) => sum + 显示台账((卡 as Record<string, any>)?.[台账字段]).filter(t => t.状态 === '进行中').length, 0,
  ));
  const 本轮有变化人数 = computed(() => {
    const 时刻 = Number(数据.value.统计?.最后更新 ?? 0);
    if (!时刻) return 0;
    return Object.values(数据.value.NPC ?? {}).filter(卡 => Number((卡 as Record<string, any>)?.['最后更新'] ?? 0) === 时刻).length;
  });
  function 拖动排序(从: number, 到: number) {
    const 结果 = 设置面板顺序(数据.value, 重排子集(基准顺序(数据.value), npcList.value, 从, 到), 源.建变更());
    if (结果.kind !== '提交') 处理变更结果(结果);
  }
  const 可拖动 = computed(() => npcList.value.length >= 2);
  const 体检 = computed(() => {
    const 阈值 = 源.自动休眠楼层?.value;
    return 计算卡片体检(数据.value, 阈值 && 阈值 > 0 ? 阈值 : 60);
  });
  const 切换休眠 = (名: string) => 处理变更结果(变更切换休眠(数据.value, 名, 源.建变更()));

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
    体检, 切换休眠,
  };
}

export const 仪表盘面板键: InjectionKey<仪表盘面板> = Symbol('bifang-仪表盘');
export function use仪表盘面板(): 仪表盘面板 {
  const 面板 = inject(仪表盘面板键);
  if (!面板) throw new Error('[彼方] 仪表盘面板上下文未提供(该页面必须在悬浮球界面壳内使用)');
  return 面板;
}
