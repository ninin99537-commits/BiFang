// 彼方 · 日志仓: 日志页要显示的三样东西, 外加把彼方自己的 console 输出接进来。
//
// - useDebugStore: 最近一次更新的请求 / 响应 / 错误 / 更新了哪些 NPC / 移除了哪些
// - useMainPromptStore: 最近一次写进世界书的幕后状态内容(与条目内容逐字相同)
// - useConsoleStore + captureConsole: 彼方自己的 console 输出(不改变原始输出, 记录失败也不影响打印)
// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { 规模数据 } from './规模';
import { 读取日志, 清空日志 } from './日志落盘';
import type { 日志宿主 } from './日志落盘';

/** 规模行文本: **格式是需求钉死的契约**(日志页顶部固定一行), 改这里等于改契约。 */
function 格式化规模行(规模: 规模数据): string {
    return `本轮追踪 ${规模.追踪} 个 NPC · 状态卡合计 ${规模.卡片字数} 字 · 世界书 ${规模.世界书条数} 条 / ${规模.世界书字数} 字 · 输入约 ${规模.估算token} token`;
}

/** 一条更新日志。字段全部可选: record() 是"补丁式"写入(见下面 base 的合并逻辑),
 *  调用方每次只给发生变化的那几项(如 update.ts 成功时只给 updatedNpcs/removedNpcs,
 *  失败时只给 error)。写成必填会让每个调用点补一堆空串, 那才是失真。 */
interface 更新日志 {
    time: number;
    model: string;
    replyIds: number[];
    replyPreview: string;
    updatedNpcs: string[];
    removedNpcs: string[];
    request: string;
    response: string;
    error: string;
    /**
     * **非失败的交代**（2026-11-21，照烟火 D7）。
     *
     * ── 为什么不写进 error ──
     *
     *  "用户中断了本次更新" 不是失败 —— 数据没坏、模型没报错，是**人按了停止**。
     *  写进 `error` 会让日志页横幅恒红、球挂红灯，于是用户开始**忽略所有红**（包括真的失败）。
     *
     *  烟火那边是 v2.8.5 D7 立的，彼方这次跟上。
     *
     * ⚠ 与 `error` 的区别：
     *   · `error` = "这一轮坏了吗"（**必须每轮重算**）
     *   · `备注` = "这一轮有什么要交代的"（粘着无害，甚至应该粘着 —— 它是历史）
     */
    备注: string[];
    /** 本轮注入规模; 只有"组装过请求"的那一轮才有(失败/中断的轮次可能没有) */
    规模: 规模数据 | null;
    /** 规模数据渲染成的那一行(由 record() 统一派生, 格式只在这里写一次) */
    规模行: string;
}

/** 控制台里的一行(日志页按 type 上色, 所以 type 保留原始方法名) */
interface 控制台行 {
    time: number;
    type: string;
    text: string;
}

const useDebugStore = defineStore('bifang-debug', () => {
    const log = ref<更新日志 | null>(null);
    function record(partial: Partial<更新日志>) {
        const base: 更新日志 = {
            time: 0,
            model: '',
            replyIds: [],
            replyPreview: '',
            updatedNpcs: [],
            removedNpcs: [],
            request: '',
            response: '',
            error: '',
            备注: [],
            规模: null,
            规模行: '',
        };
        // 规模行只由 规模 派生(唯一一处拼文本): 传了 规模 就必然有对应的一行, 两者不会漂。
        const 规模 = partial.规模 ?? log.value?.规模 ?? null;
        log.value = {
            ...base,
            ...(log.value ?? {}),
            ...partial,
            规模,
            规模行: 规模 ? 格式化规模行(规模) : '',
            time: partial.time ?? Date.now(),
            // ═══════════════════════════════════════════════════════════════════
            // ⚠ 2026-11-21：**`error` 不许被上一轮带过来**（需求方 #667）
            // ═══════════════════════════════════════════════════════════════════
            //
            // ── 症状（用户报的："为什么显示更新已中断"）──
            //
            //    · 第 1561 楼变量：版本 3 / 更新次数 97 / 名单 5 个 / 剧情时间正常
            //      → **数据完全写进去了，这次更新是成功的**
            //    · 运行记录里"警告"筛选：「这个等级下没有记录」
            //      → catch 分支根本没执行
            //    · 但日志页横幅显示「上次更新失败 / 更新已中断」
            //
            // ── 根因 ──
            //
            //    上面那三行 `...base, ...(log.value ?? {}), ...partial` 里，
            //    **`...(log.value ?? {})` 把 `base` 的 `error: ''` 覆盖回了旧值**。
            //    而成功路径（`update.ts:78`）传的是 `{ time, updatedNpcs, removedNpcs }`
            //    —— **没有 `error`**，于是上一次中断留下的 `error` 原样活到这一轮。
            //
            //    用户会因此反复重跑、怀疑模型、浪费 token ——
            //    而真正的毛病只是**一个字段忘了重置**。
            //
            // ── 为什么只重置 error，不整个"开新记录" ──
            //
            //    烟火那边（`state.ts:115` 的 `开始新记录`）是**完全不合并上一轮** ——
            //    那更彻底（输出/事件/小结也不会串轮）。彼方这里**没有** `开始新记录` 这个入口，
            //    `record()` 同时承担"开新一轮"和"同一轮里各步补记"两个职责。
            //
            //    所以这里只能挑出**语义上必须每轮重算**的那一个字段：
            //      · `error`   = "这一轮坏了吗" → **必须每轮重算**，不许粘
            //      · `request` / `response` / `model` / `replyIds` = "这一轮发的是什么"
            //        → 粘着无害（同一轮的补记本来就要保留它们）
            //
            //    ⚠ 这是**局部修法**，不是根治。根治要像烟火那样拆出 `开始新记录()` ——
            //      那是另一个批次（要改所有 `record()` 的调用点，本批不做）。
            //
            // ── 烟火的病历（同一条病）──
            //
            //    `state.ts:112`：
            //      某次中断记下 `error: 推进已中断` 之后，**后面四轮明明全部落盘成功，
            //      日志页上却轮轮都写着"推进已中断"**。
            error: partial.error ?? '',
        };
    }
    function clear() {
        log.value = null;
    }
    /** 从聊天变量恢复上一次落盘的日志(重载 / 切聊天后日志页不该是空的)。
     *  只恢复日志页展示需要的三项: 请求/响应/错误 —— 楼层号、模型那些不在落盘形状里。 */
    function 恢复(host: 日志宿主) {
        const 落盘 = 读取日志(host);
        if (!落盘)
            return false;
        if (host.chat && typeof 落盘.楼层 === 'number' && Number.isFinite(落盘.楼层)) {
            try {
                if (落盘.楼层 > host.chat.lastMessageId()) {
                    清空日志(host);
                    return false;
                }
            }
            catch {
                // 读不到楼层时不误删
            }
        }
        record({ time: 落盘.时间, request: 落盘.请求, response: 落盘.响应, error: 落盘.错误 ?? '' });
        return true;
    }
    return { log, record, clear, 恢复 };
});
export interface 主提示词统计 {
    概要字数: number;
    明细条数: number;
    明细字数: number;
    头尾字数: number;
    总字数: number;
}
/** 记录最近一次彼方写入世界书条目(供主AI及任何读取该世界书的环节读取)的幕后状态内容, 供日志页查看 */
const useMainPromptStore = defineStore('bifang-main-prompt', () => {
    const prompt = ref('');
    const time = ref(0);
    const count = ref(0);
    const stats = ref<主提示词统计 | null>(null);
    function record(text: string, 统计?: 主提示词统计) {
        prompt.value = text;
        time.value = Date.now();
        count.value += 1;
        stats.value = 统计 ?? null;
    }
    return { prompt, time, count, stats, record };
});
/** 捕获彼方脚本自身的 console 输出，让日志页可见（不再只进控制台） */
const useConsoleStore = defineStore('bifang-console', () => {
    const lines = ref<控制台行[]>([]);
    function record(type: string, ...args: unknown[]) {
        const text = args
            .map(a => {
            if (typeof a === 'string')
                return a;
            if (a instanceof Error)
                return a.stack || a.message;
            try {
                return JSON.stringify(a);
            }
            catch {
                return String(a);
            }
        })
            .join(' ');
        lines.value.push({ time: Date.now(), type, text });
        if (lines.value.length > 300)
            lines.value = lines.value.slice(-300);
    }
    function clear() {
        lines.value = [];
    }
    return { lines, record, clear };
});

/** 给彼方脚本的 console 方法挂上记录（不改变原始输出）。
 *  B34: 必须能还原 —— 原来在 index.ts 模块顶层无条件改写 console.log/warn/error/info,
 *  没有卸载路径, pagehide 也不还原, 于是宿主的 console 被**永久接管**(脚本停用后还在记,
 *  记录器指向已销毁的 store)。现在记住每个方法的原始实现, 由 restoreConsole() 原样放回。 */
let 已接管: Array<{ type: 'log' | 'warn' | 'error' | 'info'; original: (...args: unknown[]) => void; wrapper: (...args: unknown[]) => void }> = [];

function captureConsole() {
    if (已接管.length > 0)
        return; // 幂等: 重复调用不叠加包装
    try {
        const store = useConsoleStore();
        // as const: 不这样写 types 会被推成 string[], 于是 console[type] 是"用 string 索引 Console"
        // (TS7053)。这里要的正是"只允许这四个真实存在的键"。
        const types = ['log', 'warn', 'error', 'info'] as const;
        for (const type of types) {
            const original = console[type];
            const wrapper = (...args: unknown[]) => {
                try {
                    store.record(type, ...args);
                }
                catch {
                    // 记录失败不影响原始输出
                }
                return original.apply(console, args);
            };
            console[type] = wrapper;
            已接管.push({ type, original, wrapper });
        }
    }
    catch {
        // 忽略
    }
}

/** 还原 console(与 captureConsole 成对): pagehide 时调用, 不留永久接管。
 *  只还原**自己换上去的那一个** —— 判据是 `console[type] === 我们的 wrapper`。
 *  若期间别人又包了一层, 当前值就不是我们的, 这时直接覆盖会把别人的丢掉,
 *  所以跳过并 console.warn 一条, 不硬抢。 */
function restoreConsole() {
    for (const { type, original, wrapper } of 已接管) {
        try {
            if (console[type] === wrapper) {
                console[type] = original;
            }
            else {
                // 别人在外层包过: 保持现状, 但要留下"我们没还原成功"的记录
                original.call(console, `[彼方] console.${type} 已被他人接管, 本脚本未能还原`);
            }
        }
        catch {
            // 忽略
        }
    }
    已接管 = [];
}

export { captureConsole, restoreConsole, useConsoleStore, useDebugStore, useMainPromptStore };
export type { 更新日志, 控制台行 };
