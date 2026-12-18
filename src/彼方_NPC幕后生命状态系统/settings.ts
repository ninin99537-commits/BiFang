import { z } from 'zod';
import { klona } from 'klona';
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import type { Host } from './host';
import { 建设置会话, type 设置会话 } from '../共用/设置写回';
import { 提示条模式列表, 提示条模式默认 } from '../共用/提示条';
import { 解析决策密钥池, 是否Google决策域 } from './决策模型';
import _ from 'lodash';

type 设置宿主 = Pick<Host, 'vars'> & { toast?: Host['toast'] };
const 世界书写入目标表 = ['关闭', '角色卡主世界书', '聊天世界书'] as const;
type 世界书写入目标 = (typeof 世界书写入目标表)[number];
const 防全知处置表 = ['自动回退', '仅告警'] as const;
type 防全知处置 = (typeof 防全知处置表)[number];
const 幕后自主度表 = ['静水', '活水', '野生'] as const;
type 幕后自主度 = (typeof 幕后自主度表)[number];
const SETTINGS_KEY = '彼方_settings';

const isObj = (v: unknown): v is Record<string, any> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const clampInt = (def: number, min: number, max?: number) =>
    z.preprocess(
        v => {
            if (v === undefined || v === null || v === '') return def;
            const n = Number(v);
            return Number.isFinite(n) ? n : def;
        },
        z.number().default(def).transform(v => {
            const n = Math.round(v);
            return max === undefined ? Math.max(min, n) : Math.max(min, Math.min(max, n));
        }),
    );

const clampFloat = (def: number, min: number, max: number) =>
    z.preprocess(
        v => {
            if (v === undefined || v === null || v === '') return def;
            const n = Number(v);
            return Number.isFinite(n) ? n : def;
        },
        z.number().default(def).transform(v => _.clamp(v, min, max)),
    );

const ApiConfigObject = z.object({
    地址: z.string().default(''), 密钥: z.string().default(''), 模型: z.string().default(''),
    模型列表: z.array(z.string()).default([]),
    直连: z.boolean().default(false), 流式: z.boolean().default(false),
    温度: clampFloat(0.7, 0, 2),
    最大token: clampInt(60000, 1, 131072),
});
const ApiConfigSchema = ApiConfigObject.prefault({});
const SubApiConfigSchema = ApiConfigObject.extend({ 超时秒数: clampInt(40, 10, 180) }).prefault({});

const Settings = z.object({
    启用幕后: z.boolean().default(true),
    接口: ApiConfigSchema,
    接口预设: z.record(z.string(), ApiConfigSchema).default({}),
    副接口: SubApiConfigSchema,
    更新: z.object({
        自动更新: z.boolean().default(true), 自动建档: z.boolean().default(true),
        双通道隔离: z.boolean().default(true),
        幕后通道预设: z.string().default(''),
        幕后自主度: z.enum(幕后自主度表).default('活水'),
        自动更新最小字数: clampInt(150, 0, 5000),
        更新频率: clampInt(1, 1), 读取最近回复数: clampInt(3, 1, 20),
        追踪当前角色: z.boolean().default(false),
        世界书写入: z.preprocess(
            v => (typeof v === 'boolean' ? (v ? '角色卡主世界书' : '关闭') : v),
            z.enum(世界书写入目标表).default('聊天世界书'),
        ),
        生理监测: z.boolean().default(false), 生理走副接口: z.boolean().default(false),
        注入世界书: z.boolean().default(true),
        注入世界书排除: z.array(z.string()).default([]),
        常驻世界书条目: z.array(z.string()).default([]),
        预填充: z.boolean().default(false), 重试次数: clampInt(2, 0, 10),
        慢一步: z.boolean().default(false), 联动烟火保密: z.boolean().default(true),
        自动休眠楼层: clampInt(60, 0, 400), 自动休眠天数: clampInt(3, 0, 365),
        提示条模式: z.enum(提示条模式列表).default(提示条模式默认),
    }).prefault({}),
    提示词: z.object({
        自定义段: z.array(z.object({
            锚点: z.enum(['最前', '主提示词之后', '任务之前', '任务之后', '最后']).default('任务之后'),
            role: z.enum(['system', 'user', 'assistant']).default('system'),
            content: z.string().default(''), 启用: z.boolean().default(true),
        })).default([]),
    }).prefault({}),
    标签: z.object({
        模式: z.enum(['排除', '只读']).default('排除'),
        列表: z.array(z.string()).default(['aftertalk']),
    }).prefault({}),
    决策: z.object({
        启用: z.boolean().default(false),
        地址: z.string().default('https://generativelanguage.googleapis.com/v1beta/decisions'),
        密钥: z.string().default(''),
        模型: z.string().default('gemini-decision-1'),
        超时秒数: clampInt(15, 3, 60),
        前置路由: z.boolean().default(true),
        生理门控: z.boolean().default(true),
        防全知质检: z.boolean().default(true),
        防全知处置: z.enum(防全知处置表).default('自动回退'),
        拦截阈值: clampFloat(0.78, 0.5, 0.98),
    }).prefault({}),
    界面: z.object({ 沉浸模式: z.boolean().default(false) }).prefault({}),
    调试: z.object({ 暴露状态: z.boolean().default(false) }).prefault({}),
}).prefault({});

type 设置 = z.infer<typeof Settings>;

function 清理废弃设置键(raw: unknown): boolean {
    if (!isObj(raw)) return false;
    let 已删除 = false;
    const 删键 = (target: unknown, keys: readonly string[]) => {
        if (!isObj(target)) return;
        for (const k of keys) if (k in target) { delete target[k]; 已删除 = true; }
    };
    const 接口废弃键 = ['工具通道', '请求打散'] as const;
    删键(raw.接口, 接口废弃键);
    删键(raw.副接口, 接口废弃键);
    if (isObj(raw.接口预设)) for (const preset of Object.values(raw.接口预设)) 删键(preset, 接口废弃键);
    删键(raw.提示词, ['模板', '段列表', '关闭零件', '条目', '条目顺序'] as const);
    删键(raw.决策, ['短回复语义放行'] as const);
    return 已删除;
}

function migrateSettings(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object') return raw;
    清理废弃设置键(raw);
    const 更新 = (raw as Record<string, any>).更新;
    if (isObj(更新)) {
        for (const k of ['破限', '自定义提示词', '提示词头部填充', '头部填充文本', '防截断', 'gemini37f破限']) delete 更新[k];
        delete 更新.远档楼层数;
        if ('注入世界书条目' in 更新) {
            if (更新.世界书写入 === undefined) 更新.世界书写入 = 更新.注入世界书条目 ? '角色卡主世界书' : '关闭';
            delete 更新.注入世界书条目;
        }
    }
    return raw;
}

const 读失败哨兵 = Symbol('bifang-settings-read-failed');
let 当前会话: 设置会话 | null = null;
let 会话宿主: 设置宿主 | null = null;
let 待落盘变更 = false;
let 持久化宿主: 设置宿主 | null = null;

function 取设置会话(host: 设置宿主): 设置会话 {
    if (!当前会话 || 会话宿主 !== host) {
        会话宿主 = host;
        当前会话 = 建设置会话({
            读: () => host.vars.get({ type: 'global' })?.[SETTINGS_KEY],
            写: 份 => host.vars.update(v => { v[SETTINGS_KEY] = 份; return v; }, { type: 'global' }),
        }, 读失败哨兵);
    }
    return 当前会话;
}

function 写回全局(host: 设置宿主, settings: any) {
    try {
        const 会话 = 取设置会话(host);
        if (会话.写(settings)) return;
        const 写错 = 会话.最近写错误?.();
        if (写错) {
            console.warn('[彼方] 保存全局设置失败:', 写错);
            host.toast?.warn?.(`彼方: 设置没能保存(${写错 instanceof Error ? 写错.message : String(写错)})`, '彼方');
            return;
        }
        if (!会话.可写回())
            host.toast?.warn?.('彼方: 设置没能保存(还没成功读到过存储里的设置, 为避免覆盖已有配置已放弃写入)', '彼方');
    } catch (error) {
        console.warn('[彼方] 保存全局设置失败:', error);
        host.toast?.warn?.(`彼方: 设置没能保存(${error instanceof Error ? error.message : String(error)})`, '彼方');
    }
}

function 首次落盘(host: 设置宿主, settings: any): boolean {
    try {
        const 会话 = 取设置会话(host);
        const 成功 = 会话.首落盘(settings);
        if (!成功) {
            const 写错 = 会话.最近写错误?.();
            if (写错) {
                console.warn('[彼方] 迁移设置落盘失败:', 写错);
                host.toast?.warn?.(`彼方: 旧设置迁移没能落盘(${写错 instanceof Error ? 写错.message : String(写错)})`, '彼方');
            }
        }
        return 成功;
    } catch (error) {
        console.warn('[彼方] 迁移设置落盘失败:', error);
        host.toast?.warn?.(`彼方: 旧设置迁移没能落盘(${error instanceof Error ? error.message : String(error)})`, '彼方');
        return false;
    }
}

function loadSettings(host: 设置宿主): 设置 {
    待落盘变更 = false;
    if (当前会话?.已销毁()) 当前会话 = null;
    const 会话 = 取设置会话(host);
    const global = 会话.读();
    if (global === 读失败哨兵) {
        console.warn('[彼方] 读取全局设置失败，已关闭写回以保护原配置');
        return Settings.parse({});
    }
    if (isObj(global)) {
        const 副本 = klona(global);
        if (清理废弃设置键(副本)) {
            try {
                host.vars.update(v => { if (isObj(v?.[SETTINGS_KEY])) 清理废弃设置键(v[SETTINGS_KEY]); return v; }, { type: 'global' });
            } catch (error) { console.warn('[彼方] 清理全局设置废弃键失败:', error); }
        }
        try {
            return Settings.parse(migrateSettings(副本));
        } catch (error) {
            console.error('[彼方] 解析全局设置失败，已关闭写回以保护原配置:', error);
            会话.销毁();
            return Settings.parse({});
        }
    }
    if (global !== undefined) {
        console.error('[彼方] 全局设置形态损坏，已关闭写回以保护原配置');
        会话.销毁();
        return Settings.parse({});
    }
    try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SETTINGS_KEY) : null;
        if (raw) {
            const migrated = Settings.parse(migrateSettings(JSON.parse(raw)));
            首次落盘(host, migrated);
            return migrated;
        }
    } catch (error) { console.warn('[彼方] 读取本地设置失败:', error); }
    try {
        const old = host.vars.get({ type: 'script', script_id: host.vars.scriptId() });
        if (isObj(old) && Object.keys(old).length > 0) {
            const migrated = Settings.parse(migrateSettings(old));
            if (首次落盘(host, migrated))
                host.vars.update(() => ({}), { type: 'script' });
            return migrated;
        }
    } catch (error) { console.warn('[彼方] 迁移旧设置失败:', error); }
    return Settings.parse({});
}

const useSettingsStore = defineStore('bifang-settings', () => {
    const settings = ref(Settings.parse({}));
    let persistenceBound = false;
    let 跳过一次监听 = false;
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => { if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; } };
    const load = (host: 设置宿主) => {
        clearTimer();
        跳过一次监听 = true;
        settings.value = loadSettings(host);
        void Promise.resolve().then(() => { 跳过一次监听 = false; });
    };
    function bindPersistence(host: 设置宿主) {
        if (persistenceBound) return;
        persistenceBound = true;
        持久化宿主 = host;
        watch(settings, value => {
            if (跳过一次监听) return;
            待落盘变更 = true;
            持久化宿主 = host;
            clearTimer();
            saveTimer = setTimeout(() => {
                saveTimer = null;
                写回全局(host, klona(value));
                待落盘变更 = false;
            }, 300);
        }, { deep: true });
        watch(() => settings.value.更新.世界书写入, () => {
            if (跳过一次监听) return;
            clearTimer();
            写回全局(host, klona(settings.value));
            待落盘变更 = false;
        });
    }
    const flush = (host?: 设置宿主) => {
        const target = host ?? 持久化宿主;
        if (!待落盘变更 || !target) return;
        clearTimer();
        写回全局(target, klona(settings.value));
        待落盘变更 = false;
    };
    return { settings, load, bindPersistence, flush };
});

function invalidateReadCache() {
    当前会话 = null;
    会话宿主 = null;
    待落盘变更 = false;
    持久化宿主 = null;
}

function getSettings(host: 设置宿主): 设置 {
    if (待落盘变更 && 持久化宿主 === host) return useSettingsStore().settings;
    const 会话 = 取设置会话(host);
    const global = 会话.读();
    if (global === 读失败哨兵) return useSettingsStore().settings;
    if (isObj(global)) {
        try {
            return Settings.parse(migrateSettings(klona(global)));
        } catch (error) {
            console.error('[彼方] 解析全局设置失败，已关闭写回以保护原配置:', error);
            会话.销毁();
            return useSettingsStore().settings;
        }
    }
    return useSettingsStore().settings;
}

function isPhysioSubApiActive(settings: any): boolean {
    return Boolean(settings?.更新?.生理监测 && settings?.更新?.生理走副接口 && String(settings?.副接口?.地址 ?? '').trim() && String(settings?.副接口?.模型 ?? '').trim());
}

/** 通道 2（纯幕后）可选独立预设：从已保存的「接口预设」里解析；留空/预设缺失/未填地址或模型时回退主接口 */
function 解析幕后通道接口(settings: any): { 预设名: string; 接口: Record<string, any> } | null {
    const 预设名 = String(settings?.更新?.幕后通道预设 ?? '').trim();
    if (!预设名) return null;
    const 预设 = settings?.接口预设?.[预设名];
    if (!isObj(预设)) return null;
    if (!String(预设.地址 ?? '').trim() || !String(预设.模型 ?? '').trim()) return null;
    return { 预设名, 接口: 预设 };
}

function isDecisionApiActive(settings: any): boolean {
    const cfg = settings?.决策;
    if (!cfg || cfg.启用 !== true) return false;
    const url = String(cfg.地址 ?? '').trim();
    const model = String(cfg.模型 ?? '').trim();
    if (!url || !model) return false;
    if (是否Google决策域(url)) return 解析决策密钥池(cfg.密钥).length > 0;
    return true;
}

export { Settings, getSettings, invalidateReadCache, isPhysioSubApiActive, isDecisionApiActive, 解析幕后通道接口, useSettingsStore, 世界书写入目标表, 提示条模式列表, 防全知处置表, 幕后自主度表 };
export type { 设置宿主, 世界书写入目标, 防全知处置, 幕后自主度 };
