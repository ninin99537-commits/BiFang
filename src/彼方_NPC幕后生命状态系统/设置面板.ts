import { computed, inject } from 'vue';
import type { ComputedRef, InjectionKey, Ref } from 'vue';
import { 世界书写入目标表, 提示条模式列表, 防全知处置表, 幕后自主度表 } from './settings';
export type 设置面板 = {
  settings: Ref<Record<string, any>>;
  showKey: Ref<boolean>;
  modelList: ComputedRef<string[]>;
  模型候选开: Ref<boolean>;
  选模型: (名: string) => void;
  fetchingModels: Ref<boolean>;
  testing: Ref<boolean>;
  loadModels: () => Promise<void>;
  testConnection: () => Promise<void>;
  showSubKey: Ref<boolean>;
  subModelList: ComputedRef<string[]>;
  副模型候选开: Ref<boolean>;
  选副模型: (名: string) => void;
  fetchingSubModels: Ref<boolean>;
  testingSub: Ref<boolean>;
  loadSubModels: () => Promise<void>;
  testSubConnection: () => Promise<void>;
  selectedSubPreset: Ref<string>;
  applySubApiPreset: () => void;
  showDecisionKey: Ref<boolean>;
  testingDecision: Ref<boolean>;
  testDecisionConnection: () => Promise<void>;
  防全知处置表: typeof 防全知处置表;
  presetName: Ref<string>;
  presetNames: ComputedRef<string[]>;
  selectedPreset: Ref<string>;
  saveApiPreset: () => void;
  loadApiPreset: () => void;
  deleteApiPreset: () => void;
  tagDraft: Ref<string>;
  worldbookAlwaysDraft: Ref<string>;
  worldbookExcludeDraft: Ref<string>;
  世界书写入目标表: typeof 世界书写入目标表;
  提示条模式列表: typeof 提示条模式列表;
  幕后自主度表: typeof 幕后自主度表;
  清空生理数据: () => void;
  导出数据: () => Promise<void>;
  导入数据: () => void;
  导入文本: Ref<string>;
};
export function 建设置面板(源: Omit<设置面板, 'modelList' | 'subModelList' | 'presetNames' | '世界书写入目标表' | '提示条模式列表' | '防全知处置表' | '幕后自主度表'>): 设置面板 {
  const modelList = computed(() => (源.settings.value?.接口?.模型列表 ?? []) as string[]);
  const subModelList = computed(() => (源.settings.value?.副接口?.模型列表 ?? []) as string[]);
  const presetNames = computed(() => Object.keys(源.settings.value?.接口预设 ?? {}));
  // 这里的 `...源` 摊开是**安全的**：入参为 Omit<设置面板, 7 派生键>，摊开之后补上正好等于完整 `设置面板`。
  return { ...源, modelList, subModelList, presetNames, 世界书写入目标表, 提示条模式列表, 防全知处置表, 幕后自主度表 };
}
export const 设置面板键: InjectionKey<设置面板> = Symbol('bifang-设置');
export function use设置面板(): 设置面板 {
  const 面板 = inject(设置面板键);
  if (!面板) throw new Error('[彼方] 设置面板上下文未提供(该页面必须在悬浮球界面壳内使用)');
  return 面板;
}

