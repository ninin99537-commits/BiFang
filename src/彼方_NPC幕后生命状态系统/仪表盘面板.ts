// 彼方 · 仪表盘页(面板「此刻的彼方」) —— 追踪名单、统计、待续事务数。
//
// 这页原本也走壳里那个大对象。搬出来之后: 派生(名单/统计/待续事务数)住在这里, 其余是壳的动作转发。
// 待续事务数原本在壳里又算了一遍"进行中" —— 与 事实档案 那里的计数是同一种问法, 两份现在摆在一起,
// 要合并只需改一处。

import { computed, inject } from 'vue';
import type { ComputedRef, InjectionKey, Ref } from 'vue';
import { 显示台账, 读取台账, 台账字段 } from './事务台账';
import { 事实档案 } from './一致性面板';
import { 排列名单, 重排子集, 基准顺序 } from './面板顺序';
import { 设置面板顺序, 切换休眠 as 变更切换休眠, 处理变更结果 } from './数据变更';
import type { 变更环境 } from './数据变更';
import type { 彼方数据 } from './快照';
import { 待归档键, 是休眠, 是恋爱对象 } from './卡字段';
import type { NpcStateCard } from './卡字段';
import { 提及键 } from './提及';
import { 是否触发归档, 陈旧相对时间字段 } from './卡视图';

export type 卡片体检结果 = {
  沉寂名单: Array<{ 名: string; 距今楼层: number }>;
  待归档名单: string[];
  过期词名单: Array<{ 名: string; 字段们: string[] }>;
  总数: number;
};

/**
 * 纯函数：扫描全部非休眠 NPC，挑出三类值得玩家顺手整理的卡片健康项：
 * ① 长期沉寂（距今楼层 ≥ 沉寂阈值、非恋爱对象、无进行中事务）—— 可一键设为休眠省上下文
 * ② 已达归档门槛但仍积压「待归档事件」
 * ③ 旧字段里残留可能已跨天的相对时间词（今天/明天/今晚/稍后等）
 */
export function 计算卡片体检(数据: 彼方数据, 沉寂阈值 = 60): 卡片体检结果 {
  const 沉寂名单: Array<{ 名: string; 距今楼层: number }> = [];
  const 待归档名单: string[] = [];
  const 过期词名单: Array<{ 名: string; 字段们: string[] }> = [];
  const 剧情时间 = String(数据?.剧情时间 ?? '');
  const 当前楼层 = Number(数据?.处理到楼层 ?? 0);
  const 有效阈值 = Number.isFinite(沉寂阈值) && 沉寂阈值 > 0 ? Math.floor(沉寂阈值) : 0;

  for (const [名, 卡] of Object.entries(数据?.NPC ?? {})) {
    if (!卡 || 是休眠(卡))
      continue;
    if (有效阈值 > 0 && 当前楼层 > 0 && !是恋爱对象(卡)) {
      const 有进行中 = 读取台账(卡[台账字段]).some(事务 => 事务.状态 === '进行中');
      const 上次提及 = 卡[提及键];
      if (!有进行中 && typeof 上次提及 === 'number' && Number.isFinite(上次提及)) {
        const 距今 = 当前楼层 - 上次提及;
        if (距今 >= 有效阈值)
          沉寂名单.push({ 名, 距今楼层: 距今 });
      }
    }
    if (卡[待归档键] !== undefined && 是否触发归档(卡[待归档键], 剧情时间))
      待归档名单.push(名);
    const 相对字段 = 陈旧相对时间字段(卡, 剧情时间);
    if (相对字段.length > 0)
      过期词名单.push({ 名, 字段们: 相对字段 });
  }
  沉寂名单.sort((a, b) => b.距今楼层 - a.距今楼层);
  return {
    沉寂名单,
    待归档名单,
    过期词名单,
    总数: 沉寂名单.length + 待归档名单.length + 过期词名单.length,
  };
}

export type 仪表盘面板 = {
  data: Ref<彼方数据>;
  npcEntries: ComputedRef<Array<[string, NpcStateCard]>>;
  npcList: ComputedRef<string[]>;
  /** 拖动排序（P15）：把当前显示顺序里的第 `从` 项挪到第 `到` 位 */
  拖动排序: (从: number, 到: number) => void;
  /** 这一列能不能拖（少于 2 个人时拖了也没意义，界面据此决定是否挂 Sortable） */
  可拖动: ComputedRef<boolean>;
  stats: ComputedRef<{ 更新次数: number; 最后更新: number }>;
  待续事务数: ComputedRef<number>;
  /** 全库已过期事务数(与事实档案同一口径): 摘要带旁注「其中 M 件过期」用它 */
  过期事务数: ComputedRef<number>;
  /**
   * 本轮有状态变化的 NPC 人数（摘要带旁注「本轮 N 人有变化」用它）。
   *
   * ── 2026-11-20 修：这个字段之前**根本不存在**（需求方 #421）──
   *  `页面-仪表盘.vue` 的模板写着 `<small v-if="本轮有变化人数">`，
   *  但面板接口里没有它 → 页面解构出来是 `undefined` → **`v-if` 永远为假**。
   *
   *  它从 11-16 就在，**一直没显示过，也不报错**。
   *  因为判据查的是"模板名字能不能解析"，而这条恰好没被那条判据覆盖到。
   *
   *  定义放在这里（而不是让页面自己算）：页面只该渲染，不该知道"什么算变化"。
   */
  本轮有变化人数: ComputedRef<number>;
  autoTrackEnabled: ComputedRef<boolean>;
  updating: ComputedRef<boolean>;
  头像色号: (名?: string | null) => number;
  /** 新建人物的名字与对话框(对话框本体在壳的模板里) */
  newNpcName: Ref<string>;
  openAddDialog: () => void;
  removeNpc: (名: string) => void;
  openNpc: (名: string) => void;
  // ⚠ **`manualUpdate` 已删除**（2026-11-20，需求方 #421）。
  //
  //  它是**壳顶栏那个「更新」按钮**的动作，页面从来不用它 ——
  //  之前它出现在这个接口里，于是"接口键 17 个 / 页面解构 16 个"对不上。
  //
  //  > 壳自己的按钮不许出现在页面的接口里。
  //
  //  判据（`bifang-panel-contract`）要求「类型键 == 页面解构的名字」，
  //  这条就是为这种"接口和实现可以对不上、而且没人管"的情况写的。
  reload: () => void;
  clearAll: () => void;
  clearing: Ref<boolean>;
  体检: ComputedRef<卡片体检结果>;
  切换休眠: (名: string) => void;
};
export function 建仪表盘面板(源: {
  数据: Ref<彼方数据>;
  更新中: ComputedRef<boolean>;
  自动建档: ComputedRef<boolean>;
  自动休眠楼层?: ComputedRef<number>;
  头像色号: (名?: string | null) => number;
  newNpcName: Ref<string>;
  openAddDialog: () => void;
  removeNpc: (名: string) => void;
  openNpc: (名: string) => void;
  reload: () => void;
  clearAll: () => void;
  clearing: Ref<boolean>;
  /** 拖动排序用（P15）：写 `面板顺序` 的变更环境由壳给，面板自己不碰平台 */
  建变更: () => 变更环境;
}): 仪表盘面板 {
  const 数据 = 源.数据;
  const npcEntries = computed(() => Object.entries(数据.value.NPC ?? {}) as Array<[string, NpcStateCard]>);
  /**
   * 「正在追踪」的渲染顺序（P15）。
   *
   * ⚠ 它**不是** `数据.value.名单` 的别名 —— 名单是 AI 维护的**集合**，
   *   这里是玩家拖出来的**显示顺序**。两者的关系由 `面板顺序.排列名单` 一处决定：
   *   · 有 `面板顺序` → 按它排（过滤掉已不在名单里的人）
   *   · 没有（老数据）→ 结果与 `名单` 逐项相同（S6）
   *
   * ⚠ 这里用 `排列名单` 而不是 `基准顺序`：首页那一列是"追踪名单"，
   *   「NPC 里有、名单里没有」的人不该出现在这里（现状也不出现）。
   */
  const npcList = computed(() => 排列名单(数据.value));
  const stats = computed(() => 数据.value.统计 ?? { 更新次数: 0, 最后更新: 0 });
  /** 全库"进行中"事务条数: 角标用(与 事实档案 的 进行中数 同一个问法) */
  const 待续事务数 = computed(() => {
    let 总数 = 0;
    for (const 卡 of Object.values(数据.value.NPC ?? {}))
      总数 += 显示台账((卡 as Record<string, any>)?.[台账字段]).filter(事务 => 事务.状态 === '进行中').length;
    return 总数;
  });
  /**
   * 本轮有状态变化的人数：卡的「最后更新」等于全局「最后更新」时刻。
   *
   * 这就是 `悬浮球界面.vue` 里原本那份（页签圆点用它），现在搬到面板接口上，
   * **两处共用同一个定义** —— 页签圆点与摘要带旁注说的必须是同一件事。
   */
  const 本轮有变化人数 = computed(() => {
    const 时刻 = Number(数据.value.统计?.最后更新 ?? 0);
    if (!时刻)
      return 0;
    return Object.values(数据.value.NPC ?? {})
      .filter(卡 => Number((卡 as Record<string, any>)?.['最后更新'] ?? 0) === 时刻)
      .length;
  });
  /**
   * 拖动排序（P15）：把当前这一列里的第 `从` 项挪到第 `到` 位，然后落盘。
   *
   * ⚠ **只改 `面板顺序`，不动 `名单` / `NPC`** —— 这是 A 方案的核心
   *   （用户选的：只改显示，不改注入）。写盘走 `数据变更.设置面板顺序`，
   *   那条路**故意不重同步世界书**（拖顺序不改变注入产物）。
   *
   * ⚠ **用 `重排子集` 而不是直接写这一列的新顺序**：
   *   首页这一列只含名单里的人，人物页只含有卡的人 —— 两列可能不等长。
   *   若各自把"自己这一列"写成全序，另一列里的人会被**写丢**。
   *   `重排子集` 只改被拖那几个人占的槽位，其余人槽位原样不动。
   */
  function 拖动排序(从: number, 到: number) {
    const 当前 = npcList.value;
    const 全序 = 基准顺序(数据.value);
    const 新全序 = 重排子集(全序, 当前, 从, 到);
    const 结果 = 设置面板顺序(数据.value, 新全序, 源.建变更());
    // 成功时不弹成功（拖动本身已经有视觉反馈，再弹一条是噪音）；
    // 失败/未改动要说 —— 否则玩家以为存住了，刷新后发现顺序回去了。
    if (结果.kind !== '提交')
      处理变更结果(结果);
  }

  /** 少于 2 个人时拖了也没意义：界面据此决定要不要挂 Sortable（省一个实例） */
  const 可拖动 = computed(() => npcList.value.length >= 2);
  const 体检 = computed(() => {
    const 阈值 = 源.自动休眠楼层?.value;
    // 玩家把自动休眠设为 0 时，体检条仍默认用 60 层（约 30 轮对话）作为“可手动休眠”建议线
    return 计算卡片体检(数据.value, 阈值 && 阈值 > 0 ? 阈值 : 60);
  });
  function 切换休眠(名: string) {
    const 结果 = 变更切换休眠(数据.value, 名, 源.建变更());
    处理变更结果(结果);
  }

  return {
    data: 数据,
    npcEntries,
    npcList,
    拖动排序,
    可拖动,
    stats,
    待续事务数,
    过期事务数: computed(() => 事实档案(数据.value).过期数),
    本轮有变化人数,
    autoTrackEnabled: 源.自动建档,
    updating: 源.更新中,
    头像色号: 源.头像色号,
    newNpcName: 源.newNpcName,
    openAddDialog: 源.openAddDialog,
    removeNpc: 源.removeNpc,
    openNpc: 源.openNpc,
    reload: 源.reload,
    clearAll: 源.clearAll,
    clearing: 源.clearing,
    体检,
    切换休眠,
  };
}

export const 仪表盘面板键: InjectionKey<仪表盘面板> = Symbol('bifang-仪表盘');

export function use仪表盘面板(): 仪表盘面板 {
  const 面板 = inject(仪表盘面板键);
  if (!面板)
    throw new Error('[彼方] 仪表盘面板上下文未提供(该页面必须在悬浮球界面壳内使用)');
  return 面板;
}
