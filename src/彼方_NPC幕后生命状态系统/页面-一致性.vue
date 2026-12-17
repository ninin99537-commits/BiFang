<template>
  <section class="bf-page bf-page-archive">
    <header class="bf-page-head">
      <div>
        <h2 class="bf-page-title">事实档案</h2>
        <p class="bf-page-sub">他们答应过的、欠着的、已经了结的。点一行去那个人的页面。</p>
      </div>
    </header>
    <details v-if="!immersiveMode && 暗线行动簿.length > 0" class="bf-health-bar">
      <summary class="bf-health-head">
        <span class="bf-health-title">暗线行动簿</span>
        <span class="bf-chip">{{ 暗线行动簿.length }} 条</span>
      </summary>
      <div class="bf-health-body">
        <ul class="bf-note-list bf-darkbook-list">
          <li v-for="(条, 序) in 暗线行动簿" :key="序">{{ 条 }}</li>
        </ul>
      </div>
    </details>
    <div v-if="总条数 === 0" class="bf-empty">
      <span class="bf-empty-glyph" aria-hidden="true"></span>
      <p class="bf-empty-text">账上还没有事情</p>
      <p class="bf-empty-hint">更新一次后，这里会按紧迫度列出所有 NPC 的承诺与近期了结。</p>
    </div>
    <template v-else>
      <dl class="bf-summary bf-led-filter" role="group" aria-label="筛选">
        <div
          v-for="项 in 筛选项" :key="项.key"
          :class="{ 'is-late': 项.key === 'late' && 过期数 > 0, on: 过滤 === 项.key }"
          role="button" tabindex="0" :aria-pressed="过滤 === 项.key"
          @click="切换过滤(项.key)" @keydown.enter.prevent="切换过滤(项.key)" @keydown.space.prevent="切换过滤(项.key)"
        ><dt>{{ 项.标签 }}</dt><dd>{{ 项.数量 }}</dd></div>
      </dl>
      <div class="bf-led-tools">
        <span class="bf-aside">涉及 {{ 人数 }} 人 · 过期门限：仅约定日期已过（无具体日期/条件约定不自动过期） · 最近了结保留 6 条</span>
        <div class="bf-seg" role="group" aria-label="分组方式">
          <button
            v-for="方式 in 分组选项" :key="方式.key" class="bf-seg-btn"
            :class="{ active: 分组方式 === 方式.key }" :aria-pressed="分组方式 === 方式.key"
            @click="分组方式 = 方式.key"
          >{{ 方式.标签 }}</button>
        </div>
      </div>
      <section v-for="组 in 视图分组" :key="组.key" class="bf-led-group">
        <header class="bf-led-group-head"><h4>{{ 组.标题 }}<span>{{ 组.行.length }} 条</span></h4></header>
        <button
          v-for="行 in 组.行" :key="行.键" class="bf-led-row"
          :class="[行.类, 行.剩余 !== null && !行.逾期 ? 'is-soon' : '']"
          :title="`点击去 ${行.名} 的人物页`" @click="去人物页(行.名)"
        >
          <span class="bf-led-seal" :class="'bf-avatar-tone-' + 头像色号(行.名)" aria-hidden="true">{{ 行.名.trim().slice(0, 1) || '?' }}</span>
          <span class="bf-led-body">
            <span class="bf-led-claim">
              <span class="bf-led-tid">{{ 行.编号 }}</span>{{ 行.内容 }}
              <span v-if="行.已结" class="bf-stamp" :class="{ void: 行.已作废 }">{{ 行.已结 }}</span>
              <span v-if="行.标记" class="bf-chip bf-chip-changed bf-led-flag">{{ 行.标记 }}</span>
            </span>
            <span class="bf-led-meta">
              <b>{{ 行.名 }}</b>
              <span v-if="行.存于">· 存于 {{ 行.存于 }}</span>
              <span v-if="行.结果" class="bf-led-result">→ {{ 行.结果 }}{{ 行.幕后 ? '（幕后）' : '' }}</span>
              <span v-if="行.依据" class="bf-led-source" :title="行.依据">原话：{{ 行.依据 }}</span>
            </span>
          </span>
          <span v-if="行.紧迫" class="bf-led-due" :class="{ 'bf-led-late': 行.逾期 }">{{ 行.紧迫 }}</span>
        </button>
      </section>
      <div v-if="视图分组.length === 0" class="bf-empty">
        <p class="bf-empty-text">当前筛选下没有条目</p>
        <p class="bf-empty-hint">再次点击上方高亮筛选芯片可显示全部事务。</p>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { use一致性面板 } from './一致性面板';
import { useSettingsStore } from './settings';

const { 分组, 总条数, 人数, 进行中数, 过期数, 暗线行动簿, 去人物页, 头像色号 } = use一致性面板();
const settingsStore = useSettingsStore();
const immersiveMode = computed(() => !!settingsStore.settings.界面?.沉浸模式);
const 分组方式 = ref<'urgency' | 'who'>('urgency');
const 过滤 = ref<'all' | 'late' | 'ongoing' | 'done'>('all');
const 了结数 = computed(() => 分组.value.find(组 => 组.key === 'done')?.行.length ?? 0);
const 筛选项 = computed(() => [
  { key: 'all' as const, 标签: '全部', 数量: 总条数.value }, { key: 'late' as const, 标签: '已过期', 数量: 过期数.value },
  { key: 'ongoing' as const, 标签: '进行中', 数量: 进行中数.value }, { key: 'done' as const, 标签: '最近了结', 数量: 了结数.value },
]);
const 分组选项 = [{ key: 'urgency' as const, 标签: '按紧迫分组' }, { key: 'who' as const, 标签: '按人物分组' }];
const 切换过滤 = (key: 'all' | 'late' | 'ongoing' | 'done') => {
  过滤.value = key === 'all' || 过滤.value === key ? 'all' : key;
};
const 视图分组 = computed(() => {
  const 源 = 过滤.value === 'all' ? 分组.value : 分组.value.filter(组 => 组.key === 过滤.value);
  if (分组方式.value === 'urgency') return 源;
  const 表 = new Map<string, typeof 分组.value[number]['行']>();
  for (const 组 of 源) for (const 行 of 组.行) (表.get(行.名) ?? 表.set(行.名, []).get(行.名)!).push(行);
  return [...表.entries()].sort((甲, 乙) => 甲[0].localeCompare(乙[0], 'zh-Hans-CN')).map(([名, 行]) => ({ key: `who-${名}`, 标题: 名, 说明: '', 行 }));
});
</script>
