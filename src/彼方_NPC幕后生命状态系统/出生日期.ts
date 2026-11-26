// 彼方 · 出生日期解析与实时周岁/生日提醒计算
// ---------------------------------------------------------------------------
// 凡是算术交代码，不让模型在跨年或过生日时自己心算年龄：
//   - 支持完整公历出生日期（YYYY-MM-DD / YYYY/M/D / YYYY年M月D日，兼容 0137 这类古代/架空年份）
//   - 支持仅知月日（MM-DD / M月D日）
//   - 未知历法（如"元和三年三月初七"）原样展示，不强行做公历减法

export interface 出生日期解析 {
    年: number | null;
    月: number;
    日: number;
}

export interface 年龄生日信息 {
    周岁: number | null;
    距生日天数: number | null;
    提醒: string;
    /** 写入主 AI 明细表「年龄/生日」列的紧凑文本 */
    注入文本: string;
    /** 人物详情页顶部展示的精简徽标文本 */
    面板文本: string;
}

function 合法月日(年: number, 月: number, 日: number): boolean {
    if (!Number.isInteger(年) || !Number.isInteger(月) || !Number.isInteger(日))
        return false;
    if (月 < 1 || 月 > 12 || 日 < 1 || 日 > 31)
        return false;
    const d = new Date(0);
    d.setUTCFullYear(年, 月 - 1, 日);
    d.setUTCHours(0, 0, 0, 0);
    return d.getUTCFullYear() === 年 && d.getUTCMonth() + 1 === 月 && d.getUTCDate() === 日;
}

function 转UTC毫秒(年: number, 月: number, 日: number): number {
    const d = new Date(0);
    d.setUTCFullYear(年, 月 - 1, 日);
    d.setUTCHours(0, 0, 0, 0);
    return d.getTime();
}

const 补二 = (n: number) => String(n).padStart(2, '0');

/** 解析「出生日期」字段：支持 YYYY-MM-DD / YYYY年M月D日 / MM-DD / M月D日 */
export function 解析出生日期(raw: unknown): 出生日期解析 | null {
    const text = String(raw ?? '').trim();
    if (!text)
        return null;
    const fullCn = /(\d{1,4})年(\d{1,2})月(\d{1,2})[日号]?/.exec(text);
    if (fullCn) {
        const 年 = Number(fullCn[1]);
        const 月 = Number(fullCn[2]);
        const 日 = Number(fullCn[3]);
        return 合法月日(年, 月, 日) ? { 年, 月, 日 } : null;
    }
    const fullIso = /(?:^|[^\d])(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[^\d]|$)/.exec(text);
    if (fullIso) {
        const 年 = Number(fullIso[1]);
        const 月 = Number(fullIso[2]);
        const 日 = Number(fullIso[3]);
        return 合法月日(年, 月, 日) ? { 年, 月, 日 } : null;
    }
    const mdCn = /(\d{1,2})月(\d{1,2})[日号]?/.exec(text);
    if (mdCn) {
        const 月 = Number(mdCn[1]);
        const 日 = Number(mdCn[2]);
        return 合法月日(2000, 月, 日) ? { 年: null, 月, 日 } : null;
    }
    const mdIso = /^(\d{1,2})[-/.](\d{1,2})$/.exec(text);
    if (mdIso) {
        const 月 = Number(mdIso[1]);
        const 日 = Number(mdIso[2]);
        return 合法月日(2000, 月, 日) ? { 年: null, 月, 日 } : null;
    }
    return null;
}

/** 从彼方「剧情时间」里提取当前日期（区间取结束端，兼容 4 位以下年份与中文年月日） */
function 提取剧情日期(剧情时间: unknown): { 年: number; 月: number; 日: number } | null {
    const raw = String(剧情时间 ?? '').trim();
    if (!raw)
        return null;
    // 若是时间区间（如 "2039-07-13 11:00 ~ 2039-07-14 08:00"），取最后一段的日期
    const matches: Array<{ 年: number; 月: number; 日: number }> = [];
    for (const m of raw.matchAll(/(\d{1,4})年(\d{1,2})月(\d{1,2})[日号]?/g)) {
        const 年 = Number(m[1]), 月 = Number(m[2]), 日 = Number(m[3]);
        if (合法月日(年, 月, 日))
            matches.push({ 年, 月, 日 });
    }
    for (const m of raw.matchAll(/(?:^|[^\d])(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[^\d]|$)/g)) {
        const 年 = Number(m[1]), 月 = Number(m[2]), 日 = Number(m[3]);
        if (合法月日(年, 月, 日))
            matches.push({ 年, 月, 日 });
    }
    return matches.length > 0 ? matches[matches.length - 1] : null;
}

/** 计算距下一次生日还有几天（0 = 今日生日）；闰年 02-29 在平年按 02-28 计 */
function 算距生日天数(今: { 年: number; 月: number; 日: number }, 出生月: number, 出生日: number): number {
    const 落日 = (年: number) => {
        const 日 = 出生月 === 2 && 出生日 === 29 && !合法月日(年, 2, 29) ? 28 : 出生日;
        return 转UTC毫秒(年, 出生月, 日);
    };
    const 今毫秒 = 转UTC毫秒(今.年, 今.月, 今.日);
    let 目标 = 落日(今.年);
    if (目标 < 今毫秒)
        目标 = 落日(今.年 + 1);
    return Math.round((目标 - 今毫秒) / 86400000);
}

/**
 * 结合当前剧情时间，计算角色实时周岁与临近生日提醒。
 * - `出生日期` 为空时返回 null（调用方直接省略该列/徽标，零冗余）；
 * - 非公历文本原样回传，不强行算岁数。
 */
export function 计算年龄与生日(出生日期: unknown, 剧情时间: unknown): 年龄生日信息 | null {
    const 原文 = String(出生日期 ?? '').trim();
    if (!原文)
        return null;
    const 出生 = 解析出生日期(原文);
    if (!出生) {
        return {
            周岁: null,
            距生日天数: null,
            提醒: '',
            注入文本: 原文,
            面板文本: 原文,
        };
    }
    const 今 = 提取剧情日期(剧情时间);
    const 月日串 = `${补二(出生.月)}-${补二(出生.日)}`;
    let 周岁: number | null = null;
    let 距生日天数: number | null = null;
    let 提醒 = '';
    if (今) {
        if (出生.年 !== null) {
            const 当年生日日 = 出生.月 === 2 && 出生.日 === 29 && !合法月日(今.年, 2, 29) ? 28 : 出生.日;
            const 差 = 今.年 - 出生.年 - (今.月 < 出生.月 || (今.月 === 出生.月 && 今.日 < 当年生日日) ? 1 : 0);
            if (差 >= 0)
                周岁 = 差;
        }
        距生日天数 = 算距生日天数(今, 出生.月, 出生.日);
        if (距生日天数 === 0)
            提醒 = '今日生日';
        else if (距生日天数 > 0 && 距生日天数 <= 3)
            提醒 = `${距生日天数}天后生日`;
    }
    const 生于串 = 出生.年 !== null ? `${String(出生.年).padStart(4, '0')}-${月日串}` : 月日串;
    if (周岁 !== null) {
        return {
            周岁,
            距生日天数,
            提醒,
            注入文本: `${周岁}岁（生于${生于串}${提醒 ? ` · ${提醒}` : ''}）`,
            面板文本: `${周岁}岁 · ${提醒 || 月日串}`,
        };
    }
    return {
        周岁: null,
        距生日天数,
        提醒,
        注入文本: `生日 ${生于串}${提醒 ? `（${提醒}）` : ''}`,
        面板文本: `生日 ${月日串}${提醒 ? ` · ${提醒}` : ''}`,
    };
}
