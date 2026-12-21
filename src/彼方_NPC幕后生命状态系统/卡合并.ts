// 彼方 · 卡合并：按 卡字段.ts 的合并方式把新值合入旧卡，并执行清理/判定钩子。
import { CARD_FIELDS, 字段分组表, 废弃键, 改名字段, 合并方式表, 值形态表, 不进快照的键, 上限条数表, 条目校验表, 挤出归档字段, 待归档键, 待归档上限, 此前动向键, 动向时间键, 此前动向上限, 已锁字段, 补日期字段, 是恋爱对象, 是休眠, 允许AI清空字段, 主动交汇键, 交汇追踪键, 近况余波键, 读取交汇追踪, 事件结算键, 生理已检键, 生理空检键 } from './卡字段';
import { 解析知情条目 } from './知情';
import type { NpcStateCard } from './卡字段';
import { RACE_SCALE_FIELDS, PHYSIO_FIELDS, normalizeRaceScale, 一致化生理 } from './生理规则';
import { 切区间, 区间末, 读日期文本, 开头日期, 全部日期文本, 以日期开头, 日序 } from './剧情日期';
import { 应用恋爱回合, 校验标签, 是合法情感倾向, 推算阶段 } from './恋爱规则';
import { 应用立场回合, 新建立场诊断, 立场待重判键, 立场值键, 立场档键, 立场基准日期键, 立场上次互动日期键, 立场日涨键, 立场依据键, 初始立场值, 立场格式数值, 立场推算档 } from './立场规则';
import type { 立场诊断 } from './立场规则';
import { 合并台账, 读取台账, 清理休眠台账 } from './事务台账';
import type { 台账诊断 } from './事务台账';
import _ from 'lodash';

export type 空值语义 = '跳过' | '删除';
export type 钩子档位 = '全部' | '仅清理';
export type 写入语义 = '增量' | '整份';
export type 合并语境 = {
    剧情时间: string; 写入: 写入语义; 空值: 空值语义; 钩子: 钩子档位;
    生理关闭?: boolean; 主角名?: string; 立场诊断?: 立场诊断; 本轮同场?: boolean; 本轮时刻?: number; 本轮楼层?: number; npc名?: string;
};

// ── 字符串切分 / 规范化 / 去重 / 截断原语 ──
const EVENT_SEPARATORS = '；;\n';
const EVENT_WEAK_SEPARATORS = '、,，';
const OPEN_BRACKETS = '([{（【';
const CLOSE_BRACKETS = ')]}）】';
const 非空串 = (值: unknown): string => String(值 ?? '').trim();
const 剧情今天 = (语境: 合并语境): string => 读日期文本(区间末(语境.剧情时间));
const 归一分隔词 = (text: string): string => String(text ?? '').replace(/顿号/g, '、').replace(/逗号/g, ',').replace(/分号/g, '；');

function splitListItems(text: string, separators: string, weakSeparators = ''): string[] {
    const items: string[] = [];
    let depth = 0, current = '';
    const chars = Array.from(归一分隔词(text));
    for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        if (OPEN_BRACKETS.includes(c)) depth++;
        else if (CLOSE_BRACKETS.includes(c)) depth = Math.max(0, depth - 1);
        else if (depth === 0 && (separators.includes(c) || (weakSeparators.includes(c) && 以日期开头(chars.slice(i + 1, i + 16).join(''))))) {
            items.push(current); current = ''; continue;
        }
        current += c;
    }
    items.push(current);
    return items.map(s => s.trim()).filter(Boolean);
}

export const 拆列表条目 = (text: unknown): string[] => splitListItems(String(text ?? ''), EVENT_SEPARATORS, EVENT_WEAK_SEPARATORS);
export const 拆关系条目 = (text: unknown): string[] => splitListItems(String(text ?? ''), EVENT_SEPARATORS);
const 截断条目 = (文本: string, 上限: number): string => { const 条 = 拆关系条目(文本); return 条.length > 上限 ? 条.slice(0, 上限).join('；') : 文本; };
const 去重追加 = (目标: string[], 新增: string[]): string[] => { for (const 条 of 新增) if (!目标.includes(条)) 目标.push(条); return 目标; };
const 提取事件数组 = (原始: unknown): Record<string, any>[] => Array.isArray(原始)
    ? 原始.filter(x => !!x && typeof x === 'object' && !Array.isArray(x))
    : (原始 && typeof 原始 === 'object' ? [原始 as Record<string, any>] : []);

// ── 同层重跑的幂等防重：楼层 + 事件指纹 ──
// 只按「同一楼层」防重：模型对同一段正文重报同一事件时不二次结算。
// 指纹只覆盖决定结算结果的字段，依据换说法也算新事件；列表封顶避免卡无限增长。
const 事件结算上限 = 24;
function 事件指纹(种类: '恋爱' | '立场', 楼层: number, 事件: Record<string, any>): string {
    const 键序 = 种类 === '恋爱'
        ? ['轴', '类型', '强度', '值', '好感', '情欲', '名分', '依据']
        : ['方向', '类型', '强度', '档', '依据'];
    const 原文 = 键序.map(k => String(事件?.[k] ?? '').trim()).join('\u0001');
    let h = 2166136261;
    for (let i = 0; i < 原文.length; i++) {
        h ^= 原文.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return `L${楼层}:${种类 === '恋爱' ? 'a' : 's'}:${(h >>> 0).toString(36)}`;
}
function 过滤本轮已结算(merged: NpcStateCard, 种类: '恋爱' | '立场', 事件数组: Record<string, any>[], 楼层: number | undefined): Record<string, any>[] {
    if (typeof 楼层 !== 'number' || !Number.isFinite(楼层)) return 事件数组;
    const 已有 = Array.isArray(merged[事件结算键]) ? merged[事件结算键].map((x: unknown) => String(x)) : [];
    const 集合 = new Set(已有);
    const 留下: Record<string, any>[] = [];
    let 有新增 = false;
    for (const 事件 of 事件数组) {
        const 键 = 事件指纹(种类, 楼层, 事件);
        if (集合.has(键)) continue;
        集合.add(键);
        留下.push(事件);
        有新增 = true;
    }
    if (有新增) merged[事件结算键] = [...集合].slice(-事件结算上限);
    return 留下;
}

function 条目补日期(名: string, 新值: unknown, 语境: 合并语境): unknown {
    if (语境.写入 !== '增量' || !补日期字段.includes(名) || typeof 新值 !== 'string') return 新值;
    const 今天 = 剧情今天(语境);
    const 条们 = 拆列表条目(新值);
    const 规范 = 条们.map(条 => {
        const 头 = 开头日期(条, 今天);
        return 头 ? `${头.日期} ${条.slice(头.长度).trim()}`.trim() : (今天 ? `${今天} ${条}` : 条);
    });
    return 规范.every((条, i) => 条 === 条们[i]) ? 新值 : 规范.join('；');
}

/** 回写 `人际关系` 中 `发起方` 那一条第一个逗号（全角或半角）之后的近况，其余逐字节保留。 */
export function 回写人际近况(人际关系: unknown, 发起方: string, 近况: string): string {
    const 原文 = String(人际关系 ?? ''), 目标 = 非空串(发起方), 新近况 = 非空串(近况);
    if (!原文 || !目标 || !新近况) return 原文;
    const 条们 = 拆关系条目(原文);
    const 逗号位 = (条: string) => {
        const 冒号 = 条.search(/[：:]/);
        if (冒号 < 0 || 条.slice(0, 冒号).trim() !== 目标) return -1;
        const 偏移 = 条.slice(冒号 + 1).search(/[，,]/);
        return 偏移 >= 0 ? 冒号 + 1 + 偏移 : -1;
    };
    const 目标序号 = 条们.findIndex(条 => 逗号位(条) >= 0);
    if (目标序号 < 0) return 原文;
    let 游标 = 0;
    for (let i = 0; i < 条们.length; i++) {
        const 条 = 条们[i], 位置 = 原文.indexOf(条, 游标);
        if (位置 < 0) return 原文;
        游标 = 位置 + 条.length;
        if (i === 目标序号) return `${原文.slice(0, 位置)}${条.slice(0, 逗号位(条) + 1)}${新近况}${原文.slice(游标)}`;
    }
    return 原文;
}

export function 过滤人际主角(文本: string, 主角名?: string): string {
    const 原文 = 非空串(文本);
    if (!原文) return '';
    const 禁用名 = new Set<string>(['主角']);
    if (非空串(主角名)) 禁用名.add(非空串(主角名));
    const 条们 = 拆关系条目(原文);
    if (条们.length === 0) return 原文;
    const 留下 = 条们.filter(条 => {
        const 冒号 = 条.search(/[：:]/);
        return 冒号 < 0 || !禁用名.has(条.slice(0, 冒号).trim());
    });
    return 留下.length === 条们.length ? 原文 : 留下.join('；');
}

function 事件去重列表(items: string[], 今天 = ''): string[] {
    const parse = (item: string) => {
        const 头 = 开头日期(item, 今天);
        const 去头 = String(头 ? item.slice(头.长度) : item)
            .replace(/^\s*(?:\d{1,2}:\d{2}|[子丑寅卯辰巳午未申酉戌亥][初正末]?|清晨|早间|上午|中午|午后|下午|傍晚|晚间|深夜)\s*/g, '');
        return { date: 头?.日期 ?? '', body: 去头.replace(/[\s，。！？、；;,.!?：:的了需]/g, '') };
    };
    const bigramOverlap = (a: string, b: string) => {
        if (a.length < 10 || b.length < 10) return false;
        const setA = new Set(Array.from({ length: a.length - 1 }, (_, i) => a.slice(i, i + 2)));
        const setB = new Set(Array.from({ length: b.length - 1 }, (_, i) => b.slice(i, i + 2)));
        let shared = 0;
        for (const bg of setA) if (setB.has(bg)) shared++;
        const minSize = Math.min(setA.size, setB.size);
        return shared >= 10 && minSize > 0 && shared / minSize >= 0.5;
    };
    const lcsLen = (a: string, b: string) => {
        if (!a || !b) return 0;
        let prev = new Array(b.length + 1).fill(0), longest = 0;
        for (let i = 1; i <= a.length; i++) {
            const curr = new Array(b.length + 1).fill(0);
            for (let j = 1; j <= b.length; j++) if (a[i - 1] === b[j - 1]) longest = Math.max(longest, curr[j] = prev[j - 1] + 1);
            prev = curr;
        }
        return longest;
    };
    const result: string[] = [];
    for (const item of items) {
        const candidate = parse(item);
        const idx = result.findIndex((existing: string) => {
            const prior = parse(existing);
            if (candidate.date !== prior.date) return false;
            const shorter = Math.min(candidate.body.length, prior.body.length);
            return (shorter > 0 && lcsLen(candidate.body, prior.body) / shorter >= 0.6) || bigramOverlap(candidate.body, prior.body);
        });
        if (idx === -1) result.push(item);
        else if (!candidate.date || item.length > result[idx].length) result[idx] = item;
    }
    return result;
}
const dedupeRecentEvents = (text: unknown, 今天 = ''): string => 事件去重列表(拆列表条目(text), 今天).slice(-3).join('；');

function 追加合并结果(旧值: unknown, 新值: string, 今天 = ''): { 保留: string[]; 挤出: string[] } {
    const 旧文 = 非空串(旧值), 新文 = 非空串(新值);
    const 去重后 = 事件去重列表(旧文 ? 去重追加(拆列表条目(旧文), 拆列表条目(新文)) : 拆列表条目(新文), 今天);
    return { 保留: 去重后.slice(-3), 挤出: 去重后.slice(0, -3) };
}
const 是显式空 = (名: string, 值: unknown): boolean =>
    合并方式表[名] === '台账' ? (Array.isArray(值) && 值.length === 0) : (typeof 值 === 'string' && !值.trim());

function 迁移旧字段名(卡: Record<string, any> | undefined): Record<string, any> | undefined {
    if (!卡 || typeof 卡 !== 'object') return 卡;
    let 有改动 = false;
    const 结果: Record<string, any> = { ...卡 };
    for (const [旧名, 新名] of Object.entries(改名字段)) {
        if (!(旧名 in 结果)) continue;
        const 旧值 = 非空串(结果[旧名]), 新值 = 非空串(结果[新名]);
        delete 结果[旧名];
        有改动 = true;
        if (旧值 && (!新值 || !新值.includes(旧值))) 结果[新名] = 新值 ? `${新值}；${旧值}` : 旧值;
    }
    return 有改动 ? 结果 : 卡;
}
const 往事区间正则 = /(\d{3,6}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)\s*[~～至—－–到-]\s*(\d{3,6}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)/g;
const 已并入往事 = (条: string, 往事文: string): boolean => {
    const 头 = 开头日期(条);
    if (!头) return false;
    if (全部日期文本(往事文).includes(头.日期)) return true;
    for (const [, a, b] of 往事文.matchAll(往事区间正则)) {
        const 起序 = 日序(读日期文本(a)), 止序 = 日序(读日期文本(b)), 头序 = 日序(头.日期);
        if (起序 !== null && 止序 !== null && 头序 !== null && 起序 <= 头序 && 头序 <= 止序) return true;
    }
    return false;
};

function 归档挤出(merged: NpcStateCard, 本轮往事: string, 挤出: string[]): void {
    const 往事已返回 = !!本轮往事.trim(), 旧待 = 拆关系条目(merged[待归档键]);
    const 已归档 = new Set(往事已返回 ? 旧待.filter(条 => 已并入往事(条, 本轮往事)) : []);
    if (往事已返回 && 旧待.length > 0 && 已归档.size < 旧待.length)
        console.warn(`[彼方] 模型返回了「往事」，但 ${旧待.length - 已归档.size}/${旧待.length} 条待归档里找不到对应日期 —— 保留等下一轮(超 ${待归档上限} 条兜底并入): ${旧待.filter(条 => !已归档.has(条)).join(' | ')}`);
    let 待 = 去重追加(往事已返回 ? 旧待.filter(条 => !已归档.has(条)) : [...旧待], 挤出);
    if (待.length > 待归档上限) {
        const 溢出 = 待.slice(0, 待.length - 待归档上限);
        待 = 待.slice(-待归档上限);
        const 往事条 = 拆关系条目(merged['往事']);
        const 空位 = Math.max(0, (上限条数表['往事'] ?? 0) - 往事条.length);
        const 并入 = 空位 > 0 ? 溢出.slice(Math.max(0, 溢出.length - 空位)) : [];
        const 丢弃 = 溢出.slice(0, 溢出.length - 并入.length);
        if (并入.length > 0) {
            merged['往事'] = [...往事条, ...并入].join('；');
            console.info(`[彼方] 「待归档事件」积压超 ${待归档上限} 条, ${并入.length} 条按原文并进「往事」: ${并入.join(' | ')}`);
        }
        if (丢弃.length > 0) console.warn(`[彼方] 「待归档事件」积压且「往事」已满, 丢弃 ${丢弃.length} 条: ${丢弃.join(' | ')}`);
    }
    if (待.length > 0) merged[待归档键] = 待.join('；'); else delete merged[待归档键];
}

const 往事对象键 = (条: string): string => {
    if (以日期开头(条)) return '';
    const m = 条.match(/^([^：:；;\n]{1,16})[：:]/);
    const 键 = m ? m[1].trim() : '';
    return !键 || /^\d+$/.test(键) ? '' : 键;
};
const 是往事删除体 = (条: string): boolean => {
    const 冒号 = 条.search(/[：:]/);
    if (冒号 < 0) return false;
    const 正文 = 条.slice(冒号 + 1).trim().replace(/[。！!.]+$/u, '');
    return !正文 || /^(?:无|暂无|删除|已删除|清空)$/.test(正文);
};

function 合并往事(旧值: unknown, 新值: string, 写入: 写入语义, 上限?: number): string {
    const 文本 = 非空串(新值);
    if (写入 === '整份') return 上限 ? 截断条目(文本, 上限) : 文本;
    const 旧条们 = 拆关系条目(旧值), 新条们 = 拆关系条目(文本);
    if (新条们.length === 0) return String(旧值 ?? '');
    if (旧条们.length === 0) return 上限 ? 截断条目(文本, 上限) : 文本;
    const 结果 = [...旧条们];
    let 有对象条 = false;
    for (const 新条 of 新条们) {
        const 键 = 往事对象键(新条);
        if (键) {
            有对象条 = true;
            const 索引 = 结果.findIndex(x => 往事对象键(x) === 键);
            if (是往事删除体(新条)) { if (索引 >= 0) 结果.splice(索引, 1); continue; }
            if (索引 >= 0) {
                const 按日序排序 = (列表: string[]) => 列表
                    .map(日期 => ({ 日期, 序: 日序(日期) }))
                    .sort((a, b) => (a.序 ?? Number.MAX_SAFE_INTEGER) - (b.序 ?? Number.MAX_SAFE_INTEGER));
                const 旧日期 = 按日序排序(全部日期文本(结果[索引])), 新日期 = 按日序排序(全部日期文本(新条));
                if (旧日期.length > 0 && 新日期.length > 0 && 新日期[0].序 !== null && 旧日期[0].序 !== null && 新日期[0].序 > 旧日期[0].序)
                    console.warn(`[彼方] 「往事」按对象覆盖「${键}」时丢掉了更早日期 ${旧日期[0].日期}（新值最早仅到 ${新日期[0].日期}），请确认模型已把旧里程碑合并进新句`);
                结果[索引] = 新条;
            }
            else 结果.push(新条);
        }
        else if (!结果.includes(新条)) 结果.push(新条);
    }
    if (有对象条) {
        const 新日期集 = new Set(全部日期文本(文本));
        for (let i = 结果.length - 1; 新日期集.size > 0 && i >= 0; i--) {
            const 头 = !往事对象键(结果[i]) ? 开头日期(结果[i]) : null;
            if (头 && 新日期集.has(头.日期)) 结果.splice(i, 1);
        }
    }
    for (let i = 0; 上限 && i < 结果.length && 结果.length > 上限;) {
        if (!往事对象键(结果[i])) 结果.splice(i, 1); else i++;
    }
    return (上限 && 结果.length > 上限 ? 结果.slice(0, 上限) : 结果).join('；');
}

function 按方式合(名: string, 旧值: unknown, 新值: unknown, 语境: 合并语境, 诊断?: 台账诊断): unknown {
    switch (合并方式表[名]) {
        case '追加':
            return 语境.写入 === '整份'
                ? dedupeRecentEvents(String(新值), 剧情今天(语境))
                : 追加合并结果(旧值, String(新值), 剧情今天(语境)).保留.join('；');
        case '台账': {
            const 台账 = 语境.写入 === '整份' ? 读取台账(新值) : 合并台账(读取台账(旧值), 新值, 语境.剧情时间, 诊断);
            return 台账.length > 0 ? 台账 : undefined;
        }
        case '词表':
            return 校验标签(String(新值)) || 校验标签(String(旧值 ?? '')) || undefined;
        case '按对象':
            return 合并往事(旧值, 非空串(新值), 语境.写入, 上限条数表[名]);
        default: {
            let 文本 = 非空串(新值);
            if (条目校验表[名] === '知情来源' && 语境.写入 === '增量') {
                const 解析 = 拆关系条目(文本).map(条 => ({ 条, 结果: 解析知情条目(条) }));
                const 留下 = 解析.filter(项 => 项.结果.合格).map(项 => 项.条);
                const 丢弃 = 解析.filter(项 => !项.结果.合格);
                if (丢弃.length > 0) console.warn(`[彼方] 「${名}」丢弃 ${丢弃.length} 条格式不合格的条目: ${丢弃.map(项 => `${项.条}（${项.结果.原因}）`).join(' | ')}`);
                if (留下.length === 0) return undefined;
                if (丢弃.length > 0) 文本 = 留下.join('；');
            }
            if (名 === '人际关系' && 语境.写入 === '增量') {
                const 过滤后 = 过滤人际主角(文本, 语境.主角名);
                if (过滤后 !== 文本) console.info('[彼方] 「人际关系」自动剔除混入的主角条目');
                if (!过滤后) return undefined;
                文本 = 过滤后;
            }
            // ⚠ 零截断纪律：这里**不按字符数砍**。砍半句会把"计划：取得账房钥匙；同伙：老王"
            //   变成"计划：取得账房钥匙；同伙：老" —— 意思变了，模型下一轮据此推演就是错的。
            //   长度是提示词里的**写作目标**，不是代码硬上限（见 prompts.ts 的字段说明）。
            //   "有界"只保留一种：**保留多少条**（`上限条数表` → `截断条目`，按整条丢，不切字）。
            const 上限 = 上限条数表[名];
            return 上限 ? 截断条目(文本, 上限) : 文本;
        }
    }
}

const 缩动向时间 = (t: string): string => { const 段 = 切区间(t); return 段.length >= 2 && 读日期文本(段[0]) !== 读日期文本(段[段.length - 1]) ? 段[段.length - 1] : t; };
const 缩旧动向条 = (条: string): string => 条.replace(/^\[([^\]@]+?)( @ [^\]]+)?\]/, (_, t, p = '') => `[${缩动向时间(t.trim())}${p}]`);

const 余波最大长度 = 40;
function 修剪近况余波(raw: string, 最大长度 = 余波最大长度): string {
    const 文本 = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!文本) return '';
    const 字们 = Array.from(文本);
    if (字们.length <= 最大长度) return 文本;
    const 截 = 字们.slice(0, 最大长度).join('');
    const 断句位 = Math.max(截.lastIndexOf('。'), 截.lastIndexOf('！'), 截.lastIndexOf('？'), 截.lastIndexOf('；'), 截.lastIndexOf('，'), 截.lastIndexOf('、'));
    if (断句位 >= 12) return 截.slice(0, 断句位).replace(/[，、；：,\s]+$/, '').trim();
    return 截.replace(/[，、；：,\s]+$/, '').trim();
}

const 交汇放弃词 = /放弃|不再等|不等了|算了|作罢|罢了|自己处理|自行处理|先去处理|先自己|冷下来|打消念头|不联系|不再联系/;
function 已体现放弃等待(卡: NpcStateCard): boolean {
    const 文本 = ['当前在做', '心事', '当前目标', '接下来想做']
        .map(k => String(卡?.[k] ?? '').trim())
        .filter(Boolean)
        .join(' ');
    return Boolean(文本 && 交汇放弃词.test(文本));
}

function 维护此前动向(merged: NpcStateCard, 旧在做: string, 旧位置: string, 旧动向时间: string, 当前时间: string): void {
    const 新在做 = 非空串(merged['当前在做']), 新位置 = 非空串(merged['位置']);
    const 旧时 = 缩动向时间(旧动向时间), 今时 = 缩动向时间(当前时间);
    if (Array.isArray(merged[此前动向键])) merged[此前动向键] = merged[此前动向键].map((x: unknown) => 缩旧动向条(非空串(x))).filter(Boolean);
    if (!旧在做 && 新在做) { if (今时) merged[动向时间键] = 今时; return; }
    if (!旧在做 || !新在做 || (新在做 === 旧在做 && (!旧位置 || !新位置 || 新位置 === 旧位置))) return;
    if (旧时 && 今时 && 旧时 === 今时) { merged[动向时间键] = 今时; return; }
    const 前缀 = 旧时 && 旧位置 ? `[${旧时} @ ${旧位置}] ` : 旧时 ? `[${旧时}] ` : 旧位置 ? `[${旧位置}] ` : '';
    const 旧条目 = `${前缀}${旧在做}`;
    const 历史 = Array.isArray(merged[此前动向键]) ? merged[此前动向键] : [];
    const 末条 = 历史[历史.length - 1] ?? '';
    if (旧时 && (末条.startsWith(`[${旧时}]`) || 末条.startsWith(`[${旧时} @ `))) 历史[历史.length - 1] = 旧条目;
    else if (末条 !== 旧条目) 历史.push(旧条目);
    merged[此前动向键] = 历史.slice(-此前动向上限);
    if (今时) merged[动向时间键] = 今时; else delete merged[动向时间键];
}

/** 合并一张卡（顺序契约：受孕事件→一致化生理；恋爱闸→恋爱事件；立场事件无条件删除）。 */
export function 合并(
    旧卡: NpcStateCard | null | undefined,
    新卡: Record<string, any>,
    语境: 合并语境,
    诊断?: 台账诊断,
    字段们: readonly string[] = CARD_FIELDS,
): NpcStateCard {
    const merged: NpcStateCard = { ...(旧卡 ?? {}) };
    if ((String(merged['是否怀孕'] ?? '') === 'true' || merged['是否怀孕'] === '是') && !String(merged['生理周期'] ?? '').includes('孕期')) {
        merged['生理周期'] = '孕期 孕0周+0天';
    }
    for (const 废弃 of 废弃键) delete merged[废弃];
    for (const 临时 of 不进快照的键()) delete merged[临时];
    const 迁移后 = 迁移旧字段名(merged);
    if (迁移后 !== merged) {
        for (const 键 of Object.keys(merged)) delete merged[键];
        Object.assign(merged, 迁移后);
    }
    const 迁过的新卡 = 迁移旧字段名(新卡) ?? 新卡;
    const npc名 = 非空串(语境.npc名);
    const 旧在做 = 非空串(merged['当前在做']), 旧位置 = 非空串(merged['位置']), 旧动向时间 = 非空串(merged[动向时间键]);

    const AI路径 = 语境.钩子 === '全部';
    const 生理字段 = new Set(字段分组表['生理'] ?? []);
    const 恋爱字段 = new Set(字段分组表['恋爱'] ?? []);
    const 生理关 = AI路径 && !!语境.生理关闭;
    const 恋爱关 = AI路径 && !是恋爱对象(merged);
    const 生理丢弃: string[] = [], 本轮挤出: string[] = [], 锁拦下: string[] = [];
    const 锁住 = 语境.写入 === '增量' ? new Set(已锁字段(merged)) : new Set<string>();

    for (const 名 of 字段们) {
        if ((生理关 && 生理字段.has(名)) || (恋爱关 && 恋爱字段.has(名))) {
            if (生理关 && 生理字段.has(名) && 迁过的新卡?.[名] !== undefined) 生理丢弃.push(名);
            continue;
        }
        const 新值 = 条目补日期(名, 迁过的新卡?.[名], 语境);
        if (语境.写入 === '增量' && 新值 !== undefined && 新值 !== null && (值形态表[名] === '台账数组' ? !Array.isArray(新值) : typeof 新值 !== 'string')) continue;
        if (锁住.has(名)) {
            if (新值 !== undefined && 新值 !== null && 非空串(新值) && 非空串(新值) !== 非空串(merged[名])) 锁拦下.push(名);
            continue;
        }
        const 方式 = 合并方式表[名];
        if (新值 === undefined || 新值 === null) {
            if (方式 === '台账' && merged[名] !== undefined)
                merged[名] = 合并台账(读取台账(merged[名]), undefined, 语境.剧情时间, 诊断);
            continue;
        }
        if (是显式空(名, 新值)) {
            if (语境.空值 === '删除' || 允许AI清空字段.includes(名)) delete merged[名];
            continue;
        }
        if (语境.写入 === '增量' && 挤出归档字段.includes(名))
            本轮挤出.push(...追加合并结果(merged[名], String(新值), 剧情今天(语境)).挤出);
        const 值 = 按方式合(名, merged[名], 新值, 语境, 诊断);
        if (值 !== undefined) merged[名] = 值;
    }
    if (锁拦下.length > 0) console.info(`[彼方] 玩家锁定的字段本轮不接受模型改写: ${锁拦下.join('、')}`);
    if (语境.写入 === '增量') {
        const 本轮往事 = typeof 迁过的新卡?.['往事'] === 'string' ? 迁过的新卡['往事'] : '';
        if (本轮往事.trim() || 本轮挤出.length > 0 || merged[待归档键] !== undefined) 归档挤出(merged, 本轮往事, 本轮挤出);
        维护此前动向(merged, 旧在做, 旧位置, 旧动向时间, 非空串(语境.剧情时间));
    }

    // 清理型自愈（两档都跑）
    if (merged['近期关键事件']) merged['近期关键事件'] = dedupeRecentEvents(merged['近期关键事件'], 剧情今天(语境));
    if (是休眠(merged)) 清理休眠台账(merged);
    if (语境.写入 === '增量' && typeof merged['人际关系'] === 'string' && merged['人际关系'].trim()) {
        const 清理人际 = 过滤人际主角(merged['人际关系'], 语境.主角名);
        if (!清理人际) delete merged['人际关系'];
        else if (清理人际 !== merged['人际关系']) merged['人际关系'] = 清理人际;
    }

    // 取消恋爱标记 → 立场重置（必须在 钩子 !== '全部' 提前 return 之前）
    if (是恋爱对象(旧卡) && !!新卡 && typeof 新卡 === 'object' && Object.hasOwn(新卡, '恋爱对象') && !是恋爱对象(merged)) {
        merged[立场值键] = 立场格式数值(初始立场值);
        merged[立场档键] = 立场推算档(初始立场值);
        merged[立场待重判键] = '是';
        delete merged[立场基准日期键]; delete merged[立场上次互动日期键]; delete merged[立场日涨键];
        delete merged[立场依据键];
        console.info(`[彼方] ${npc名} 取消了恋爱标记 → 立场重置为 ${初始立场值}（路人），已标记「待重判」`);
    }

    // 手改路径（钩子 !== '全部'）：若玩家只改了 好感值/情欲值 而未改阶段下拉，立刻按新值推导阶段，
    // 让面板提示「由好感值推导，一般不用手改」与紧随其后的世界书同步立即一致生效。
    if (语境.钩子 !== '全部' && 是恋爱对象(merged)) {
        for (const [值键, 阶段键, 轴] of [['好感值', '好感阶段', '好感'], ['情欲值', '情欲阶段', '情欲']] as const) {
            const 新值串 = 非空串(merged[值键]);
            const 旧值串 = 非空串(旧卡?.[值键]);
            const 阶段未手改 = 非空串(merged[阶段键]) === 非空串(旧卡?.[阶段键]);
            if (新值串 && 新值串 !== 旧值串 && 阶段未手改) {
                const 数 = Number(新值串);
                if (Number.isFinite(数)) merged[阶段键] = 推算阶段(轴, Math.max(0, Math.min(100, 数)));
            }
        }
    }

    if (语境.钩子 !== '全部') return merged;

    // 判定型钩子（仅 AI 路径）
    let 本次有新受孕事件 = false;
    const 事件更新 = 新卡?.['受孕事件'];
    const 事件合法 = !!事件更新 && typeof 事件更新 === 'object' && (!Array.isArray(事件更新) || 事件更新.some(x => x && typeof x === 'object' && !Array.isArray(x)));
    if (事件合法 && !生理关) { merged['受孕事件'] = _.cloneDeep(事件更新); 本次有新受孕事件 = true; }
    if (生理关) delete merged['受孕事件'];
    if (!生理关) {
        for (const scaleField of RACE_SCALE_FIELDS) {
            const rawScale = 新卡?.[scaleField];
            if (rawScale === undefined) continue;
            const normalized = normalizeRaceScale(scaleField, rawScale);
            if (normalized === null) console.warn(`[彼方] ${npc名} 「${scaleField}」取值不合法(${rawScale}), 已忽略并保留原值`);
            else merged[scaleField] = normalized;
        }
    }
    if (typeof 新卡?.['曾用名'] === 'string' && 新卡['曾用名'].trim()) merged['曾用名'] = 新卡['曾用名'].trim();
    const 旧追踪 = 读取交汇追踪(旧卡?.[交汇追踪键]);
    const 新交汇 = typeof 新卡?.[主动交汇键] === 'string' ? 新卡[主动交汇键].trim() : '';
    delete merged[主动交汇键];
    if (语境.本轮同场) {
        delete merged[交汇追踪键];
    } else if (新交汇) {
        merged[主动交汇键] = 新交汇;
        const 时刻 = 非空串(语境.剧情时间);
        if (!旧追踪 || 旧追踪.阶段 === '已放弃') {
            merged[交汇追踪键] = {
                内容: 新交汇,
                ...(时刻 ? { 发出时刻: 时刻 } : {}),
                未回应轮次: 0,
                阶段: '媒介送达',
            };
        } else {
            const 新轮次 = 旧追踪.未回应轮次 + 1;
            const 发出时刻 = 旧追踪.发出时刻 || 时刻;
            merged[交汇追踪键] = {
                内容: 新交汇,
                ...(发出时刻 ? { 发出时刻 } : {}),
                未回应轮次: 新轮次,
                阶段: 新轮次 >= 1 ? '升级催促' : '媒介送达',
            };
        }
    } else if (旧追踪) {
        if (旧追踪.阶段 === '已放弃') {
            delete merged[交汇追踪键];
        } else {
            const 新轮次 = 旧追踪.未回应轮次 + 1;
            if (新轮次 >= 2) {
                if (已体现放弃等待(merged)) delete merged[交汇追踪键];
                else merged[交汇追踪键] = { ...旧追踪, 未回应轮次: 新轮次, 阶段: '已放弃' };
            } else {
                merged[交汇追踪键] = { ...旧追踪, 未回应轮次: 新轮次 };
            }
        }
    }

    if (typeof 新卡?.[近况余波键] === 'string') {
        const 修剪后 = 修剪近况余波(新卡[近况余波键]);
        if (修剪后) merged[近况余波键] = 修剪后;
        else delete merged[近况余波键];
    } else if (语境.本轮同场) {
        delete merged[近况余波键];
    } else if (typeof merged[近况余波键] === 'string') {
        const 修剪旧 = 修剪近况余波(merged[近况余波键]);
        if (修剪旧) merged[近况余波键] = 修剪旧;
        else delete merged[近况余波键];
    }

    if (生理关) {
        if (生理丢弃.length > 0) console.info(`[彼方] ${npc名} 生理监测已关闭: 本轮丢弃 ${生理丢弃.length} 个生理字段(数据仍在卡上, 重开开关继续)`);
    }
    else {
        const 有生理内容 = PHYSIO_FIELDS.some(f => merged[f] !== undefined && merged[f] !== null && String(merged[f] ?? '').trim() !== '');
        if (!有生理内容 && 非空串(新卡?.[生理已检键]) === '不适用') {
            merged[生理已检键] = '不适用';
            delete merged[生理空检键];
        }
        一致化生理({ 卡: merged, 旧卡, 剧情时间: 语境.剧情时间, 本轮更新: 新卡, 本次有新受孕事件, npc名 });
    }

    // 恋爱子系统（闸在复制事件之前）
    if (是恋爱对象(merged)) {
        const 恋爱事件 = 新卡?.['恋爱事件'], 原始事件数组 = 提取事件数组(恋爱事件);
        if (原始事件数组.length > 0) {
            const 事件数组 = 过滤本轮已结算(merged, '恋爱', 原始事件数组, 语境.本轮楼层);
            if (事件数组.length > 0) merged['恋爱事件'] = _.cloneDeep(事件数组);
        }
        else if (恋爱事件 !== undefined && 恋爱事件 !== null) console.warn(`[彼方] ${npc名} 「恋爱事件」形态不合法(应为事件数组), 已忽略`);
        const AI倾向 = 非空串(新卡?.['情感倾向']), 卡倾向 = 非空串(merged['情感倾向']);
        if (AI倾向 && 是合法情感倾向(AI倾向) && String(merged['恋爱开局'] ?? '').trim() !== '是' && (!卡倾向 || 卡倾向 === '常规'))
            merged['情感倾向'] = AI倾向;
        const 恋爱补丁 = 应用恋爱回合(merged, merged['恋爱事件'] ?? [], 语境.剧情时间, npc名, !!语境.本轮同场);
        const 恋爱事件行 = 恋爱补丁['近期关键事件'];
        delete 恋爱补丁['近期关键事件'];
        Object.assign(merged, 恋爱补丁);
        if (恋爱事件行) {
            const 旧事件 = 非空串(merged['近期关键事件']);
            if (旧事件) {
                const 合 = 追加合并结果(旧事件, 恋爱事件行, 剧情今天(语境));
                if (合.挤出.length > 0 && 语境.写入 === '增量') 归档挤出(merged, '', 合.挤出);
                merged['近期关键事件'] = 合.保留.join('；');
            } else {
                merged['近期关键事件'] = 恋爱事件行;
            }
        }
        const 标签本轮 = typeof 新卡?.['恋爱标签'] === 'string' ? 新卡['恋爱标签'].trim() : '';
        if (!标签本轮 && merged['恋爱标签'] !== undefined) {
            const 归一 = 校验标签(String(merged['恋爱标签'] ?? ''));
            if (归一) merged['恋爱标签'] = 归一; else delete merged['恋爱标签'];
        }
        delete merged['恋爱事件'];
    }
    else if (新卡?.['恋爱事件'] !== undefined && 新卡['恋爱事件'] !== null)
        console.warn(`[彼方] ${npc名} 未标记为恋爱对象却返回了「恋爱事件」, 已忽略`);

    // 立场子系统（与恋爱互斥；临时载荷无条件删除）
    const 立场诊断 = 语境.立场诊断 ?? 新建立场诊断();
    if (是恋爱对象(merged)) {
        if (新卡?.['立场事件'] !== undefined && 新卡['立场事件'] !== null)
            console.warn(`[彼方] ${npc名} 是恋爱对象却返回了「立场事件」, 已忽略（互斥：恋爱对象的距离由好感阶段表达）`);
    }
    else {
        const 立场事件 = 新卡?.['立场事件'], 原始事件数组 = 提取事件数组(立场事件);
        if (立场事件 !== undefined && 立场事件 !== null && 原始事件数组.length === 0) {
            if (!Array.isArray(立场事件) || 立场事件.length > 0) 立场诊断.非法丢弃 = (立场诊断.非法丢弃 ?? 0) + 1;
            console.warn(`[彼方] ${npc名} 「立场事件」形态不合法(应为事件数组), 已忽略`);
        }
        const 事件数组 = 过滤本轮已结算(merged, '立场', 原始事件数组, 语境.本轮楼层);
        if (事件数组.length > 0) merged['立场事件'] = _.cloneDeep(事件数组);
        const { 补丁, 清空 } = 应用立场回合(merged, 事件数组, 语境.剧情时间, 立场诊断, !!语境.本轮同场, npc名);
        Object.assign(merged, 补丁);
        for (const 键 of 清空) delete merged[键];
        if (补丁[立场值键] !== undefined || 补丁[立场依据键] !== undefined) delete merged[立场待重判键];
    }
    if (立场诊断.其它计数 > 0 || 立场诊断.表外类型.length > 0)
        console.info(`[彼方] NPC「${npc名}」立场事件：其它 ${立场诊断.其它计数} 条${立场诊断.表外类型.length ? `, 表外类型 ${立场诊断.表外类型.join('/')}` : ''}`);
    delete merged['立场事件'];

    merged['最后更新'] = 语境.本轮时刻 ?? Date.now();
    if (语境.剧情时间) {
        const 结束 = 区间末(语境.剧情时间);
        if (结束) merged['最后剧情时刻'] = 结束;
    }
    return merged;
}

export { 迁移旧字段名 };
