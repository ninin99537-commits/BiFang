<template>
  <section class="bf-page bf-page-dashboard">
    <header class="bf-page-head">
      <div>
        <h2 class="bf-page-title">此刻的彼方</h2>
        <p class="bf-page-sub">故事之外，他们也在继续生活。</p>
      </div>
    </header>

    <section v-if="显示首轮引导" class="bf-guide-bar" aria-label="快速上手引导">
      <div class="bf-guide-head">
        <span class="bf-guide-title">首次使用引导</span>
        <button type="button" class="bf-text-btn" @click="收起引导 = true">收起</button>
      </div>
      <div class="bf-guide-steps">
        <button type="button" class="bf-guide-step" :class="{ 'is-done': apiReady }" @click="goSettings">
          <span class="bf-guide-num">{{ apiReady ? '✓' : '1' }}</span>
          <span>配置独立接口</span>
        </button>
        <button type="button" class="bf-guide-step" :class="{ 'is-done': worldbookTarget !== '关闭' }" @click="goSettings">
          <span class="bf-guide-num">{{ worldbookTarget !== '关闭' ? '✓' : '2' }}</span>
          <span>开启世界书写入</span>
        </button>
        <button type="button" class="bf-guide-step" :class="{ 'is-done': stats.更新次数 > 0 }" :disabled="updating" @click="manualUpdate">
          <span class="bf-guide-num">{{ stats.更新次数 > 0 ? '✓' : '3' }}</span>
          <span>触发首次更新</span>
        </button>
      </div>
    </section>

    <div v-if="lastSkip" class="bf-skip-bar" role="status">
      <span class="bf-skip-text">
        <strong>已跳过自动更新</strong>
        <template v-if="lastSkip.floor !== undefined">（#{{ lastSkip.floor }} 楼 · {{ 格式化时刻(lastSkip.time) }}）</template>
        <template v-else>（{{ 格式化时刻(lastSkip.time) }}）</template>
        ：{{ lastSkip.reason }}
      </span>
      <span class="bf-skip-ops">
        <button type="button" class="bf-text-btn" @click="goSettings">去设置</button>
        <button type="button" class="bf-text-btn" @click="clearSkip">知道了</button>
      </span>
    </div>

    <section v-if="主动交汇动态.length > 0" class="bf-meet-bar" aria-label="彼方来信与主动交汇">
      <span class="bf-meet-title">彼方来信 / 主动交汇</span>
      <ul class="bf-meet-list">
        <li v-for="(项, 序) in 主动交汇动态" :key="'meet-' + 项.名 + '-' + 序" class="bf-meet-item" :class="{ 'is-urgent': 项.紧迫 }">
          <button type="button" class="bf-text-btn bf-meet-who" @click="openNpc(项.名)">{{ 项.名 }}</button>
          <span v-if="项.阶段 === '升级催促'" class="bf-tag bf-meet-stage is-escalated">升级催促</span>
          <span v-else-if="项.阶段 === '媒介送达' && (项.未回应轮次 ?? 0) > 0" class="bf-tag bf-meet-stage">待回应</span>
          <span class="bf-meet-reason" :title="项.理由">{{ 项.理由 }}</span>
          <button type="button" class="bf-text-btn bf-meet-fill" @click="写进输入框(项)">写进输入框</button>
          <button v-if="项.来源 === '交汇'" type="button" class="bf-text-btn bf-meet-clear" :disabled="updating" title="清除该人物的主动交汇标记" @click="清除交汇(项.名)">清除</button>
        </li>
      </ul>
    </section>

    <dl v-if="!immersiveMode" class="bf-summary bf-dash-summary">
      <div><dt>人物</dt><dd>{{ npcList.length }}</dd></div>
      <div>
        <dt>有档案</dt>
        <dd>{{ npcEntries.length }}<small v-if="本轮有变化人数">{{ `本轮 ${本轮有变化人数} 人有变化` }}</small></dd>
      </div>
      <div :class="{ 'is-late': 过期事务数 > 0 }">
        <dt>待续事务</dt>
        <dd>{{ 待续事务数 }}<small v-if="过期事务数">其中 {{ 过期事务数 }} 件过期</small></dd>
      </div>
      <div><dt>幕后更新</dt><dd>{{ stats.更新次数 }}<small>次</small></dd></div>
    </dl>

    <details v-if="!immersiveMode && 体检.总数 > 0" class="bf-health-bar">
      <summary class="bf-health-head">
        <span class="bf-health-title">卡片体检</span>
        <span class="bf-health-badges">
          <span v-if="体检.沉寂名单.length" class="bf-chip">可休眠 {{ 体检.沉寂名单.length }}</span>
          <span v-if="体检.待归档名单.length" class="bf-chip bf-chip-changed">待归档 {{ 体检.待归档名单.length }}</span>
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
            <button v-for="名 in 体检.待归档名单" :key="'arch-' + 名" type="button" class="bf-chip bf-health-chip-btn" @click="openNpc(名)">{{ 名 }}</button>
          </div>
        </div>
      </div>
    </details>

    <details v-if="可见Diff列表.length > 0 || (!immersiveMode && 防全知拦截备注.length > 0)" class="bf-diff-bar">
      <summary class="bf-health-head">
        <span class="bf-health-title">本轮幕后变动（Diff）</span>
        <span class="bf-health-badges">
          <span v-if="可见Diff列表.length" class="bf-chip bf-chip-changed">{{ 可见Diff列表.length }} 人变动</span>
          <span v-if="!immersiveMode && 防全知拦截备注.length" class="bf-chip bf-chip-late">防全知 {{ 防全知拦截备注.length }}</span>
          <span v-if="immersiveMode" class="bf-chip">沉浸已过滤隐私</span>
        </span>
      </summary>
      <div class="bf-diff-body">
        <ul v-if="!immersiveMode && 防全知拦截备注.length" class="bf-diff-guards">
          <li v-for="(行, 序) in 防全知拦截备注" :key="'guard-' + 序">{{ 行 }}</li>
        </ul>
        <ul v-if="可见Diff列表.length" class="bf-diff-list">
          <li v-for="人 in 可见Diff列表" :key="'diff-' + 人.名" class="bf-diff-person">
            <div class="bf-diff-person-head">
              <button type="button" class="bf-text-btn bf-diff-name" @click="openNpc(人.名)">{{ 人.名 }}</button>
              <span v-if="人.新增" class="bf-chip bf-chip-changed">本轮新建</span>
              <button v-if="人.可撤销" type="button" class="bf-btn bf-btn-sm bf-diff-undo" :disabled="updating" @click="撤销单人变更(人.名)">撤销</button>
            </div>
            <ul class="bf-diff-fields">
              <li v-for="项 in 人.变更项" :key="人.名 + '-' + 项.字段" class="bf-diff-field">
                <span class="bf-diff-key">{{ 项.字段 }}</span>
                <span v-if="项.旧值" class="bf-diff-old">{{ 项.旧值 }}</span>
                <span v-if="项.旧值" class="bf-diff-arrow" aria-hidden="true">→</span>
                <span class="bf-diff-new">{{ 项.新值 }}</span>
              </li>
            </ul>
          </li>
        </ul>
      </div>
    </details>

    <section class="bf-section" aria-labelledby="bf-tracked-title">
      <header class="bf-section-head">
        <h3 id="bf-tracked-title">正在追踪</h3>
        <div class="bf-tracked-tools">
          <span class="bf-aside">{{ npcList.length }} 人</span>
          <div class="bf-seg" role="group" aria-label="视图切换">
            <button type="button" class="bf-seg-btn" :class="{ active: 视图模式 === 'list' }" :aria-pressed="视图模式 === 'list'" @click="视图模式 = 'list'">列表</button>
            <button type="button" class="bf-seg-btn" :class="{ active: 视图模式 === 'slice' }" :aria-pressed="视图模式 === 'slice'" @click="视图模式 = 'slice'">此刻切片</button>
          </div>
        </div>
      </header>
      <p v-if="视图模式 === 'list' && 可拖动" id="bf-dash-sort-hint" class="bf-drag-hint">
        拖动或按 Alt+↑/↓ 调整显示顺序 —— 此顺序只影响面板显示，不改变注入给 AI 的顺序。
      </p>

      <div v-if="npcList.length === 0" class="bf-empty">
        <span class="bf-empty-glyph" aria-hidden="true"></span>
        <p class="bf-empty-text">还没有追踪任何人物</p>
        <p class="bf-empty-hint">
          {{ autoTrackEnabled ? '在下面填一个名字，或留空让 AI 在下一轮更新时识别重要人物。' : '「正文新角色自动建档」已关闭，新角色不会自动加入，需要在这里手动添加名字。' }}
        </p>
      </div>

      <div v-else-if="视图模式 === 'slice'" class="bf-slice-list">
        <p v-if="此刻切片列表.length === 0" class="bf-empty-hint">当前没有活跃在世的人物可按地点切片。</p>
        <section v-for="组 in 此刻切片列表" :key="'slice-' + 组.地点" class="bf-slice-group" :class="{ 'is-changed': 组.有变化 }">
          <header class="bf-slice-head">
            <h4 class="bf-slice-place">{{ 组.地点 }}</h4>
            <span class="bf-aside">{{ 组.人物.length }} 人</span>
          </header>
          <ul class="bf-slice-people">
            <li v-for="人 in 组.人物" :key="'sp-' + 人.名" class="bf-slice-person">
              <button type="button" class="bf-slice-btn" @click="openNpc(人.名)">
                <span class="bf-avatar bf-avatar-sm" :class="'bf-avatar-tone-' + 头像色号(人.名)" aria-hidden="true">{{ 人.名.trim().slice(0, 1) || '?' }}</span>
                <span class="bf-slice-copy">
                  <span class="bf-slice-top">
                    <span class="bf-person-name">{{ 人.名 }}</span>
                    <span v-if="人.立场或好感" class="bf-chip">{{ 人.立场或好感 }}</span>
                    <span v-if="人.本轮有变化" class="bf-chip bf-chip-changed">有变化</span>
                    <span v-if="人.主动交汇" class="bf-chip bf-chip-meet">交汇</span>
                    <span v-if="是孕期(人.名)" class="bf-chip bf-chip-body">孕期</span>
                  </span>
                  <span class="bf-slice-doing">{{ 人.当前在做 || 人.当前状态 || '暂无动向记录' }}</span>
                  <span v-if="人.接下来想做" class="bf-slice-next">接下来：{{ 人.接下来想做 }}</span>
                  <span v-if="人.主动交汇" class="bf-slice-meet">{{ 人.主动交汇 }}</span>
                </span>
              </button>
            </li>
          </ul>
        </section>
      </div>

      <ul v-else ref="名单列表" class="bf-people">
        <li v-for="name in npcList" :key="name" class="bf-person" :class="{ 'is-changed': 本轮有变化(name), 'is-deceased': 是已故(data.NPC?.[name]), 'is-sleeping': !是已故(data.NPC?.[name]) && 是休眠(data.NPC?.[name]) }">
          <button class="bf-person-open" :aria-describedby="可拖动 ? 'bf-dash-sort-hint' : undefined" @click="openNpc(name)" @keydown="键盘排序($event, npcList.indexOf(name))">
            <span class="bf-avatar" :class="'bf-avatar-tone-' + 头像色号(name)" aria-hidden="true">{{ name.trim().slice(0, 1) || '?' }}</span>
            <span class="bf-person-copy">
              <span class="bf-person-top">
                <span class="bf-person-name">{{ name }}</span>
                <span class="bf-person-place" :title="data.NPC?.[name]?.['位置'] || ''">{{ 简写位置[name] || '位置未详' }}</span>
                <span v-if="立场提示(name)" class="bf-person-stand" :title="立场提示(name)!.title">立场：{{ 立场提示(name)!.文本 }}</span>
              </span>
              <span class="bf-person-doing">{{ data.NPC?.[name]?.['当前在做'] || data.NPC?.[name]?.['当前状态'] || '还没有记录此刻的动向。' }}</span>
            </span>
            <span class="bf-person-tags">
              <span v-if="是已故(data.NPC?.[name])" class="bf-chip bf-chip-deceased" title="已故：已停止幕后推演，世界书仅保留已故档案">已故</span>
              <span
                v-else-if="是休眠(data.NPC?.[name])"
                class="bf-chip bf-chip-sleep"
                :class="{ 'bf-chip-sleep-auto': 是自动休眠(data.NPC?.[name]) }"
                :title="是自动休眠(data.NPC?.[name]) ? '因长期沉寂自动休眠；正文再次提及会自动唤醒' : '已手动设为休眠；不会自动唤醒'"
              >{{ 是自动休眠(data.NPC?.[name]) ? '自动休眠' : '休眠中' }}</span>
              <span v-if="本轮有变化(name)" class="bf-chip bf-chip-changed">本轮有变化</span>
              <span v-if="过期数(name)" class="bf-chip bf-chip-late">过期 {{ 过期数(name) }}</span>
              <span v-if="进行中数(name)" class="bf-chip">待续 {{ 进行中数(name) }}</span>
              <span v-if="是恋爱(name)" class="bf-chip bf-chip-love">♥ {{ data.NPC[name]['好感阶段'] || data.NPC[name]['名分'] || '恋爱对象' }}</span>
              <span v-if="是孕期(name)" class="bf-chip bf-chip-body">孕期</span>
            </span>
          </button>
          <button
            class="bf-person-del"
            :class="{ 'is-confirming': pendingDelete === name }"
            :disabled="updating"
            :title="pendingDelete === name ? '再点一次确认从追踪名单移除' : '从追踪名单移除'"
            :aria-label="pendingDelete === name ? `再点一次确认移除 ${name}` : `从追踪名单移除 ${name}`"
            @click.stop="请求移除(name)"
          >
            <PhX :size="13" weight="bold" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </section>

    <div class="bf-dash-add">
      <input v-model="newNpcName" class="bf-input bf-input-sm" placeholder="输入要手动加入追踪的角色姓名…" aria-label="要添加的人物姓名" @keyup.enter="openAddDialog" />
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
import { 是恋爱对象, 是休眠, 是自动休眠, 是已故 } from './卡字段';
import { 渲染立场_面板 } from './立场规则';
import { 写入酒馆输入框 } from './输入框写入';

const {
  npcList, newNpcName, openAddDialog, autoTrackEnabled, data, removeNpc, openNpc,
  updating, reload, clearAll, clearing, stats, npcEntries, 待续事务数, 过期事务数, 头像色号,
  本轮有变化人数,
  拖动排序, 可拖动, 体检, 切换休眠, 清除交汇,
  immersiveMode, 本轮Diff列表, 防全知拦截备注, 撤销单人变更,
  此刻切片列表, 主动交汇动态, lastSkip, clearSkip,
  apiReady, worldbookTarget, goSettings, manualUpdate,
} = use仪表盘面板();

const 视图模式 = ref<'list' | 'slice'>(immersiveMode.value ? 'slice' : 'list');
watch(immersiveMode, 开 => { if (开) 视图模式.value = 'slice'; });
const GUIDE_COLLAPSED_KEY = 'bifang_guide_collapsed';
const 读引导收起 = (): boolean => {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(GUIDE_COLLAPSED_KEY) === '1'; }
  catch { return false; }
};
const 收起引导 = ref(读引导收起());
watch(收起引导, 值 => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(GUIDE_COLLAPSED_KEY, 值 ? '1' : '0');
  } catch { /* 忽略无 localStorage 或存储受限环境 */ }
});
const 显示首轮引导 = computed(() => !收起引导.value && (!apiReady.value || worldbookTarget.value === '关闭' || stats.value.更新次数 === 0));
const 可见Diff列表 = computed(() =>
  本轮Diff列表.value
    .map(人 => ({
      ...人,
      变更项: immersiveMode.value ? 人.变更项.filter(项 => !项.隐私) : 人.变更项,
    }))
    .filter(人 => 人.变更项.length > 0),
);
async function 写进输入框(项: { 名: string; 理由: string }) {
  await 写入酒馆输入框(`【引子】${项.名}：${项.理由}`);
}
const 格式化时刻 = (ts: number): string => {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// 拖动排序用 sortablejs 而非原生 draggable：触摸/移动端 iframe 内更稳定；用 onEnd 避免就地改 computed 数组
const 名单列表 = ref<HTMLElement | null>(null);
let sortable: ReturnType<typeof useSortable> | null = null;

function 装拖动() {
  sortable?.stop();
  sortable = null;
  if (!可拖动.value || !名单列表.value) return;
  sortable = useSortable(名单列表.value, npcList, {
    onUpdate: undefined,
    onEnd: (事件: any) => {
      const 从 = Number(事件?.oldIndex), 到 = Number(事件?.newIndex);
      if (Number.isInteger(从) && Number.isInteger(到) && 从 !== 到) 拖动排序(从, 到);
    },
    delay: 180, delayOnTouchOnly: true, animation: 150,
    ghostClass: 'bf-person-ghost', chosenClass: 'bf-person-chosen',
  });
}

watch([可拖动, 名单列表], 装拖动, { flush: 'post' });
const pendingDelete = ref<string | null>(null);
let pendingDeleteTimer: ReturnType<typeof setTimeout> | null = null;
function 请求移除(name: string) {
  if (updating.value) return;
  if (pendingDelete.value !== name) {
    pendingDelete.value = name;
    if (pendingDeleteTimer) clearTimeout(pendingDeleteTimer);
    pendingDeleteTimer = setTimeout(() => { pendingDelete.value = null; pendingDeleteTimer = null; }, 3000);
    return;
  }
  if (pendingDeleteTimer) { clearTimeout(pendingDeleteTimer); pendingDeleteTimer = null; }
  pendingDelete.value = null;
  removeNpc(name);
}
onBeforeUnmount(() => {
  sortable?.stop();
  sortable = null;
  if (pendingDeleteTimer) { clearTimeout(pendingDeleteTimer); pendingDeleteTimer = null; }
});

function 键盘排序(事件: KeyboardEvent, 序号: number) {
  if (!可拖动.value || !事件.altKey || (事件.key !== 'ArrowUp' && 事件.key !== 'ArrowDown')) return;
  const 目标 = 事件.key === 'ArrowUp' ? 序号 - 1 : 序号 + 1;
  if (目标 < 0 || 目标 >= npcList.value.length) return;
  事件.preventDefault();
  拖动排序(序号, 目标);
  void nextTick(() => 名单列表.value?.querySelectorAll<HTMLElement>('.bf-person-open')[目标]?.focus());
}

const 简写位置 = computed(() => 位置简写表(Object.fromEntries(npcList.value.map(名 => [名, data.value.NPC?.[名]?.['位置']]))));
const diff名集 = computed(() => new Set(可见Diff列表.value.map(x => x.名)));
const 本轮有变化 = (name: string) => {
  if (diff名集.value.has(name)) return true;
  if (本轮Diff列表.value.length > 0 || 可见Diff列表.value.length > 0) return false;
  const 时刻 = Number(stats.value.最后更新 ?? 0);
  return 时刻 > 0 && Number(data.value.NPC?.[name]?.['最后更新'] ?? 0) === 时刻;
};
const 进行中数 = (name: string) => 读取台账(data.value.NPC?.[name]?.['未完成事项']).filter(事务 => 事务.状态 === '进行中').length;
const 过期数 = (name: string) => 事实档案({ NPC: { [name]: data.value.NPC?.[name] }, 剧情时间: data.value.剧情时间 }).过期数;
const 是孕期 = (name: string) => {
  const 卡 = data.value.NPC?.[name];
  const 孕 = String(卡?.['生理周期'] ?? '').includes('孕期');
  if (!孕) return false;
  if (!immersiveMode.value) return true;
  const 知晓 = String(卡?.['怀孕知晓'] ?? '').trim();
  return 知晓 === '确认' || 知晓 === '已确认';
};
const 是恋爱 = (name: string) => 是恋爱对象(data.value.NPC?.[name]);
function 立场提示(name: string): { 文本: string; title: string } | null {
  const 提示 = 渲染立场_面板(data.value.NPC?.[name], String(data.value.剧情时间 ?? ''), 是恋爱(name));
  if (!提示) return null;
  return immersiveMode.value ? { 文本: 提示.文本, title: `对主角立场：${提示.文本}` } : 提示;
}
</script>
