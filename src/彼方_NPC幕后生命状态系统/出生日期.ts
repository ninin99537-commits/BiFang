// 彼方 · 出生日期解析与实时周岁/生日提醒计算
import { 剥离农历片段 } from './农历日期';
export interface 出生日期解析 { 年: number | null; 月: number; 日: number }
export interface 年龄生日信息 {
    周岁: number | null; 距生日天数: number | null; 提醒: string; 注入文本: string; 面板文本: string;
}

const 补二 = (n: number) => String(n).padStart(2, '0');
const 中文年月日 = /(\d{1,6})年(\d{1,2})月(\d{1,2})[日号]?/g;
const 符号年月日 = /(?<!\d)(\d{1,6})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g;
const 造UTC = (年: number, 月: number, 日: number) => {
    const d = new Date(0);
    d.setUTCFullYear(年, 月 - 1, 日);
    d.setUTCHours(0, 0, 0, 0);
    return d;
};
function 合法月日(年: number, 月: number, 日: number): boolean {
    if (!Number.isInteger(年) || !Number.isInteger(月) || !Number.isInteger(日) || 月 < 1 || 月 > 12 || 日 < 1 || 日 > 31)
        return false;
    const d = 造UTC(年, 月, 日);
    return d.getUTCFullYear() === 年 && d.getUTCMonth() + 1 === 月 && d.getUTCDate() === 日;
}
const 生日日 = (年: number, 月: number, 日: number) => (月 === 2 && 日 === 29 && !合法月日(年, 2, 29) ? 28 : 日);

/** 解析出生日期：支持 YYYY-MM-DD / YYYY年M月D日 / MM-DD / M月D日 */
export function 解析出生日期(raw: unknown): 出生日期解析 | null {
    const text = String(raw ?? '').trim();
    if (!text) return null;
    for (const re of [中文年月日, 符号年月日]) {
        const m = text.matchAll(re).next().value;
        if (m) {
            const 年 = +m[1], 月 = +m[2], 日 = +m[3];
            return 合法月日(年, 月, 日) ? { 年, 月, 日 } : null;
        }
    }
    const md = /(\d{1,2})月(\d{1,2})[日号]?/.exec(text) ?? /^(\d{1,2})[-/.](\d{1,2})$/.exec(text);
    if (!md) return null;
    const 月 = +md[1], 日 = +md[2];
    return 合法月日(2000, 月, 日) ? { 年: null, 月, 日 } : null;
}

function 提取剧情日期(剧情时间: unknown): { 年: number; 月: number; 日: number } | null {
    const raw = 剥离农历片段(String(剧情时间 ?? '').trim()).trim();
    if (!raw) return null;
    const matches: Array<{ index: number; 年: number; 月: number; 日: number }> = [];
    for (const re of [中文年月日, 符号年月日]) {
        for (const m of raw.matchAll(re)) {
            const 年 = +m[1], 月 = +m[2], 日 = +m[3];
            if (合法月日(年, 月, 日)) matches.push({ index: m.index ?? 0, 年, 月, 日 });
        }
    }
    matches.sort((a, b) => a.index - b.index);
    return matches.length > 0 ? matches[matches.length - 1] : null;
}

function 算距生日天数(今: { 年: number; 月: number; 日: number }, 出生月: number, 出生日: number): number {
    const 今毫秒 = 造UTC(今.年, 今.月, 今.日).getTime();
    let 目标 = 造UTC(今.年, 出生月, 生日日(今.年, 出生月, 出生日)).getTime();
    if (目标 < 今毫秒) 目标 = 造UTC(今.年 + 1, 出生月, 生日日(今.年 + 1, 出生月, 出生日)).getTime();
    return Math.round((目标 - 今毫秒) / 86400000);
}

export function 计算年龄与生日(出生日期: unknown, 剧情时间: unknown): 年龄生日信息 | null {
    const 原文 = String(出生日期 ?? '').trim();
    if (!原文) return null;
    const 出生 = 解析出生日期(原文);
    if (!出生) return { 周岁: null, 距生日天数: null, 提醒: '', 注入文本: 原文, 面板文本: 原文 };
    const 今 = 提取剧情日期(剧情时间);
    const 月日串 = `${补二(出生.月)}-${补二(出生.日)}`;
    let 周岁: number | null = null, 距生日天数: number | null = null, 提醒 = '';
    if (今) {
        if (出生.年 !== null) {
            const 差 = 今.年 - 出生.年 - (今.月 < 出生.月 || (今.月 === 出生.月 && 今.日 < 生日日(今.年, 出生.月, 出生.日)) ? 1 : 0);
            if (差 >= 0) 周岁 = 差;
        }
        距生日天数 = 算距生日天数(今, 出生.月, 出生.日);
        提醒 = 距生日天数 === 0 ? '今日生日' : 距生日天数 > 0 && 距生日天数 <= 3 ? `${距生日天数}天后生日` : '';
    }
    const 生于串 = 出生.年 !== null ? `${String(出生.年).padStart(4, '0')}-${月日串}` : 月日串;
    return 周岁 !== null
        ? { 周岁, 距生日天数, 提醒, 注入文本: `${周岁}岁（生于${生于串}${提醒 ? ` · ${提醒}` : ''}）`, 面板文本: `${周岁}岁 · ${提醒 || 月日串}` }
        : { 周岁: null, 距生日天数, 提醒, 注入文本: `生日 ${生于串}${提醒 ? `（${提醒}）` : ''}`, 面板文本: `生日 ${月日串}${提醒 ? ` · ${提醒}` : ''}` };
}
