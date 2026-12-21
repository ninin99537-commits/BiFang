import { parseJson5 } from '../共用/宽松JSON';
import { 拆别名 } from './提及';
import { 建档必填字段, 每次必返字段, 允许AI清空字段, 值形态表, 顶层保留键, CARD_FIELDS, 生理已检键 } from './卡字段';
import { PHYSIO_FIELDS } from './生理规则';
import { parseStoryTime } from './剧情时间';
import { 去信封 } from '../共用/去信封';
import { 请求并校验 as 共用请求并校验 } from '../共用/模型往返';

const THINKING_FIELD_KEYS = ['静默思考流程', '思考流程', '思考过程', '思维链', '推理过程'];
const REQUIRED_CARD_FIELDS = 建档必填字段;
const CORE_CARD_FIELDS = 每次必返字段;
const PAYLOAD_KEYS = ['剧情时间', '已故NPC', 'NPC', '暗线行动'];
const PARSERS = [(t: string) => JSON.parse(t) as unknown, (t: string) => parseJson5(t) as unknown];

/**
 * 报错预览：给前 N 字，**并标明总字数**。
 *
 * ⚠ 零截断纪律：预览不带字数标注 = "看起来完整其实被砍过"的假象（排障时会照着半句找错因）。
 *   完整原文另有落点（日志页 / 控制台），预览只负责"一眼看出错在哪"。
 */
const 报错预览 = (文本: unknown, 上限: number): string => {
    const 文 = String(文本 ?? '');
    return 文.length > 上限 ? `${文.slice(0, 上限)}…（预览，共 ${文.length} 字）` : 文;
};

function 括号诊断(text: string): string {
    const 左 = (text.match(/\{/g) ?? []).length, 右 = (text.match(/\}/g) ?? []).length, 引号 = (text.match(/"/g) ?? []).length;
    const 判 = 引号 % 2 ? '(奇数←字符串状态被打翻)' : 左 > 右 ? '(左多←截断)' : '';
    return `诊断: '{' ${左} / '}' ${右} / '"' ${引号}${判}`;
}
function 像彼方载荷(text: string, 额外键?: readonly string[]) {
    if (PAYLOAD_KEYS.some(k => text.includes(`"${k}"`) || text.includes(`'${k}'`) || text.includes(`${k}:`)))
        return true;
    return Boolean(额外键?.some(k => k && (text.includes(`"${k}"`) || text.includes(`'${k}'`) || text.includes(`${k}:`))));
}
function 剥离思考标签(text: string): string {
    const s = String(text ?? '').replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
    const orphanClose = s.search(/<\/think>/i);
    return (orphanClose >= 0 ? s.slice(orphanClose + '</think>'.length) : s).trim();
}
function 提取配平对象(text: string, maxAttempts: number, filter?: (s: string) => boolean): string[] {
    const out: string[] = [];
    let start = text.indexOf('{'), attempts = 0;
    while (start !== -1 && ++attempts <= maxAttempts) {
        let depth = 0, inString = false, escaped = false;
        for (let i = start; i < text.length; i++) {
            const ch = text[i];
            if (inString) {
                if (escaped) escaped = false;
                else if (ch === '\\') escaped = true;
                else if (ch === '"') inString = false;
                continue;
            }
            if (ch === '"') inString = true;
            else if (ch === '{') depth++;
            else if (ch === '}' && --depth === 0) {
                const cand = text.slice(start, i + 1);
                if (!filter || filter(cand)) { out.push(cand); if (filter) return out; }
                start = text.indexOf('{', i + 1);
                break;
            }
        }
        if (depth !== 0) start = text.indexOf('{', start + 1);
    }
    return out;
}

function escapeRawControlCharsInStrings(text: string) {
    const src = String(text ?? '');
    let out = '', inString = false, escaped = false;
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (inString) {
            if (escaped) { out += ch; escaped = false; }
            else if (ch === '\\') { out += ch; escaped = true; }
            else if (ch === '"') { out += ch; inString = false; }
            else {
                const c = ch.charCodeAt(0);
                out += c === 0x0A ? '\\n' : c === 0x0D ? '\\r' : c === 0x09 ? '\\t' : c < 0x20 ? `\\u${c.toString(16).padStart(4, '0')}` : ch;
            }
            continue;
        }
        if (ch === '"') inString = true;
        out += ch;
    }
    return out;
}

function stripThinkingFields(text: unknown) {
    let result = String(text ?? '');
    for (const key of THINKING_FIELD_KEYS) {
        const keyRe = new RegExp(`"${key}"\\s*:`, 'g');
        let match = keyRe.exec(result);
        while (match) {
            const valueStart = keyRe.lastIndex;
            let end = -1, endWithClose = false;
            let i = valueStart;
            while (i < result.length && /\s/.test(result[i])) i++;
            if (result[i] === '"') {
                // 字符串值：按转义与引号推进，兼容单行逗号分隔与结尾右花括号
                let j = i + 1, escaped = false;
                for (; j < result.length; j++) {
                    const ch = result[j];
                    if (escaped) { escaped = false; continue; }
                    if (ch === '\\') { escaped = true; continue; }
                    if (ch === '"') break;
                }
                if (j < result.length && result[j] === '"') {
                    let k = j + 1;
                    while (k < result.length && /\s/.test(result[k])) k++;
                    if (result[k] === ',') { end = k; }
                    else if (result[k] === '}') { end = k; endWithClose = true; }
                }
            }
            if (end === -1) {
                for (let p = valueStart; p < result.length; p++) {
                    if (result[p] === ',' && /^\s*\n\s*"/.test(result.slice(p + 1))) { end = p; break; }
                }
            }
            if (end === -1) {
                const closeIdx = result.lastIndexOf('}');
                if (closeIdx > valueStart) { end = closeIdx; endWithClose = true; }
            }
            if (end === -1) break;
            const cutStart = match.index;
            if (endWithClose) {
                // 结尾属性被去掉时顺手移除前面多余的逗号
                const before = result.slice(0, cutStart).replace(/,\s*$/, '');
                result = before + result.slice(end);
            } else {
                result = result.slice(0, cutStart) + result.slice(end + 1).replace(/^\s*/, '');
            }
            keyRe.lastIndex = 0;
            match = keyRe.exec(result);
        }
    }
    return result;
}

type 解析选项 = { 允许键名?: readonly string[]; 允许空对象?: boolean };
function parseModelResponse(content: string, 选项?: 解析选项) {
    let text = 剥离思考标签(content);
    const fence = text.match(/^```(?:json|yaml)?\s*([\s\S]*?)\s*```$/);
    if (fence) text = fence[1].trim();
    text = 去信封(text);
    const 匹配载荷 = (cand: string) =>
        像彼方载荷(cand, 选项?.允许键名) || (Boolean(选项?.允许空对象) && /^\{\s*\}$/.test(cand.trim()));
    const sliced = 提取配平对象(text, 200, 匹配载荷)[0];
    if (!sliced) {
        throw Error(`AI 没有返回 JSON 对象（只输出了文字/推理内容, 或大括号不配平可能被截断）。\n原始内容: ${报错预览(content, 400)}\n${括号诊断(content)}`);
    }
    text = sliced;
    const stripped = stripThinkingFields(text);
    const candidates = stripped !== text
        ? [escapeRawControlCharsInStrings(stripped), stripped, escapeRawControlCharsInStrings(text), text]
        : [escapeRawControlCharsInStrings(text), text];
    let lastError: unknown;
    for (const candidate of candidates) {
        if (!匹配载荷(candidate)) continue;
        for (const parse of PARSERS) {
            try { return parse(candidate); } catch (e) { lastError = e; }
        }
    }
    if (stripped !== text)
        console.warn('[彼方] JSON 解析失败后已剥离"思考流程"字段重试(提示词已要求不要把思考写进 JSON)');
    const jsonError = lastError;
    throw Error(`AI 返回的 JSON 不完整或格式错误（已自动重试，多次失败请调大「最大输出Token」或检查模型）。解析错误: ${jsonError instanceof Error ? jsonError.message : String(jsonError)}\n原始内容: ${报错预览(content, 600)}`, { cause: jsonError ?? undefined });
}

function isReservedTopLevelKey(name: string) {
    return 顶层保留键().includes(name) || THINKING_FIELD_KEYS.includes(name);
}

export function 认出NPC(parsed: unknown): Array<{ 名: string; 卡: Record<string, any> }> {
    const 结果: Array<{ 名: string; 卡: Record<string, any> }> = [];
    const 索引 = new Map<string, number>();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 结果;
    const 顶层 = parsed as Record<string, any>;
    const 新格式 = typeof 顶层['NPC'] === 'object' && 顶层['NPC'] !== null && !Array.isArray(顶层['NPC']);
    const 加入 = (名: string, 卡: Record<string, any>) => {
        const 已有位置 = 索引.get(名);
        if (已有位置 === undefined) {
            索引.set(名, 结果.length);
            结果.push({ 名, 卡 });
            return;
        }
        const 现有 = 结果[已有位置].卡;
        const 合并 = { ...现有 };
        for (const [k, v] of Object.entries(卡)) {
            if (合并[k] === undefined || 合并[k] === null || (typeof 合并[k] === 'string' && !合并[k].trim())) 合并[k] = v;
        }
        结果[已有位置] = { 名, 卡: 合并 };
    };
    for (const [名, 卡] of Object.entries((新格式 ? 顶层['NPC'] : 顶层) as Record<string, any>)) {
        if (!新格式 && (isReservedTopLevelKey(名) || 名 === '在场NPC' || CARD_FIELDS.includes(名))) continue;
        if (卡 && typeof 卡 === 'object' && !Array.isArray(卡)) 加入(名, 卡);
    }
    if (Array.isArray(顶层['在场NPC'])) {
        for (const item of 顶层['在场NPC']) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            let 名 = String(item['姓名'] ?? item['名字'] ?? '').trim();
            let 卡: Record<string, any> = item;
            if (!名) {
                const 首个 = Object.entries(item).find(([键, 值]) => 键 !== '姓名' && 键 !== '名字' && 值 && typeof 值 === 'object' && !Array.isArray(值));
                if (首个) { 名 = String(首个[0]).trim(); 卡 = 首个[1] as Record<string, any>; }
            }
            if (名 && 卡 && typeof 卡 === 'object' && !Array.isArray(卡)) 加入(名, 卡);
        }
    }
    return 结果;
}

function validateParsedFormat(parsed: unknown, existingCards: Record<string, any> = {}, skipCheckNames: Set<string> | null = null, 生理开 = false) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw Error('AI 返回的 JSON 结构不符合预期(顶层不是对象)');
    if (Array.isArray((parsed as Record<string, any>)['NPC'])) throw Error('"NPC" 必须是对象映射(名字→状态卡), 不能是数组');
    const storyTime = (parsed as Record<string, any>)['剧情时间'];
    if (storyTime && typeof storyTime === 'object' && !Array.isArray(storyTime)) {
        const bad = ['开始', '结束'].flatMap(k => {
            const v = String(storyTime[k] ?? '').trim();
            return v && parseStoryTime(v) === null ? [`${k}="${v}"`] : [];
        });
        if (bad.length > 0) {
            console.warn(`[彼方] 剧情时间无法解析(${bad.join('、')}): 本轮按"没有可用剧情时间"处理 —— `
                + '生理周期推进沿用旧基准, 紧迫度这类按时间推算的部分会跳过; 其余状态照常更新。'
                + '想恢复这些功能, 请把剧情时间写成 "YYYY-MM-DD HH:mm"(年份 3~6 位, 如 0137、12640)');
        }
    }
    const 非空 = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== '';
    const 缺必填 = (卡: Record<string, any> | undefined) => REQUIRED_CARD_FIELDS.some(f => 值形态表[f] !== '台账数组' && !String(卡?.[f] ?? '').trim());
    for (const { 名: npcName, 卡: card } of 认出NPC(parsed)) {
        if (skipCheckNames?.has(npcName)) continue;
        const isNew = !(existingCards ?? {})[npcName] || 缺必填((existingCards ?? {})[npcName]);
        const requiredFields = isNew ? REQUIRED_CARD_FIELDS : CORE_CARD_FIELDS;
        const missingNormal = requiredFields.filter(f => {
            const v = card?.[f];
            if (值形态表[f] === '台账数组') return !Array.isArray(v);
            return typeof v !== 'string' || (!允许AI清空字段.includes(f) && !v.trim());
        });
        if (missingNormal.length > 0)
            console.warn(`[彼方] NPC「${npcName}」缺失字段: ${missingNormal.join('、')}(保留旧值)`);
        const 暗线 = String(card?.['暗线账本'] ?? '').trim();
        const 像结构化暗线 = /计划[:：]|阶段[:：]|下一步[:：]|暴露风险[:：]/.test(暗线);
        if (暗线 && 像结构化暗线 && !['计划', '阶段', '下一步'].every(k => 暗线.includes(k)))
            console.warn(`[彼方] NPC「${npcName}」暗线账本缺少固定槽位(计划/阶段/下一步…): ${暗线}`);
        const cardHasPhysio = PHYSIO_FIELDS.some(f => 非空(card?.[f]));
        const missingPhysio = PHYSIO_FIELDS.filter(f => !非空(card?.[f]));
        if (cardHasPhysio && missingPhysio.length > 0)
            console.warn(`[彼方] NPC「${npcName}」缺失生理字段: ${missingPhysio.join('、')}(保留旧值)`);
        const 已标不适用 = String(card?.[生理已检键] ?? '').trim() === '不适用' || String(existingCards?.[npcName]?.[生理已检键] ?? '').trim() === '不适用';
        // 无生理字段且未显式标「不适用」时提示：防止可怀孕角色漏开生理总开关
        if (isNew && 生理开 && !cardHasPhysio && !已标不适用) {
            console.warn(`[彼方] NPC「${npcName}」新建但没有任何生理字段 —— 生理链不会启动（周期长度/孕周/阶段校核全部没有依据）。`
                + `若这是可怀孕角色, 至少要写「生理周期」(${PHYSIO_FIELDS.join(' / ')} 这几个是总开关)；男性或无生理周期角色可返回 "生理已检": "不适用" 跳过`);
        }
        const isPregnantOut = String(card?.['生理周期'] ?? '').includes('孕期');
        if (isPregnantOut && !非空(card?.['怀孕知晓']))
            console.warn(`[彼方] NPC「${npcName}」孕期但缺「怀孕知晓」字段(将按孕周兜底补全)`);
    }
}

type 请求参数 = {
    messages: any[]; 预填充: boolean; 现有卡: Record<string, any>; 名单: string[];
    玩家名: string; 自动建档: boolean; 生理监测: boolean; signal: AbortSignal;
    纯幕后名单?: readonly string[];
    发请求: (messages: any[], options: { signal: AbortSignal }) => Promise<string>;
    记日志: (partial: any) => void; 报进度: (文字: string) => void; 最多尝试?: number;
    记录请求统计?: (统计: { 请求耗时: number; 请求次数: number }) => void;
};

async function 请求并校验(params: 请求参数): Promise<{ parsed: any; 请求耗时: number; 请求次数: number }> {
    const { messages, 预填充, signal, 最多尝试, 发请求, 记日志, 报进度, 记录请求统计, 现有卡, 名单, 玩家名, 自动建档, 生理监测, 纯幕后名单 } = params;
    const 解析 = 纯幕后名单
        ? (raw: string) => parseModelResponse(raw, { 允许键名: 纯幕后名单, 允许空对象: true })
        : parseModelResponse;
    return await 共用请求并校验({
        messages, 预填充, signal, 最多尝试, 发请求, 记日志, 报进度, 记录请求统计,
        解析,
        校验: (parsed) => {
            const skipCheckNames = 自动建档 === false
                ? new Set(
                    认出NPC(parsed)
                        .filter(({ 名, 卡 }) => {
                            if (!名 || 名 === 玩家名) return false;
                            if (名单.includes(名) || 现有卡[名]) return false;
                            const 别名命中 = 拆别名(卡?.['曾用名'])
                                .some(alias => alias !== 名 && alias !== 玩家名 && (名单.includes(alias) || !!现有卡[alias]));
                            return !别名命中;
                        })
                        .map(x => x.名),
                )
                : null;
            validateParsedFormat(parsed, 现有卡 ?? {}, skipCheckNames, 生理监测);
            return parsed;
        },
        名字: '彼方', 结构失败标签: '更新失败', 中断文案: '用户已中断本次更新',
        取重试理由: (error) => /JSON|解析/.test(error.message ?? '') ? 'AI 返回的 JSON 不完整' : 'AI 返回格式不符合要求',
    });
}

function parsePhysioSubResponse(content: string): Record<string, any> | null {
    try {
        const text = 去信封(剥离思考标签(content)).trim();
        if (!text) {
            console.warn('[彼方·生理副接口] 响应为空，已跳过本轮副接口抽取');
            return null;
        }
        const candidates = [
            ...[...text.matchAll(/```(?:json5?|yaml)?\s*([\s\S]*?)\s*```/gi)].map(m => String(m[1] ?? '').trim()).filter(Boolean),
            text,
            ...提取配平对象(text, 100),
        ];
        for (const rawCandidate of candidates) {
            const trimmed = rawCandidate.trim();
            if (!trimmed.startsWith('{')) continue;
            for (const v of [escapeRawControlCharsInStrings(trimmed), trimmed]) {
                for (const parse of PARSERS) {
                    try {
                        const parsed = parse(v);
                        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, any>;
                    } catch { /* 尝试下一候选 */ }
                }
            }
        }
        console.warn(`[彼方·生理副接口] 无法解析返回内容为合法 JSON 对象，已忽略副接口结果。原始内容摘要: ${报错预览(content, 200)}`);
        return null;
    } catch (error) {
        console.warn('[彼方·生理副接口] 解析异常，已忽略副接口结果:', error);
        return null;
    }
}

export { isReservedTopLevelKey, THINKING_FIELD_KEYS, validateParsedFormat, 请求并校验, 剥离思考标签, parseModelResponse, parsePhysioSubResponse };
