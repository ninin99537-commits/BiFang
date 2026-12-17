<template>
  <div ref="rootEl" class="bf-root" :data-theme="theme">
    <!-- 悬浮球：关闭态填满 44×44 iframe，打开面板后若与面板重叠则隐藏 -->
    <div
      ref="orbEl" class="bf-orb" :class="{ dragging: isDragging }" :data-state="球状态" :style="orbStyle"
      :title="球悬停文案" role="button" tabindex="0" :aria-label="球悬停文案"
      @pointerdown="onOrbPointerDown" @click="onOrbClick"
      @keydown.enter.prevent="onOrbClick" @keydown.space.prevent="onOrbClick"
    >
      <span class="bf-orb-glyph" aria-hidden="true"></span>
      <span v-if="球状态 === 'err' || 球状态 === 'warn' || 有交汇星点" class="bf-orb-beacon" :class="{ 'is-meet': 有交汇星点 }" aria-hidden="true"></span>
      <span v-if="updatingActive" class="bf-orb-spinner" aria-hidden="true"></span>
    </div>

    <!-- 主面板：入场由纯 CSS 关键帧完成（不用 Transition，避免 rAF 不触发导致透明卡死） -->
    <div v-if="panelOpen" ref="panelEl" class="bf-panel" :class="面板态类" role="dialog" aria-modal="true" aria-labelledby="bf-panel-title" tabindex="-1" @click.stop @keydown="困焦点">
      <header class="bf-topbar">
        <div class="bf-brand">
          <span class="bf-brand-mark" aria-hidden="true"></span>
          <div class="bf-brand-text"><h1 id="bf-panel-title" class="bf-title">彼方</h1><p class="bf-subtitle">幕后人物档案</p></div>
        </div>
        <div class="bf-crumb">
          <span v-if="data.剧情时间">剧情时间 <strong>{{ data.剧情时间 }}</strong></span>
          <span v-if="stats.最后更新">上次更新 <strong>{{ fmtTime(stats.最后更新) }}</strong></span>
        </div>
        <div class="bf-topbar-actions">
          <button class="bf-btn bf-btn-primary bf-update-btn" :class="更新按钮态类" :disabled="updating" :aria-busy="updating" @click="manualUpdate">
            <span v-if="updating" class="bf-spinner" aria-hidden="true"></span>
            <PhArrowsClockwise v-else :size="13" weight="bold" aria-hidden="true" />
            <span>{{ 更新按钮文案 }}</span>
          </button>
          <button v-if="updating" type="button" class="bf-btn bf-btn-danger bf-btn-sm" title="立即中断当前后台更新" @click="中断更新">中断</button>
          <button
            class="bf-icon-btn"
            :class="{ 'is-active': immersiveMode }"
            :title="immersiveMode ? '沉浸视角（已遮罩秘密与底牌，点按切回上帝视角）' : '上帝视角（点按切为沉浸防剧透模式）'"
            :aria-label="immersiveMode ? '切换回上帝视角' : '切换为沉浸视角'"
            :aria-pressed="immersiveMode"
            @click="toggleImmersive"
          >
            <PhEyeSlash v-if="immersiveMode" :size="16" weight="regular" aria-hidden="true" />
            <PhEye v-else :size="16" weight="regular" aria-hidden="true" />
          </button>
          <button class="bf-icon-btn" :title="theme === 'light' ? '切换到夜间模式' : '切换到日间模式'" :aria-label="theme === 'light' ? '切换到夜间模式' : '切换到日间模式'" @click="toggleTheme">
            <PhSun v-if="theme === 'light'" :size="16" weight="regular" aria-hidden="true" />
            <PhMoon v-else :size="16" weight="regular" aria-hidden="true" />
          </button>
          <button class="bf-icon-btn" title="收起彼方" aria-label="收起彼方" @click="closePanel"><PhX :size="16" weight="regular" aria-hidden="true" /></button>
        </div>
      </header>
      <nav class="bf-nav" aria-label="主要导航">
        <button v-for="item in tabs" :key="item.key" class="bf-nav-item" :class="{ active: tab === item.key }" :aria-current="tab === item.key ? 'page' : undefined" @click="tab = item.key">
          <span v-if="页签角标(item.key)" class="bf-nav-badge">{{ 页签角标(item.key) }}</span>
          <span v-else-if="页签圆点(item.key)" class="bf-nav-dot" :class="页签圆点色(item.key)" aria-hidden="true"></span>
          <span class="bf-nav-label">{{ item.label }}</span>
        </button>
      </nav>
      <main class="bf-main">
        <DashboardPage v-if="tab === 'dashboard'" key="dashboard" />
        <NpcPage v-else-if="tab === 'npc'" key="npc" />
        <ConsistencyPage v-else-if="tab === 'consistency'" key="consistency" />
        <LogsPage v-else-if="tab === 'logs'" key="logs" />
        <SettingsPage v-else key="settings" />
        <div v-if="面板提示条" class="bf-alert-bar" :class="'is-' + 面板提示条.type" role="alert">
          <span class="bf-alert-bar-text">{{ 面板提示条.message }}</span>
          <div class="bf-alert-bar-ops">
            <button type="button" class="bf-text-btn" @click="看日志并清提示">查看日志</button>
            <button type="button" class="bf-text-btn" @click="清除球警报">知道了</button>
          </div>
        </div>
      </main>
      <footer class="bf-rail-foot" role="status" aria-live="polite">
        <div class="bf-sync" :class="{ ok: ready }" :title="statusTitle">
          <span class="bf-dot" :class="运行指示灯类" aria-hidden="true"></span>
          <span
            class="bf-run-text" :class="运行文字类" :title="运行文字"
            :role="运行状态 === 'err' ? 'button' : undefined" :tabindex="运行状态 === 'err' ? 0 : undefined"
            @click="运行状态 === 'err' && (tab = 'logs')" @keydown.enter.prevent="运行状态 === 'err' && (tab = 'logs')" @keydown.space.prevent="运行状态 === 'err' && (tab = 'logs')"
          >{{ 运行文字 }}</span>
        </div>
        <span class="bf-rail-meta">{{ 当前页名 }}</span>
      </footer>
    </div>

    <!-- 添加人物弹窗 -->
    <div v-if="addDialogOpen" class="bf-modal-backdrop" aria-hidden="true" @click="addDialogOpen = false"></div>
    <form v-if="addDialogOpen" class="bf-modal" role="dialog" aria-modal="true" aria-labelledby="bf-add-title" @submit.prevent="confirmAddNpc" @keydown="困焦点" @click.stop>
      <header class="bf-modal-head">
        <h2 id="bf-add-title" class="bf-modal-title">添加人物</h2>
        <button type="button" class="bf-icon-btn" aria-label="关闭" @click="addDialogOpen = false"><PhX :size="16" weight="bold" aria-hidden="true" /></button>
      </header>
      <label class="bf-form-row"><span class="bf-form-label">姓名</span><input v-model="addDraft['名字']" class="bf-input" placeholder="人物姓名" required /></label>
      <label v-for="字段 in 建档字段" :key="字段.名" class="bf-form-row">
        <span class="bf-form-label" :title="字段.说明">{{ 字段.名 }}</span>
        <input v-if="字段.输入 === 'input'" v-model="addDraft[字段.名]" class="bf-input" :placeholder="字段.占位 || 字段.说明" />
        <textarea v-else v-model="addDraft[字段.名]" class="bf-textarea bf-textarea-sm" rows="2" :placeholder="字段.占位 || 字段.说明"></textarea>
      </label>
      <p class="bf-hint">初始状态可稍后在人物详情里补充；生理监测字段不在这里填。</p>
      <div class="bf-modal-actions">
        <button type="button" class="bf-btn" @click="addDialogOpen = false">取消</button>
        <button type="submit" class="bf-btn bf-btn-primary">添加人物</button>
      </div>
    </form>

    <!-- 标记恋爱对象：设定关系起点 -->
    <div v-if="开局弹窗开" class="bf-modal-backdrop" aria-hidden="true" @click="开局弹窗开 = false"></div>
    <form v-if="开局弹窗开" class="bf-modal" role="dialog" aria-modal="true" aria-labelledby="bf-romance-title" @submit.prevent="确认标记恋爱对象" @keydown="困焦点" @click.stop>
      <header class="bf-modal-head">
        <h2 id="bf-romance-title" class="bf-modal-title">设定和{{ selectedNpc }}的关系起点</h2>
        <button type="button" class="bf-icon-btn" aria-label="关闭" @click="开局弹窗开 = false"><PhX :size="16" weight="bold" aria-hidden="true" /></button>
      </header>
      <p class="bf-hint">如果两人的关系在故事开始前就存在，在这里定好起点；之后每轮按正文事件变化。</p>
      <label class="bf-modal-radio"><input v-model="开局草稿.方式" type="radio" value="AI" /><span>让 AI 读人设和已有档案判断（下一轮更新时给出）</span></label>
      <label class="bf-modal-radio"><input v-model="开局草稿.方式" type="radio" value="手动" /><span>我自己选</span></label>
      <template v-if="开局草稿.方式 === '手动'">
        <label v-for="项 in 开局手动项" :key="项.键" class="bf-form-row">
          <span class="bf-form-label">{{ 项.标签 }}</span>
          <select v-model="开局草稿[项.键]" class="bf-select"><option v-for="名 in 项.选项" :key="名" :value="名">{{ 名 }}</option></select>
        </label>
      </template>
      <label class="bf-form-row">
        <span class="bf-form-label">情感倾向</span>
        <select v-model="开局草稿.倾向" class="bf-select"><option value="">让 AI 按人设判断</option><option v-for="名 in 情感倾向选项" :key="名" :value="名">{{ 名 }}</option></select>
      </label>
      <div class="bf-modal-actions">
        <button type="button" class="bf-btn" @click="开局弹窗开 = false">取消</button>
        <button type="submit" class="bf-btn bf-btn-primary">标记为恋爱对象</button>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
import { 应显示更新弹条 } from '../共用/更新弹条判定';
import { 解析名单 } from '../共用/世界书排除';
import { 规范标签规则项 } from '../共用/楼层标签过滤';
import { storeToRefs } from 'pinia';
import type { Ref } from 'vue';
import { PhArrowsClockwise, PhEye, PhEyeSlash, PhMoon, PhSun, PhX } from '@phosphor-icons/vue';
import { chatCompletion, fetchModelList } from './api';
import { 测试决策接口 } from './决策模型';
import { useSettingsStore } from './settings';
import { useStateStore } from './数据仓';
import { useConsoleStore, useDebugStore, useMainPromptStore } from './日志仓';
import { useUpdatingStore } from './任务中断';
import { 加NPC, 移除NPC, 更新状态卡, 清空彼方数据, 清空生理数据, 建变更环境, 导出数据, 导入数据, 处理变更结果 } from './数据变更';
import { 建档字段, type NpcStateCard } from './卡字段';
import { 读取快照序列 } from './快照';
import { 计算本轮变更摘要, 提取主动交汇动态 } from './变更视图';
import { 一致性面板键, 建一致性面板, 事实档案 } from './一致性面板';
import { NPC面板键, 建NPC面板 } from './NPC面板';
import { 情感倾向表, 名分词表, 开局好感值表, 开局情欲值表, 决定标记动作, 默认开局草稿, 开局补丁 } from './恋爱规则';
import { updateNpcStates, 取消幕后更新 } from './update';
import { 报告世界书失败, 计算当前同场名单, syncNpcStatesWorldbook } from './worldbook-inject';
import { setToastAnchor, setToastColors, setToastSuppressed, 设提示条模式, 订阅提示条状态, toastError, toastSuccess, toastWarning } from './toast';
import { 取弹窗配色, 弹窗兜底配色, 弹窗变量, 悬浮球圆角, 悬浮球直径, 悬浮球高, 主题表, type 弹窗配色 } from './theme';
import type { Host } from './host';
import LogsPage from './页面-日志.vue';
import ConsistencyPage from './页面-一致性.vue';
import NpcPage from './页面-NPC.vue';
import DashboardPage from './页面-仪表盘.vue';
import SettingsPage from './页面-设置.vue';
import { 仪表盘面板键, 建仪表盘面板 } from './仪表盘面板';
import { 日志面板键, 建日志面板, type 代码标签名 } from './日志面板';
import { 设置面板键, 建设置面板 } from './设置面板';
import { use面板主题, 读球位置, 存球位置, 球位有效, 视口可用 } from './悬浮球偏好';
import { 构建标识 } from './构建';

const props = defineProps<{ host: Host }>();
const host = props.host;
const CLOSED_SIZE = 悬浮球直径, CLOSED_HEIGHT = 悬浮球高;
const { theme, toggleTheme } = use面板主题(host);
watch(theme, value => {
  if (updatingPopEl?.isConnected) { updatingPopEl.dataset.theme = value; applyPopTheme(updatingPopEl); }
  applyToastTheme();
  置遮罩(panelOpen.value);
});

const settingsStore = useSettingsStore();
const { settings } = storeToRefs(settingsStore);
settingsStore.load(host);
settingsStore.bindPersistence(host);
const 停止监听聊天切换 = host.events.onChatChanged(() => settingsStore.load(host));
onUnmounted(() => 停止监听聊天切换.stop());

const stateStore = useStateStore(), { data } = storeToRefs(stateStore);
stateStore.reload(host);
const debugStore = useDebugStore(), { log: debugLog, lastSkip } = storeToRefs(debugStore);
debugStore.恢复(host);
const immersiveMode = computed(() => !!settings.value.界面?.沉浸模式);
const toggleImmersive = () => {
  (settings.value.界面 ??= { 沉浸模式: false }).沉浸模式 = !immersiveMode.value;
};
const 快照序列 = ref<Array<{ 楼层: number; NPC: Record<string, Record<string, any>> }>>([]);
function 刷新快照序列() {
  快照序列.value = 读取快照序列(host, 10);
}
watch(data, 刷新快照序列, { immediate: true });
const 上一快照NPC = computed<Record<string, Record<string, any>> | null>(() => {
  const seq = 快照序列.value;
  if (seq.length < 2) return null;
  const idx = seq.findIndex(s => s.楼层 === data.value.锚点楼层);
  if (idx === 0) return null;
  if (idx > 0) return seq[idx - 1].NPC;
  return seq[seq.length - 2].NPC;
});
const 主动交汇动态 = computed(() => 提取主动交汇动态(data.value));
const updatingStore = useUpdatingStore(), { active: updatingActive, message: updatingMessage } = storeToRefs(updatingStore);
const mainPromptStore = useMainPromptStore(), { prompt: mainPrompt, time: mainPromptTime, count: mainPromptCount, stats: mainPromptStats } = storeToRefs(mainPromptStore);
const consoleStore = useConsoleStore(), { lines: consoleLines } = storeToRefs(consoleStore);

const rootEl = ref<HTMLElement | null>(null), panelEl = ref<HTMLElement | null>(null), orbEl = ref<HTMLElement | null>(null);
const frameWin = computed<Window | null>(() => rootEl.value?.ownerDocument?.defaultView ?? null);
const frame = computed<HTMLIFrameElement | null>(() => frameWin.value?.frameElement as HTMLIFrameElement | null);
const parentWin = computed<Window | null>(() => frameWin.value?.parent ?? null);

/** 球 iframe 的真实视口矩形（应对收纳类插件直接改 iframe style） */
const 球矩形 = ref<{ x: number; y: number; w: number; h: number; cx: number; cy: number } | null>(null);
let 量球定时器: number | null = null, 量球观察器: MutationObserver | null = null;
let 挂了resize的窗口: Window | null = null, 挂了监听的子窗口: Window | null = null, 挂了监听的父窗口: Window | null = null;
function 量球(): boolean {
  const r = frame.value?.isConnected ? frame.value.getBoundingClientRect() : null;
  if (!r || (!r.width && !r.height)) { 球矩形.value = null; return false; }
  const 旧 = 球矩形.value;
  if (旧 && Math.abs(旧.x - r.left) < 0.5 && Math.abs(旧.y - r.top) < 0.5 && Math.abs(旧.w - r.width) < 0.5 && Math.abs(旧.h - r.height) < 0.5) return false;
  球矩形.value = { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  return true;
}
function 球锚点(): { x: number; y: number; r: number } {
  if (!panelOpen.value) {
    const 实 = 球矩形.value;
    if (实) return { x: 实.cx, y: 实.cy, r: Math.max(实.w, 实.h) / 2 };
  }
  return { x: currentX(), y: currentY(), r: CLOSED_SIZE / 2 };
}
const 贴球锚点 = ref<{ x: number; y: number; r: number }>({ x: -100, y: -100, r: CLOSED_SIZE / 2 });
function 同步贴球锚点(强制 = false): void {
  量球();
  const 锚 = 球锚点(), 旧 = 贴球锚点.value;
  if (!强制 && Math.abs(旧.x - 锚.x) < 0.5 && Math.abs(旧.y - 锚.y) < 0.5 && Math.abs(旧.r - 锚.r) < 0.5) return;
  贴球锚点.value = 锚;
  setToastAnchor(锚.x, 锚.y);
  positionUpdatingPop();
}

const panelOpen = ref(false);
watch(panelOpen, 开 => setToastSuppressed(开));
watch(panelOpen, 开 => {
  if (!开) { addDialogOpen.value = false; 开局弹窗开.value = false; }
});
const tab = ref<'dashboard' | 'npc' | 'consistency' | 'logs' | 'settings'>('dashboard');
const showKey = ref(false), fetchingModels = ref(false), testing = ref(false);
const showSubKey = ref(false), fetchingSubModels = ref(false), testingSub = ref(false), selectedSubPreset = ref('');
const showDecisionKey = ref(false), testingDecision = ref(false);
const updating = computed(() => updatingActive.value), isDragging = ref(false);

// API 配置预设
const presetName = ref(''), selectedPreset = ref('');
function 取预设名(raw: string, 空提示: string): string | null {
  const name = String(raw).trim();
  if (!name || !settings.value.接口预设?.[name]) { toastWarning(空提示); return null; }
  return name;
}
function saveApiPreset() {
  const name = String(presetName.value).trim();
  if (!name) return toastWarning('请填写预设名');
  (settings.value.接口预设 ??= {})[name] = klona(settings.value.接口);
  presetName.value = '';
  selectedPreset.value = name;
  toastSuccess(`已保存接口配置预设「${name}」`);
}
function loadApiPreset() {
  const name = 取预设名(selectedPreset.value, '请选择要加载的预设');
  if (name) { settings.value.接口 = klona(settings.value.接口预设![name]); toastSuccess(`已加载接口配置预设「${name}」`); }
}
function applySubApiPreset() {
  const name = 取预设名(selectedSubPreset.value, '请选择要填充到副接口的预设');
  if (!name) return;
  settings.value.副接口 = { ...klona(settings.value.接口预设![name]), 超时秒数: settings.value.副接口?.超时秒数 ?? 40 };
  toastSuccess(`已将预设「${name}」填充到生理副接口`);
}
function deleteApiPreset() {
  const name = 取预设名(selectedPreset.value, '请选择要删除的预设');
  if (!name) return;
  delete settings.value.接口预设![name];
  selectedPreset.value = '';
  toastSuccess(`已删除接口配置预设「${name}」`);
}

const tabs = [
  { key: 'dashboard', label: '此刻的彼方' }, { key: 'npc', label: '人物' },
  { key: 'consistency', label: '事实档案' }, { key: 'logs', label: '日志' }, { key: 'settings', label: '设置' },
] as const;
const 当前页名 = computed(() => tabs.find(item => item.key === tab.value)?.label ?? '此刻的彼方');

// 更新状态机
const 运行状态 = ref<'idle' | 'running' | 'ok' | 'err'>('idle'), 已用秒 = ref(0);
const 上次摘要 = ref({ 楼层: '', 人数: 0, 用时: 0 });
let 运行起点 = 0, 秒表定时器: number | null = null, 回落定时器: number | null = null, 本轮中断 = false;
const 停秒表 = () => { if (秒表定时器 !== null) window.clearInterval(秒表定时器); 秒表定时器 = null; };
const 停回落 = () => { if (回落定时器 !== null) window.clearTimeout(回落定时器); 回落定时器 = null; };
watch(updatingActive, active => {
  停回落();
  if (active) {
    运行状态.value = 'running';
    运行起点 = Date.now();
    已用秒.value = 0;
    本轮中断 = false;
    停秒表();
    秒表定时器 = window.setInterval(() => { 已用秒.value = Math.round((Date.now() - 运行起点) / 100) / 10; }, 200);
    return;
  }
  停秒表();
  if (运行状态.value !== 'running') return;
  const 日志 = debugLog.value;
  本轮中断 = (日志?.备注 ?? []).some(行 => /中断/.test(行));
  if (本轮中断) { 运行状态.value = 'idle'; return; }
  if (日志?.error) { 运行状态.value = 'err'; return; }
  上次摘要.value = {
    楼层: 日志?.replyIds?.length ? `第 ${日志.replyIds[日志.replyIds.length - 1]} 楼` : '',
    人数: 日志?.updatedNpcs?.length ?? 0,
    用时: Math.round((Date.now() - 运行起点) / 100) / 10,
  };
  运行状态.value = 'ok';
  回落定时器 = window.setTimeout(() => { 运行状态.value = 'idle'; 回落定时器 = null; }, 4500);
}, { immediate: true });

const 最近提示 = ref<{ type: 'error' | 'warning' | 'success'; message: string; title?: string; time: number } | null>(null);
let 提示回落定时器: number | null = null;
const 停提示回落 = () => { if (提示回落定时器 !== null) window.clearTimeout(提示回落定时器); 提示回落定时器 = null; };
function 清除球警报() {
  停提示回落();
  最近提示.value = null;
  if (运行状态.value === 'err') 运行状态.value = 'idle';
}
const 日志代码标签 = ref<代码标签名>('request');
const 看日志并清提示 = () => {
  if (debugLog.value?.error) 日志代码标签.value = 'error';
  tab.value = 'logs';
  清除球警报();
};
const 取消订阅提示 = 订阅提示条状态(事件 => {
  if (!事件) return 清除球警报();
  if (事件.type === 'info' || (事件.type === 'warning' && 最近提示.value?.type === 'error')) return;
  停提示回落();
  最近提示.value = { type: 事件.type, message: 事件.message, title: 事件.title, time: 事件.时间 };
  if (事件.type === 'success') {
    提示回落定时器 = window.setTimeout(() => { 提示回落定时器 = null; if (最近提示.value?.type === 'success') 最近提示.value = null; }, 3500);
  }
});
watch(() => settings.value.更新.提示条模式, 模式 => 设提示条模式(模式), { immediate: true });
watch(tab, 新页 => { if (新页 === 'logs') 清除球警报(); });
onUnmounted(() => { 停秒表(); 停回落(); 停提示回落(); 取消订阅提示(); });

const 球状态 = computed<'err' | 'running' | 'warn' | 'ok' | 'off' | 'idle'>(() => {
  if (运行状态.value === 'err' || 最近提示.value?.type === 'error') return 'err';
  if (updatingActive.value || 运行状态.value === 'running') return 'running';
  if (最近提示.value?.type === 'warning') return 'warn';
  if (运行状态.value === 'ok' || 最近提示.value?.type === 'success') return 'ok';
  return settings.value.启用幕后 ? 'idle' : 'off';
});
const 面板提示条 = computed<{ type: 'error' | 'warning'; message: string } | null>(() => {
  if (最近提示.value?.type === 'error') return { type: 'error', message: 最近提示.value.message };
  if (运行状态.value === 'err') return { type: 'error', message: (debugLog.value?.error ?? '').split('\n')[0].slice(0, 80) || '更新失败，请查看日志' };
  return 最近提示.value?.type === 'warning' ? { type: 'warning', message: 最近提示.value.message } : null;
});
const 有交汇星点 = computed(() => 主动交汇动态.value.length > 0 && (球状态.value === 'idle' || 球状态.value === 'ok'));
const 球悬停文案 = computed(() => {
  if (panelOpen.value) return '收起彼方';
  const 态 = 球状态.value;
  if (态 === 'err') return `彼方 · 报错：${面板提示条.value?.message || '更新失败'}（点开查看）`;
  if (态 === 'running') return `彼方 · ${updatingMessage.value || '更新中…'}`;
  if (态 === 'warn') return `彼方 · 提醒：${最近提示.value?.message || '请关注面板提示'}`;
  const 交汇尾 = 有交汇星点.value ? `（${主动交汇动态.value.length} 人有交汇动向）` : '';
  return (态 === 'ok' ? '彼方 · 更新完成' : 态 === 'off' ? '彼方 · 已停用（点开设置可重新启用）' : '打开彼方') + 交汇尾;
});
const 面板态类 = computed(() => (运行状态.value === 'idle' ? '' : `is-${运行状态.value}`));
const 更新按钮文案 = computed(() => (updating.value ? '更新中' : ({ idle: '更新', running: '更新中', ok: '已更新', err: '重试' })[运行状态.value]));
const 更新按钮态类 = computed(() => (updating.value ? '' : ({ idle: '', running: '', ok: 'is-ok', err: 'is-err' })[运行状态.value]));
const 运行文字类 = computed(() => ({ idle: '', running: 'is-running', ok: 'is-ok', err: 'is-err clickable' })[运行状态.value]);
const 运行指示灯类 = computed(() => ({ idle: '', running: 'is-running warn', ok: 'good', err: 'bad' })[运行状态.value]);
const 运行文字 = computed(() => {
  if (运行状态.value === 'running') return `正在更新 · ${updatingMessage.value || '读取楼层'} · 已用 ${已用秒.value.toFixed(1)}s`;
  if (运行状态.value === 'ok') {
    const { 楼层, 人数, 用时 } = 上次摘要.value;
    return ['更新成功', 楼层, 人数 > 0 ? `${人数} 人已更新` : '无人物变化', `用时 ${用时.toFixed(1)}s`].filter(Boolean).join(' · ');
  }
  if (运行状态.value === 'err') return `更新失败 · ${(debugLog.value?.error ?? '').split('\n')[0].slice(0, 40) || '见日志'} · 点这里看日志`;
  return ready.value ? `接口已就绪 · ${settings.value.接口.模型}` : '未配置模型 · 点设置填写';
});
const 本轮有变化人数 = computed(() => {
  if (上一快照NPC.value !== null) {
    const 人物 = 计算本轮变更摘要(data.value, 上一快照NPC.value, debugLog.value?.备注 ?? []).人物;
    return (immersiveMode.value ? 人物.filter(人 => 人.变更项.some(项 => !项.隐私)) : 人物).length;
  }
  const 时刻 = Number(stats.value.最后更新 ?? 0);
  return 时刻 ? Object.values(data.value.NPC ?? {}).filter(卡 => Number((卡 as any)?.['最后更新'] ?? 0) === 时刻).length : 0;
});
const 过期事务数 = computed(() => 事实档案(data.value).过期数);
const 页签角标 = (key: string) => (key === 'consistency' && 过期事务数.value > 0 ? String(过期事务数.value) : '');
const 页签圆点 = (key: string) => ((key === 'dashboard' || key === 'npc') ? 本轮有变化人数.value > 0 : key === 'logs' && 运行状态.value === 'err');
const 页签圆点色 = (key: string) => (key === 'logs' ? '' : 'warm');

const newNpcName = ref(''), addDialogOpen = ref(false), addDraft = ref<Record<string, any>>({});
const autoTrackEnabled = computed(() => settings.value.更新.自动建档 !== false);
function openAddDialog() {
  addDraft.value = { 名字: newNpcName.value.trim(), ...Object.fromEntries(建档字段.map(f => [f.名, ''])) };
  addDialogOpen.value = true;
}
function confirmAddNpc() {
  const name = String(addDraft.value['名字'] || '').trim();
  if (!name) return toastWarning('请填写NPC名字');
  if ((data.value.名单 ?? []).includes(name) || data.value.NPC?.[name]) {
    return toastWarning(`「${name}」已在追踪名单中`);
  }
  if (处理变更结果(加NPC(data.value, name, addDraft.value, 建变更环境(host)), { 成功: toastSuccess, 警告: toastWarning }) !== '成功') return;
  selectedNpc.value = name;
  newNpcName.value = '';
  addDialogOpen.value = false;
}
function removeNpc(name: string) {
  if (处理变更结果(移除NPC(data.value, name, 建变更环境(host)), { 成功: toastSuccess, 警告: toastWarning }) === '成功' && selectedNpc.value === name)
    selectedNpc.value = null;
}

const stats = computed(() => data.value.统计 ?? { 更新次数: 0, 最后更新: 0 });
const 模型候选开 = ref(false), 副模型候选开 = ref(false);
function 选模型(名: string) { settings.value.接口.模型 = 名; 模型候选开.value = false; }
function 选副模型(名: string) { settings.value.副接口.模型 = 名; 副模型候选开.value = false; }
const ready = computed(() => Boolean(settings.value.接口.地址 && settings.value.接口.模型));
const statusTitle = computed(() => (ready.value ? `接口: ${settings.value.接口.地址} · 模型: ${settings.value.接口.模型}` : '请在「设置」中配置接口地址与模型'));

const selectedNpc = ref<string | null>(null);
const selectedNpcCard = computed<NpcStateCard | null>(() => (selectedNpc.value ? data.value.NPC?.[selectedNpc.value] ?? null : null));
watch(() => Object.keys(data.value.NPC ?? {}).join('\0'), () => {
  if (!selectedNpc.value || !data.value.NPC?.[selectedNpc.value]) selectedNpc.value = Object.keys(data.value.NPC ?? {})[0] ?? null;
}, { immediate: true });
const openNpc = (name: string) => { selectedNpc.value = name; tab.value = 'npc'; };

watch([() => settings.value.更新.世界书写入, () => settings.value.更新.生理监测, () => settings.value.启用幕后], ([目标, , 启用]) => {
  const 写入 = 启用 && 目标 !== '关闭' && Object.keys(data.value.NPC ?? {}).length > 0;
  syncNpcStatesWorldbook(host, data.value, 写入 ? 目标 : '关闭', {
    生理监测: settings.value.更新.生理监测,
    同场名单: 计算当前同场名单(host, data.value, settings.value.标签),
  }).catch(error => 报告世界书失败(host, error));
});

const 开局弹窗开 = ref(false), 开局草稿 = ref(默认开局草稿());
const 开局手动项 = [
  { 键: '好感' as const, 标签: '好感', 选项: Object.keys(开局好感值表) },
  { 键: '情欲' as const, 标签: '情欲', 选项: Object.keys(开局情欲值表) },
  { 键: '名分' as const, 标签: '名分', 选项: 名分词表 },
];
const 情感倾向选项 = Object.keys(情感倾向表);
function 切换恋爱对象() {
  if (!selectedNpc.value || !selectedNpcCard.value) return;
  const 决策 = 决定标记动作(selectedNpcCard.value);
  if (决策.动作 === '弹窗问起点') { 开局草稿.value = 默认开局草稿(); 开局弹窗开.value = true; return; }
  处理变更结果(更新状态卡(data.value, selectedNpc.value, 决策.补丁, 建变更环境(host)), { 成功: toastSuccess, 警告: toastWarning });
}
function 确认标记恋爱对象() {
  if (!selectedNpc.value) return;
  const 名字 = selectedNpc.value, { 补丁, 文案 } = 开局补丁(开局草稿.value);
  if (处理变更结果(更新状态卡(data.value, 名字, 补丁, 建变更环境(host)), { 成功: () => toastSuccess(文案.replace('{名字}', 名字)), 警告: toastWarning }) === '成功')
    开局弹窗开.value = false;
}
function 头像色号(name?: string | null): number {
  let hash = 0;
  for (const char of String(name ?? '')) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return (hash % 8) + 1;
}

const 同名单 = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const 规范标签名单 = (列表: readonly string[]) => 列表.map(规范标签规则项).filter(Boolean);
function use名单草稿(get: () => string[] | undefined, set: (v: string[]) => void, 规范 = (xs: readonly string[]) => [...xs]) {
  const draft = ref((get() || []).join('\n'));
  watch(draft, value => set(规范(解析名单(String(value ?? '')))));
  watch(get, list => {
    const 规范列表 = Array.isArray(list) ? 规范(list) : [];
    if (!同名单(规范(解析名单(draft.value)), 规范列表)) draft.value = 规范列表.join('\n');
  }, { deep: true });
  return draft;
}
const tagDraft = use名单草稿(() => settings.value.标签.列表, v => (settings.value.标签.列表 = v), 规范标签名单);
const worldbookExcludeDraft = use名单草稿(() => settings.value.更新.注入世界书排除, v => (settings.value.更新.注入世界书排除 = v));
const worldbookAlwaysDraft = use名单草稿(() => settings.value.更新.常驻世界书条目, v => (settings.value.更新.常驻世界书条目 = v));

const viewportW = (): number => parentWin.value?.innerWidth ?? window.innerWidth;
const viewportH = (): number => parentWin.value?.innerHeight ?? window.innerHeight;
const 视口尺寸 = ref({ w: viewportW(), h: viewportH() });
const 记视口尺寸 = () => { 视口尺寸.value = { w: viewportW(), h: viewportH() }; };
const EDGE_GAP = 0, halfOrb = () => CLOSED_SIZE / 2, halfOrbHeight = () => CLOSED_HEIGHT / 2;
const minAnchorX = (): number => halfOrb() - EDGE_GAP;
const maxAnchorX = (): number => viewportW() - halfOrb() + EDGE_GAP;
const minAnchorY = (): number => halfOrbHeight() - EDGE_GAP;
const maxAnchorY = (): number => viewportH() - halfOrbHeight() + EDGE_GAP;
const anchorX = ref<number | null>(null), anchorY = ref<number | null>(null);
const currentX = () => anchorX.value ?? viewportW() - 40, currentY = () => anchorY.value ?? viewportH() - 110;
const 书签栏宽 = 46;

function 面板矩形(): { x: number; y: number; w: number; h: number } {
  const vw = viewportW(), vh = viewportH();
  if (vw <= 800) return { x: 0, y: 0, w: vw, h: vh };
  const w = Math.min(1120, vw * 0.95), h = Math.min(760, vh - 56);
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}
const 打开态真实球 = ref<{ left: number; top: number; w: number; h: number; scale: number } | null>(null);
const 打开态球位 = computed<{ left: number; top: number; scale: number } | null>(() => {
  if (!panelOpen.value) return null;
  const { w: vw, h: vh } = 视口尺寸.value, p = 面板矩形(), 实 = 打开态真实球.value;
  const scale = 实 ? 实.scale : 1, visW = 实 ? 实.w : CLOSED_SIZE, visH = 实 ? 实.h : CLOSED_HEIGHT;
  const visL = 实 ? 实.left : clamp(currentX() - halfOrb(), 0, Math.max(0, vw - CLOSED_SIZE));
  const visT = 实 ? 实.top : clamp(currentY() - halfOrbHeight(), 0, Math.max(0, vh - CLOSED_HEIGHT));
  if (visL + visW + 4 > p.x && visL - 4 < p.x + p.w && visT + visH + 4 > p.y && visT - 4 < p.y + p.h) return null;
  return { left: visL + (visW - CLOSED_SIZE) / 2, top: visT + (visH - CLOSED_HEIGHT) / 2, scale };
});
const orbStyle = computed<Record<string, string>>(() => {
  if (!panelOpen.value) return { left: '0px', top: '0px', display: '', scale: '' };
  const pos = 打开态球位.value;
  return pos
    ? { left: `${Math.round(pos.left)}px`, top: `${Math.round(pos.top)}px`, display: '', scale: pos.scale < 0.99 ? pos.scale.toFixed(4) : '' }
    : { left: '0px', top: '0px', display: 'none', scale: '' };
});
function 强制重绘(target: HTMLIFrameElement): void {
  target.style.transform = 'translateZ(0)';
  requestAnimationFrame(() => { if (target.style.transform === 'translateZ(0)') target.style.transform = ''; });
}
const 球圆角样式 = () => `${悬浮球圆角.上}px ${悬浮球圆角.上}px ${悬浮球圆角.下}px ${悬浮球圆角.下}px`;
function applyFrame() {
  const target = frame.value;
  if (!target) return;
  if (panelOpen.value) {
    if (!打开态真实球.value) {
      const r = target.getBoundingClientRect();
      if (r.width > 4 && r.width <= CLOSED_SIZE + 8 && r.height > 4 && r.height <= CLOSED_HEIGHT + 8)
        打开态真实球.value = { left: r.left, top: r.top, w: r.width, h: r.height, scale: Math.min(1, r.width / CLOSED_SIZE, r.height / CLOSED_HEIGHT) };
    }
    Object.assign(target.style, { width: `${viewportW()}px`, height: `${viewportH()}px`, left: '0px', top: '0px', borderRadius: '0px' });
    target.style.clipPath = 'none';
    强制重绘(target);
  } else {
    打开态真实球.value = null;
    Object.assign(target.style, {
      width: `${CLOSED_SIZE}px`, height: `${CLOSED_HEIGHT}px`,
      left: `${clamp(currentX() - halfOrb(), -EDGE_GAP, viewportW() - CLOSED_SIZE + EDGE_GAP)}px`,
      top: `${clamp(currentY() - halfOrbHeight(), -EDGE_GAP, viewportH() - CLOSED_HEIGHT + EDGE_GAP)}px`,
      borderRadius: 球圆角样式(),
    });
    target.style.clipPath = 'none';
  }
}

onMounted(() => {
  // 读球位必须在 onMounted 内执行，避免挂载前视口为 0 导致误判
  const 存过的球位 = 读球位置(host, { w: viewportW(), h: viewportH() }, CLOSED_SIZE);
  anchorX.value = typeof 存过的球位?.x === 'number' && 存过的球位.x >= minAnchorX() && 存过的球位.x <= maxAnchorX() ? 存过的球位.x : viewportW() - 40;
  anchorY.value = typeof 存过的球位?.y === 'number' && 存过的球位.y >= minAnchorY() && 存过的球位.y <= maxAnchorY() ? 存过的球位.y : viewportH() - 110;
  记视口尺寸();
  applyFrame();
  同步贴球锚点(true);
  if (!量球观察器 && typeof MutationObserver !== 'undefined') {
    量球观察器 = new MutationObserver(() => 同步贴球锚点());
    if (frame.value) 量球观察器.observe(frame.value, { attributes: true, attributeFilter: ['style', 'class'] });
  }
  if (量球定时器 === null) 量球定时器 = window.setInterval(() => 同步贴球锚点(), 2000);
  applyToastTheme();
  挂了resize的窗口 = parentWin.value;
  挂了监听的子窗口 = frameWin.value;
  挂了监听的父窗口 = parentWin.value;
  挂了resize的窗口?.addEventListener('resize', onViewportResize);
  挂了监听的子窗口?.addEventListener('keydown', onEscape);
  挂了监听的父窗口?.addEventListener('keydown', onEscape);
  const win = frameWin.value as any;
  if (win) win.__bfOpenPanel = 打开面板入口;
  if (win && settings.value.调试?.暴露状态 === true) win.__bfStateStore = stateStore;
  watch(() => settings.value.调试?.暴露状态, 开 => {
    const w = frameWin.value as any;
    if (w) { if (开) w.__bfStateStore = stateStore; else delete w.__bfStateStore; }
  });
});

onUnmounted(() => {
  if (量球定时器 !== null) window.clearInterval(量球定时器);
  量球定时器 = null;
  量球观察器?.disconnect();
  量球观察器 = null;
  if (isDragging.value) 解绑拖拽监听();
  if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
  if (orbSaveTimer !== null) window.clearTimeout(orbSaveTimer);
  关闭看门狗();
  移除遮罩();
  updatingPopEl?.remove();
  updatingPopEl = null;
  挂了resize的窗口?.removeEventListener('resize', onViewportResize);
  挂了resize的窗口 = null;
  挂了监听的子窗口?.removeEventListener('keydown', onEscape);
  挂了监听的父窗口?.removeEventListener('keydown', onEscape);
  const win = 挂了监听的子窗口 as any;
  挂了监听的子窗口 = null;
  挂了监听的父窗口 = null;
  if (win) { delete win.__bfOpenPanel; delete win.__bfStateStore; }
});

function onViewportResize() {
  const oldX = anchorX.value, oldY = anchorY.value;
  if (anchorX.value !== null) anchorX.value = clamp(anchorX.value, minAnchorX(), maxAnchorX());
  if (anchorY.value !== null) anchorY.value = clamp(anchorY.value, minAnchorY(), maxAnchorY());
  const anchorChanged = anchorX.value !== oldX || anchorY.value !== oldY;
  记视口尺寸();
  applyFrame();
  if (panelOpen.value) 置遮罩(true);
  positionUpdatingPop();
  if (anchorChanged) persistOrbPos();
}
watch([panelOpen, anchorX, anchorY], () => { applyFrame(); 同步贴球锚点(true); });
watch([anchorX, anchorY], () => {
  window.setTimeout(() => 同步贴球锚点(true), 0);
  window.setTimeout(() => 同步贴球锚点(true), 120);
});
let orbSaveTimer: number | null = null;
function persistOrbPos() {
  if (orbSaveTimer !== null) window.clearTimeout(orbSaveTimer);
  orbSaveTimer = window.setTimeout(() => {
    orbSaveTimer = null;
    if (anchorX.value === null || anchorY.value === null) return;
    const vw = viewportW(), vh = viewportH();
    if (!视口可用(vw, vh)) return;
    if (!球位有效(anchorX.value, anchorY.value, vw, vh, CLOSED_SIZE)) return;
    存球位置(host, { x: anchorX.value, y: anchorY.value });
  }, 200);
}

const UPDATING_POP_ID = '彼方_更新弹窗';
let updatingPopEl: HTMLElement | null = null;
const UPDATING_POP_CSS = `position:fixed;top:0;left:0;z-index:2147483003;display:none;align-items:center;gap:9px;padding:7px 8px 7px 12px;border-radius:4px 10px 10px 4px;background:var(${弹窗变量.bg},${弹窗兜底配色.bg});border:0;color:var(${弹窗变量.text},${弹窗兜底配色.text});font:12px/1.6 "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.5),0 0 0 1px var(${弹窗变量.border},${弹窗兜底配色.border});user-select:none;white-space:nowrap;transform-origin:left center;animation:bfPopIn .18s ease-out;`;
const UPDATING_POP_HTML = `
    <span class="bf-pop-spin" style="width:9px;height:12px;border-radius:5px 5px 1px 1px;background:radial-gradient(70% 60% at 50% 70%,#ffd89a,#e9a85a 60%,#8a5a2a);box-shadow:0 0 8px rgba(240,180,100,.6);animation:bf-pop-spin 1.6s ease-in-out infinite;flex:none;"></span>
    <span class="bf-pop-msg"></span>
    <button type="button" class="bf-pop-cancel" style="margin-left:2px;padding:3px 8px;border-radius:4px;border:1px solid var(${弹窗变量.border},${弹窗兜底配色.border});background:transparent;color:var(${弹窗变量.text},${弹窗兜底配色.text});font:inherit;cursor:pointer;">中断</button>`;

function applyPopTheme(el: HTMLElement) {
  const vars = 取弹窗配色(theme.value);
  for (const [key, prop] of Object.entries(弹窗变量) as [keyof 弹窗配色, string][]) el.style.setProperty(prop, vars[key]);
}
function applyToastTheme() {
  setToastColors(取弹窗配色(theme.value));
  if (updatingPopEl?.isConnected) applyPopTheme(updatingPopEl);
}
function positionUpdatingPop() {
  const el = updatingPopEl;
  if (!el?.isConnected) return;
  const w = el.offsetWidth || 220;
  const h = el.offsetHeight || 40;
  const { x: 心x, y: 心y, r: 半径 } = 贴球锚点.value;
  let left = 心x - 半径 - w - 10;
  if (left < 8) left = 心x + 半径 + 10;
  el.style.left = `${Math.round(clamp(left, 8, Math.max(8, viewportW() - w - 8)))}px`;
  el.style.top = `${Math.round(clamp(心y - h / 2, 8, Math.max(8, viewportH() - h - 8)))}px`;
}
function ensureUpdatingPop(doc: Document): HTMLElement {
  let el = doc.getElementById(UPDATING_POP_ID);
  const 需填充 = !el || !el.querySelector('.bf-pop-msg');
  if (!el) {
    el = doc.createElement('div');
    el.id = UPDATING_POP_ID;
    if (!doc.querySelector('style[data-bf-pop]')) {
      const style = doc.createElement('style');
      style.setAttribute('data-bf-pop', '1');
      style.textContent = `@keyframes bf-pop-spin{0%,100%{opacity:.35}50%{opacity:1}}@keyframes bfPopIn{from{opacity:0;transform:translateX(10px)}to{opacity:1;transform:none}}.bf-pop-msg{max-width:min(420px,60vw);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}@media (prefers-reduced-motion: reduce){#${UPDATING_POP_ID}{animation-duration:.01ms !important;}}`;
      doc.head.appendChild(style);
    }
    doc.body.appendChild(el);
  }
  if (需填充) {
    el.style.cssText = UPDATING_POP_CSS;
    el.innerHTML = UPDATING_POP_HTML;
    el.querySelector('.bf-pop-cancel')?.addEventListener('click', () => 取消幕后更新());
    applyPopTheme(el);
  }
  return el;
}

watch([updatingActive, updatingMessage, panelOpen, () => settings.value.更新.提示条模式], ([active, message, open, 提示模式]) => {
  const parentDoc = parentWin.value?.document;
  if (!parentDoc) return;
  if (应显示更新弹条(!!active, !!open, 提示模式)) {
    const 已在显 = Boolean(updatingPopEl?.isConnected && updatingPopEl.style.display === 'flex');
    updatingPopEl = ensureUpdatingPop(parentDoc);
    const msgEl = updatingPopEl.querySelector('.bf-pop-msg');
    if (msgEl) msgEl.textContent = message || '彼方更新中…';
    if (!已在显) {
      updatingPopEl.style.display = 'flex';
      updatingPopEl.style.animation = 'none';
      void updatingPopEl.offsetWidth;
      updatingPopEl.style.animation = '';
    }
    positionUpdatingPop();
  } else if (updatingPopEl) {
    updatingPopEl.remove();
    updatingPopEl = null;
  }
});

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
let startX = 0, startY = 0, startAnchorX = 0, startAnchorY = 0, moved = false;
function parentClient(e: PointerEvent): { x: number; y: number } {
  const rect = frame.value?.getBoundingClientRect();
  return e.view === frameWin.value && rect ? { x: rect.left + e.clientX, y: rect.top + e.clientY } : { x: e.clientX, y: e.clientY };
}
function onOrbPointerDown(e: PointerEvent) {
  if (panelOpen.value || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault();
  isDragging.value = true;
  moved = false;
  const start = parentClient(e);
  startX = start.x; startY = start.y; startAnchorX = currentX(); startAnchorY = currentY();
  try { (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId); } catch { /* 忽略指针捕获失败 */ }
  frameWin.value?.addEventListener('pointermove', onMove);
  frameWin.value?.addEventListener('pointerup', onUp);
  frameWin.value?.addEventListener('pointercancel', onUp);
  parentWin.value?.addEventListener('pointermove', onMove);
  parentWin.value?.addEventListener('pointerup', onUp);
  parentWin.value?.addEventListener('pointercancel', onUp);
}
function onMove(e: PointerEvent) {
  const point = parentClient(e);
  if (Math.abs(point.x - startX) + Math.abs(point.y - startY) > 4) moved = true;
  anchorX.value = clamp(startAnchorX + (point.x - startX), minAnchorX(), maxAnchorX());
  anchorY.value = clamp(startAnchorY + (point.y - startY), minAnchorY(), maxAnchorY());
}
function 解绑拖拽监听() {
  isDragging.value = false;
  frameWin.value?.removeEventListener('pointermove', onMove);
  frameWin.value?.removeEventListener('pointerup', onUp);
  frameWin.value?.removeEventListener('pointercancel', onUp);
  parentWin.value?.removeEventListener('pointermove', onMove);
  parentWin.value?.removeEventListener('pointerup', onUp);
  parentWin.value?.removeEventListener('pointercancel', onUp);
}
function onUp() {
  解绑拖拽监听();
  if (moved) persistOrbPos();
  window.setTimeout(() => { moved = false; }, 200);
}
const onOrbClick = () => { if (moved) { moved = false; return; } if (panelOpen.value) closePanel(); else 展开面板('悬浮球'); };
const closePanel = () => {
  addDialogOpen.value = false;
  开局弹窗开.value = false;
  panelOpen.value = false;
  void nextTick(() => orbEl.value?.focus());
};

// 焦点管理与 Esc 关闭
const 焦点容器 = computed<HTMLElement | null>(() => (panelOpen.value ? rootEl.value?.querySelector<HTMLElement>('.bf-modal') ?? panelEl.value : null));
const 可聚焦项 = (容器: HTMLElement): HTMLElement[] =>
  [...容器.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(el => el.offsetParent !== null || el === 容器.ownerDocument.activeElement);
function 困焦点(事件: KeyboardEvent) {
  if (事件.key !== 'Tab') return;
  const 容器 = 焦点容器.value;
  const 项 = 容器 ? 可聚焦项(容器) : [];
  if (!容器 || !项.length) return;
  const 首 = 项[0], 末 = 项[项.length - 1], 当前 = 容器.ownerDocument.activeElement as HTMLElement | null;
  if (!当前 || !容器.contains(当前)) { 事件.preventDefault(); 首.focus(); return; }
  if (!项.includes(当前)) { 事件.preventDefault(); (事件.shiftKey ? 末 : 首).focus(); return; }
  if (事件.shiftKey && 当前 === 首) { 事件.preventDefault(); 末.focus(); }
  else if (!事件.shiftKey && 当前 === 末) { 事件.preventDefault(); 首.focus(); }
}
const 弹窗来源 = ref<HTMLElement | null>(null);
watch([addDialogOpen, 开局弹窗开], ([开1, 开2], [旧1, 旧2]) => {
  if ((开1 && !旧1) || (开2 && !旧2)) {
    弹窗来源.value = (rootEl.value?.ownerDocument.activeElement as HTMLElement | null) ?? null;
    void nextTick(() => {
      const 弹窗 = rootEl.value?.querySelector<HTMLElement>('.bf-modal');
      if (弹窗) (弹窗.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])') ?? 弹窗).focus();
    });
  } else if ((!开1 && 旧1) || (!开2 && 旧2)) {
    const 来源 = 弹窗来源.value;
    弹窗来源.value = null;
    if (来源?.isConnected) void nextTick(() => 来源.focus());
  }
});
function onEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  if (模型候选开.value) { 模型候选开.value = false; return; }
  if (副模型候选开.value) { 副模型候选开.value = false; return; }
  if (addDialogOpen.value) addDialogOpen.value = false;
  else if (开局弹窗开.value) 开局弹窗开.value = false;
  else if (panelOpen.value) closePanel();
}

// 遮罩（四块边带 + 四个圆角补丁）与看门狗
const DIM_ID = 'bf-panel-dim', 状态ID = 'bf-panel-status';
const DIM_Z = 2147483001;
let 遮罩容器: HTMLElement | null = null, 遮罩块: HTMLElement[] = [], 圆角块: HTMLElement[] = [], 状态元素: HTMLElement | null = null;
const 遮罩色 = (): string => 主题表[theme.value]?.scrim ?? 主题表.dark.scrim;
function 面板圆角(): number {
  if (viewportW() <= 800) return 0;
  const 值 = parseFloat(主题表[theme.value].radiusXl);
  return Number.isFinite(值) ? 值 : 0;
}
function 置遮罩(显示: boolean): void {
  const doc = parentWin.value?.document;
  if (!doc) return;
  if (!显示) { [...遮罩块, ...圆角块].forEach(el => (el.style.display = 'none')); 置状态(''); return; }
  if (!遮罩容器?.isConnected) {
    遮罩容器?.remove();
    遮罩容器 = doc.getElementById(DIM_ID) as HTMLElement | null;
    if (!遮罩容器) { 遮罩容器 = doc.createElement('div'); 遮罩容器.id = DIM_ID; doc.body.appendChild(遮罩容器); }
    遮罩容器.style.cssText = `position:fixed;left:0;top:0;width:100%;height:100%;z-index:${DIM_Z};pointer-events:none;`;
    遮罩容器.textContent = '';
    const 造块 = () => {
      const el = doc.createElement('div');
      el.addEventListener('click', (e: MouseEvent) => { e.stopPropagation(); closePanel(); });
      遮罩容器!.appendChild(el);
      return el;
    };
    遮罩块 = [0, 1, 2, 3].map(造块);
    圆角块 = [0, 1, 2, 3].map(造块);
  }
  const p = 面板矩形();
  const vw = viewportW(), vh = viewportH(), 色 = 遮罩色();
  const 底 = `position:fixed;pointer-events:auto;background:${色};`;
  const 几何 = [
    { left: 0, top: 0, width: vw, height: Math.max(0, p.y) }, // 上
    { left: 0, top: p.y + p.h, width: vw, height: Math.max(0, vh - (p.y + p.h)) }, // 下
    { left: 0, top: p.y, width: Math.max(0, p.x), height: p.h }, // 左
    { left: p.x + p.w, top: p.y, width: Math.max(0, vw - (p.x + p.w)), height: p.h }, // 右
  ];
  遮罩块.forEach((el, i) => { const g = 几何[i]; el.style.cssText = `${底}left:${g.left}px;top:${g.top}px;width:${g.width}px;height:${g.height}px;`; });
  const r = 面板圆角();
  if (r <= 0) { 圆角块.forEach(el => (el.style.display = 'none')); return; }
  const 纸面右 = p.x + p.w - 书签栏宽;
  const 角 = [
    { left: p.x, top: p.y, 圆心: '100% 100%' },
    { left: 纸面右 - r, top: p.y, 圆心: '0% 100%' },
    { left: p.x, top: p.y + p.h - r, 圆心: '100% 0%' },
    { left: 纸面右 - r, top: p.y + p.h - r, 圆心: '0% 0%' },
  ];
  圆角块.forEach((el, i) => {
    const c = 角[i];
    el.style.cssText = `position:fixed;pointer-events:none;left:${c.left}px;top:${c.top}px;width:${r}px;height:${r}px;background:radial-gradient(circle ${r}px at ${c.圆心}, rgba(0,0,0,0) 0, rgba(0,0,0,0) ${r - 1}px, ${色} ${r}px);`;
  });
}
function 置状态(text: string): void {
  const doc = parentWin.value?.document;
  if (!doc) return;
  if (!text) { if (状态元素) 状态元素.style.display = 'none'; return; }
  if (!状态元素?.isConnected) {
    状态元素 = (doc.getElementById(状态ID) as HTMLElement | null) ?? Object.assign(doc.createElement('div'), { id: 状态ID });
    if (!状态元素.isConnected) doc.body.appendChild(状态元素);
  }
  const token = 主题表[theme.value] ?? 主题表.dark;
  状态元素.style.cssText =
    `position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:${DIM_Z + 1};max-width:min(560px,86vw);padding:12px 16px;border-radius:${token.radiusLg};pointer-events:none;` +
    `background:${token.dangerSoft};border:1px solid ${token.danger};color:${token.danger};font:13px/1.7 "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",system-ui,sans-serif;text-align:center;white-space:pre-wrap;`;
  状态元素.textContent = text;
  状态元素.style.display = 'block';
}
function 移除遮罩(): void {
  遮罩容器?.remove(); 遮罩容器 = null; 遮罩块 = []; 圆角块 = [];
  状态元素?.remove(); 状态元素 = null;
}
const 面板尺寸 = (): { w: number; h: number } | null => (panelEl.value ? { w: panelEl.value.offsetWidth, h: panelEl.value.offsetHeight } : null);
function 诊断串(): string {
  const r = 面板尺寸();
  return [
    `构建 ${构建标识}`, `样式 ${document.head.querySelectorAll('style').length} 个`,
    `面板元素 ${panelEl.value ? '有' : '没有'}`, `面板尺寸 ${r ? `${r.w}×${r.h}` : '—'}`,
    `iframe ${frame.value?.style.width || '?'}×${frame.value?.style.height || '?'}`, `视口 ${viewportW()}×${viewportH()}`,
  ].join(' / ');
}
let 看门狗: number | null = null;
function 关闭看门狗(): void { if (看门狗 !== null) { window.clearTimeout(看门狗); 看门狗 = null; } }
function 开始看门狗(): void {
  关闭看门狗();
  看门狗 = window.setTimeout(() => {
    看门狗 = null;
    if (!panelOpen.value) return;
    const r = 面板尺寸();
    if (r && r.w > 0 && r.h > 0) return;
    const 诊断 = 诊断串();
    panelOpen.value = false;
    applyFrame();
    console.warn('[彼方] 面板没能显示出来, 已自动收起。诊断:', 诊断);
    toastError('彼方面板没能显示出来，已自动收起（诊断见日志页/控制台）');
    void nextTick(() => { 置状态(`彼方的面板没能显示出来（已自动收起）。\n${诊断}\n这段文字可以直接截图发给作者。`); window.setTimeout(() => 置状态(''), 8000); });
  }, 1800);
}
function 打开面板入口() {
  展开面板('脚本按钮');
}
function 展开面板(来源: string): void {
  const t0 = performance.now();
  panelOpen.value = true;
  记视口尺寸();
  console.info(`[彼方] 点开面板(${来源}, 构建 ${构建标识})`);
  applyFrame();
  void nextTick(() => {
    const r = 面板尺寸(), ms = Math.round(performance.now() - t0);
    if (r && r.w > 0 && r.h > 0) { console.info(`[彼方] 面板已展开(${来源}, ${ms}ms, ${r.w}×${r.h})`); 置状态(''); panelEl.value?.focus(); }
    else { console.warn(`[彼方] 面板已打开但没上屏(${来源}, ${ms}ms)。诊断:`, 诊断串()); 置状态(`彼方已经打开，但面板没显示出来…\n${诊断串()}`); }
  });
}
onErrorCaptured((error, _instance, info) => {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`[彼方] 界面渲染出错(${info}), 面板已收起:`, error);
  tab.value = 'dashboard';
  panelOpen.value = false;
  applyFrame();
  toastError('彼方界面渲染出错，面板已收起（详见控制台）');
  void nextTick(() => 置状态(`彼方的界面渲染出错，面板已收起。\n${info}\n${text}\n这段文字可以直接截图发给作者。`));
  return false;
});
watch(panelOpen, open => { 置遮罩(open); if (open) 开始看门狗(); else 关闭看门狗(); });

const fmtTime = (timestamp?: number): string => (timestamp ? new Date(timestamp).toLocaleString() : '');

async function copyText(text: string, 静默成功 = false): Promise<boolean> {
  const clipboard = parentWin.value?.navigator.clipboard ?? navigator.clipboard;
  if (clipboard?.writeText) {
    try { await clipboard.writeText(text); if (!静默成功) toastSuccess('已复制到剪贴板'); return true; } catch { /* 剪贴板 API 不可用时回退 execCommand */ }
  }
  try {
    const doc = rootEl.value?.ownerDocument ?? document;
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;';
    doc.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = doc.execCommand('copy');
    ta.remove();
    if (ok) { if (!静默成功) toastSuccess('已复制到剪贴板'); return true; }
  } catch { /* 回退复制失败由下方提示 */ }
  toastError('复制失败，请手动选中复制');
  return false;
}

function buildErrorReport(): string {
  const log = debugLog.value;
  if (!log) return '';
  return [
    '【彼方 · 报错报告】',
    `时间: ${fmtTime(log.time)}`,
    `模型: ${log.model || '—'}`,
    `使用的楼层: #${log.replyIds.length > 0 ? log.replyIds.join('、#') : '—'}`,
    `本轮更新NPC: ${log.updatedNpcs.join('、') || '—'}`,
    log.error ? `错误: ${log.error}` : '',
    '', '--- 发送给 AI 的内容 ---', log.request,
    '', '--- AI 输出内容 ---', log.response || '(无输出)',
  ].filter(line => line !== '').join('\n');
}

async function copyErrorReport() {
  const 报告 = buildErrorReport();
  if (!报告.trim()) return toastWarning('还没有可复制的日志(先跑一次更新)');
  await copyText(报告);
}

// 主/副接口拉取模型与测连共用逻辑
const 拉取失败说明 = '拉不到列表不代表接口不能用——可直接手填模型名, 再用「测试连接」实测';
async function 拉取模型列表(
  接口配置: { 地址?: string; 模型?: string; 模型列表?: string[] } | undefined,
  loading: Ref<boolean>,
  选项: { 传接口?: boolean; 地址提示: string; 空提示: string; 成功文案: (n: number) => string; 失败日志: string; 失败标题: string; 失败说明?: string; 补默认: (list: string[]) => void },
) {
  if (!接口配置?.地址) return toastWarning(选项.地址提示);
  loading.value = true;
  try {
    const list = await fetchModelList(host, 选项.传接口 ? { 接口: 接口配置 as any } : undefined);
    接口配置.模型列表 = list;
    选项.补默认(list);
    if (list.length === 0) return toastWarning(选项.空提示);
    toastSuccess(选项.成功文案(list.length));
  } catch (error) {
    console.error(选项.失败日志, error);
    toastError(`${error instanceof Error ? error.message : String(error)}\n${选项.失败说明 ?? 拉取失败说明}`, 选项.失败标题);
  } finally { loading.value = false; }
}
async function 测试接口连接(
  接口配置: { 地址?: string; 模型?: string; 超时秒数?: number } | undefined,
  loading: Ref<boolean>,
  选项: { 传接口?: boolean; 缺少提示: string; 成功前缀: string; 失败日志: string; 失败标题: string },
) {
  if (!接口配置?.地址 || !接口配置?.模型) return toastWarning(选项.缺少提示);
  loading.value = true;
  try {
    const extra = 选项.传接口
      ? { 接口: 接口配置 as any, 标签: '测试副接口', max_tokens: 16, timeoutMs: Math.max(10, Math.min(180, Number(接口配置.超时秒数 ?? 40) || 40)) * 1000 }
      : { 标签: '测试主接口', max_tokens: 16 };
    const reply = await chatCompletion(host, [{ role: 'user', content: '请只回复两个字: 正常' }], extra);
    toastSuccess(`${选项.成功前缀}连接正常, 模型回复: ${reply.trim().slice(0, 50)}`);
  } catch (error) {
    console.error(选项.失败日志, error);
    toastError(error instanceof Error ? error.message : String(error), 选项.失败标题);
  } finally { loading.value = false; }
}
async function loadModels() {
  await 拉取模型列表(settings.value.接口, fetchingModels, {
    地址提示: '请先填写接口地址',
    空提示: '这个接口没返回模型列表, 请直接手填模型名, 再用「测试连接」实测',
    成功文案: n => `获取到 ${n} 个模型`, 失败日志: '[彼方] 获取模型列表失败:', 失败标题: '彼方·获取模型失败',
    补默认: list => { if (!settings.value.接口.模型) settings.value.接口.模型 = list[0] ?? ''; },
  });
}
const testConnection = () => 测试接口连接(settings.value.接口, testing, {
  缺少提示: '请先填写接口地址并选择模型', 成功前缀: '', 失败日志: '[彼方] 测试连接失败:', 失败标题: '彼方·测试失败',
});
const loadSubModels = () => 拉取模型列表(settings.value.副接口, fetchingSubModels, {
  传接口: true, 地址提示: '请先填写副接口地址',
  空提示: '副接口没返回模型列表, 请直接手填模型名, 再用「测试连接」实测',
  成功文案: n => `副接口获取到 ${n} 个模型`, 失败日志: '[彼方] 获取副接口模型列表失败:', 失败标题: '彼方·副接口获取模型失败',
  补默认: list => { if (!settings.value.副接口.模型) settings.value.副接口.模型 = list[0] ?? ''; },
});
const testSubConnection = () => 测试接口连接(settings.value.副接口, testingSub, {
  传接口: true, 缺少提示: '请先填写副接口地址并选择模型', 成功前缀: '副接口', 失败日志: '[彼方] 测试副接口连接失败:', 失败标题: '彼方·副接口测试失败',
});
async function testDecisionConnection() {
  if (!String(settings.value.决策?.地址 ?? '').trim() || !String(settings.value.决策?.模型 ?? '').trim()) {
    return toastWarning('请先填写决策接口地址与模型名');
  }
  testingDecision.value = true;
  try {
    const res = await 测试决策接口(settings.value);
    if (res.总数 === 0) {
      toastWarning(res.明细[0]?.错误 || '未配置有效决策密钥');
      return;
    }
    if (res.可用数 === res.总数) {
      toastSuccess(`决策模型连接正常：${res.可用数}/${res.总数} 可用，平均耗时 ${res.平均耗时ms}ms`);
    } else if (res.可用数 > 0) {
      const 失败摘要 = res.明细.filter(m => !m.ok).map(m => `${m.掩码}:${m.错误 || '失败'}`).join('；');
      toastWarning(`决策模型部分可用：${res.可用数}/${res.总数} 可用（${失败摘要}）`);
    } else {
      const 失败摘要 = res.明细.map(m => `${m.掩码}:${m.错误 || '失败'}`).join('；');
      toastError(`决策模型连接失败：${失败摘要}`, '彼方·决策测试失败');
    }
  } catch (error) {
    console.error('[彼方·决策模型] 测试连接失败:', error);
    toastError(error instanceof Error ? error.message : String(error), '彼方·决策测试失败');
  } finally {
    testingDecision.value = false;
  }
}

async function manualUpdate() {
  if (!settings.value.启用幕后) return toastWarning('幕后系统已关闭(设置→启用幕后), 如需更新请先开启');
  await updateNpcStates(host, true);
}
const 中断更新 = () => { 取消幕后更新(); };
const reload = () => stateStore.reload(host);

const clearing = ref(false);
let clearConfirmTimer: ReturnType<typeof setTimeout> | null = null;
function clearAll() {
  if (!clearing.value) {
    clearing.value = true;
    if (clearConfirmTimer) clearTimeout(clearConfirmTimer);
    clearConfirmTimer = setTimeout(() => { clearing.value = false; }, 3000);
    return;
  }
  clearing.value = false;
  if (clearConfirmTimer) { clearTimeout(clearConfirmTimer); clearConfirmTimer = null; }
  const 结果 = 清空彼方数据(data.value, 建变更环境(host));
  处理变更结果(结果, { 成功: toastSuccess, 警告: toastWarning });
}

const 导入文本 = ref('');
async function 导出备份() {
  const ok = await copyText(导出数据(data.value), true);
  if (ok) toastSuccess('已复制当前数据(粘贴到任何地方存起来)');
}
function 导入备份() {
  const 结果 = 导入数据(导入文本.value, data.value, 建变更环境(host));
  if (处理变更结果(结果, { 成功: toastSuccess, 警告: toastWarning }) !== '成功') return;
  导入文本.value = '';
}

provide(NPC面板键, 建NPC面板({
  数据: data, 选中的人: selectedNpc, 选中卡: selectedNpcCard, 更新中: updating,
  自动建档: autoTrackEnabled, 头像色号, 建变更: () => 建变更环境(host), 切换恋爱对象,
  immersiveMode, 快照序列,
}));
provide(一致性面板键, 建一致性面板({ 数据: data, 去人物页: openNpc, 头像色号 }));
provide(仪表盘面板键, 建仪表盘面板({
  数据: data, 更新中: updating, 自动建档: autoTrackEnabled,
  自动休眠楼层: computed(() => settings.value.更新.自动休眠楼层 ?? 60),
  自动休眠天数: computed(() => settings.value.更新.自动休眠天数 ?? 0),
  头像色号, newNpcName, openAddDialog, removeNpc, openNpc, reload, clearAll, clearing,
  建变更: () => 建变更环境(host),
  immersiveMode, 上一快照NPC, 日志备注: computed(() => debugLog.value?.备注 ?? []),
  主动交汇动态, lastSkip, clearSkip: debugStore.clearSkip,
  apiReady: ready, worldbookTarget: computed(() => settings.value.更新.世界书写入),
  goSettings: () => { tab.value = 'settings'; }, manualUpdate,
}));
provide(日志面板键, 建日志面板({
  debugLog, debugStore, mainPrompt, mainPromptTime, mainPromptCount, mainPromptStats,
  consoleLines, consoleStore, fmtTime, copyText, copyErrorReport,
  代码标签: 日志代码标签, 清空落盘日志: () => debugStore.clear(host),
}));
provide(设置面板键, 建设置面板({
  清空生理数据: () => 处理变更结果(清空生理数据(data.value, 建变更环境(host)), { 成功: toastSuccess, 警告: toastWarning }),
  settings, showKey, 模型候选开, 选模型, fetchingModels, testing, loadModels, testConnection,
  showSubKey, 副模型候选开, 选副模型, fetchingSubModels, testingSub, loadSubModels, testSubConnection,
  selectedSubPreset, applySubApiPreset, showDecisionKey, testingDecision, testDecisionConnection,
  presetName, selectedPreset, saveApiPreset, loadApiPreset, deleteApiPreset,
  tagDraft, worldbookAlwaysDraft, worldbookExcludeDraft, 导出数据: 导出备份, 导入数据: 导入备份, 导入文本,
}));
</script>

<style src="./面板样式.css"></style>

