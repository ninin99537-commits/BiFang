<template>
  <section v-if="有恋爱" class="bf-block bf-block-love" aria-labelledby="bf-love-title">
    <header class="bf-section-head">
      <h3 id="bf-love-title">关系</h3>
      <span class="bf-block-aside">名分 <b>{{ card['名分'] || '未定' }}</b><template v-if="card['情感倾向']">&emsp;倾向 <b>{{ card['情感倾向'] }}</b></template></span>
    </header>
    <div class="bf-love-panel">
      <template v-for="轴 in 恋爱轴" :key="轴.键">
        <div class="bf-love-row">
          <span class="bf-love-axis">{{ 轴.名 }}</span>
          <div class="bf-scale" :class="轴.类" role="img" :aria-label="immersiveMode ? `${轴.名} ${card[轴.阶段键] || ''}` : `${轴.名} ${card[轴.阶段键] || ''} ${card[轴.值键] ?? ''}`">
            <span v-for="名 in 轴.档" :key="名" class="bf-scale-step" :class="档类(名, card[轴.阶段键], 轴.档)"><i></i><b>{{ 名 }}</b></span>
          </div>
          <span class="bf-love-num">{{ immersiveMode ? '•' : (card[轴.值键] ?? '—') }}</span>
        </div>
        <p v-if="!immersiveMode && 轴.键 === 'affection' && 今日额度 !== null" class="bf-love-quota">今天好感还能涨 <b>{{ 今日额度 }}</b> 点<template v-if="今日额度 === 0">（今天的额度用完了，明天再聊）</template></p>
      </template>
      <div v-if="card['恋爱态度']" class="bf-love-attitudes"><p class="bf-love-attitude">{{ card['恋爱态度'] }}</p></div>
      <p v-if="标签.length" class="bf-love-tags"><span v-for="标签名 in 标签" :key="标签名" class="bf-chip bf-chip-love">{{ 标签名 }}</span></p>
    </div>
  </section>
  <section v-if="显示身体块" class="bf-block bf-block-body" aria-labelledby="bf-body-title">
    <header class="bf-section-head">
      <h3 id="bf-body-title">身体</h3>
      <span v-if="遮罩孕期" class="bf-block-aside">沉浸遮罩中</span>
      <span v-else-if="孕期" class="bf-block-aside">本人知晓：<b>{{ card['怀孕知晓'] || '未知' }}</b></span>
      <span v-else-if="周期" class="bf-block-aside">周期 {{ 周期.长 }} 天</span>
      <span v-else-if="未至初潮" class="bf-block-aside">未至初潮</span>
      <span v-else-if="是哺乳期" class="bf-block-aside">哺乳期</span>
    </header>
    <template v-if="遮罩孕期">
      <div class="bf-secret-mask">
        <button type="button" class="bf-text-btn" @click="临时看孕期 = true">生理状态（角色本人尚未确认，沉浸模式已隐藏，点击临时查看）</button>
      </div>
    </template>
    <template v-else-if="孕期">
      <p class="bf-body-stage">孕期&emsp;孕 {{ 孕期.周 }} 周<template v-if="孕期.日"> + {{ 孕期.日 }} 天</template></p>
      <div class="bf-preg-bar" role="img" :aria-label="`孕程 ${孕程比例}%`"><i :style="{ width: `${孕程比例}%` }"></i></div>
      <p v-if="迹象 || 近期性行为" class="bf-body-note">{{ [迹象, 近期性行为 && `近期性行为：${近期性行为}`].filter(Boolean).join(' · ') }}</p>
      <button v-if="immersiveMode && !孕期已确认 && 临时看孕期" type="button" class="bf-text-btn bf-mask-rehide" @click="临时看孕期 = false">重新遮罩</button>
    </template>
    <template v-else-if="周期">
      <p class="bf-body-stage">{{ card['生理周期'] }}</p>
      <div class="bf-cycle" role="img" :aria-label="`${card['生理周期']} 第 ${周期.日} 天`">
        <i v-for="日 in 周期.长" :key="日" :class="[`bf-cycle-${阶段(日)}`, { 'is-today': 日 === 周期.日 }]" :title="`Day ${日}`"></i>
      </div>
      <p class="bf-cycle-legend"><span class="bf-lg-men">月经</span><span class="bf-lg-fol">卵泡</span><span class="bf-lg-ovu">排卵</span><span class="bf-lg-lut">黄体</span></p>
      <p class="bf-body-note">{{ [card['周期影响'], 迹象, card['当前防护'] && `防护：${card['当前防护']}`, 近期性行为 && `近期性行为：${近期性行为}`].filter(Boolean).join(' · ') }}</p>
    </template>
    <template v-else>
      <p v-if="生理文本" class="bf-body-stage">{{ 生理文本 }}</p>
      <p v-if="card['周期影响'] || card['当前防护'] || 近期性行为" class="bf-body-note">{{ [card['周期影响'], card['当前防护'] && `防护：${card['当前防护']}`, 近期性行为 && `近期性行为：${近期性行为}`].filter(Boolean).join(' · ') }}</p>
    </template>
    <p v-if="!遮罩孕期 && card['__受孕判定_防护缺失已警告']" class="bf-body-warn">上一次受孕事件的「防护」缺失或认不出，那一项<strong>跳过了判定</strong>。请让模型按枚举填防护（无/外射/避孕套/避孕药）—— 空 ≠ 无。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { 身体迹象 } from './身体迹象';
import { 好感阶段表, 情欲阶段表, 标签词表, 标签上限, 今日还能涨 } from './恋爱规则';
import { 是恋爱对象 } from './卡字段';
import { 拆列表条目 } from './卡合并';

const props = defineProps<{ card: Record<string, any>; 剧情时间?: string; immersiveMode?: boolean }>();
const 临时看孕期 = ref(false);
watch(() => [props.card, props.immersiveMode], () => { 临时看孕期.value = false; });
const 孕期已确认 = computed(() => {
  const v = String(props.card['怀孕知晓'] ?? '').trim();
  return v === '确认' || v === '已确认';
});
const 遮罩孕期 = computed(() => !!props.immersiveMode && !!孕期.value && !孕期已确认.value && !临时看孕期.value);
const 恋爱轴 = [
  { 键: 'affection', 名: '好感', 类: 'bf-scale-affection', 阶段键: '好感阶段', 值键: '好感值', 档: 好感阶段表.map(s => s.名) },
  { 键: 'desire', 名: '情欲', 类: 'bf-scale-desire', 阶段键: '情欲阶段', 值键: '情欲值', 档: 情欲阶段表.map(s => s.名) },
];
const 今日额度 = computed(() => 今日还能涨(props.card, props.剧情时间 ?? ''));
const 有恋爱 = computed(() => 是恋爱对象(props.card) || ['好感值', '情欲值', '恋爱标签', '名分', '恋爱态度'].some(f => String(props.card[f] ?? '').trim() !== ''));
const 标签 = computed(() => 拆列表条目(props.card['恋爱标签']).filter(x => 标签词表.includes(x)).slice(0, 标签上限));
const 生理文本 = computed(() => String(props.card['生理周期'] ?? '').trim());
const 是哺乳期 = computed(() => /哺乳期/.test(生理文本.value));
const 未至初潮 = computed(() => /未至初潮/.test(生理文本.value));
const 近期性行为 = computed(() => String(props.card['近期性行为'] ?? '').trim());
const 周期 = computed(() => { const m = 生理文本.value.match(/Day\s*(\d+)\s*\/\s*(\d+)/i); return m ? { 日: +m[1], 长: Math.max(1, +m[2]) } : null; });
const 孕期 = computed(() => { const m = 生理文本.value.match(/孕期\s*孕\s*(\d+)\s*周(?:\s*\+?\s*(\d+)\s*天)?/); return m ? { 周: +m[1], 日: +(m[2] ?? 0) } : null; });
const 显示身体块 = computed(() => Boolean(周期.value || 孕期.value || 生理文本.value || 近期性行为.value || props.card['当前防护'] || props.card['__受孕判定_防护缺失已警告']));
const 孕程比例 = computed(() => 孕期.value ? Math.min(100, Math.max(0, Math.round(((孕期.value.周 * 7 + 孕期.value.日) / ((Number(props.card['孕程周数']) || 40) * 7)) * 100))) : 0);
const 迹象 = computed(() => 身体迹象(props.card));
const 档类 = (名: string, 当前: unknown, 档: string[]) => { const i = 档.indexOf(名), now = 档.indexOf(String(当前 ?? '')); return { 'is-now': i === now, 'is-past': now >= 0 && i < now }; };
const 阶段 = (日: number) => { const 排卵日 = (周期.value?.长 ?? 28) - 14; return 日 <= 5 ? 'men' : 日 < 排卵日 - 1 ? 'fol' : 日 <= 排卵日 + 1 ? 'ovu' : 'lut'; };
</script>
