// 彼方 · 日志仓：更新日志 / 主提示词 / 控制台捕获
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { 规模数据 } from './规模';
import { 读取日志, 清空日志 } from './日志落盘';
import type { 日志宿主, 日志历史条 } from './日志落盘';

const 格式化规模行 = (规模: 规模数据) =>
    `本轮追踪 ${规模.追踪} 个 NPC · 状态卡合计 ${规模.卡片字数} 字 · 世界书 ${规模.世界书条数} 条 / ${规模.世界书字数} 字 · 输入约 ${规模.估算token} token`;

interface 更新日志 {
    time: number; model: string; replyIds: number[]; replyPreview: string;
    updatedNpcs: string[]; removedNpcs: string[]; request: string; response: string;
    error: string; 备注: string[]; 决策摘要: string[]; 规模: 规模数据 | null; 规模行: string;
    历史: 日志历史条[];
}
interface 控制台行 { time: number; type: string; text: string; }
export interface 主提示词统计 { 概要字数: number; 明细条数: number; 明细字数: number; 头尾字数: number; 总字数: number; }

export interface 跳过记录 { time: number; floor?: number; reason: string; }

const 空日志 = (): 更新日志 => ({
    time: 0, model: '', replyIds: [], replyPreview: '', updatedNpcs: [], removedNpcs: [],
    request: '', response: '', error: '', 备注: [], 决策摘要: [], 规模: null, 规模行: '',
    历史: [],
});

const useDebugStore = defineStore('bifang-debug', () => {
    const log = ref<更新日志 | null>(null);
    const lastSkip = ref<跳过记录 | null>(null);
    const recordSkip = (reason: string, floor?: number) => {
        lastSkip.value = { time: Date.now(), floor, reason };
    };
    const clearSkip = () => { lastSkip.value = null; };
    function 写入(基础: 更新日志, partial: Partial<更新日志>) {
        const 规模 = partial.规模 ?? 基础.规模 ?? null;
        log.value = {
            ...基础, ...partial, 规模,
            规模行: 规模 ? 格式化规模行(规模) : '',
            time: partial.time ?? Date.now(),
            error: partial.error ?? '',
            备注: partial.备注 ?? [],
            决策摘要: partial.决策摘要 ?? 基础.决策摘要 ?? [],
            历史: partial.历史 ?? 基础.历史 ?? [],
        };
    }
    const 开始新记录 = (partial: Partial<更新日志> = {}) => 写入({ ...空日志(), 历史: log.value?.历史 ?? [] }, partial);
    const record = (partial: Partial<更新日志>) => 写入({ ...空日志(), ...(log.value ?? {}) }, partial);
    const clear = (host?: 日志宿主) => { log.value = null; clearSkip(); if (host) 清空日志(host); };
    function 恢复(host: 日志宿主) {
        const 落盘 = 读取日志(host);
        if (!落盘) return false;
        if (host.chat && typeof 落盘.楼层 === 'number' && Number.isFinite(落盘.楼层)) {
            try {
                const 最后楼层 = host.chat.lastMessageId();
                if (typeof 最后楼层 === 'number' && Number.isFinite(最后楼层) && 最后楼层 >= 0 && 落盘.楼层 > 最后楼层) {
                    清空日志(host);
                    return false;
                }
            } catch { /* 忽略楼层未就绪 */ }
        }
        record({
            time: 落盘.时间,
            model: 落盘.模型 ?? '',
            replyIds: 落盘.replyIds ?? [],
            replyPreview: 落盘.replyPreview ?? '',
            updatedNpcs: 落盘.updatedNpcs ?? [],
            removedNpcs: 落盘.removedNpcs ?? [],
            request: 落盘.请求,
            response: 落盘.响应,
            error: 落盘.错误 ?? '',
            备注: 落盘.备注 ?? [],
            规模: 落盘.规模 ?? null,
            ...(落盘.决策摘要?.length ? { 决策摘要: 落盘.决策摘要 } : {}),
            历史: 落盘.历史 ?? [],
        });
        return true;
    }
    /** 写入落盘后同步滚动历史（写入日志负责追加，store 只读回结果） */
    function 同步历史(host: 日志宿主) {
        const 落盘 = 读取日志(host);
        if (log.value) log.value = { ...log.value, 历史: 落盘?.历史 ?? [] };
    }
    return { log, record, 开始新记录, clear, 恢复, 同步历史, lastSkip, recordSkip, clearSkip };
});

const useMainPromptStore = defineStore('bifang-main-prompt', () => {
    const prompt = ref(''), time = ref(0), count = ref(0), stats = ref<主提示词统计 | null>(null);
    function record(text: string, 统计?: 主提示词统计) {
        prompt.value = text; time.value = Date.now(); count.value += 1; stats.value = 统计 ?? null;
    }
    return { prompt, time, count, stats, record };
});

const useConsoleStore = defineStore('bifang-console', () => {
    const lines = ref<控制台行[]>([]);
    function record(type: string, ...args: unknown[]) {
        const text = args.map(a => {
            if (typeof a === 'string') return a;
            if (a instanceof Error) return a.stack || a.message;
            try { return JSON.stringify(a); } catch { return String(a); }
        }).join(' ');
        lines.value.push({ time: Date.now(), type, text });
        if (lines.value.length > 300) lines.value = lines.value.slice(-300);
    }
    const clear = () => { lines.value = []; };
    return { lines, record, clear };
});

let 已接管: Array<{ type: 'log' | 'warn' | 'error' | 'info'; original: (...args: unknown[]) => void; wrapper: (...args: unknown[]) => void }> = [];

function captureConsole() {
    if (已接管.length > 0) return;
    try {
        const store = useConsoleStore();
        for (const type of ['log', 'warn', 'error', 'info'] as const) {
            const original = console[type];
            const wrapper = (...args: unknown[]) => {
                try { store.record(type, ...args); } catch { /* 忽略日志记录异常 */ }
                return original.apply(console, args);
            };
            console[type] = wrapper;
            已接管.push({ type, original, wrapper });
        }
    } catch { /* 忽略控制台接管失败 */ }
}

function restoreConsole() {
    for (const { type, original, wrapper } of 已接管) {
        try {
            if (console[type] === wrapper) console[type] = original;
            else original.call(console, `[彼方] console.${type} 已被他人接管, 本脚本未能还原`);
        } catch { /* 忽略控制台还原失败 */ }
    }
    已接管 = [];
}

export { captureConsole, restoreConsole, useConsoleStore, useDebugStore, useMainPromptStore };
export type { 更新日志, 控制台行 };
