// 彼方 · 生活状态的规范化与相对时间（纯函数，不依赖酒馆平台）
import { parseStoryTime, parseStoryTimeRange } from './剧情时间';

const 时 = 3600000;
const 条目正则 = /(睡眠|洗漱|吃饭)\s*[(（]([^()（）]*)[)）]/g;
const 时刻正则 = /(\d{3,6}[-/.]\d{1,2}[-/.]\d{1,2})\s+(\d{1,2}:\d{2})/;
const 状态词正则 = /[\s,，;；、]*(?:已用|已洗|已吃|已睡|已起|没吃|没洗|未洗|未睡|还没吃|还没洗|还在睡|在睡)[\s,，;；、]*/g;
const 取其余 = (原文: string) => 原文.replace(条目正则, ' ').replace(/[\s,，、;；]+/g, ' ').trim();

function 时长(毫秒: number): string {
    const 小时 = Math.round(毫秒 / 时);
    return 小时 < 1 ? '刚刚' : 小时 < 48 ? `约 ${小时} 小时前` : `约 ${Math.round(小时 / 24)} 天前`;
}

/** 统一写法：只留时刻并剥掉状态词；无标准条目结构的自由文本原样返回 */
export function 规范化生活状态(文本: unknown): string {
    const 原文 = String(文本 ?? '').trim();
    if (!原文) return 原文;
    const 条目们: string[] = [];
    let 命中条目 = false;
    for (const m of 原文.matchAll(条目正则)) {
        命中条目 = true;
        const 清理 = String(m[2]).replace(状态词正则, ' ').replace(/[\s,，、;；]+/g, ' ').trim();
        if (清理) 条目们.push(`${m[1]}(${清理})`);
    }
    if (!命中条目) return 原文;
    const 其余 = 取其余(原文);
    if (其余) 条目们.push(其余);
    return 条目们.join('; ');
}

/** 睡眠醒来时刻：支持完整日期终点与「次日HH:MM / HH:MM」；未醒返回 null */
function 醒来时刻(内容: string): number | null {
    const 起 = 内容.match(时刻正则);
    const 起ts = 起 ? parseStoryTime(`${起[1]} ${起[2]}`) : null;
    if (!起 || 起ts === null) return null;
    const 后续 = 内容.slice((起.index ?? 0) + 起[0].length);
    const 完整止 = 后续.match(/[-~～至到—－–]\s*(\d{3,6}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*日?)\s+(\d{1,2}:\d{2})/);
    if (完整止) return parseStoryTime(`${完整止[1]} ${完整止[2]}`);
    const 止 = 后续.match(/[-~～至到—－–]\s*(次日)?\s*(\d{1,2}):(\d{2})/);
    if (!止) return null;
    const d = new Date(起ts);
    d.setHours(+止[2], +止[3], 0, 0);
    let ts = d.getTime();
    if (止[1] || ts <= 起ts) ts += 24 * 时;
    return ts;
}

function 取基准时刻(类: string, 内容: string): number | null {
    if (类 === '睡眠') return 醒来时刻(内容);
    const m = 内容.match(时刻正则);
    return m ? parseStoryTime(`${m[1]} ${m[2]}`) : null;
}

function 提示(类: string, 距今: number): string {
    const 小时 = Math.round(距今 / 时);
    if (类 === '吃饭') return 小时 < 3 ? '刚吃过' : 小时 >= 18 ? '一天没怎么吃' : 小时 >= 5 ? '饿了' : '';
    if (类 === '洗漱') return 小时 >= 24 ? '该洗澡了' : '';
    return 小时 >= 22 ? '熬了一整夜' : 小时 >= 16 ? '困了' : '';
}

function 饭点(小时: number): string {
    if (小时 >= 6 && 小时 < 9) return '早餐';
    if (小时 >= 11 && 小时 < 14) return '午餐';
    return 小时 >= 17 && 小时 < 21 ? '晚餐' : '';
}

/** 给更新 AI 的催更提示：饭点已过两小时、一天未洗漱、已醒 16h 或入睡超 10h */
export function 生活状态待更新(文本: unknown, 剧情时间: string): string[] {
    const 原文 = 规范化生活状态(文本);
    const 今 = parseStoryTimeRange(剧情时间 ?? '').endTs;
    if (!原文 || 今 === null) return [];
    const 结果: string[] = [];
    const 间隔: Record<string, number | null> = { 吃饭: null, 洗漱: null, 睡眠: null };
    let 正在入睡起点: number | null = null;
    for (const m of 原文.matchAll(条目正则)) {
        const 类 = m[1];
        const 时刻 = m[2].match(时刻正则);
        if (类 === '睡眠') {
            const 醒 = 醒来时刻(m[2]);
            间隔[类] = 醒;
            正在入睡起点 = 醒 === null && 时刻 ? parseStoryTime(`${时刻[1]} ${时刻[2]}`) : null;
        } else {
            间隔[类] = 时刻 ? parseStoryTime(`${时刻[1]} ${时刻[2]}`) : null;
        }
    }
    const 饭点已到 = 饭点(new Date(今 - 2 * 时).getHours());
    if (饭点已到 && (间隔.吃饭 === null || 今 - 间隔.吃饭 >= 5 * 时)) 结果.push(`${饭点已到}时间已过, 请返回本轮吃饭的时刻`);
    if (间隔.洗漱 === null || 今 - 间隔.洗漱 >= 24 * 时) 结果.push('洗漱已超过一天, 请返回洗漱的时刻');
    if (间隔.睡眠 !== null && 今 - 间隔.睡眠 >= 16 * 时) 结果.push('已醒较久, 请返回当前睡眠安排(还在睡就只写起点)');
    else if (正在入睡起点 !== null && 今 - 正在入睡起点 >= 10 * 时) 结果.push('入睡已超过 10 小时, 若已醒来请补全醒来时刻(如 起点-醒来时刻)');
    return 结果;
}

/** 按类目合并新旧生活状态：新值缺的类目保留旧值；新值为自由文本时以其为准 */
export function 合并生活状态(旧文本: unknown, 新文本: unknown): string {
    const 新 = 规范化生活状态(新文本);
    if (!新) return 规范化生活状态(旧文本);
    const 旧 = 规范化生活状态(旧文本);
    if (!旧) return 新;
    const 取条目 = (文本: string) => Array.from(文本.matchAll(条目正则), m => ({ 类: String(m[1]), 条目: `${m[1]}(${String(m[2]).trim()})` }));
    const 新条目们 = 取条目(新);
    if (新条目们.length === 0) return 新;
    const 结果 = 新条目们.map(x => x.条目);
    for (const 旧条 of 取条目(旧)) {
        if (!新条目们.some(x => x.类 === 旧条.类)) 结果.push(旧条.条目);
    }
    return 结果.join('; ');
}

/** 界面展示用：拆为 [{ 类, 时间, 距今 }] */
export function 拆分生活状态(文本: unknown, 剧情时间: string): Array<{ 类: string; 时间: string; 距今: string }> {
    const 原文 = 规范化生活状态(文本);
    if (!原文) return [];
    const 今 = parseStoryTimeRange(剧情时间 ?? '').endTs;
    const 结果: Array<{ 类: string; 时间: string; 距今: string }> = [];
    for (const m of 原文.matchAll(条目正则)) {
        const 类 = String(m[1]), 内容 = String(m[2]).trim();
        const 基准 = 取基准时刻(类, 内容);
        结果.push({ 类, 时间: 内容, 距今: 今 !== null && 基准 !== null && 基准 <= 今 ? 时长(今 - 基准) : '' });
    }
    return 结果;
}

/** 改写为带相对时间与短提示的注入文本 */
export function 生活状态相对化(文本: unknown, 剧情时间: string): string {
    const 原文 = 规范化生活状态(文本);
    const 今 = parseStoryTimeRange(剧情时间 ?? '').endTs;
    if (!原文 || 今 === null) return 原文;
    return 原文.replace(条目正则, (整条, 类: string, 内容: string) => {
        const 基准 = 取基准时刻(类, 内容);
        if (基准 === null || 基准 > 今) return 整条;
        const 距今 = 今 - 基准;
        const 补 = [`${类 === '睡眠' ? '醒来' : ''}${时长(距今)}`, 提示(类, 距今)].filter(Boolean).join('，');
        return `${类}(${内容.trim()}；${补})`;
    });
}

/** 精简注入摘要：仅透出异常/进行中状态，全正常时返回空串 */
export function 生活状态注入摘要(文本: unknown, 剧情时间: string): string {
    const 原文 = 规范化生活状态(文本);
    const 今 = parseStoryTimeRange(剧情时间 ?? '').endTs;
    if (!原文 || 今 === null) return 原文;
    const 异常项: string[] = [];
    let 命中标准条目 = false;
    for (const m of 原文.matchAll(条目正则)) {
        命中标准条目 = true;
        const 类 = String(m[1]), 内容 = String(m[2]).trim();
        const 基准 = 取基准时刻(类, 内容);
        if (类 === '睡眠' && 基准 === null) {
            const 起 = 内容.match(时刻正则);
            异常项.push(起 ? `睡眠(入睡中，${起[2]}起)` : `睡眠(${内容})`);
            continue;
        }
        if (基准 === null || 基准 > 今) continue;
        const 距今 = 今 - 基准, 语 = 提示(类, 距今);
        if (类 === '睡眠' && 语) 异常项.push(`睡眠(醒来${时长(距今)}，${语})`);
        else if (类 !== '睡眠' && 语 && 语 !== '刚吃过') 异常项.push(`${类}(${时长(距今)}，${语})`);
    }
    if (!命中标准条目) return 原文;
    const 其余 = 取其余(原文);
    if (其余) 异常项.push(其余);
    return 异常项.join('; ');
}
