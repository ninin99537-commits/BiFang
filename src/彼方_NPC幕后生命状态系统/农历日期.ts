// 彼方 · 农历日期：中文农历识别、1900~2100 公农历互转与同/跨历法比较。

import { 日序, 日差 } from './剧情日期';

export type 农历纪年类型 = '公历年' | '干支' | '朝代' | '无年';

export interface 农历日期 {
    原文: string;
    起: number;
    止: number;
    显式农历: boolean;
    纪年类型: 农历纪年类型;
    年?: number;
    干支年?: string;
    朝代?: string;
    朝代年数?: number;
    相对年偏移?: number;
    月: number;
    闰: boolean;
    日: number;
}

export interface 公历农历换算值 {
    年: number;
    月: number;
    日: number;
    闰: boolean;
}

export const 农历换算最小年 = 1900;
export const 农历换算最大年 = 2100;

/** 1900~2100 农历位掩码表（bit0..3 闰月，bit16 闰月大小，bit(16-m) 平月大小；基准 1900 正月初一 = 1900-01-31） */
const LUNAR_INFO: readonly number[] = [
    0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900-1909
    0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910-1919
    0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920-1929
    0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930-1939
    0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940-1949
    0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950-1959
    0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960-1969
    0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970-1979
    0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980-1989
    0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990-1999
    0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000-2009
    0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010-2019
    0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020-2029
    0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030-2039
    0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040-2049
    0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050-2059
    0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060-2069
    0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070-2079
    0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080-2089
    0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090-2099
    0x0d520, // 2100
];

const 基准毫秒 = Date.UTC(1900, 0, 31);
const 一天毫秒 = 86400000;
const 在换算范围内 = (年: number): boolean => Number.isInteger(年) && 年 >= 农历换算最小年 && 年 <= 农历换算最大年;

export const 农历闰月 = (年: number): number => (在换算范围内(年) ? LUNAR_INFO[年 - 1900] & 0xf : 0);
const 农历闰月天数 = (年: number): number => (农历闰月(年) ? (LUNAR_INFO[年 - 1900] & 0x10000 ? 30 : 29) : 0);
export const 农历月天数 = (年: number, 月: number): number =>
    (在换算范围内(年) && 月 >= 1 && 月 <= 12 ? (LUNAR_INFO[年 - 1900] & (0x10000 >> 月) ? 30 : 29) : 0);

function 农历年天数(年: number): number {
    let 总 = 348;
    const info = LUNAR_INFO[年 - 1900];
    for (let mask = 0x8000; mask > 0x8; mask >>= 1) if (info & mask) 总++;
    return 总 + 农历闰月天数(年);
}

/** 农历 (年, 月, 日, 闰) → 公历 "YYYY-MM-DD"；腊月小年的腊月三十按除夕（廿九）处理 */
export function 农历转公历(年: number, 月: number, 日: number, 闰 = false): string | null {
    if (!在换算范围内(年) || !Number.isInteger(月) || 月 < 1 || 月 > 12 || !Number.isInteger(日) || 日 < 1 || 日 > 30) return null;
    const 当年闰月 = 农历闰月(年);
    if (闰 && 当年闰月 !== 月) return null;
    const 本月天数 = 闰 ? 农历闰月天数(年) : 农历月天数(年, 月);
    let 有效日 = 日;
    if (有效日 > 本月天数) {
        if (!闰 && 月 === 12 && 日 === 30 && 本月天数 === 29) 有效日 = 29;
        else return null;
    }
    let 偏移天 = 有效日 - 1;
    for (let y = 1900; y < 年; y++) 偏移天 += 农历年天数(y);
    for (let m = 1; m < 月; m++) 偏移天 += 农历月天数(年, m) + (当年闰月 === m ? 农历闰月天数(年) : 0);
    if (闰) 偏移天 += 农历月天数(年, 月);
    const d = new Date(基准毫秒 + 偏移天 * 一天毫秒);
    return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** 公历 "YYYY-MM-DD" → 农历 { 年, 月, 日, 闰 } */
export function 公历转农历(日期文本: string): 公历农历换算值 | null {
    const 序 = 日序(日期文本);
    if (序 === null) return null;
    let 偏移天 = Math.round((序 - 基准毫秒) / 一天毫秒);
    if (偏移天 < 0) return null;
    let 年 = 1900;
    for (; 年 <= 农历换算最大年; 年++) {
        const 年天 = 农历年天数(年);
        if (偏移天 < 年天) break;
        偏移天 -= 年天;
    }
    if (年 > 农历换算最大年) return null;
    const 当年闰月 = 农历闰月(年);
    let 闰 = false;
    let 月 = 1;
    while (月 <= 12) {
        const 月天 = 闰 ? 农历闰月天数(年) : 农历月天数(年, 月);
        if (偏移天 < 月天) break;
        偏移天 -= 月天;
        if (当年闰月 > 0 && 月 === 当年闰月 && !闰) 闰 = true;
        else { 闰 = false; 月++; }
    }
    return 月 <= 12 ? { 年, 月, 日: 偏移天 + 1, 闰 } : null;
}

// ── 中文数字 / 干支 / 农历月日解析 ───────────────────────────────────────

const 天干 = '甲乙丙丁戊己庚辛壬癸';
const 地支 = '子丑寅卯辰巳午未申酉戌亥';
const 干支序表 = new Map<string, number>(Array.from({ length: 60 }, (_, i) => [天干[i % 10] + 地支[i % 12], i]));
const 中文单字数: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const 农历月名映射: Record<string, number> = {
    正: 1, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 冬: 11, 十二: 12, 腊: 12,
};
const 农历日直映: Record<string, number> = { 十: 10, 初十: 10, 二十: 20, 廿: 20, 廿十: 20, 三十: 30, 卅: 30 };
const 农历日前缀表: readonly [string, number, boolean][] = [
    ['初', 0, true], ['二十', 20, false], ['廿', 20, false], ['十', 10, false],
];

function 解析年数(文本: string): number | null {
    const s = 文本.trim();
    if (!s) return null;
    if (s === '元') return 1;
    if (/^\d{1,4}$/.test(s)) return Number(s) >= 1 ? Number(s) : null;
    if (!s.includes('十') && !s.includes('百') && [...s].length >= 2 && [...s].every(ch => ch in 中文单字数)) {
        const 值 = Number([...s].map(ch => String(中文单字数[ch])).join(''));
        return 值 >= 1 ? 值 : null;
    }
    let 总 = 0, 当前 = 0, 命中 = false;
    for (const ch of s) {
        if (ch in 中文单字数) { 当前 = 中文单字数[ch]; 命中 = true; }
        else if (ch === '十' || ch === '百') { 总 += (当前 || 1) * (ch === '十' ? 10 : 100); 当前 = 0; 命中 = true; }
        else return null;
    }
    return 命中 && 总 + 当前 >= 1 ? 总 + 当前 : null;
}

function 解析农历月(月文: string): number | null {
    const s = 月文.trim();
    if (s in 农历月名映射) return 农历月名映射[s];
    const n = /^\d{1,2}$/.test(s) ? Number(s) : 0;
    return n >= 1 && n <= 12 ? n : null;
}

function 解析农历日(日文: string): number | null {
    const s = 日文.trim().replace(/[日号]$/, '');
    if (!s) return null;
    if (/^\d{1,2}$/.test(s)) { const n = Number(s); return n >= 1 && n <= 30 ? n : null; }
    if (s in 农历日直映) return 农历日直映[s];
    if (s in 中文单字数 && 中文单字数[s] >= 1) return 中文单字数[s];
    for (const [前缀, 基数, 允十] of 农历日前缀表) {
        if (!s.startsWith(前缀)) continue;
        const 余 = s.slice(前缀.length);
        if (余 in 中文单字数 && 中文单字数[余] >= 1) return 基数 + 中文单字数[余];
        if ((允十 ? /^(?:10|[1-9])$/ : /^[1-9]$/).test(余)) return 基数 + Number(余);
        return null;
    }
    return null;
}

const 阳历排除词 = /(?:公历|阳历|新历|西历)\s*$/;
const 相对年偏移表: Record<string, number> = { 今年: 0, 明年: 1, 次年: 1, 去年: -1, 后年: 2, 前年: -2 };
const 朝代排除词 = /^(?:今|明|去|次|前|后|去今|新|旧|来|本|上|下|每|过|满|整|第)$|(?:再过|已经|过了|满了|整整|大约|约莫|大概|将近|不过|不到|至少|最多|还有|距今|相隔|隔了|时隔|长达|足足|一共|总共|了第|的第|距今已|之后|之前|以后|以前|未来|过去|这几|那几|近几|前几|后几|头几|最后|每隔|每逢|连着|连续|一连)$/;
const 朝代前置正则 = /(?:^|[\s,，。；;：:（(【[「『]|(?:约定于|定于|定在|约在|约于|改在|改到|将于|将在|直到|直至|[于在到至从自]))([\u4e00-\u9fa5]{2,4}?)(元|[一二三四五六七八九十百]{1,4}|\d{1,3})\s*年\s*$/;

const 中文月部分 = '(?:十一|十二|[正冬腊一二三四五六七八九十])';
const 数字月部分 = '(?:1[0-2]|0?[1-9])';
const 农历特征日 = '(?:初十|初[一二三四五六七八九]|初(?:10|[1-9])|二十[一二三四五六七八九]|二十[1-9]|廿[一二三四五六七八九]|廿[1-9]|十[一二三四五六七八九]|十[1-9]|二十|三十|卅)(?:[日号])?';
const 严格农历日 = '(?:初十|初[一二三四五六七八九]|初(?:10|[1-9])|廿[一二三四五六七八九]|廿[1-9])(?:[日号])?';
const 任意农历日 = `(?:${农历特征日}|(?:30|[12]\\d|0?[1-9])(?:[日号])?|[一二三四五六七八九十][日号])`;

const 显式模式 = new RegExp(
    `(?:农历|阴历|旧历|夏历)\\s*`
    + `(?:(?:(\\d{3,6})\\s*[-/.年]\\s*)|(?:([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])\\s*年\\s*)|(?:([\\u4e00-\\u9fa5]{2,4}?)(元|[一二三四五六七八九十百]{1,4}|\\d{1,3})\\s*年\\s*))?`
    + `(闰)?\\s*`
    + `(?:(${中文月部分}|${数字月部分})\\s*月\\s*(${任意农历日})(?![\\d一二三四五六七八九十])|(${数字月部分})\\s*[-/.]\\s*(30|[12]\\d|0?[1-9])(?!\\d))`,
    'g',
);
const 隐式模式 = new RegExp(
    `(?:(闰)\\s*(${中文月部分}|${数字月部分})\\s*月\\s*(${任意农历日})`
    + `|([正冬腊])\\s*月\\s*(${任意农历日})`
    + `|(${中文月部分})\\s*月\\s*(${农历特征日})`
    + `|(?<!\\d)(${数字月部分})\\s*月\\s*(${严格农历日}))(?![\\d一二三四五六七八九十])`,
    'g',
);

interface 纪年信息 {
    纪年类型: 农历纪年类型;
    年?: number;
    干支年?: string;
    朝代?: string;
    朝代年数?: number;
    相对年偏移?: number;
}

interface 内部匹配 {
    起: number;
    止: number;
    显式农历: boolean;
    内嵌纪年?: 纪年信息;
    闰: boolean;
    月: number;
    日: number;
}

function 提取前置纪年(原文: string, 核心起: number): 纪年信息 & { 起: number; 前导阳历: boolean } {
    const 前文 = 原文.slice(0, 核心起);
    if (阳历排除词.test(前文)) return { 起: 核心起, 纪年类型: '无年', 前导阳历: true };
    const 打包 = (段长: number, 纪年: 纪年信息) => {
        const 起 = 核心起 - 段长;
        return { 起, 前导阳历: 阳历排除词.test(原文.slice(0, 起)), ...纪年 };
    };
    const 相对 = 前文.match(/(今年|明年|次年|去年|后年|前年)\s*$/);
    if (相对) return 打包(相对[0].length, { 纪年类型: '无年', 相对年偏移: 相对年偏移表[相对[1]] });
    const 数年 = 前文.match(/(?<!\d)(\d{3,6})\s*年\s*$/);
    if (数年) return 打包(数年[0].length, { 纪年类型: '公历年', 年: Number(数年[1]) });
    const 干支 = 前文.match(/([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])\s*年\s*$/);
    if (干支 && 干支序表.has(干支[1])) return 打包(干支[0].length, { 纪年类型: '干支', 干支年: 干支[1] });
    const 朝代 = 前文.match(朝代前置正则);
    if (朝代) {
        const 年数 = 解析年数(朝代[2]);
        if (朝代[1].length >= 2 && 年数 !== null && !朝代排除词.test(朝代[1]))
            return 打包(朝代[0].slice(朝代[0].indexOf(朝代[1])).length, { 纪年类型: '朝代', 朝代: 朝代[1], 朝代年数: 年数 });
    }
    return { 起: 核心起, 纪年类型: '无年', 前导阳历: false };
}

function 扫描农历匹配(文本: string): 农历日期[] {
    if (!文本) return [];
    const 候选们: 内部匹配[] = [];
    const 收集 = (起: number, 止: number, 显式农历: boolean, 闰: boolean, 月文: string, 日文: string, 内嵌纪年?: 纪年信息) => {
        const 月 = 解析农历月(月文);
        const 日 = 解析农历日(日文);
        if (月 !== null && 日 !== null) 候选们.push({ 起, 止, 显式农历, 闰, 月, 日, 内嵌纪年 });
    };
    for (const m of 文本.matchAll(显式模式)) {
        const 起 = m.index ?? 0;
        let 内嵌纪年: 纪年信息 | undefined;
        if (m[1]) 内嵌纪年 = { 纪年类型: '公历年', 年: Number(m[1]) };
        else if (m[2] && 干支序表.has(m[2])) 内嵌纪年 = { 纪年类型: '干支', 干支年: m[2] };
        else if (m[3] && m[4] && !朝代排除词.test(m[3])) {
            const 年数 = 解析年数(m[4]);
            if (年数 !== null) 内嵌纪年 = { 纪年类型: '朝代', 朝代: m[3], 朝代年数: 年数 };
        }
        收集(起, 起 + m[0].length, true, Boolean(m[5]), m[6] ?? m[8] ?? '', m[7] ?? m[9] ?? '', 内嵌纪年);
    }
    for (const m of 文本.matchAll(隐式模式)) {
        const 起 = m.index ?? 0;
        const 止 = 起 + m[0].length;
        if (候选们.some(c => 起 < c.止 && 止 > c.起)) continue;
        const [闰, 月文, 日文] = m[1] ? [true, m[2], m[3]]
            : m[4] ? [false, m[4], m[5]]
            : m[6] ? [false, m[6], m[7]]
            : [false, m[8], m[9]];
        收集(起, 止, false, 闰, 月文, 日文);
    }
    候选们.sort((a, b) => a.起 - b.起);

    const 结果: 农历日期[] = [];
    let 上次止 = -1;
    for (const c of 候选们) {
        if (c.起 < 上次止) continue;
        let 起 = c.起;
        let 纪年: 纪年信息;
        if (c.内嵌纪年) {
            纪年 = c.内嵌纪年;
        }
        else {
            const { 起: 前起, 前导阳历, ...前纪年 } = 提取前置纪年(文本, c.起);
            if (!c.显式农历 && 前导阳历) continue;
            起 = 前起;
            纪年 = 前纪年;
        }
        结果.push({ 原文: 文本.slice(起, c.止), 起, 止: c.止, 显式农历: c.显式农历, ...纪年, 月: c.月, 闰: c.闰, 日: c.日 });
        上次止 = c.止;
    }
    return 结果;
}

export const 读农历日期 = (文本: unknown): 农历日期 | null => 扫描农历匹配(String(文本 ?? ''))[0] ?? null;

export function 剥离农历片段(文本: unknown): string {
    const 原 = String(文本 ?? '');
    const 列表 = 扫描农历匹配(原);
    if (!列表.length) return 原;
    let 输出 = '', 游标 = 0;
    for (const 项 of 列表) { 输出 += `${原.slice(游标, 项.起)} `; 游标 = 项.止; }
    return 输出 + 原.slice(游标);
}

const 月展示名 = ['', '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];
const 日个位 = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const 格式化农历日 = (日: number): string =>
    日 <= 9 ? `初${日个位[日]}` : 日 === 10 ? '初十' : 日 < 20 ? `十${日个位[日 - 10]}` : 日 === 20 ? '二十' : 日 < 30 ? `廿${日个位[日 - 20]}` : '三十';

export function 写农历日期(日期: 农历日期 | null | undefined): string {
    if (!日期) return '';
    const 月日 = `${日期.闰 ? '闰' : ''}${月展示名[日期.月] ?? `${日期.月}月`}${格式化农历日(日期.日)}`;
    const 纪年前缀 = 日期.纪年类型 === '公历年' && 日期.年 !== undefined ? `${日期.年}年`
        : 日期.纪年类型 === '干支' && 日期.干支年 ? `${日期.干支年}年`
        : 日期.纪年类型 === '朝代' && 日期.朝代 && 日期.朝代年数 !== undefined ? `${日期.朝代}${日期.朝代年数}年`
        : '';
    return `${纪年前缀}农历${月日}`;
}

export const 读农历日期文本 = (文本: unknown): string => 写农历日期(读农历日期(文本));

// ── 农历 vs 农历 / 公历 vs 农历 比较 ─────────────────────────────────────

function 名义农历日差(目标年差: number, 目标月: number, 目标闰: boolean, 目标日: number, 基准月: number, 基准闰: boolean, 基准日: number): number {
    if (目标年差 === 0 && 目标月 === 基准月 && 目标闰 === 基准闰) return 目标日 - 基准日;
    const 月距 = 目标年差 * 12 + (目标月 - 基准月);
    if (目标闰 === 基准闰) return 月距 * 30 + (目标日 - 基准日);
    if (目标年差 === 0 && 目标月 === 基准月) return 目标闰 ? (30 - 基准日) + 目标日 : -((30 - 目标日) + 基准日);
    if (基准闰) return 月距 > 0 ? (月距 - 1) * 30 + (30 - 基准日) + 目标日 : (月距 + 1) * 30 - ((30 - 目标日) + 基准日) - 30;
    return 月距 > 0 ? 月距 * 30 + (30 - 基准日) + 目标日 : (月距 + 1) * 30 - ((30 - 目标日) + 基准日);
}

const 推算无年偏移 = (目标: 农历日期, 基准月: number, 基准闰: boolean, 基准日: number): number => {
    if (目标.相对年偏移 !== undefined) return 目标.相对年偏移;
    const 差 = 名义农历日差(0, 目标.月, 目标.闰, 目标.日, 基准月, 基准闰, 基准日);
    return 差 < -180 ? 1 : 差 > 180 ? -1 : 0;
};

function 推算农历年差(目标: 农历日期, 基准: 农历日期): { 年差: number; 可用公历年?: { 基准年: number; 目标年: number } } | null {
    if (目标.纪年类型 === '无年') {
        const 年差 = 推算无年偏移(目标, 基准.月, 基准.闰, 基准.日);
        return 基准.纪年类型 === '公历年' && 基准.年 !== undefined
            ? { 年差, 可用公历年: { 基准年: 基准.年, 目标年: 基准.年 + 年差 } }
            : { 年差 };
    }
    if (基准.纪年类型 === '无年') {
        const 基准偏移 = 推算无年偏移(基准, 目标.月, 目标.闰, 目标.日);
        const 年差 = -基准偏移;
        return 目标.纪年类型 === '公历年' && 目标.年 !== undefined
            ? { 年差, 可用公历年: { 基准年: 目标.年 + 基准偏移, 目标年: 目标.年 } }
            : { 年差 };
    }
    if (目标.纪年类型 === '公历年' && 基准.纪年类型 === '公历年' && 目标.年 !== undefined && 基准.年 !== undefined)
        return { 年差: 目标.年 - 基准.年, 可用公历年: { 基准年: 基准.年, 目标年: 目标.年 } };
    if (目标.纪年类型 === '朝代' && 基准.纪年类型 === '朝代' && 目标.朝代 && 目标.朝代 === 基准.朝代
        && 目标.朝代年数 !== undefined && 基准.朝代年数 !== undefined)
        return { 年差: 目标.朝代年数 - 基准.朝代年数 };
    if (目标.纪年类型 === '干支' && 基准.纪年类型 === '干支' && 目标.干支年 && 基准.干支年) {
        const a = 干支序表.get(目标.干支年), b = 干支序表.get(基准.干支年);
        if (a !== undefined && b !== undefined) {
            const 差 = (a - b + 60) % 60;
            return { 年差: 差 > 30 ? 差 - 60 : 差 };
        }
    }
    return null;
}

export function 农历日差(目标: 农历日期, 基准: 农历日期): number | null {
    const 年信息 = 推算农历年差(目标, 基准);
    if (!年信息) return null;
    if (年信息.可用公历年) {
        const { 基准年, 目标年 } = 年信息.可用公历年;
        if (在换算范围内(基准年) && 在换算范围内(目标年)) {
            const 基准公历 = 农历转公历(基准年, 基准.月, 基准.日, 基准.闰);
            const 目标公历 = 农历转公历(目标年, 目标.月, 目标.日, 目标.闰);
            if (!基准公历 || !目标公历) return null;
            return 日差(目标公历, 基准公历);
        }
    }
    return 名义农历日差(年信息.年差, 目标.月, 目标.闰, 目标.日, 基准.月, 基准.闰, 基准.日);
}

export function 公历比农历(农历目标: 农历日期, 公历今天: string): { 约定公历: string; 剩余天数: number } | null {
    const 今农历 = 公历转农历(公历今天);
    if (!今农历) return null;
    const 目标农历年 = 农历目标.纪年类型 === '公历年' && 农历目标.年 !== undefined ? 农历目标.年
        : 农历目标.纪年类型 === '无年' ? 今农历.年 + 推算无年偏移(农历目标, 今农历.月, 今农历.闰, 今农历.日)
        : null;
    if (目标农历年 === null || !在换算范围内(目标农历年)) return null;
    const 约定公历 = 农历转公历(目标农历年, 农历目标.月, 农历目标.日, 农历目标.闰);
    const 差 = 约定公历 ? 日差(约定公历, 公历今天) : null;
    return 约定公历 && 差 !== null ? { 约定公历, 剩余天数: 差 } : null;
}
