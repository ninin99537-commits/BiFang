// 彼方 · 生理系统独立副接口（并行极窄抽取 + 白名单交集对齐）
//
// 职责：
//   1. 严格极窄上下文切片：仅取本轮新增 AI 回复楼层 + 出发前 NPC 精简生理清单 + 粗跨度提示；
//      不传用户输入、不传世界书、不传轨迹/台账/人际/心事/恋爱。
//   2. 纯正文事实抽取提示词：严禁副模型推算周期 Day 或决定是否怀孕（受孕概率查表与掷骰由本地 生理规则.ts 执行）。
//   3. 故障隔离调用：任何网络/超时/解析失败仅 console.warn 并返回 null，绝不阻断主模型更新。
//   4. 权威白名单交集映射：精确命中 权威名/曾用名；未命中且 length >= 2 时仅对本轮主模型新建且尚未命中的 NPC 做唯一子串/拆段归并；其余丢弃。

import { chatCompletion } from './api';
import type { Host } from './host';
import { 是休眠, 是已故 } from './卡字段';
import { 正文过滤 } from './聊天取料';
import { parsePhysioSubResponse, 认出NPC } from './模型请求';
import { PHYSIO_FIELDS, RACE_SCALE_FIELDS } from './生理规则';

/** 名字内部拆段分隔符（与 提及.ts 保持一致） */
const 副模型名字分隔符 = /[·・\-— \u3000]/;

/** 允许副模型写入的生理字段白名单（严禁越权改写非生理字段） */
const 允许副模型字段 = new Set<string>([
    ...PHYSIO_FIELDS,
    ...RACE_SCALE_FIELDS,
    '受孕事件',
    '怀孕知晓',
]);

export type 副模型楼层 = { message_id: number; message: string; role?: string };

/**
 * 极窄切片：仅切取本轮新增的 AI 回复楼层（绝不含用户发言）。
 * - 自动更新（force=false）：切取 `message_id > processedFloor`；若为空则兜底取 `slice(-1)`。
 * - 手动更新（force=true）：仅取 `slice(-1)`。
 * 兼容「更新.慢一步」（recent 已在更新输入中去掉末位）与「更新频率 > 1」（多楼层积累）。
 */
export function 切取副模型正文楼层(
    recent: 副模型楼层[],
    processedFloor: number | undefined,
    force = false,
): 副模型楼层[] {
    const aiOnly = (recent ?? []).filter(m => m && m.role !== 'user');
    if (aiOnly.length === 0)
        return [];
    if (force)
        return aiOnly.slice(-1);
    const floor = typeof processedFloor === 'number' && Number.isFinite(processedFloor) ? processedFloor : 0;
    const newlyAdded = aiOnly.filter(m => m.message_id > floor);
    return newlyAdded.length > 0 ? newlyAdded : aiOnly.slice(-1);
}

export type 副模型NPC生理摘要 = {
    名字: string;
    曾用名?: string;
    身份锚点?: string;
    未初始化: boolean;
    生理周期?: string;
    周期长度?: number;
    是否怀孕?: string;
    怀孕知晓?: string;
    孕程周数?: string;
    哺乳期月数?: string;
    当前防护?: string;
};

/** 从出发前 currentData.NPC 提取极简生理清单（不含轨迹/台账/人际/心事/往事/恋爱） */
export function 构建副模型NPC生理清单(npcMap: Record<string, any> | null | undefined): 副模型NPC生理摘要[] {
    const list: 副模型NPC生理摘要[] = [];
    for (const [名字, 卡] of Object.entries(npcMap ?? {})) {
        if (!卡 || typeof 卡 !== 'object' || 是已故(卡) || 是休眠(卡))
            continue;
        const 有生理 = PHYSIO_FIELDS.some(f => 卡[f] !== undefined && 卡[f] !== null && String(卡[f] ?? '').trim() !== '');
        const 项: 副模型NPC生理摘要 = {
            名字,
            未初始化: !有生理,
        };
        const 曾用名 = String(卡['曾用名'] ?? '').trim();
        if (曾用名) 项.曾用名 = 曾用名;
        const 身份锚点 = String(卡['身份锚点'] ?? '').trim();
        if (身份锚点) 项.身份锚点 = 身份锚点.slice(0, 60);
        const 生理周期 = String(卡['生理周期'] ?? '').trim();
        if (生理周期) 项.生理周期 = 生理周期;
        if (typeof 卡['周期长度'] === 'number' && Number.isFinite(卡['周期长度']))
            项.周期长度 = 卡['周期长度'];
        const 是否怀孕 = String(卡['是否怀孕'] ?? '').trim();
        if (是否怀孕) 项.是否怀孕 = 是否怀孕;
        const 怀孕知晓 = String(卡['怀孕知晓'] ?? '').trim();
        if (怀孕知晓) 项.怀孕知晓 = 怀孕知晓;
        const 孕程周数 = String(卡['孕程周数'] ?? '').trim();
        if (孕程周数) 项.孕程周数 = 孕程周数;
        const 哺乳期月数 = String(卡['哺乳期月数'] ?? '').trim();
        if (哺乳期月数) 项.哺乳期月数 = 哺乳期月数;
        const 当前防护 = String(卡['当前防护'] ?? '').trim();
        if (当前防护) 项.当前防护 = 当前防护;
        list.push(项);
    }
    return list;
}

const PHYSIO_SUB_SYSTEM_PROMPT = `你是「彼方」生理事实抽取器。你只做**纯正文事实抽取**，输出单个 JSON 对象。

【硬性边界】
1. 严禁自行推算生理周期 Day 推进、严禁自行决定是否怀孕（受孕概率查表与掷骰完全由本地规则程序执行）。
2. 只提取下方【本轮新增正文】中明确出现的生理事实；若没有任何相关事实，直接返回 \`{}\`。
3. 顶层键为 NPC 名字（优先使用下方清单中的名字），值只允许包含以下字段：
   - \`受孕事件\`（数组或对象）：每条含
     - \`事件性质\`（**必填**）：\`"本轮新发生"\` 或 \`"回忆过去"\`（仅人物回忆/提及往事时标 \`"回忆过去"\`，本轮正文中实际发生标 \`"本轮新发生"\`）
     - \`时间描述\`：正文中体现的时间（如 \`"2026-01-02 22:30"\` 或 \`"今晚"\`）
     - \`对象\`：对方名字
     - \`方式\`：\`"阴道内射"\` / \`"阴道外射"\` / 其他（不同方式须分项报告）
     - \`防护\`（**必填枚举**）：\`"无"\` / \`"外射"\` / \`"避孕套"\` / \`"避孕药"\`
     - \`次数\`：正整数
   - \`近期性行为\`：简短记录（仅本轮新发生或变化时填写）
   - \`怀孕知晓\`：仅正文明确出现怀疑或确认怀孕时填写 \`"疑似"\` 或 \`"已确认"\`
   - \`生理周期\`：仅以下情况填写：
     1) 显式生理转折：分娩/产后转 \`"哺乳期"\`，流产/断奶恢复普通周期写 \`"月经期 Day 1/28"\`；
     2) 清单中 \`未初始化: true\` 或本轮正文新出场的重要女性/可怀孕角色（仅重要角色，勿为一次性路人输出），给出初始阶段（如 \`"卵泡期 Day 8/28"\` 或人设已明示的 \`"孕期 孕X周+Y天"\`）。
   - \`是否怀孕\` / \`周期影响\`：仅在初始化新角色或显式转折时填写（已有未孕角色严禁直接写 \`是否怀孕: "true"\`）。
   - \`当前防护\`：仅持续性避孕措施发生变更时填写（如口服短效避孕药/节育器）；一次性避孕套/外射不要写这里。
   - \`孕程周数\` / \`哺乳期月数\`：仅明确非人类种族时填正整数。
4. 只输出 JSON 对象，不要解释。`;

/** 组装副模型极窄消息数组 */
export function buildPhysioSubMessages(params: {
    recent: 副模型楼层[];
    processedFloor: number | undefined;
    force: boolean;
    filter: (text: string) => string;
    npcMap: Record<string, any> | null | undefined;
    storySpan?: string;
}): Array<{ role: 'system' | 'user'; content: string }> {
    const sliced = 切取副模型正文楼层(params.recent, params.processedFloor, params.force);
    const storyText = sliced
        .map((m, idx) => `【楼层 #${m.message_id}${idx === sliced.length - 1 ? ' · 最新' : ''}】\n${params.filter(m.message ?? '')}`)
        .join('\n\n');
    const inventory = 构建副模型NPC生理清单(params.npcMap);
    const spanLine = params.storySpan ? `【粗时间跨度参考】${params.storySpan}\n\n` : '';
    const userContent = `${spanLine}【已有 NPC 精简生理清单】\n${inventory.length > 0 ? JSON.stringify(inventory, null, 2) : '（暂无）'}\n\n【本轮新增正文】\n${storyText || '（无）'}\n\n请严格按规则抽取生理事实，无相关事实时返回 {}。`;
    return [
        { role: 'system', content: PHYSIO_SUB_SYSTEM_PROMPT },
        { role: 'user', content: userContent },
    ];
}

/** 发起生理副模型请求：共享 abortSignal 并叠加副接口 timeoutMs；任何异常均仅 console.warn 并返回 null，绝不阻断主更新 */
export async function 请求生理副模型(params: {
    host: Pick<Host, 'model' | 'vars'>;
    settings: any;
    data: any;
    recent: 副模型楼层[];
    force: boolean;
    storySpan?: string;
    signal: AbortSignal;
}): Promise<Record<string, any> | null> {
    const { host, settings, data, recent, force, storySpan, signal } = params;
    const subCfg = settings?.副接口;
    const timeoutSec = Math.max(10, Math.min(180, Number(subCfg?.超时秒数 ?? 40) || 40));
    const messages = buildPhysioSubMessages({
        recent,
        processedFloor: data?.处理到楼层,
        force,
        filter: 正文过滤(settings?.标签),
        npcMap: data?.NPC,
        storySpan,
    });
    try {
        const raw = await chatCompletion(host, messages, {
            接口: subCfg,
            signal,
            timeoutMs: timeoutSec * 1000,
        });
        return parsePhysioSubResponse(raw);
    }
    catch (error) {
        if (!signal.aborted) {
            console.warn('[彼方·生理副接口] 请求失败或超时（主模型更新不受影响，将继续执行本地周期推进）:', error);
        }
        return null;
    }
}

export type 白名单上下文 = {
    /** 权威名 / 曾用名 -> 权威名（仅含存活、未移除、未已故 NPC） */
    名称索引: Map<string, string>;
    /** 本轮主模型新建且存活的 NPC 权威名集合 */
    本轮新建集合: Set<string>;
};

function 拆名段(name: string): string[] {
    return name
        .split(副模型名字分隔符)
        .map(s => s.trim())
        .filter(s => s.length >= 2);
}

function 规范化副模型受孕事件(raw: unknown): unknown {
    const normalizeOne = (item: Record<string, any>) => {
        const out: Record<string, any> = { ...item, __来自副模型: true };
        if (out['时间'] === undefined && out['时间描述'] !== undefined) {
            out['时间'] = out['时间描述'];
        }
        return out;
    };
    if (Array.isArray(raw)) {
        return raw
            .filter((item): item is Record<string, any> => !!item && typeof item === 'object' && !Array.isArray(item))
            .map(normalizeOne);
    }
    if (raw && typeof raw === 'object') {
        return normalizeOne(raw as Record<string, any>);
    }
    return raw;
}

function 过滤副模型生理补丁(rawCard: Record<string, any>): Record<string, any> {
    const patch: Record<string, any> = {};
    for (const [k, v] of Object.entries(rawCard)) {
        if (!允许副模型字段.has(k))
            continue;
        if (v === undefined || v === null)
            continue;
        if (k === '受孕事件') {
            patch[k] = 规范化副模型受孕事件(v);
        }
        else {
            patch[k] = v;
        }
    }
    return patch;
}

function 合并生理补丁(target: Record<string, any> | undefined, incoming: Record<string, any>): Record<string, any> {
    if (!target)
        return { ...incoming };
    const out: Record<string, any> = { ...target };
    for (const [k, v] of Object.entries(incoming)) {
        if (k === '受孕事件' && out[k] !== undefined) {
            const left = Array.isArray(out[k]) ? out[k] : [out[k]];
            const right = Array.isArray(v) ? v : [v];
            out[k] = [...left, ...right];
        }
        else {
            out[k] = v;
        }
    }
    return out;
}

/**
 * 将副模型输出按主模型权威白名单做交集对齐：
 * 1. 先做「权威名 + 曾用名」精确匹配；
 * 2. 对未精确命中的副模型键，仅在「本轮主模型新建且尚未被命中的 NPC 集合」中，
 *    当 subName.length >= 2 时做唯一子串包含 / 名字分隔符拆段兜底（唯一命中 1 人归并，≥2 人放弃）；
 * 3. 其余未命中路人全部丢弃，且每张补丁仅保留生理白名单字段。
 */
export function 对齐副模型生理补丁(
    subParsed: Record<string, any> | null | undefined,
    白名单: 白名单上下文,
): Record<string, Record<string, any>> {
    const 结果: Record<string, Record<string, any>> = {};
    if (!subParsed || typeof subParsed !== 'object' || Array.isArray(subParsed))
        return 结果;
    const 条目们 = 认出NPC(subParsed);
    if (条目们.length === 0)
        return 结果;
    const 已命中权威名 = new Set<string>();
    const 未精确命中: Array<{ 名: string; 补丁: Record<string, any> }> = [];

    // 第一遍：精确命中权威名或曾用名
    for (const { 名, 卡 } of 条目们) {
        const subName = String(名 ?? '').trim();
        if (!subName)
            continue;
        const patch = 过滤副模型生理补丁(卡);
        if (Object.keys(patch).length === 0)
            continue;
        const exactTarget = 白名单.名称索引.get(subName);
        if (exactTarget) {
            已命中权威名.add(exactTarget);
            结果[exactTarget] = 合并生理补丁(结果[exactTarget], patch);
        }
        else {
            未精确命中.push({ 名: subName, 补丁: patch });
        }
    }

    // 第二遍：仅在「本轮主模型新建且尚未被命中的 NPC 集合」中做唯一子串/拆段兜底
    for (const { 名: subName, 补丁 } of 未精确命中) {
        if (subName.length < 2)
            continue;
        const subSegments = 拆名段(subName);
        const candidates: string[] = [];
        for (const newName of 白名单.本轮新建集合) {
            if (已命中权威名.has(newName))
                continue;
            const newSegments = 拆名段(newName);
            const substringHit = (newName.length >= 2 && (newName.includes(subName) || subName.includes(newName)));
            const segmentHit = newSegments.includes(subName)
                || subSegments.includes(newName)
                || (subSegments.length > 0 && newSegments.some(seg => subSegments.includes(seg)));
            if (substringHit || segmentHit) {
                candidates.push(newName);
            }
        }
        if (candidates.length === 1) {
            const target = candidates[0];
            已命中权威名.add(target);
            结果[target] = 合并生理补丁(结果[target], 补丁);
            console.info(`[彼方·生理副接口] 新建角色兜底归并: 副模型「${subName}」→ 主模型「${target}」`);
        }
        else if (candidates.length >= 2) {
            console.warn(`[彼方·生理副接口] 副模型角色「${subName}」命中多个新建候选(${candidates.join('、')})，已放弃归并`);
        }
    }

    return 结果;
}
