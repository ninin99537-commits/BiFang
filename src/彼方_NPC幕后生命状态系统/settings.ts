import { z } from 'zod';
import { klona } from 'klona';
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import type { Host } from './host';
import { 建写回闸门, type 写回闸门 as 写回闸门类型 } from '../共用/设置写回';
import { 提示条模式列表, 提示条模式默认 } from '../共用/提示条';
import _ from 'lodash';

type 设置宿主 = Pick<Host, 'vars'> & { toast?: Host['toast'] };
const 世界书写入目标表 = ['关闭', '角色卡主世界书', '聊天世界书'] as const;
type 世界书写入目标 = (typeof 世界书写入目标表)[number];
const SETTINGS_KEY = '彼方_settings';

const isObj = (v: unknown): v is Record<string, any> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const clampInt = (def: number, min: number, max?: number) =>
    z.coerce.number().default(def).transform(v => {
        const n = Math.round(v);
        return max === undefined ? Math.max(min, n) : Math.max(min, Math.min(max, n));
    });

const ApiConfigObject = z.object({
    地址: z.string().default(''), 密钥: z.string().default(''), 模型: z.string().default(''),
    模型列表: z.array(z.string()).default([]),
    直连: z.boolean().default(false), 流式: z.boolean().default(false),
    温度: z.coerce.number().default(0.7).transform(v => _.clamp(v, 0, 2)),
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
        更新频率: clampInt(1, 1), 读取最近回复数: clampInt(3, 1, 20),
        追踪当前角色: z.boolean().default(false),
        世界书写入: z.preprocess(
            v => (typeof v === 'boolean' ? (v ? '角色卡主世界书' : '关闭') : v),
            z.enum(世界书写入目标表).default('关闭'),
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

let 写回闸门: 写回闸门类型 | null = null;
let 闸门宿主: 设置宿主 | null = null;
function 取写回闸门(host: 设置宿主): 写回闸门类型 {
    if (!写回闸门 || 闸门宿主 !== host) {
        闸门宿主 = host;
        写回闸门 = 建写回闸门({
            读: () => host.vars.get({ type: 'global' })?.[SETTINGS_KEY],
            写: 份 => host.vars.update(v => { v[SETTINGS_KEY] = 份; return v; }, { type: 'global' }),
        });
    }
    return 写回闸门;
}
const 记基线 = (host: 设置宿主, 读到的那份: any) => 取写回闸门(host).记录基线(读到的那份);

function 写回全局(host: 设置宿主, settings: any) {
    try {
        const 闸门 = 取写回闸门(host);
        if (闸门.立即写(settings)) { invalidateReadCache(); return; }
        if (!闸门.可写回())
            host.toast?.warn?.('彼方: 设置没能保存(还没成功读到过存储里的设置, 为避免覆盖已有配置已放弃写入)', '彼方');
    } catch (error) {
        console.warn('[彼方] 保存全局设置失败:', error);
        host.toast?.warn?.(`彼方: 设置没能保存(${error instanceof Error ? error.message : String(error)})`, '彼方');
    }
}

function 首次落盘(host: 设置宿主, settings: any) {
    try { 取写回闸门(host).首次落盘(settings); invalidateReadCache(); }
    catch (error) {
        console.warn('[彼方] 迁移设置落盘失败:', error);
        host.toast?.warn?.(`彼方: 旧设置迁移没能落盘(${error instanceof Error ? error.message : String(error)})`, '彼方');
    }
}

function loadSettings(host: 设置宿主) {
    try {
        const 全部 = host.vars.get({ type: 'global' });
        const global = 全部?.[SETTINGS_KEY];
        if (isObj(global)) {
            const 副本 = klona(global);
            if (清理废弃设置键(副本)) {
                try {
                    host.vars.update(v => { if (isObj(v?.[SETTINGS_KEY])) 清理废弃设置键(v[SETTINGS_KEY]); return v; }, { type: 'global' });
                    invalidateReadCache();
                } catch (error) { console.warn('[彼方] 清理全局设置废弃键失败:', error); }
            }
            const 设置 = Settings.parse(migrateSettings(副本));
            记基线(host, 设置);
            return 设置;
        }
        if (全部 && typeof 全部 === 'object') 记基线(host, Settings.parse({}));
    } catch (error) { console.warn('[彼方] 读取全局设置失败:', error); }
    try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (raw) {
            const migrated = Settings.parse(migrateSettings(JSON.parse(raw)));
            首次落盘(host, migrated);
            return migrated;
        }
    } catch (error) { console.warn('[彼方] 读取本地设置失败:', error); }
    try {
        const old = host.vars.get({ type: 'script', script_id: host.vars.scriptId() });
        if (isObj(old)) {
            const migrated = Settings.parse(migrateSettings(old));
            首次落盘(host, migrated);
            host.vars.update(() => ({}), { type: 'script' });
            return migrated;
        }
    } catch (error) { console.warn('[彼方] 迁移旧设置失败:', error); }
    return Settings.parse({});
}

let persistenceBound = false;
const useSettingsStore = defineStore('bifang-settings', () => {
    const settings = ref(Settings.parse({}));
    const load = (host: 设置宿主) => { settings.value = loadSettings(host); };
    function bindPersistence(host: 设置宿主) {
        if (persistenceBound) return;
        persistenceBound = true;
        let saveTimer: ReturnType<typeof setTimeout> | null = null;
        const clearTimer = () => { if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; } };
        watch(settings, value => { clearTimer(); saveTimer = setTimeout(() => { saveTimer = null; 写回全局(host, klona(value)); }, 300); }, { deep: true });
        watch(() => settings.value.更新.世界书写入, () => { clearTimer(); 写回全局(host, klona(settings.value)); });
    }
    return { settings, load, bindPersistence };
});

let globalReadCache: 设置 | null = null;
let globalReadTime = 0;
function invalidateReadCache() { globalReadCache = null; globalReadTime = 0; }
function getSettings(host: 设置宿主) {
    const now = Date.now();
    if (now - globalReadTime <= 500) return globalReadCache ?? useSettingsStore().settings;
    globalReadTime = now;
    try {
        const global = host.vars.get({ type: 'global' })?.[SETTINGS_KEY];
        if (isObj(global)) { globalReadCache = Settings.parse(migrateSettings(global)); 记基线(host, globalReadCache); }
        else globalReadCache = null;
    } catch { globalReadCache = null; }
    return globalReadCache ?? useSettingsStore().settings;
}

function isPhysioSubApiActive(settings: any): boolean {
    return Boolean(settings?.更新?.生理监测 && settings?.更新?.生理走副接口 && String(settings?.副接口?.地址 ?? '').trim() && String(settings?.副接口?.模型 ?? '').trim());
}

export { Settings, getSettings, invalidateReadCache, isPhysioSubApiActive, useSettingsStore, 世界书写入目标表, 提示条模式列表 };
export type { 设置宿主, 世界书写入目标 };

