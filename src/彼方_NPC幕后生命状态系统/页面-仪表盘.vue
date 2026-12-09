<template>
  <section class="bf-page bf-page-dashboard">
    <header class="bf-page-head">
      <div>
        <h2 class="bf-page-title">此刻的彼方</h2>
        <p class="bf-page-sub">故事之外，他们也在继续生活。</p>
      </div>
    </header>

    <dl class="bf-summary bf-dash-summary">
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

    <details v-if="体检.总数 > 0" class="bf-health-bar">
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

    <section class="bf-section" aria-labelledby="bf-tracked-title">
      <header class="bf-section-head">
        <h3 id="bf-tracked-title">正在追踪</h3>
        <span class="bf-aside">{{ npcList.length }} 人</span>
      </header>
      <p v-if="可拖动" id="bf-dash-sort-hint" class="bf-drag-hint">
        拖动或按 Alt+↑/↓ 调整显示顺序 —— 此顺序只影响面板显示，不改变注入给 AI 的顺序。
      </p>

      <div v-if="npcList.length === 0" class="bf-empty">
        <span class="bf-empty-glyph" aria-hidden="true"></span>
        <p class="bf-empty-text">还没有追踪任何人物</p>
        <p class="bf-empty-hint">
          {{ autoTrackEnabled ? '在下面填一个名字，或留空让 AI 在下一轮更新时识别重要人物。' : '「正文新角色自动建档」已关闭，新角色不会自动加入，需要在这里手动添加名字。' }}
        </p>
      </div>

      <ul v-else ref="名单列表" class="bf-people">
        <li v-for="name in npcList" :key="name" class="bf-person" :class="{ 'is-changed': 本轮有变化(name), 'is-sleeping': 是休眠(data.NPC?.[name]) }">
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
              <span
                v-if="是休眠(data.NPC?.[name])"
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
          <button class="bf-person-del" title="从追踪名单移除" :aria-label="`从追踪名单移除 ${name}`" @click.stop="removeNpc(name)">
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
import { 是恋爱对象, 是休眠, 是自动休眠 } from './卡字段';
import { 渲染立场_面板 } from './立场规则';

const {
  npcList, newNpcName, openAddDialog, autoTrackEnabled, data, removeNpc, openNpc,
  updating, reload, clearAll, clearing, stats, npcEntries, 待续事务数, 过期事务数, 头像色号,
  本轮有变化人数,
  拖动排序, 可拖动, 体检, 切换休眠,
} = use仪表盘面板();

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
onBeforeUnmount(() => { sortable?.stop(); sortable = null; });

function 键盘排序(事件: KeyboardEvent, 序号: number) {
  if (!可拖动.value || !事件.altKey || (事件.key !== 'ArrowUp' && 事件.key !== 'ArrowDown')) return;
  const 目标 = 事件.key === 'ArrowUp' ? 序号 - 1 : 序号 + 1;
  if (目标 < 0 || 目标 >= npcList.value.length) return;
  事件.preventDefault();
  拖动排序(序号, 目标);
  void nextTick(() => 名单列表.value?.querySelectorAll<HTMLElement>('.bf-person-open')[目标]?.focus());
}

const 简写位置 = computed(() => 位置简写表(Object.fromEntries(npcList.value.map(名 => [名, data.value.NPC?.[名]?.['位置']]))));
const 本轮有变化 = (name: string) => !!data.value.NPC?.[name]?.['最后更新'] && Number(data.value.NPC[name]['最后更新']) === Number(stats.value.最后更新);
const 进行中数 = (name: string) => 读取台账(data.value.NPC?.[name]?.['未完成事项']).filter(事务 => 事务.状态 === '进行中').length;
const 过期数 = (name: string) => 事实档案({ NPC: { [name]: data.value.NPC?.[name] }, 剧情时间: data.value.剧情时间 }).过期数;
const 是孕期 = (name: string) => {
  const 卡 = data.value.NPC?.[name];
  return 卡?.['是否怀孕'] === '是' || String(卡?.['是否怀孕'] ?? '') === 'true' || String(卡?.['生理周期'] ?? '').includes('孕期');
};
const 是恋爱 = (name: string) => 是恋爱对象(data.value.NPC?.[name]);
function 立场提示(name: string): { 文本: string; title: string } | null {
  return 渲染立场_面板(data.value.NPC?.[name], String(data.value.剧情时间 ?? ''), 是恋爱(name));
}
</script>
