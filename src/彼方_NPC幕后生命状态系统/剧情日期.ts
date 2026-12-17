// 彼方 · 剧情日期：日期解析 / 格式化 / 日差 / 区间切分（全库唯一口径，年份支持 3~6 位，日差按 UTC 零点）
export type 日期 = { 年: string; 月: string; 日: string };

const 补二 = (n: string | number) => String(n).padStart(2, '0');
function 是合法日历(年: number, 月: number, 日: number): boolean {
    if (!Number.isInteger(年) || !Number.isInteger(月) || !Number.isInteger(日) || 月 < 1 || 月 > 12 || 日 < 1 || 日 > 31)
        return false;
    const d = new Date(0);
    d.setUTCFullYear(年, 月 - 1, 日);
    d.setUTCHours(0, 0, 0, 0);
    return d.getUTCFullYear() === 年 && d.getUTCMonth() + 1 === 月 && d.getUTCDate() === 日;
}
const 日期模式 = /(\d{3,6})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/;
const 整日期模式 = /^(\d{3,6})-(\d{1,2})-(\d{1,2})$/;
// 顺序不可改：多字词必须排在单字前面，避免左优先切出三段
const 区间分隔 = /一直到|直至|直到|起到|至|到|~|—|－|–|～/;
const 开头日期模式 = new RegExp(`^\\s*${日期模式.source}`);
const 开头月日模式 = /^\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/;
const 区间日期模式 = new RegExp(
    `${日期模式.source}(?:\\s*(?:~|～|至|到|—|－|–|-)\\s*(?:(?:(\\d{3,6})\\s*[-/.年]\\s*)?(?:(\\d{1,2})\\s*[-/.月]\\s*)?(\\d{1,2})\\s*日?(?!\\s*[:：\\d-])))?`,
    'g',
);

export function 读日期(文本: unknown): 日期 | null {
    const m = String(文本 ?? '').match(日期模式);
    if (!m || !是合法日历(+m[1], +m[2], +m[3])) return null;
    return { 年: m[1], 月: 补二(m[2]), 日: 补二(m[3]) };
}
export function 写日期(日期: 日期, 年补到4位 = false): string {
    return `${年补到4位 ? 日期.年.padStart(4, '0') : 日期.年}-${日期.月}-${日期.日}`;
}
export function 读日期文本(文本: unknown): string {
    const 日 = 读日期(文本);
    return 日 ? 写日期(日) : '';
}
export function 开头日期(文本: unknown, 今天 = ''): { 日期: string; 长度: number } | null {
    const 文 = String(文本 ?? '');
    const 全 = 文.match(开头日期模式);
    if (全) {
        if (!是合法日历(+全[1], +全[2], +全[3])) return null;
        return { 日期: 写日期({ 年: 全[1], 月: 补二(全[2]), 日: 补二(全[3]) }), 长度: 全[0].length };
    }
    const 月日 = 文.match(开头月日模式), 今 = String(今天 ?? '').match(整日期模式);
    if (!月日 || !今) return null;
    const 月 = 补二(月日[1]), 日 = 补二(月日[2]);
    let 年 = 今[1];
    if (`${月}-${日}` > `${补二(今[2])}-${补二(今[3])}`) 年 = String(Number(年) - 1).padStart(年.length, '0');
    if (!是合法日历(+年, +月, +日)) return null;
    const 余 = 文.slice(月日[0].length).match(/^\s*/)?.[0].length ?? 0;
    return { 日期: `${年}-${月}-${日}`, 长度: 月日[0].length + 余 };
}
export function 以日期开头(文本: unknown): boolean {
    const 文 = String(文本 ?? '');
    return 开头日期模式.test(文) || 开头月日模式.test(文);
}
/** 提取文本中全部完整日期并展开紧凑区间（最多 31 天） */
export function 全部日期文本(文本: unknown): string[] {
    const 结果: string[] = [];
    for (const m of String(文本 ?? '').matchAll(区间日期模式)) {
        if (!是合法日历(+m[1], +m[2], +m[3])) continue;
        const 起 = 写日期({ 年: m[1], 月: 补二(m[2]), 日: 补二(m[3]) });
        结果.push(起);
        if (!m[6]) continue;
        const 止月 = m[5] ?? m[2];
        const 止日 = m[6];
        let 止年 = m[4] ?? m[1];
        if (!m[4] && m[5] && `${补二(止月)}-${补二(止日)}` < `${补二(m[2])}-${补二(m[3])}`) {
            止年 = String(Number(m[1]) + 1).padStart(m[1].length, '0');
        }
        if (!是合法日历(+止年, +止月, +止日)) continue;
        const 止 = 写日期({ 年: 止年, 月: 补二(止月), 日: 补二(止日) });
        const 跨 = 日差(止, 起), 起序 = 日序(起);
        if (跨 !== null && 跨 > 0 && 跨 <= 31 && 起序 !== null) {
            for (let k = 1; k <= 跨; k++) {
                const d = new Date(起序 + k * 86400000);
                结果.push(`${String(d.getUTCFullYear()).padStart(m[1].length, '0')}-${补二(d.getUTCMonth() + 1)}-${补二(d.getUTCDate())}`);
            }
        }
        else if (日序(止) !== null) 结果.push(止);
    }
    return 结果;
}
export function 日序(日期文本: unknown): number | null {
    const m = String(日期文本 ?? '').trim().match(整日期模式);
    if (!m) return null;
    const 年 = +m[1], 月 = +m[2], 日 = +m[3];
    if (!是合法日历(年, 月, 日)) return null;
    const d = new Date(0);
    d.setUTCFullYear(年, 月 - 1, 日);
    d.setUTCHours(0, 0, 0, 0);
    const ts = d.getTime();
    return Number.isNaN(ts) ? null : ts;
}
export function 日差序(甲: number | null, 乙: number | null): number | null {
    return 甲 === null || 乙 === null ? null : Math.round((甲 - 乙) / 86400000);
}
export function 日差(甲: unknown, 乙: unknown): number | null {
    return 日差序(日序(甲), 日序(乙));
}
export function 切区间(文本: unknown): string[] {
    return String(文本 ?? '').split(区间分隔).map(段 => 段.trim()).filter(Boolean);
}
export function 区间末(文本: unknown): string {
    const 段们 = 切区间(文本);
    return 段们.length > 0 ? 段们[段们.length - 1] : '';
}
export function 日期键自时间戳(ts: number | null | undefined): string {
    if (ts == null || !Number.isFinite(ts)) return '';
    const d = new Date(ts);
    return `${String(d.getUTCFullYear()).padStart(4, '0')}-${补二(d.getUTCMonth() + 1)}-${补二(d.getUTCDate())}`;
}
export function 日序自时间戳(ts: number | null | undefined): number | null {
    return 日序(日期键自时间戳(ts));
}
export function 日差自时间戳(甲: number | null | undefined, 乙: number | null | undefined): number | null {
    return 日差序(日序自时间戳(甲), 日序自时间戳(乙));
}

