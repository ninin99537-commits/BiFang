import { computed, inject, reactive, ref, watch } from 'vue';
import type { ComputedRef, InjectionKey, Ref } from 'vue';
import { 字段分组表, 字段说明表, 可锁字段, 已锁字段, CARD_FIELDS, 合并方式表, 上限条数表, 是恋爱对象 as 是恋爱对象判定, 是休眠 as 是休眠判定, 是已故, 死亡原因键, 死亡时间键 } from './卡字段';
import { 拆列表条目 } from './卡合并';
import { 知情展示 } from './知情';
import { 更新状态卡, 改事务状态, 新增事务, 处理变更结果, 切换字段锁, 切换休眠, 标记已故, 取消已故, 清除主动交汇, 设置面板顺序 } from './数据变更';
import type { 变更环境 } from './数据变更';
import type { 彼方数据 } from './快照';
import { toastSuccess, toastWarning } from './toast';
import { 显示台账, 台账字段, 台账状态表, 状态类 } from './事务台账';
import type { 幕后事务, 事务状态 } from './事务台账';
import { 名分词表, 情感倾向表, 好感阶段表, 情欲阶段表, 标签词表, 标签上限 } from './恋爱规则';
import { GESTATION_WEEKS_RANGE, LACTATION_MONTHS_RANGE, PREGNANCY_KNOWN_VALUES, CYCLE_STAGE_VALUES, CYCLE_STAGE_PREFIX_RE } from './生理规则';
import { 排列卡片, 重排子集, 基准顺序 } from './面板顺序';
import { 构建人物时间轴 } from './变更视图';
import type { 人物时间轴项 } from './变更视图';
import type { NpcStateCard } from './卡字段';

const 分组展示 = [
  { key: '生活', 标题: '生活动态' },
  { key: '内心', 标题: '内心世界' },
  { key: '生理', 标题: '生理状态' },
  { key: '恋爱', 标题: '恋爱' },
];

export type 字段控件 =
  | { type: 'select'; 选项: readonly string[]; 空值文案: string; 提示: string }
  | { type: 'number'; min: number; max: number; step: number; 提示: string }
  | { type: 'tags'; 词表: readonly string[]; 上限: number; 提示: string }
  | { type: 'date'; 提示: string }
  | { type: 'input'; placeholder: string; 提示: string }
  | { type: 'cycle'; 提示: string }
  | { type: 'textarea'; placeholder: string; 提示: string };

const selectCtrl = (选项: readonly string[], 空值文案: string, 提示: string): 字段控件 => ({ type: 'select', 选项, 空值文案, 提示 });
const numCtrl = (min: number, max: number, step: number, 提示: string): 字段控件 => ({ type: 'number', min, max, step, 提示 });
const inputCtrl = (placeholder: string, 提示: string): 字段控件 => ({ type: 'input', placeholder, 提示 });
const 日期提示 = '格式 YYYY-MM-DD HH:mm —— 保留时刻，改成纯日期会让生理推进算错天数';
const 恋爱值提示 = '0–100，可留一位小数；留空 = 未结算（不是 0）';

function 建字段控件表(): Record<string, 字段控件> {
  return {
    曾用名: inputCtrl('多个旧名/代号用顿号分隔，留空清除', '用于世界书绿灯触发、同场识别与改名合并'),
    暗线账本: { type: 'textarea', placeholder: '简单秘密直接写；多步暗线按「计划：…；阶段：筹备/推进/收尾；下一步：…（触发：…；期限：YYYY-MM-DD）；已做：…；筹码：…；同伙：…；暴露风险：低/中/高」', 提示: '仅幕后可见，不注入主 AI；清空即结束或作废' },
    恋爱对象: selectCtrl(['是'], '（空 / 未标记）', '空 = 未标记; 「是」= 参与恋爱折算'),
    恋爱开局: selectCtrl(['是'], '（空 / 允许重报开局）', '「待AI判断」只是界面临时态，不落盘'),
    生理已检: selectCtrl(['是', '不适用'], '（未判定 / 自动检测）', '标记「不适用」可跳过男性或无周期角色的生理监测与空检；留空恢复自动检测'),
    怀孕知晓: selectCtrl(PREGNANCY_KNOWN_VALUES, '（未记录）', '未知 / 疑似 / 已确认 —— 防全知：本人的认知可以落后于事实'),
    情感倾向: selectCtrl(Object.keys(情感倾向表), '（未设置）', '闭合词表，系数见 恋爱规则.ts'),
    名分: { type: 'select', 选项: 名分词表, 空值文案: '（空 = 未说定；「无」是另一个值）', 提示: '「无」是合法取值(算有恋爱历史)；清空 = 未说定，不会自动补「无」' },
    好感阶段: selectCtrl(好感阶段表.map(s => s.名), '（未结算）', '由好感值推导（±2 滞回），一般不用手改'),
    情欲阶段: selectCtrl(情欲阶段表.map(s => s.名), '（未结算）', '由情欲值推导（±2 滞回），一般不用手改'),
    好感值: numCtrl(0, 100, 0.1, 恋爱值提示),
    情欲值: numCtrl(0, 100, 0.1, 恋爱值提示),
    孕程周数: numCtrl(GESTATION_WEEKS_RANGE[0], GESTATION_WEEKS_RANGE[1], 1, `${GESTATION_WEEKS_RANGE[0]}–${GESTATION_WEEKS_RANGE[1]} 的整数（超出视为未填写）`),
    哺乳期月数: numCtrl(LACTATION_MONTHS_RANGE[0], LACTATION_MONTHS_RANGE[1], 1, `${LACTATION_MONTHS_RANGE[0]}–${LACTATION_MONTHS_RANGE[1]} 的整数（超出视为未填写）`),
    恋爱标签: { type: 'tags', 词表: 标签词表, 上限: 标签上限, 提示: `闭合词表，最多 ${标签上限} 个；非词表内容保存时会被丢弃` },
    言行习惯: inputCtrl('如：语缓字省、爱敲案沿，遇事不先表态', '10~20 字定调，建档写定后保持稳定，帮群像保住说话与举止区分度'),
    出生日期: inputCtrl('YYYY-MM-DD（或 MM-DD）', '世界书自带直接沿用；代码按当前剧情时间自动算周岁与生日提醒'),
    生理周期日期: { type: 'date', 提示: 日期提示 },
    受孕日期: { type: 'date', 提示: 日期提示 },
    生理周期: { type: 'cycle', 提示: '阶段 + 明细拼成「阶段 Day N/NN」；/NN 是彼方锁定值，只读（排卵日 = 周期长度 − 14）' },
  };
}

export type NPC面板 = {
  data: Ref<彼方数据>;
  npcEntries: ComputedRef<Array<[string, NpcStateCard]>>;
  拖动排序: (从: number, 到: number) => void;
  可拖动: ComputedRef<boolean>;
  selectedNpc: Ref<string | null>;
  selectedNpcCard: ComputedRef<NpcStateCard | null>;
  autoTrackEnabled: ComputedRef<boolean>;
  updating: ComputedRef<boolean>;
  头像色号: (名?: string | null) => number;
  cleanText: (text: string) => string;
  editingNpc: Ref<boolean>;
  editDraft: Ref<Record<string, any>>;
  startEditNpc: () => void;
  saveEditNpc: () => void;
  cancelEditNpc: () => void;
  detailFields: ComputedRef<Array<{ key: string; 标题: string; 字段: string[] }>>;
  字段说明表: typeof 字段说明表;
  台账条目: ComputedRef<幕后事务[]>;
  结果草稿: Ref<Record<string, string>>;
  台账状态表: typeof 台账状态表;
  状态类: typeof 状态类;
  改事务: (事务: 幕后事务, 新状态: 事务状态) => void;
  新增事务草稿: Ref<string>;
  新增一条事务: () => void;
  是恋爱对象: ComputedRef<boolean>;
  有恋爱数据: ComputedRef<boolean>;
  切换恋爱对象: () => void;
  列表字段: readonly string[];
  列表项: (字段: string) => string[];
  知情展示: typeof 知情展示;
  锚点已锁: ComputedRef<boolean>;
  切换锚点锁: () => void;
  字段已锁: (字段: string) => boolean;
  切换锁: (字段: string) => void;
  可锁字段: readonly string[];
  清除交汇: () => void;
  已休眠: ComputedRef<boolean>;
  切换休眠状态: () => void;
  isDeceased: typeof 是已故;
  deceasedDraft: { open: boolean; reason: string; time: string };
  openDeceasedEditor: () => void;
  closeDeceasedEditor: () => void;
  submitDeceased: () => void;
  reviveCurrentNpc: () => void;
  字段控件表: Record<string, 字段控件>;
  切换标签: (词: string) => void;
  草稿标签: ComputedRef<string[]>;
  近期事件项: Ref<string[]>;
  设近期事件项: (序号: number, 值: string) => void;
  近期事件上限: number;
  生理阶段: ComputedRef<string>;
  生理明细: ComputedRef<string>;
  周期长度: ComputedRef<string>;
  设生理阶段: (阶段: string) => void;
  设生理明细: (明细: string) => void;
  生理阶段选项: readonly string[];
  immersiveMode: ComputedRef<boolean>;
  时间轴条目: ComputedRef<人物时间轴项[]>;
};

const 提示器 = { 成功: toastSuccess, 警告: toastWarning };
const 恋爱数据键 = ['好感值', '情欲值', '名分', '恋爱标签', '恋爱态度'] as const;

export function 建NPC面板(源: {
  数据: Ref<彼方数据>;
  选中的人: Ref<string | null>;
  选中卡: ComputedRef<NpcStateCard | null>;
  更新中: ComputedRef<boolean>;
  自动建档: ComputedRef<boolean>;
  头像色号: (名?: string | null) => number;
  建变更: () => 变更环境;
  切换恋爱对象: () => void;
  immersiveMode?: ComputedRef<boolean>;
  快照序列?: Ref<Array<{ 楼层: number; NPC: Record<string, Record<string, any>> }>>;
}): NPC面板 {
  const { 数据, 选中的人, 选中卡 } = 源;
  const npcEntries = computed(() => 排列卡片(数据.value) as Array<[string, NpcStateCard]>);
  const 可拖动 = computed(() => npcEntries.value.length >= 2);
  const editingNpc = ref(false);
  const editDraft = ref<Record<string, any>>({});
  const 结果草稿 = ref<Record<string, string>>({});
  const 新增事务草稿 = ref('');
  const deceasedDraft = reactive({ open: false, reason: '', time: '' });

  function 拖动排序(从: number, 到: number) {
    const 新全序 = 重排子集(基准顺序(数据.value), npcEntries.value.map(([名]) => 名), 从, 到);
    const 结果 = 设置面板顺序(数据.value, 新全序, 源.建变更());
    if (结果.kind !== '提交') 处理变更结果(结果);
  }

  function startEditNpc() {
    if (!选中卡.value) return;
    const { [台账字段]: _台账, ...字符串字段 } = 选中卡.value as Record<string, any>;
    editDraft.value = 字符串字段;
    const 段 = 拆列表条目(字符串字段['近期关键事件']).slice(0, 近期事件上限);
    近期事件项.value = [...段, ...new Array(Math.max(0, 近期事件上限 - 段.length)).fill('')];
    editingNpc.value = true;
  }

  function cancelEditNpc() { editingNpc.value = false; editDraft.value = {}; }

  function saveEditNpc() {
    if (!选中的人.value || !数据.value.NPC?.[选中的人.value]) return;
    const 结果 = 更新状态卡(数据.value, 选中的人.value, editDraft.value, 源.建变更());
    if (处理变更结果(结果, 提示器) === '成功') editingNpc.value = false;
  }

  const 台账条目 = computed<幕后事务[]>(() => 显示台账(选中卡.value?.[台账字段]));

  function 改事务(事务: 幕后事务, 新状态: 事务状态) {
    if (!选中的人.value || !选中卡.value) return;
    const 草稿 = 结果草稿.value[事务.编号];
    const 行结果 = 草稿 === undefined ? String(事务.结果 ?? '') : String(草稿).trim();
    const 结果 = 改事务状态(数据.value, 选中的人.value, 事务.编号, 新状态, 行结果, 源.建变更());
    if (处理变更结果(结果, 提示器) === '成功') delete 结果草稿.value[事务.编号];
  }

  function 新增一条事务() {
    const 文本 = 新增事务草稿.value.trim();
    if (!选中的人.value || !文本) return;
    const 结果 = 新增事务(数据.value, 选中的人.value, 文本, 源.建变更());
    if (处理变更结果(结果, 提示器) === '成功') 新增事务草稿.value = '';
  }

  const detailFields = computed(() =>
    分组展示
      .map(组 => ({
        ...组,
        字段: (字段分组表[组.key] || []).filter(
          f => f !== 台账字段
            && (f !== '身份锚点' || editingNpc.value)
            && (editingNpc.value || !['生理', '恋爱'].includes(组.key))
            && (选中卡.value?.[f] || editingNpc.value),
        ),
      }))
      .filter(组 => 组.字段.length > 0),
  );

  const 列表字段: readonly string[] = CARD_FIELDS.filter(名 => 合并方式表[名] === '追加' || (上限条数表[名] ?? 0) > 0);
  const 列表项 = (字段: string): string[] => 拆列表条目(选中卡.value?.[字段]);
  const 字段已锁 = (字段: string) => 已锁字段(选中卡.value).includes(字段);
  const 锚点已锁 = computed(() => 字段已锁('身份锚点'));
  const 已休眠 = computed(() => 是休眠判定(选中卡.value));
  const 是恋爱对象 = computed(() => 是恋爱对象判定(选中卡.value));
  const 有恋爱数据 = computed(() => !!选中卡.value && 恋爱数据键.some(键 => String(选中卡.value?.[键] ?? '').trim() !== ''));
  const cleanText = (text: string): string => (text || '').replace(/\n{3,}/g, '\n\n').trim();

  function 切换锁(字段: string) {
    if (选中的人.value) 处理变更结果(切换字段锁(数据.value, 选中的人.value, 字段, 源.建变更()), 提示器);
  }
  function 切换锚点锁() { 切换锁('身份锚点'); }
  function 清除交汇() {
    if (选中的人.value) 处理变更结果(清除主动交汇(数据.value, 选中的人.value, 源.建变更()), 提示器);
  }
  function 切换休眠状态() {
    if (选中的人.value) 处理变更结果(切换休眠(数据.value, 选中的人.value, 源.建变更()), 提示器);
  }

  function openDeceasedEditor() {
    const 卡 = 选中卡.value;
    if (!卡) return;
    deceasedDraft.reason = String(卡[死亡原因键] ?? '').trim();
    deceasedDraft.time = String(卡[死亡时间键] ?? '').trim() || String(数据.value.剧情时间 ?? '').trim();
    deceasedDraft.open = true;
  }
  function closeDeceasedEditor() { deceasedDraft.open = false; }
  function submitDeceased() {
    if (!选中的人.value || !数据.value.NPC?.[选中的人.value]) return;
    const 结果 = 标记已故(数据.value, 选中的人.value, { 死亡原因: deceasedDraft.reason, 死亡时间: deceasedDraft.time }, 源.建变更());
    if (处理变更结果(结果, 提示器) === '成功') deceasedDraft.open = false;
  }
  function reviveCurrentNpc() {
    if (!选中的人.value || !数据.value.NPC?.[选中的人.value]) return;
    const 结果 = 取消已故(数据.value, 选中的人.value, 源.建变更());
    if (处理变更结果(结果, 提示器) === '成功') deceasedDraft.open = false;
  }
  watch(选中的人, () => {
    deceasedDraft.open = false;
    editingNpc.value = false;
    editDraft.value = {};
    近期事件项.value = new Array(近期事件上限).fill('');
  });

  const 草稿标签 = computed<string[]>(() =>
    String(editDraft.value['恋爱标签'] ?? '').split(/[,，、;；]/).map(s => s.trim()).filter(s => s && 标签词表.includes(s)),
  );
  function 切换标签(词: string) {
    const 当前 = 草稿标签.value;
    const 已选 = 当前.includes(词);
    if (!已选 && 当前.length >= 标签上限) return;
    editDraft.value['恋爱标签'] = (已选 ? 当前.filter(x => x !== 词) : [...当前, 词]).join(',');
  }

  const 近期事件上限 = 3;

  const 近期事件项 = ref<string[]>(new Array(近期事件上限).fill(''));
  function 设近期事件项(序号: number, 值: string) {
    const 新 = [...近期事件项.value];
    新[序号] = 值;
    近期事件项.value = 新;
    editDraft.value['近期关键事件'] = 新.map(x => x.trim()).filter(Boolean).join('；');
  }

  const 生理阶段选项 = CYCLE_STAGE_VALUES;
  const 生理阶段 = computed(() => String(editDraft.value['生理周期'] ?? '').match(CYCLE_STAGE_PREFIX_RE)?.[1] ?? '');
  const 生理明细 = computed(() => String(editDraft.value['生理周期'] ?? '').replace(CYCLE_STAGE_PREFIX_RE, '').trim());
  const 周期长度 = computed(() => String(选中卡.value?.['周期长度'] ?? ''));
  const 设生理阶段 = (阶段: string) => {
    if (阶段 === '哺乳期' || 阶段 === '未至初潮') { editDraft.value['生理周期'] = 阶段; return; }
    editDraft.value['生理周期'] = 生理明细.value ? `${阶段} ${生理明细.value}` : 阶段;
  };
  const 设生理明细 = (明细: string) => {
    if (生理阶段.value === '未至初潮') return;
    editDraft.value['生理周期'] = 生理阶段.value ? `${生理阶段.value} ${明细}`.trim() : 明细;
  };
  const immersiveMode = computed(() => !!源.immersiveMode?.value);
  const 时间轴条目 = computed<人物时间轴项[]>(() =>
    选中的人.value ? 构建人物时间轴(选中的人.value, 数据.value, 源.快照序列?.value ?? []) : [],
  );

  return {
    data: 数据, npcEntries, selectedNpc: 选中的人, selectedNpcCard: 选中卡,
    拖动排序,
    可拖动,
    autoTrackEnabled: 源.自动建档, updating: 源.更新中, 头像色号: 源.头像色号, cleanText,
    editingNpc, editDraft, startEditNpc, saveEditNpc, cancelEditNpc, detailFields, 字段说明表,
    台账条目, 结果草稿, 台账状态表, 状态类, 改事务, 新增事务草稿, 新增一条事务,
    是恋爱对象, 有恋爱数据, 切换恋爱对象: 源.切换恋爱对象, 锚点已锁, 切换锚点锁, 字段已锁, 切换锁, 可锁字段, 清除交汇, 已休眠, 切换休眠状态,
    isDeceased: 是已故, deceasedDraft, openDeceasedEditor, closeDeceasedEditor, submitDeceased, reviveCurrentNpc,
    列表字段, 列表项, 知情展示, 字段控件表: 建字段控件表(), 切换标签, 草稿标签,
    近期事件项, 设近期事件项, 近期事件上限,
    生理阶段, 生理明细, 周期长度, 设生理阶段, 设生理明细, 生理阶段选项,
    immersiveMode, 时间轴条目,
  };
}

export const NPC面板键: InjectionKey<NPC面板> = Symbol('bifang-NPC');

export function useNPC面板(): NPC面板 {
  const 面板 = inject(NPC面板键);
  if (!面板) throw new Error('[彼方] NPC 面板上下文未提供(该页面必须在悬浮球界面壳内使用)');
  return 面板;
}
