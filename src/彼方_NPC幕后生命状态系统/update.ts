import { chatCompletion } from './api';
import { getSettings, isDecisionApiActive, isPhysioSubApiActive, 解析幕后通道接口, type 幕后自主度 } from './settings';
import { 执行后置防全知质检, 应用防全知质检结果, 格式化防全知质检摘要, type 防全知质检结果 } from './决策模型';
import { 报告世界书失败, syncNpcStatesWorldbook } from './worldbook-inject';
import { 锚点之后的快照楼层, type 彼方数据 } from './快照';
import { 提交下一份 } from './当前状态';
import { useDebugStore } from './日志仓';
import { useUpdatingStore } from './任务中断';
import { toastError, toastInfo, toastSuccess, toastWarning, 设提示条模式 } from './toast';
import { klona } from 'klona';
import { 拆列表条目 } from './卡合并';
import { 请求并校验, 认出NPC, 剥离思考标签 } from './模型请求';
import { applyUpdate, maskBaseUrl } from './应用更新';
import { 收集本轮输入, 计算停滞提醒, 计算同域换场名单, 应触发幕后通道, 提取待回应交汇, 计算强制结账 } from './更新输入';
import { buildOffscreenMessages } from './prompts';
import { parseStoryTimeRange, 剧情跨度 } from './剧情时间';
import { 区间末, 读日期文本, 日序 } from './剧情日期';
import { 卡已跨天, 是否触发归档, 状态基准时刻 } from './卡视图';
import { 待核对事务 } from './事务台账';
import { 计算同地幕后分组, 计算远程传信候选 } from './空间与互动';
import { 请求生理副模型 } from './生理副模型';
import { 正文过滤, 名字出现 } from './聊天取料';
import { 记录提及, 自动沉寂休眠NPC, 提及名字们, 别名们 } from './提及';
import { 写入日志 } from './日志落盘';
import type { Host } from './host';
import { 是已故, 是休眠, 是恋爱对象, 已故键, 死亡原因键, 死亡时间键, 休眠键, 已照面键, 事件结算键, 建档必填字段, 值形态表, 待归档键 } from './卡字段';
import {
    立场值键, 立场档键, 立场基准日期键, 立场上次互动日期键, 立场日涨键, 立场待重判键, 立场依据键,
    折算立场事件, 立场分值表,
} from './立场规则';

let isUpdating = false, generation = 0, activeUpdatePromise: Promise<void> | null = null, activeAnchor: number | null = null;
const cancelHooks = new Set<() => void>();
function 注册取消钩子(fn: () => void): () => void { cancelHooks.add(fn); return () => cancelHooks.delete(fn); }
const secs = (ms: number) => (ms / 1000).toFixed(1);
const toErr = (e: unknown) => (e instanceof Error ? e : Error(String(e)));

const 格式化消息日志 = (msgs: ReadonlyArray<{ role: string; content: string }>): string =>
    msgs.map(m => `【${m.role === 'system' ? '系统指令' : m.role === 'user' ? '用户' : '助手'}】\n${m.content}`).join('\n\n────────\n\n');

const 拆别名串 = (raw: unknown): string[] =>
    String(raw ?? '').split(/[、,，；;/|]/).map(s => s.trim()).filter(Boolean);

/** 从通道 1 的 已故NPC 中提取所有确认死亡的角色权威名与曾用名，用于从通道 2 名单中剔除 */
function 提取新已故名集(rawDeceased: unknown, npcMap: Record<string, any>): Set<string> {
    const 结果 = new Set<string>();
    if (!rawDeceased || typeof rawDeceased !== 'object') return 结果;
    const 登记 = (rawName: unknown) => {
        const 名 = typeof rawName === 'string' || typeof rawName === 'number' ? String(rawName).trim() : '';
        if (!名) return;
        结果.add(名);
        const 目标名 = npcMap[名]
            ? 名
            : Object.entries(npcMap).find(([, c]) => 拆别名串(c?.['曾用名']).includes(名))?.[0];
        if (目标名) {
            结果.add(目标名);
            for (const alias of 拆别名串(npcMap[目标名]?.['曾用名'])) 结果.add(alias);
        }
    };
    if (Array.isArray(rawDeceased)) {
        for (const item of rawDeceased) {
            if (typeof item === 'string') 登记(item);
            else if (item && typeof item === 'object' && !Array.isArray(item)) {
                const obj = item as Record<string, unknown>;
                登记(obj['名字'] ?? obj['名称'] ?? obj['name'] ?? obj['姓名']);
            }
        }
    } else {
        for (const [k, v] of Object.entries(rawDeceased as Record<string, unknown>)) {
            if (v !== false) 登记(k);
        }
    }
    return 结果;
}

const 载荷识别键 = ['剧情时间', '已故NPC', 'NPC', '暗线行动'] as const;
/** 通道 2 禁止返回 剧情时间 / 已故NPC；若模型同时省略 暗线行动，补空数组以通过 像彼方载荷 校验 */
function 补齐幕后载荷标记(raw: string): string {
    const 已有键 = 载荷识别键.some(k => raw.includes(`"${k}"`) || raw.includes(`'${k}'`) || raw.includes(`${k}:`));
    if (已有键) return raw;
    let text = 剥离思考标签(raw);
    const fence = text.match(/^```(?:json|yaml)?\s*([\s\S]*?)\s*```$/);
    if (fence) text = fence[1].trim();
    try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return JSON.stringify({ ...parsed, 暗线行动: [] });
        }
    } catch { /* 非标准 JSON 原样交由 parseModelResponse 报错或重试 */ }
    return raw;
}

/** 白名单合并通道 1（权威基底）与通道 2（纯幕后增量）：绝不采纳通道 2 的 剧情时间、已故NPC 或名单外角色 */
function 白名单合并双通道(
    parsed1: Record<string, any>,
    parsed2: Record<string, any> | null,
    activeOffscreenNames: readonly string[],
): Record<string, any> {
    const merged = klona(parsed1);
    if (!parsed2 || typeof parsed2 !== 'object' || Array.isArray(parsed2)) return merged;
    const activeSet = new Set(activeOffscreenNames);
    const ch1Returned = new Set(认出NPC(parsed1).map(x => x.名));
    const 使用NPC映射 = typeof merged['NPC'] === 'object' && merged['NPC'] !== null && !Array.isArray(merged['NPC']);
    const 目标表: Record<string, any> = 使用NPC映射 ? merged['NPC'] : merged;
    for (const { 名, 卡 } of 认出NPC(parsed2)) {
        if (!activeSet.has(名) || ch1Returned.has(名)) continue;
        目标表[名] = klona(卡);
    }
    if (Array.isArray(parsed2['后台互动']) && parsed2['后台互动'].length > 0) {
        merged['后台互动'] = [...(Array.isArray(merged['后台互动']) ? merged['后台互动'] : []), ...klona(parsed2['后台互动'])];
    }
    if (Array.isArray(parsed2['暗线行动']) && parsed2['暗线行动'].length > 0) {
        merged['暗线行动'] = [...(Array.isArray(merged['暗线行动']) ? merged['暗线行动'] : []), ...klona(parsed2['暗线行动'])];
    }
    return merged;
}

type 幕后通道入料 = NonNullable<NonNullable<Awaited<ReturnType<typeof 收集本轮输入>>>['双通道']>['offscreenData'];

/** 复用通道 2 前置计算（跨度/停滞/到期/强制结账/节流判定/消息构建），供并行与串行路径共用 */
function 准备幕后通道任务(params: {
    data: 彼方数据;
    offData: NonNullable<幕后通道入料>;
    activeOffscreenNames: string[];
    targetStoryTime: string;
    force: boolean;
    幕后自主度: 幕后自主度;
    ch1Parsed?: Record<string, any> | null;
}) {
    const { data, offData, activeOffscreenNames, targetStoryTime, force, 幕后自主度, ch1Parsed } = params;
    const targetEndTime = 区间末(targetStoryTime) || targetStoryTime;
    const ch2Span = 剧情跨度(data.剧情时间, targetEndTime);
    const 同域换场名单 = ch1Parsed ? 计算同域换场名单(data.NPC, ch1Parsed, activeOffscreenNames, targetEndTime) : [];
    const 幕后唤醒名单 = (offData.幕后唤醒名单 ?? []).filter(n => activeOffscreenNames.includes(n));
    const 任一已超半小时 = activeOffscreenNames.some(n => {
        const 个人 = 剧情跨度(状态基准时刻(data.NPC[n]), targetEndTime);
        return Boolean(个人 && 个人.小时 > 0.5);
    });
    const ch2极短 = Boolean(ch2Span && ch2Span.小时 >= 0 && ch2Span.小时 <= 0.5 && !任一已超半小时 && 同域换场名单.length === 0 && 幕后唤醒名单.length === 0);
    const 停滞提醒 = 计算停滞提醒(data, activeOffscreenNames, targetEndTime, [], [], offData.快照序列);
    const 久未更新: { 名: string; 跨度: string }[] = [];
    for (const name of activeOffscreenNames) {
        const 个人 = 剧情跨度(状态基准时刻(data.NPC[name]), targetEndTime);
        if (!个人 || 个人.档 === '短' || (ch2Span && 个人.小时 - ch2Span.小时 < 6)) continue;
        久未更新.push({ 名: name, 跨度: 个人.文本 });
    }
    const 今天 = 读日期文本(区间末(targetStoryTime));
    const 今天序 = 今天 ? 日序(今天) : null;
    const 跨日名单 = activeOffscreenNames.filter(n => 卡已跨天(data.NPC[n], targetStoryTime));
    const 待核对名单 = activeOffscreenNames.filter(n => 待核对事务(data.NPC[n]?.['未完成事项'], targetStoryTime).length > 0);
    const 待归档名单 = activeOffscreenNames.filter(n => data.NPC[n]?.[待归档键] !== undefined && 是否触发归档(data.NPC[n][待归档键], targetStoryTime));
    const 暗线到期名单 = activeOffscreenNames.filter(n => {
        const 期限 = String(data.NPC[n]?.['暗线账本'] ?? '').match(/期限[：:]?\s*([0-9]{3,6}-[0-9]{2}-[0-9]{2})/)?.[1];
        const 期限序 = 期限 ? 日序(期限) : null;
        return 期限序 !== null && 今天序 !== null && 期限序 <= 今天序;
    });
    const 缺档名单 = activeOffscreenNames.filter(n =>
        建档必填字段.some(f => 值形态表[f] !== '台账数组' && !String(data.NPC[n]?.[f] ?? '').trim()));
    const 立场待开局名单 = activeOffscreenNames.filter(n => {
        const 卡 = data.NPC[n];
        return Boolean(卡 && !是恋爱对象(卡) && (!String(卡[立场值键] ?? '').trim() || String(卡[立场待重判键] ?? '').trim() === '是'));
    });
    const 停滞集 = new Set(停滞提醒.map(x => x.名));
    const activeNpcSubMap: Record<string, any> = {};
    for (const n of activeOffscreenNames) {
        if (data.NPC[n]) activeNpcSubMap[n] = data.NPC[n];
    }
    const 同地幕后分组 = 计算同地幕后分组(activeNpcSubMap, [...停滞集]);
    const 远程传信候选 = 计算远程传信候选(activeNpcSubMap, []);
    const 待回应交汇 = 提取待回应交汇(data.NPC, activeOffscreenNames);
    const 强制结账 = 计算强制结账(data.NPC, activeOffscreenNames, targetEndTime, 幕后自主度, [], Math.random, offData.快照序列);
    const 判定 = 应触发幕后通道({
        pureOffscreenNames: activeOffscreenNames,
        force,
        span档: ch2Span?.档 ?? null,
        决策补强档: offData.决策补强档,
        停滞名单: 停滞提醒.map(x => x.名),
        久未更新名单: 久未更新.map(x => x.名),
        跨日名单,
        待核对名单,
        待归档名单,
        暗线到期名单,
        缺档名单,
        立场待开局名单,
        待回应交汇名单: 待回应交汇.map(x => x.名),
        强制结账名单: 强制结账.map(x => x.名),
        同域换场名单,
        幕后唤醒名单,
    });
    if (!判定.运行) {
        return { 判定, 强制结账, activeOffscreenCards: {} as Record<string, any>, ch2Messages: null };
    }
    const activeOffscreenCards: Record<string, any> = {};
    for (const n of activeOffscreenNames) {
        if (offData.offscreenCards[n]) activeOffscreenCards[n] = offData.offscreenCards[n];
    }
    const { messages: ch2Messages } = buildOffscreenMessages({
        offscreenNames: activeOffscreenNames,
        offscreenCards: activeOffscreenCards,
        offscreenTrace: offData.offscreenTrace,
        暗线行动簿: offData.暗线行动簿,
        worldbook: offData.offscreenWorldbook.文本,
        烟火保密动态: offData.offscreen烟火保密动态,
        currentStoryTime: data.剧情时间,
        targetStoryTime,
        storySpan: ch2Span ? ch2Span.文本 : '跳过（无时间）',
        极短跨度: ch2极短,
        停滞提醒,
        待回应交汇,
        幕后自主度,
        强制结账,
        久未更新,
        同地幕后分组,
        远程传信候选,
        已知场所表: offData.已知场所表,
        立场待开局名单,
        本轮唤醒名单: 幕后唤醒名单,
        playerName: offData.playerName,
        playerDescription: offData.playerDescription,
        自定义段: offData.自定义段,
        展开宏: offData.展开宏,
    });
    return { 判定, 强制结账, activeOffscreenCards, ch2Messages };
}

const 恋爱回退字段 = [
    '好感值', '情欲值', '好感阶段', '情欲阶段', '名分', '恋爱标签', '恋爱态度', '恋爱开局',
    '情感倾向', '好感日涨', '上次互动日期', '恋爱基准日期', 事件结算键,
] as const;
const 恋爱动向行 = /名分→|情感倾向→|好感[+−]|情欲[+−]|(?:好感|情欲|名分)开局/;
const 恋爱行首 = /^(?:好感开局|情欲开局|名分开局|好感[+−]|情欲[+−]|名分→|情感倾向→)/;
const 立场回退字段 = [
    立场值键, 立场档键, 立场基准日期键, 立场上次互动日期键, 立场日涨键, 立场待重判键, 立场依据键,
    已照面键, 事件结算键,
] as const;

/** 高冲击候选：非恋爱立场强度=大、恋爱关系定性变化、活跃角色新标已故 */
function 构造高冲击候选(parsed: any, oldNpcMap: Record<string, any>, 新已故者: readonly string[]) {
    const out: Array<{ 键: string; npc: string; 类型: string }> = [];
    const 已见 = new Set<string>();
    const 加 = (键: string, npc: string, 类型: string) => {
        if (已见.has(键)) return;
        已见.add(键);
        out.push({ 键, npc, 类型 });
    };
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const { 名, 卡 } of 认出NPC(parsed)) {
            const 曾用 = String(卡?.['曾用名'] ?? '').split(/[、,，；;/|]/).map(s => s.trim()).filter(Boolean);
            const 旧 = oldNpcMap?.[名] ?? 曾用.map(n => oldNpcMap?.[n]).find(x => x && typeof x === 'object');
            if (!旧 || typeof 旧 !== 'object' || 是已故(旧) || 是休眠(旧)) continue;
            const 旧恋爱 = 是恋爱对象(旧);
            if (!旧恋爱) {
                const 原始 = 卡?.['立场事件'];
                const 事件们 = Array.isArray(原始) ? 原始 : (原始 && typeof 原始 === 'object' ? [原始] : []);
                // 与 立场规则 同口径：折算出有效事件、必须有依据、强度=大（9 分）
                if (事件们.some((e: any) => {
                    if (!e || typeof e !== 'object' || !String(e['依据'] ?? '').trim()) return false;
                    const 折 = 折算立场事件(e);
                    return !!折 && 折.分值 >= (立场分值表['大'] ?? 9);
                })) {
                    加(`立场:${名}`, 名, '非恋爱立场大幅跃迁（强度=大）');
                }
            } else {
                const 原始 = 卡?.['恋爱事件'];
                const 事件们 = Array.isArray(原始) ? 原始 : (原始 && typeof 原始 === 'object' ? [原始] : []);
                const 定性事件 = 事件们.some((e: any) => e && typeof e === 'object' && (
                    ['开局', '名分'].includes(String(e['轴'] ?? '').trim())
                    || ['确认关系', '婚约', '结婚', '无恋爱的性关系', '分手', '离婚'].includes(String(e['类型'] ?? '').trim())
                ));
                const 新名分 = String(卡?.['名分'] ?? '').trim();
                if (定性事件 || (新名分 && 新名分 !== String(旧['名分'] ?? '').trim())) {
                    加(`恋爱:${名}`, 名, '恋爱关系定性变化（名分/关系定性）');
                }
            }
        }
    }
    for (const 名 of 新已故者) {
        const 旧 = oldNpcMap?.[名];
        if (旧 && typeof 旧 === 'object' && !是已故(旧)) 加(`已故:${名}`, 名, '活跃角色新标已故');
    }
    return out;
}

/** 应用高冲击复核命中：只告警，或按处置回退对应耦合字段 */
function 应用高冲击复核(params: {
    结果: 防全知质检结果 | null;
    处置: '自动回退' | '仅告警';
    oldNpcMap: Record<string, any>;
    newNpcMap: Record<string, any>;
    摘要已故?: string[];
    inSceneHint?: readonly string[];
}): string[] {
    const 命中 = params.结果?.高冲击命中 ?? [];
    if (命中.length === 0) return [];
    const 同场集 = new Set(params.inSceneHint ?? []);
    const 备注: string[] = [];
    for (const h of 命中) {
        备注.push(`[高冲击复核] 「${h.npc}」${h.类型}：正文未找到实质依据（概率${Math.round(h.概率 * 100)}%，置信度${Math.round(h.置信度 * 100)}%）`);
        if (params.处置 !== '自动回退') continue;
        const 新 = params.newNpcMap?.[h.npc];
        const 曾用 = String(新?.['曾用名'] ?? '').split(/[、,，；;/|]/).map(s => s.trim()).filter(Boolean);
        const 旧 = params.oldNpcMap?.[h.npc] ?? 曾用.map(n => params.oldNpcMap?.[n]).find(x => x && typeof x === 'object');
        if (!旧 || !新 || typeof 旧 !== 'object' || typeof 新 !== 'object') continue;
        if (h.键.startsWith('立场:')) {
            const 本轮在场 = 别名们(h.npc, 新).some(n => 同场集.has(n)) || 别名们(h.npc, 旧).some(n => 同场集.has(n));
            for (const k of 立场回退字段) {
                if (k === 已照面键 && 本轮在场) continue;
                if (旧[k] === undefined) delete 新[k]; else 新[k] = klona(旧[k]);
            }
            备注.push(`[高冲击回退] 「${h.npc}」立场耦合字段已回退`);
        } else if (h.键.startsWith('恋爱:')) {
            for (const k of 恋爱回退字段) {
                if (旧[k] === undefined) delete 新[k]; else 新[k] = klona(旧[k]);
            }
            // 近期关键事件只剔除恋爱回合写入的动向行（同段里的其它合法事件保留）
            const 新串 = String(新['近期关键事件'] ?? '').trim();
            if (新串) {
                const 旧串 = String(旧['近期关键事件'] ?? '').trim();
                if (恋爱行首.test(新串) && !旧串) {
                    // 仅当旧卡原本没有近期关键事件且整段就是恋爱回合动向行时直接清空；
                    // 若依据里自带「；」但旧串非空（追加模式），交由下方分段保留非恋爱动向行
                    delete 新['近期关键事件'];
                } else if (恋爱行首.test(新串) && 旧串 && !新串.includes(旧串)) {
                    // 兼容旧结构：单条恋爱动向行整段覆盖
                    新['近期关键事件'] = 旧串;
                } else {
                    const 余 = 拆列表条目(新串).filter(s => !恋爱动向行.test(s)).join('；');
                    if (!余) {
                        if (旧串) 新['近期关键事件'] = 旧串; else delete 新['近期关键事件'];
                    } else if (余 !== 新串) {
                        新['近期关键事件'] = 余;
                    }
                }
            }
            备注.push(`[高冲击回退] 「${h.npc}」恋爱耦合字段已回退`);
        } else if (h.键.startsWith('已故:')) {
            for (const k of [已故键, 死亡原因键, 死亡时间键, 休眠键]) {
                if (旧[k] === undefined) delete 新[k]; else 新[k] = klona(旧[k]);
            }
            if (params.摘要已故) {
                const 位 = params.摘要已故.indexOf(h.npc);
                if (位 >= 0) params.摘要已故.splice(位, 1);
            }
            备注.push(`[高冲击回退] 「${h.npc}」已故标记已回退`);
        }
    }
    return 备注;
}

function 等待在途更新(): Promise<void> { return activeUpdatePromise ?? Promise.resolve(); }
function 取消幕后更新(): void {
    generation++;
    for (const hook of cancelHooks) { try { hook(); } catch { /* 忽略取消钩子异常 */ } }
    useUpdatingStore().cancel('幕后');
}
function 当前更新锚点(): number | null { return activeAnchor; }
function 切分支应忽略(
    messageId: number | undefined,
    state: { activeAnchor: number | null; loadedAnchor: number; slowStep: boolean; lastMessageId: number },
): boolean {
    if (typeof messageId !== 'number' || !Number.isFinite(messageId)) return false;
    if (state.loadedAnchor >= messageId) return false;
    if (state.activeAnchor !== null) return messageId > state.activeAnchor;
    return state.slowStep && messageId > 0 && messageId >= state.lastMessageId;
}

async function updateNpcStates(host: Host, force = false) {
    if (isUpdating) { console.warn('[彼方] 上一次更新尚未完成, 已跳过本次更新'); return; }
    isUpdating = true;
    let done = false;
    const task = (async () => {
        const run = ++generation, originChatId = host.chat.currentChatId();
        const timing = { start: Date.now(), 前置: 0, 世界书: 0, 前置决策: 0, 请求: 0, 请求次数: 0, 解析应用: 0, 防全知质检: 0, 收尾: 0 };
        const 本轮备注: string[] = [];
        const debugStore = useDebugStore(), updatingStore = useUpdatingStore();
        const abortSignal = updatingStore.start('正在分析最近楼层…', '幕后');
        const 已切聊天 = () => originChatId !== null && host.chat.currentChatId() !== originChatId;
        const 检查有效 = () => {
            if (!abortSignal.aborted && generation === run && !已切聊天()) return;
            const err = Error(已切聊天() ? '聊天已切换，旧任务结果不写入当前聊天' : '更新已中断或楼层已变动');
            err.name = '失效更新';
            throw err;
        };
        let parsed = null, parseError: Error | null = null, logAnchorFloor: number | undefined, logChanged: number | undefined, hasActiveLog = false;
        try {
            const settings = getSettings(host);
            设提示条模式(settings.更新.提示条模式);
            if (!settings.接口.地址 || !settings.接口.模型) {
                toastWarning('彼方: 尚未配置接口地址或模型, 请先在设置中完成配置', '彼方');
                return;
            }
            const 输入 = await 收集本轮输入({ host, settings, force, timing, debugStore, signal: abortSignal, onAnchor: a => { activeAnchor = a; } });
            if (!输入) return;
            hasActiveLog = true;
            检查有效();
            const { data, messages, playerName, recent, storySpan, inSceneHint, 本轮唤醒名单, 双通道 } = 输入;
            const 本轮决策摘要 = [...(输入.决策摘要 ?? [])];
            const 生理走副接口 = isPhysioSubApiActive(settings);
            const 跳过生理副 = 生理走副接口 && Boolean(输入.决策路由?.跳过生理副接口);
            if (跳过生理副) {
                const 原因 = 输入.决策路由?.跳过生理副接口原因 || '决策门控判定无需调用';
                console.info(`[彼方·决策模型] 已跳过生理副接口：${原因}`);
                本轮备注.push(`[决策门控] 跳过生理副接口：${原因}`);
            }
            logAnchorFloor = recent[recent.length - 1]?.message_id;
            const 走双通道 = settings.更新.双通道隔离 !== false && Boolean(双通道);
            const 节流跳过集 = new Set<string>();
            let subPhysioParsed: Record<string, any> | null = null, 副耗时 = 0;
            let ch1耗时 = 0, ch1次数 = 0, ch2耗时 = 0, ch2次数 = 0, ch2状态 = '', ch2模式: '并行' | '串行' = '串行';

            if (走双通道 && 双通道) {
                let ch1RawResponse = '';
                let parsed2: Record<string, any> | null = null;
                let ch2RequestLog = '';
                let ch2ResponseLog = '';
                const 幕后自主度: 幕后自主度 = settings.更新.幕后自主度 ?? '活水';
                const 幕后接口 = 解析幕后通道接口(settings);
                const 幕后请求选项 = 幕后接口 ? { 接口: 幕后接口.接口, 标签: `幕后通道(${幕后接口.预设名})` } : {};
                const 幕后预设注 = 幕后接口 ? ` · 预设:${幕后接口.预设名}` : '';
                const 预备并行 = (双通道.offscreenData?.已有权威时间 && 双通道.pureOffscreenNames.length > 0 && 双通道.offscreenData.跨度基准时刻)
                    ? 准备幕后通道任务({
                        data,
                        offData: 双通道.offscreenData!,
                        activeOffscreenNames: 双通道.pureOffscreenNames,
                        targetStoryTime: 双通道.offscreenData!.跨度基准时刻,
                        force,
                        幕后自主度,
                    })
                    : null;
                const 启动并行通道2 = Boolean(预备并行?.判定.运行 && 预备并行.ch2Messages);

                const ch1Task = 请求并校验({
                    messages: 双通道.onSceneMessages,
                    预填充: settings.更新.预填充,
                    现有卡: 双通道.onSceneCards,
                    名单: 双通道.onSceneNames,
                    玩家名: playerName,
                    自动建档: settings.更新.自动建档 !== false,
                    生理监测: 生理走副接口 ? false : settings.更新.生理监测,
                    signal: abortSignal,
                    最多尝试: (settings.更新.重试次数 ?? 2) + 1,
                    发请求: (msgs, opts) => { 检查有效(); return chatCompletion(host, msgs, { ...opts, timeoutMs: 180_000 }); },
                    记日志: partial => {
                        if (typeof partial?.response === 'string') ch1RawResponse = partial.response;
                        if (!已切聊天()) debugStore.record(partial);
                    },
                    报进度: 文字 => { updatingStore.message = 启动并行通道2 ? `[双通道并行] ${文字}` : `[通道1/在场] ${文字}`; },
                    记录请求统计: 统计 => { ch1耗时 = 统计.请求耗时; ch1次数 = 统计.请求次数; timing.请求 = ch1耗时; timing.请求次数 = ch1次数; },
                });

                const 需要伴随并发 = (生理走副接口 && !跳过生理副) || 启动并行通道2;
                let ch1Result: Awaited<typeof ch1Task>;
                let ch2ParallelSettled: PromiseSettledResult<Awaited<ReturnType<typeof 请求并校验>>> | null = null;

                if (需要伴随并发) {
                    const sideAbort = new AbortController();
                    const forwardAbort = () => sideAbort.abort();
                    if (abortSignal.aborted) sideAbort.abort();
                    else abortSignal.addEventListener('abort', forwardAbort, { once: true });
                    const watchedMain = ch1Task.catch(err => { sideAbort.abort(); throw err; });
                    const subTask = (生理走副接口 && !跳过生理副)
                        ? (() => {
                            const 副开始 = Date.now();
                            return 请求生理副模型({ host, settings, data, recent, force, storySpan, signal: sideAbort.signal })
                                .finally(() => { 副耗时 = Date.now() - 副开始; });
                        })()
                        : null;
                    let ch2Task: ReturnType<typeof 请求并校验> | null = null;
                    if (启动并行通道2 && 预备并行?.ch2Messages) {
                        ch2模式 = '并行';
                        const 命中阻力 = 预备并行.强制结账.filter(x => x.阻力签);
                        if (命中阻力.length > 0) {
                            本轮备注.push(`[幕后阻力签] ${命中阻力.map(x => `${x.名}→${x.阻力签}`).join('；')}`);
                        }
                        ch2RequestLog = 格式化消息日志(预备并行.ch2Messages);
                        ch2Task = 请求并校验({
                            messages: 预备并行.ch2Messages,
                            预填充: settings.更新.预填充,
                            现有卡: 预备并行.activeOffscreenCards,
                            名单: 双通道.pureOffscreenNames,
                            玩家名: playerName,
                            自动建档: false,
                            生理监测: false,
                            signal: sideAbort.signal,
                            最多尝试: (settings.更新.重试次数 ?? 2) + 1,
                            发请求: async (msgs, opts) => {
                                检查有效();
                                const raw = await chatCompletion(host, msgs, { ...opts, ...幕后请求选项, timeoutMs: 180_000 });
                                return 补齐幕后载荷标记(raw);
                            },
                            记日志: partial => {
                                if (typeof partial?.response === 'string') ch2ResponseLog = partial.response;
                            },
                            报进度: () => { /* 并行态由通道 1 统一播报进度 */ },
                            记录请求统计: 统计 => { ch2耗时 = 统计.请求耗时; ch2次数 = 统计.请求次数; },
                        });
                    }
                    try {
                        const [mainSettled, subSettled, ch2Settled] = await Promise.allSettled([
                            watchedMain,
                            subTask ?? Promise.resolve(null),
                            ch2Task ?? Promise.resolve(null),
                        ]);
                        检查有效();
                        if (mainSettled.status === 'rejected') { parseError = toErr(mainSettled.reason); throw mainSettled.reason; }
                        ch1Result = mainSettled.value;
                        if (subTask) {
                            if (subSettled.status === 'fulfilled') subPhysioParsed = subSettled.value;
                            else console.warn('[彼方·生理副接口] 并行任务异常（已忽略，主模型照常落盘）:', subSettled.reason);
                        }
                        if (ch2Task) ch2ParallelSettled = ch2Settled as PromiseSettledResult<Awaited<ReturnType<typeof 请求并校验>>>;
                    } finally {
                        abortSignal.removeEventListener('abort', forwardAbort);
                    }
                } else {
                    try { ch1Result = await ch1Task; } catch (error) { parseError = toErr(error); throw error; }
                    检查有效();
                }

                const parsed1 = ch1Result.parsed;
                const 解析时刻 = parseStoryTimeRange(parsed1?.['剧情时间']);
                const targetStoryTime = (解析时刻.text && 解析时刻.endTs !== null)
                    ? 解析时刻.text
                    : (双通道.offscreenData?.跨度基准时刻 || data.剧情时间 || '');
                const 新已故集 = 提取新已故名集(parsed1?.['已故NPC'], data.NPC ?? {});
                const activeOffscreenNames = 双通道.pureOffscreenNames.filter(n => !新已故集.has(n));

                if (ch2ParallelSettled) {
                    if (ch2ParallelSettled.status === 'fulfilled') {
                        parsed2 = ch2ParallelSettled.value.parsed;
                        ch2状态 = `完成 ${secs(ch2耗时)}s(${ch2次数}次)`;
                    } else {
                        const err = ch2ParallelSettled.reason;
                        if (abortSignal.aborted || 已切聊天() || (err instanceof Error && err.name === '失效更新')) throw err;
                        const msg = err instanceof Error ? err.message : String(err);
                        console.warn('[彼方·双通道] 通道 2（纯幕后）失败，已降级保留通道 1 结果:', err);
                        本轮备注.push(`[双通道·幕后降级] 通道 2 失败（已保留通道 1 结果，跳过 ${activeOffscreenNames.length} 人）：${msg.slice(0, 120)}`);
                        for (const n of activeOffscreenNames) 节流跳过集.add(n);
                        ch2状态 = '降级跳过';
                        ch2ResponseLog = `（降级跳过，错误：${msg}）`;
                    }
                } else if (activeOffscreenNames.length > 0 && 双通道.offscreenData) {
                    const 预备串行 = 准备幕后通道任务({
                        data,
                        offData: 双通道.offscreenData,
                        activeOffscreenNames,
                        targetStoryTime,
                        force,
                        幕后自主度,
                        ch1Parsed: parsed1,
                    });
                    if (!预备串行.判定.运行 || !预备串行.ch2Messages) {
                        for (const n of activeOffscreenNames) 节流跳过集.add(n);
                        本轮备注.push(`[双通道·幕后节流] ${预备串行.判定.原因}（跳过 ${activeOffscreenNames.length} 人）`);
                        ch2状态 = `节流跳过(${预备串行.判定.原因})`;
                        ch2RequestLog = `（未发送：${预备串行.判定.原因}；跳过 ${activeOffscreenNames.join('、')}）`;
                        ch2ResponseLog = `（节流跳过：${预备串行.判定.原因}）`;
                        console.info(`[彼方·双通道] 通道 2 节流跳过：${预备串行.判定.原因}（${activeOffscreenNames.length} 人）`);
                    } else {
                        const 命中阻力 = 预备串行.强制结账.filter(x => x.阻力签);
                        if (命中阻力.length > 0) {
                            本轮备注.push(`[幕后阻力签] ${命中阻力.map(x => `${x.名}→${x.阻力签}`).join('；')}`);
                        }
                        ch2RequestLog = 格式化消息日志(预备串行.ch2Messages);
                        try {
                            const ch2Res = await 请求并校验({
                                messages: 预备串行.ch2Messages,
                                预填充: settings.更新.预填充,
                                现有卡: 预备串行.activeOffscreenCards,
                                名单: activeOffscreenNames,
                                玩家名: playerName,
                                自动建档: false,
                                生理监测: false,
                                signal: abortSignal,
                                最多尝试: (settings.更新.重试次数 ?? 2) + 1,
                                发请求: async (msgs, opts) => {
                                    检查有效();
                                    const raw = await chatCompletion(host, msgs, { ...opts, ...幕后请求选项, timeoutMs: 180_000 });
                                    return 补齐幕后载荷标记(raw);
                                },
                                记日志: partial => {
                                    if (typeof partial?.response === 'string') ch2ResponseLog = partial.response;
                                },
                                报进度: 文字 => { updatingStore.message = `[通道2/幕后] ${文字}`; },
                                记录请求统计: 统计 => { ch2耗时 = 统计.请求耗时; ch2次数 = 统计.请求次数; },
                            });
                            检查有效();
                            parsed2 = ch2Res.parsed;
                            ch2状态 = `完成 ${secs(ch2耗时)}s(${ch2次数}次)`;
                        } catch (err) {
                            if (abortSignal.aborted || 已切聊天() || (err instanceof Error && err.name === '失效更新')) throw err;
                            const msg = err instanceof Error ? err.message : String(err);
                            console.warn('[彼方·双通道] 通道 2（纯幕后）失败，已降级保留通道 1 结果:', err);
                            本轮备注.push(`[双通道·幕后降级] 通道 2 失败（已保留通道 1 结果，跳过 ${activeOffscreenNames.length} 人）：${msg.slice(0, 120)}`);
                            for (const n of activeOffscreenNames) 节流跳过集.add(n);
                            ch2状态 = '降级跳过';
                            ch2ResponseLog = `（降级跳过，错误：${msg}）`;
                        }
                    }
                } else {
                    ch2状态 = '无纯幕后角色';
                    ch2RequestLog = '（本轮无纯幕后活跃角色）';
                    ch2ResponseLog = '（未触发）';
                }

                timing.请求 = ch2模式 === '并行' ? Math.max(ch1耗时, ch2耗时) : ch1耗时 + ch2耗时;
                timing.请求次数 = ch1次数 + ch2次数;
                parsed = 白名单合并双通道(parsed1, parsed2, activeOffscreenNames);
                const 拼接请求 = `══════ 通道 1 · 涉正文/在场（${双通道.onSceneNames.length} 人）══════\n${格式化消息日志(双通道.onSceneMessages)}\n\n══════ 通道 2 · 纯幕后物理隔离（${activeOffscreenNames.length} 人 · ${ch2模式}${幕后预设注} · ${ch2状态}）══════\n${ch2RequestLog}`;
                const 拼接响应 = `══════ 通道 1 响应 ══════\n${ch1RawResponse || JSON.stringify(parsed1)}\n\n══════ 通道 2 响应（${ch2模式}${幕后预设注} · ${ch2状态}）══════\n${ch2ResponseLog || (parsed2 ? JSON.stringify(parsed2) : '（无）')}`;
                if (!已切聊天()) debugStore.record({ time: Date.now(), request: 拼接请求, response: 拼接响应 });
            } else {
                if (输入.幕后阻力备注?.length) 本轮备注.push(...输入.幕后阻力备注);
                const mainTask = 请求并校验({
                    messages, 预填充: settings.更新.预填充, 现有卡: data.NPC ?? {}, 名单: data.名单 ?? [], 玩家名: playerName,
                    自动建档: settings.更新.自动建档 !== false, 生理监测: 生理走副接口 ? false : settings.更新.生理监测,
                    signal: abortSignal, 最多尝试: (settings.更新.重试次数 ?? 2) + 1,
                    发请求: (msgs, opts) => { 检查有效(); return chatCompletion(host, msgs, { ...opts, timeoutMs: 180_000 }); },
                    记日志: partial => { if (!已切聊天()) debugStore.record(partial); },
                    报进度: 文字 => { updatingStore.message = 文字; },
                    记录请求统计: 统计 => { timing.请求 = 统计.请求耗时; timing.请求次数 = 统计.请求次数; },
                });
                let 请求结果;
                if (生理走副接口 && !跳过生理副) {
                    const 副开始 = Date.now();
                    const subAbort = new AbortController();
                    const forwardAbort = () => subAbort.abort();
                    if (abortSignal.aborted) subAbort.abort();
                    else abortSignal.addEventListener('abort', forwardAbort, { once: true });
                    const watchedMain = mainTask.catch(err => { subAbort.abort(); throw err; });
                    const subTask = 请求生理副模型({ host, settings, data, recent, force, storySpan, signal: subAbort.signal })
                        .finally(() => { 副耗时 = Date.now() - 副开始; });
                    try {
                        const [mainSettled, subSettled] = await Promise.allSettled([watchedMain, subTask]);
                        检查有效();
                        if (mainSettled.status === 'rejected') { parseError = toErr(mainSettled.reason); throw mainSettled.reason; }
                        请求结果 = mainSettled.value;
                        if (subSettled.status === 'fulfilled') subPhysioParsed = subSettled.value;
                        else console.warn('[彼方·生理副接口] 并行任务异常（已忽略，主模型照常落盘）:', subSettled.reason);
                    } finally {
                        abortSignal.removeEventListener('abort', forwardAbort);
                    }
                } else {
                    try { 请求结果 = await mainTask; } catch (error) { parseError = toErr(error); throw error; }
                    检查有效();
                }
                parsed = 请求结果.parsed;
            }
            const applyStart = Date.now();
            const { 数据: newData, 摘要 } = applyUpdate(data, parsed, playerName, settings.更新.自动建档 !== false, settings.更新.生理监测, subPhysioParsed, inSceneHint, 生理走副接口, logAnchorFloor, 节流跳过集);
            logChanged = 摘要.更新.length;
            timing.解析应用 = Date.now() - applyStart;
            if (isDecisionApiActive(settings) && settings.决策?.防全知质检) {
                const antiStart = Date.now();
                const 处置 = settings.决策?.防全知处置 ?? '自动回退';
                const 远端联系人 = Object.entries(输入.决策路由?.在场判定 ?? {})
                    .filter(([, v]) => v === '远端联络').map(([n]) => n);
                const 高冲击候选 = 构造高冲击候选(parsed, data.NPC ?? {}, 摘要.已故);
                const 质检结果 = await 执行后置防全知质检({
                    settings, reply: 输入.reply, playerContext: 输入.playerContext,
                    updatedNames: 摘要.更新, inSceneHint, oldNpcMap: data.NPC ?? {}, newNpcMap: newData.NPC ?? {},
                    远端联系人, 高冲击候选,
                    signal: abortSignal,
                });
                timing.防全知质检 = Date.now() - antiStart;
                const 处置结果 = 应用防全知质检结果({
                    质检结果, 处置,
                    oldNpcMap: data.NPC ?? {}, newNpcMap: newData.NPC ?? {},
                });
                if (处置结果.备注.length > 0) 本轮备注.push(...处置结果.备注);
                本轮决策摘要.push(格式化防全知质检摘要(质检结果, 处置));
                const 高冲击笔记 = 应用高冲击复核({
                    结果: 质检结果, 处置,
                    oldNpcMap: data.NPC ?? {}, newNpcMap: newData.NPC ?? {}, 摘要已故: 摘要.已故, inSceneHint,
                });
                if (高冲击笔记.length > 0) {
                    本轮备注.push(...高冲击笔记);
                    本轮决策摘要.push(`高冲击复核：${高冲击笔记.length} 条`);
                }
            }
            const 合并备注 = [...(debugStore.log?.备注 ?? []), ...本轮备注];
            debugStore.record({ time: Date.now(), updatedNpcs: 摘要.更新, removedNpcs: 摘要.移除, 备注: 合并备注, 决策摘要: 本轮决策摘要 });
            const finalizeStart = Date.now(), anchorFloor = recent[recent.length - 1].message_id, filter = 正文过滤(settings.标签);
            newData.处理到楼层 = anchorFloor;
            newData.清空层 = 0;
            newData.NPC = 记录提及(newData.NPC ?? {}, recent, filter, newData.剧情时间 ?? '').NPC;
            const 沉寂阈值 = settings.更新.自动休眠楼层 ?? 0;
            if (沉寂阈值 > 0) {
                const 休眠结果 = 自动沉寂休眠NPC(newData.NPC, anchorFloor, 沉寂阈值, {
                    剧情时间: newData.剧情时间 ?? '', 阈值天数: settings.更新.自动休眠天数 ?? 0,
                    跳过名: new Set([...(本轮唤醒名单 ?? []), ...(输入.幕后唤醒名单 ?? []), ...(摘要.唤醒 ?? [])]),
                });
                if (休眠结果.休眠.length > 0) {
                    newData.NPC = 休眠结果.NPC;
                    console.info(`[彼方] 连续超过 ${沉寂阈值} 楼未提及（无待续承诺且非恋爱对象），已自动沉寂休眠: ${休眠结果.休眠.join('、')}`);
                }
            }
            检查有效();
            const 提交结果 = 提交下一份(host, newData, '本轮状态没能存进楼层(楼层可能已被删除或变量写入失败)', {
                锚点楼层: anchorFloor, 处理到楼层: anchorFloor, 消费清空层: true, 允许覆盖更新快照: false,
            });
            if (!提交结果.ok) {
                const 冲突楼层 = 锚点之后的快照楼层(host, anchorFloor);
                const 说明 = 冲突楼层.length > 0
                    ? `本轮结果因手动修改未保存: 楼层 #${冲突楼层.join('、#')} 上有更新的快照, 本轮锚点 #${anchorFloor} 之后已有它。界面已回到上一次保存的状态。`
                    : `本轮状态没能存进楼层 #${anchorFloor}(楼层可能已被删除或变量写入失败), 界面已回到上一次保存的状态, 请重新更新一次。`;
                debugStore.record({ time: Date.now(), error: 说明, 备注: debugStore.log?.备注 ?? [] });
                host.toast.warn(`彼方: ${说明}`, '彼方');
            } else if (!已切聊天() && settings.更新.世界书写入 !== '关闭') {
                const 最新正文 = recent.length > 0 ? filter(recent[recent.length - 1].message ?? '') : '';
                const 最新提及 = 最新正文
                    ? Object.entries(newData.NPC ?? {}).filter(([名, 卡]) => 提及名字们(名, 卡).some(n => 名字出现(最新正文, n))).map(([名]) => 名)
                    : [];
                const 判定 = 输入.决策路由?.在场判定;
                const 同场名单 = 判定
                    ? 最新提及.filter(名 => {
                        const 判 = 别名们(名, newData.NPC?.[名]).map(n => 判定[n]).find(Boolean);
                        return 判 !== '仅提及' && 判 !== '远端联络';
                    })
                    : 最新提及;
                await syncNpcStatesWorldbook(host, newData, settings.更新.世界书写入, { 未回票: 摘要.未回票, 生理监测: settings.更新.生理监测, 同场名单 }).catch(error => 报告世界书失败(host, error));
            }
            timing.收尾 = Date.now() - finalizeStart;
            const 决策耗时段 = `${timing.前置决策 > 0 ? ` + 前置决策 ${secs(timing.前置决策)}s` : ''}`;
            const 质检耗时段 = `${timing.防全知质检 > 0 ? ` + 防全知质检 ${secs(timing.防全知质检)}s` : ''}`;
            const 副耗时段 = 生理走副接口 ? (跳过生理副 ? ' + 生理副接口(门控跳过)' : ` + 生理副接口 ${secs(副耗时)}s(与主接口并行)`) : '';
            const 请求耗时段 = 走双通道
                ? `双通道请求[${ch2模式}] ${secs(timing.请求)}s[通道1 ${secs(ch1耗时)}s(${ch1次数}次) / 通道2 ${ch2状态}]`
                : `主接口请求 ${secs(timing.请求)}s(${timing.请求次数}次)`;
            console.info(`[彼方] 本次更新总耗时 ${secs(Date.now() - timing.start)}s = 前置 ${secs(timing.前置)}s + 世界书 ${secs(timing.世界书)}s${决策耗时段} + ${请求耗时段}${副耗时段} + 解析应用 ${secs(timing.解析应用)}s${质检耗时段} + 收尾 ${secs(timing.收尾)}s`);
            console.info(`[彼方] 幕后NPC状态更新完成: ${摘要.更新.join('、') || '(本次无重要NPC变化)'}`);
            if (提交结果.ok) toastSuccess(摘要.更新.length > 0 ? `彼方: 已更新 ${摘要.更新.length} 个NPC的幕后状态` : '彼方: 本次没有重要NPC的幕后状态变化', '彼方');
        } catch (error) {
            if (已切聊天()) { console.info('[彼方] 聊天已切换，旧聊天的在途更新结果已丢弃，未写入当前聊天'); return; }
            if (abortSignal.aborted || generation !== run || (error instanceof Error && error.name === '失效更新')) {
                console.warn(`[彼方] 更新被中断: 已进行 ${secs(Date.now() - timing.start)}s(主接口请求 ${timing.请求次数} 次, 累计 ${secs(timing.请求)}s)`);
                if (hasActiveLog) debugStore.record({ time: Date.now(), error: '', 备注: ['用户中断了本次更新或楼层已变动(不是失败)'] });
                toastInfo('彼方: 更新已中断', '彼方');
                return;
            }
            console.error('[彼方] 更新失败:', error);
            const s = getSettings(host), stack = error instanceof Error ? (error.stack ?? '') : '', message = error instanceof Error ? error.message : String(error);
            const detail = [
                '[彼方] 更新失败', `阶段: ${parseError && parsed === null ? 'JSON 解析' : '接口调用/其他'}`,
                `耗时: 总 ${secs(Date.now() - timing.start)}s(前置 ${secs(timing.前置)}s / 世界书 ${secs(timing.世界书)}s / 主接口请求 ${secs(timing.请求)}s×${timing.请求次数}次 / 解析应用 ${secs(timing.解析应用)}s)`,
                `接口: ${maskBaseUrl(s.接口.地址) || '(未填)'} / 模型: ${s.接口.模型 || '(未选)'} / 最大token: ${s.接口.最大token}`,
                `错误: ${message}`, ...(stack ? ['堆栈:', stack] : []),
            ].join('\n');
            hasActiveLog = true;
            debugStore.record({ time: Date.now(), error: detail });
            toastError(message, '彼方更新失败');
        } finally {
            done = true; isUpdating = false; activeUpdatePromise = null; activeAnchor = null; updatingStore.stop('幕后');
            const 当前日志 = hasActiveLog && !已切聊天() ? debugStore.log : null;
            if (当前日志) {
                const 写成功 = 写入日志(host, {
                    时间: 当前日志.time, 请求: 当前日志.request, 响应: 当前日志.response, 错误: 当前日志.error,
                    ...(logAnchorFloor !== undefined ? { 楼层: logAnchorFloor } : {}), ...(logChanged !== undefined ? { 变更数: logChanged } : {}),
                    ...(当前日志.决策摘要?.length ? { 决策摘要: 当前日志.决策摘要 } : {}),
                    模型: 当前日志.model, replyIds: 当前日志.replyIds, replyPreview: 当前日志.replyPreview,
                    updatedNpcs: 当前日志.updatedNpcs, removedNpcs: 当前日志.removedNpcs,
                    规模: 当前日志.规模, 备注: 当前日志.备注,
                });
                if (!写成功) host.toast.warn('彼方: 日志没能存进聊天变量, 重载后这一轮的记录会消失', '彼方');
                else debugStore.同步历史(host);
            }
        }
    })();
    if (!done) activeUpdatePromise = task;
    return task;
}

export { updateNpcStates, 取消幕后更新, 注册取消钩子, 等待在途更新, 当前更新锚点, 切分支应忽略 };
