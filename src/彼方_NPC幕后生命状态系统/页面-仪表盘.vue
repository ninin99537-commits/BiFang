<template>
  <section class="bf-page bf-page-dashboard">
    <!-- 更新入口唯一在顶栏(方案 §4.1 第 1 条): 页头只留标题与副标题, 不再放第二个更新按钮 -->
    <header class="bf-page-head">
      <div>
        <h2 class="bf-page-title">此刻的彼方</h2>
        <p class="bf-page-sub">故事之外，他们也在继续生活。</p>
      </div>
    </header>

    <!-- 顶部摘要带: 数字衬线 30px / 窄屏 26px / ≤560 24px, 旁注 small 说明本轮变化与过期 -->
    <dl class="bf-summary bf-dash-summary">
      <div>
        <dt>人物</dt>
        <dd>{{ npcEntries.length }}</dd>
      </div>
      <div>
        <dt>有档案</dt>
        <dd>
          {{ npcList.length }}
          <small v-if="本轮有变化人数">{{ `本轮 ${本轮有变化人数} 人有变化` }}</small>
        </dd>
      </div>
      <div :class="{ 'is-late': 过期事务数 > 0 }">
        <dt>待续事务</dt>
        <dd>
          {{ 待续事务数 }}
          <small v-if="过期事务数">其中 {{ 过期事务数 }} 件过期</small>
        </dd>
      </div>
      <div>
        <dt>幕后更新</dt>
        <dd>{{ stats.更新次数 }}<small>次</small></dd>
      </div>
    </dl>

    <!-- 卡片体检（可折叠）：无异常项时完全不占高度 -->
    <details v-if="体检.总数 > 0" class="bf-health-bar">
      <summary class="bf-health-head">
        <span class="bf-health-title">卡片体检</span>
        <span class="bf-health-badges">
          <span v-if="体检.沉寂名单.length" class="bf-chip">可休眠 {{ 体检.沉寂名单.length }}</span>
          <span v-if="体检.待归档名单.length" class="bf-chip bf-chip-changed">待归档 {{ 体检.待归档名单.length }}</span>
          <span v-if="体检.过期词名单.length" class="bf-chip bf-chip-late">相对词 {{ 体检.过期词名单.length }}</span>
        </span>
      </summary>
      <div class="bf-health-body">
        <div v-if="体检.沉寂名单.length" class="bf-health-group">
          <span class="bf-health-label">长期沉寂（可设为休眠以节省上下文）</span>
          <ul class="bf-health-list">
            <li v-for="项 in 体检.沉寂名单" :key="'silent-' + 项.名" class="bf-health-item">
              <button type="button" class="bf-text-btn" @click="openNpc(项.名)">{{ 项.名 }}</button>
              <span class="bf-health-meta">已 {{ 项.距今楼层 }} 楼未提及</span>
              <button type="button" class="bf-btn bf-btn-sm" @click="切换休眠(项.名)">休眠</button>
            </li>
          </ul>
        </div>
        <div v-if="体检.待归档名单.length" class="bf-health-group">
          <span class="bf-health-label">待归档事件已达门槛（下次更新将自动并入往事）</span>
          <div class="bf-health-chips">
            <button
              v-for="名 in 体检.待归档名单"
              :key="'arch-' + 名"
              type="button"
              class="bf-chip bf-health-chip-btn"
              @click="openNpc(名)"
            >
              {{ 名 }}
            </button>
          </div>
        </div>
        <div v-if="体检.过期词名单.length" class="bf-health-group">
          <span class="bf-health-label">含可能已过期的相对时间词（点名查看或等下次更新自动核对）</span>
          <ul class="bf-health-list">
            <li v-for="项 in 体检.过期词名单" :key="'stale-' + 项.名" class="bf-health-item">
              <button type="button" class="bf-text-btn" @click="openNpc(项.名)">{{ 项.名 }}</button>
              <span class="bf-health-meta">{{ 项.字段们.join('、') }}</span>
            </li>
          </ul>
        </div>
      </div>
    </details>

    <section class="bf-section" aria-labelledby="bf-tracked-title">
      <header class="bf-section-head">
        <h3 id="bf-tracked-title">正在追踪</h3>
        <span class="bf-aside">{{ npcList.length }} 人</span>
      </header>
      <!--
        ⚠ P15：这句是**必须**的，不是装饰。
        拖到第一位，面板看着"他是最重要的人"，而注入给主 AI 的顺序**一点没变** ——
        这条漂移是静默的（看不见、不报错、刷新也不会变），一句话省将来半天排查。
      -->
      <p v-if="可拖动" id="bf-dash-sort-hint" class="bf-drag-hint">
        拖动或按 Alt+↑/↓ 调整显示顺序 —— 此顺序只影响面板显示，不改变注入给 AI 的顺序。
      </p>

      <div v-if="npcList.length === 0" class="bf-empty">

        <span class="bf-empty-glyph" aria-hidden="true"></span>
        <p class="bf-empty-text">还没有追踪任何人物</p>
        <p class="bf-empty-hint">
          {{
            autoTrackEnabled
              ? '在下面填一个名字，或留空让 AI 在下一轮更新时识别重要人物。'
              : '「正文新角色自动建档」已关闭，新角色不会自动加入，需要在这里手动添加名字。'
          }}
        </p>
      </div>

      <ul v-else ref="名单列表" class="bf-people">
        <li v-for="name in npcList" :key="name" class="bf-person" :class="{ 'is-changed': 本轮有变化(name), 'is-sleeping': 是休眠(data.NPC?.[name]) }">
          <button
            class="bf-person-open"
            :aria-describedby="可拖动 ? 'bf-dash-sort-hint' : undefined"
            @click="openNpc(name)"
            @keydown="键盘排序($event, npcList.indexOf(name))"
          >
            <span class="bf-avatar" :class="'bf-avatar-tone-' + 头像色号(name)" aria-hidden="true">{{
              name.trim().slice(0, 1) || '?'
            }}</span>
            <span class="bf-person-copy">
              <span class="bf-person-top">
                <span class="bf-person-name">{{ name }}</span>
                <span class="bf-person-place" :title="data.NPC?.[name]?.['位置'] || ''">{{ 简写位置[name] || '位置未详' }}</span>
                <!--
                  P19：对主角立场。
                  ⚠ 三条硬要求（都在 `渲染立场_面板` 里，这里只负责"有就画"）：
                    ① 恋爱对象不显示（那个闸由 `立场提示` 传进同一个 `是恋爱对象` 判断）
                    ② 没有档名不显示 —— **连"未定"都不写**（写它是噪音：每轮占位置、零信息）
                    ③ 数字只在 title 里，不进可见文本
                -->
                <span
                  v-if="立场提示(name)"
                  class="bf-person-stand"
                  :title="立场提示(name)!.title"
                >立场：{{ 立场提示(name)!.文本 }}</span>
              </span>
              <span class="bf-person-doing">{{
                data.NPC?.[name]?.['当前在做'] || data.NPC?.[name]?.['当前状态'] || '还没有记录此刻的动向。'
              }}</span>
            </span>
            <!-- 胶囊只按需出现, 不堆空标签 -->
            <span class="bf-person-tags">
              <span
                v-if="是休眠(data.NPC?.[name])"
                class="bf-chip bf-chip-sleep"
                :class="{ 'bf-chip-sleep-auto': 是自动休眠(data.NPC?.[name]) }"
                :title="是自动休眠(data.NPC?.[name]) ? '因长期沉寂自动休眠；正文再次提及会自动唤醒' : '已手动设为休眠；不会自动唤醒'"
              >{{ 是自动休眠(data.NPC?.[name]) ? '自动休眠' : '休眠中' }}</span>
              <span v-if="本轮有变化(name)" class="bf-chip bf-chip-changed">本轮有变化</span>
              <span v-if="过期数(name)" class="bf-chip bf-chip-late">过期 {{ 过期数(name) }}</span>
              <span v-if="进行中数(name)" class="bf-chip">待续 {{ 进行中数(name) }}</span>
              <span v-if="是恋爱(name)" class="bf-chip bf-chip-love">
                ♥ {{ data.NPC[name]['好感阶段'] || data.NPC[name]['名分'] || '恋爱对象' }}
              </span>
              <span v-if="是孕期(name)" class="bf-chip bf-chip-body">孕期</span>
            </span>
          </button>
          <button class="bf-person-del" title="从追踪名单移除" :aria-label="`从追踪名单移除 ${name}`" @click.stop="removeNpc(name)">
            <PhX :size="13" weight="bold" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </section>

    <!-- 底部建档条: 输入姓名 + 添加 -> 打开弹窗 A -->
    <div class="bf-dash-add">
      <input
        v-model="newNpcName"
        class="bf-input bf-input-sm"
        placeholder="输入要手动加入追踪的角色姓名…"
        aria-label="要添加的人物姓名"
        @keyup.enter="openAddDialog"
      />
      <button class="bf-btn bf-btn-sm" @click="openAddDialog">+ 添加人物</button>
    </div>

    <footer class="bf-section bf-dashboard-foot">
      <p class="bf-foot-note">点右上角「更新」会读取最近的剧情，并同步人物档案与世界书条目。</p>
      <div class="bf-actions">
        <button class="bf-btn bf-btn-sm" :disabled="updating" @click="reload">
          <PhArrowsClockwise :size="13" weight="regular" aria-hidden="true" />刷新记录
        </button>
        <button class="bf-btn bf-btn-sm bf-btn-danger" :disabled="updating" @click="clearAll">
          <PhTrash :size="13" weight="regular" aria-hidden="true" />{{ clearing ? '再点一次确认清空' : '清空数据' }}
        </button>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useSortable } from '@vueuse/integrations/useSortable';
import { PhArrowsClockwise, PhTrash, PhX } from '@phosphor-icons/vue';
import { 位置简写表 } from './位置简写';
import { use仪表盘面板 } from './仪表盘面板';
import { 读取台账 } from './事务台账';
import { 事实档案 } from './一致性面板';
// ⚠ P10（2026-11-26）：恋爱对象判据走唯一构造点（原来是第六份内联判据）
import { 是恋爱对象, 是休眠, 是自动休眠 } from './卡字段';
// ⚠ P19（2026-11-26）：立场显示走 `立场规则.渲染立场_面板` —— 它内部复用注入侧的
//    `渲染立场`，所以面板看到的档名与主 AI 看到的**逐字相同**（不会一边"相熟"一边带陈旧标记）
import { 渲染立场_面板 } from './立场规则';

const {
  npcList, newNpcName, openAddDialog, autoTrackEnabled, data, removeNpc, openNpc,
  updating, reload, clearAll, clearing, stats, npcEntries, 待续事务数, 过期事务数, 头像色号,
  本轮有变化人数,
  拖动排序, 可拖动,
  体检, 切换休眠,
} = use仪表盘面板();

// ── 拖动排序（P15，2026-11-26）───────────────────────────────────────────────
//
//  ── 为什么用 sortablejs（经 `@vueuse/integrations`）而不是原生 HTML5 draggable ──
//
//  面板跑在**酒馆的 iframe 里**，真机上大量用户在**手机**上用（触摸）。
//  原生 `draggable` 在移动端浏览器基本不工作（`dragstart` 要长按 + 系统拖拽手势，
//  而且 iframe 内还会和页面滚动打架）。sortablejs 用 pointer 事件，触摸端可用、
//  自带落位动画、还有 `delay`/`delayOnTouchOnly` 这类移动端必需的手势判定。
//
//  代价是一个新依赖（`sortablejs`，无传递依赖）。判据 S1–S7 全部不依赖它的内部，
//  所以将来若换掉它，只改这一处。
//
//  ⚠ **`onEnd` 而不是 `onUpdate`**：`useSortable` 的默认 `onUpdate` 会自己
//    改数组（`moveArrayElement`）—— 而我们**不能让数组就地变**：
//    列表是 computed（由 `面板顺序` 派生），就地改它会被下一次渲染覆盖回去，
//    且"拖动后立刻落盘"这条链会读到已被改乱的中间态。
//    用 `onEnd` 拿 `oldIndex/newIndex`，交给 `拖动排序` 去算新全序 + 落盘。
const 名单列表 = ref<HTMLElement | null>(null);
let sortable: ReturnType<typeof useSortable> | null = null;

function 装拖动() {
  sortable?.stop();
  sortable = null;
  if (!可拖动.value || !名单列表.value)
    return;
  sortable = useSortable(名单列表.value, npcList, {
    // ⚠ 默认 onUpdate 会就地改数组 —— 这里换成 onEnd（见上面那段说明）
    onUpdate: undefined,
    onEnd: (事件: any) => {
      const 从 = Number(事件?.oldIndex);
      const 到 = Number(事件?.newIndex);
      if (!Number.isInteger(从) || !Number.isInteger(到) || 从 === 到)
        return;
      拖动排序(从, 到);
    },
    // 移动端：长按 180ms 才开始拖，避免"想滚动列表却拖动了人"
    delay: 180,
    delayOnTouchOnly: true,
    animation: 150,
    // 拖动手柄：整行可拖（这一列每一行本来就是个按钮，没有别的可点区域）
    ghostClass: 'bf-person-ghost',
    chosenClass: 'bf-person-chosen',
  });
}

// 名单长度变化时要重装（0→1 个人时不必挂实例；1→2 时要挂上）
watch(可拖动, 装拖动, { flush: 'post' });
watch(名单列表, 装拖动, { flush: 'post' });
onBeforeUnmount(() => {
  sortable?.stop();
  sortable = null;
});

// ── 键盘排序（可达性，2026-12-05）─────────────────────────────────────────────
//
// 与 `页面-NPC.vue` 同一份理由：拖动只对指针成立，键盘用户没法改顺序。
// Alt+↑/↓ 走**同一条** `拖动排序`，搬完焦点跟着被挪的那一行走。
function 键盘排序(事件: KeyboardEvent, 序号: number) {
  if (!可拖动.value || !事件.altKey || (事件.key !== 'ArrowUp' && 事件.key !== 'ArrowDown'))
    return;
  const 目标 = 事件.key === 'ArrowUp' ? 序号 - 1 : 序号 + 1;
  if (目标 < 0 || 目标 >= npcList.value.length)
    return;
  事件.preventDefault();
  拖动排序(序号, 目标);
  void nextTick(() => {
    名单列表.value?.querySelectorAll<HTMLElement>('.bf-person-open')[目标]?.focus();
  });
}

/** 位置去掉所有人共有的开头(完整位置在悬停提示里), 与人物页索引同一口径 */
const 简写位置 = computed(() => 位置简写表(Object.fromEntries(npcList.value.map(名 => [名, data.value.NPC?.[名]?.['位置']]))));

/** 本轮有变化: 卡的「最后更新」等于全局「最后更新」时刻 */
function 本轮有变化(name: string): boolean {
  const 卡 = data.value.NPC?.[name];
  return !!卡?.['最后更新'] && Number(卡['最后更新']) === Number(stats.value.最后更新);
}
/** 待续 = 该人账上「进行中」条数 */
function 进行中数(name: string): number {
  return 读取台账(data.value.NPC?.[name]?.['未完成事项']).filter(事务 => 事务.状态 === '进行中').length;
}
/** 过期 = 该人「进行中」里约定日期已过(或挂满门限)的条数 —— 与事实档案同一口径 */
function 过期数(name: string): number {
  return 事实档案({ NPC: { [name]: data.value.NPC?.[name] }, 剧情时间: data.value.剧情时间 }).过期数;
}
/** 孕期: 是否怀孕 = 是, 或 生理周期 文本已写「孕期」 */
function 是孕期(name: string): boolean {
  const 卡 = data.value.NPC?.[name];
  return 卡?.['是否怀孕'] === '是' || String(卡?.['生理周期'] ?? '').includes('孕期');
}
/** 恋爱对象: 走 `卡字段.是恋爱对象` 唯一构造点（P10；原来这里是模板里的内联判据） */
function 是恋爱(name: string): boolean {
  return 是恋爱对象(data.value.NPC?.[name]);
}

/**
 * P19：对主角立场的显示内容（`null` = 不显示）。
 *
 * ⚠ **三件事都在 `渲染立场_面板` 里做，这里只负责把闸传进去**：
 *   ① 恋爱对象 → 不显示（用 `是恋爱(name)`，即 `卡字段.是恋爱对象` 唯一构造点）
 *   ② 没有 `立场档` → 不显示（**连"未定"都不写**）
 *   ③ 数字只进 `title`，可见文本只有档名
 *
 * ⚠ `剧情时间` 取 `data.value.剧情时间`（与注入侧同源）—— **不用 `Date.now()`**：
 *   那是现实时间，而立场衰减算的是**剧情时间**，用错了会让"已 N 天没来往"完全失真。
 */
function 立场提示(name: string): { 文本: string; title: string } | null {
  return 渲染立场_面板(data.value.NPC?.[name], String(data.value.剧情时间 ?? ''), 是恋爱(name));
}
</script>
