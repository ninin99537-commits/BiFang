// 彼方 · 剧情日期: 认日期 / 写日期 / 比日差 / 切区间 —— 剧情时间的**日期部分**只有这一套口径。
//
// 为什么单独一个 module: 同一个 "YYYY-MM-DD"(年份 3~6 位, 连字符/斜杠/点号/中文年月日都认)
// 以前在 7 个文件里被 13 个正则各认一遍; 日历日差散着算了 5 处; 区间切分有两份, 分隔符还不一样
// (剧情时间用 /至|到|~/, 事务台账用 /至|~|—/ —— 少了「到」, 于是"18:41 到 00:20"这种跨午夜的
// 剧情时间在台账侧被当成**开始那天**, 已挂天数与"约定日期已过"都差一天)。
//
// 口径(全库一致, 改这里就是改全部):
//   - 年份 3~6 位(0004 / 0137 / 12640 都认), **不写死四位**; 月日按需补零, 不截断年份
//   - 日期一律用 UTC 零点做基准算日历日差(不受本地时区/夏令时影响)
//   - 年份 0~99 不能被 JS 的 Date.UTC 悄悄映射到 1900+(用 setUTCFullYear 绕开)

/** 认出来的日期(年原样, 月日补零) */
export type 日期 = { 年: string; 月: string; 日: string };

/** 能认出来的日期: 2025-09-18 / 2025/9/18 / 2025.9.18 / 2025年9月18日 */
const 日期模式 = /(\d{3,6})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/;
/** "YYYY-M-D" / "YYYY/M/D"(已带年份的整日期, 用于算日差) */
const 整日期模式 = /^(\d{3,6})-(\d{1,2})-(\d{1,2})$/;
/** 区间分隔符: 剧情时间写成"开始 至 结束"时用。**所有写法都得认** —— 少一个就是一天误差
 *
 *  ⚠⚠ **顺序有意义：多字符词必须排在单字符前面。**
 *
 *     JS 的 alternation 是**左优先**：`/至|直至/` 对 `直至` 会先匹配 `至`，
 *     剩下 `直` 变成一段 → **切出三段而不是两段**。
 *
 *     所以排列顺序是：三字词 → 两字词 → 单字 → 符号。
 *     `tests/bifang-区间分隔符.test.ts` 有一条专门钉这个。
 *
 *  ── 2026-11-20 扩到底（需求方 #627）──
 *
 *     原五种：至 / 到 / ~ / —(em-dash) / －(全角减号)
 *     新增：  – (en-dash) / ～(全角波浪) / 直到 / 一直到 / 直至 / 起到
 *
 *     为什么一次扩到底：这是**一处改、三方生效**的事
 *     （`卡合并` 的 `最后剧情时刻` / `剧情时间` 的 `parseStoryTimeRange` /
 *      台账的日差都走这里），现在扩比将来遇到再改便宜。
 *
 *     ⚠ 仍然不是"所有可能的分隔符" —— 模型还能写出我们没列到的说法。
 *       但**三方一致性**成立，比"三处各认一半"安全一个量级。
 */
const 区间分隔 = /一直到|直至|直到|起到|至|到|~|—|－|–|～/;

/** 从文本里认出**第一个**日期; 认不出返回 null */
export function 读日期(文本: unknown): 日期 | null {
    const m = String(文本 ?? '').match(日期模式);
    if (!m)
        return null;
    return { 年: m[1], 月: m[2].padStart(2, '0'), 日: m[3].padStart(2, '0') };
}

/** 日期 → "YYYY-MM-DD"; 年份可选补到至少 4 位(0137 已是 4 位, 12640 保持原样) */
export function 写日期(日期: 日期, 年补到4位 = false): string {
    const 年 = 年补到4位 ? 日期.年.padStart(4, '0') : 日期.年;
    return `${年}-${日期.月}-${日期.日}`;
}

/** 从文本里认出第一个日期并写成 "YYYY-MM-DD"; 认不出返回空串(调用方按"认不出"兜底) */
export function 读日期文本(文本: unknown): string {
    const 日 = 读日期(文本);
    return 日 ? 写日期(日) : '';
}

/** 与 日期模式 同一份规则, 只是钉在文本开头(允许前导空白) */
const 开头日期模式 = new RegExp(`^\\s*${日期模式.source}`);
/** 只有月日、没有年份的开头(「9月17日」), 年份要从剧情时间借 */
const 开头月日模式 = /^\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/;

/**
 * 文本**开头**的日期, 写成 "YYYY-MM-DD" + 它在原文里占了多长(含紧跟的空白)。
 * 与 读日期文本 的区别: 那个在整串里找第一个日期(「约好 0137-08-20 去镇上」也算), 这个只认开头 ——
 * 事件条目的日期是「这件事哪天发生」, 只能在开头; 正文中间的日期可能是约好的日子。
 * `今天`("YYYY-MM-DD")给了时, 没年份的「9月17日」借它的年份; 借出来比今天还晚就算去年(跨年时的「12月30日」)。
 * 开头不是日期返回 null。
 */
export function 开头日期(文本: unknown, 今天 = ''): { 日期: string; 长度: number } | null {
    const 文 = String(文本 ?? '');
    const 全 = 文.match(开头日期模式);
    if (全)
        return { 日期: 写日期({ 年: 全[1], 月: 全[2].padStart(2, '0'), 日: 全[3].padStart(2, '0') }), 长度: 全[0].length };
    const 月日 = 文.match(开头月日模式);
    const 今 = String(今天 ?? '').match(整日期模式);
    if (!月日 || !今)
        return null;
    const 月 = 月日[1].padStart(2, '0');
    const 日 = 月日[2].padStart(2, '0');
    let 年 = 今[1];
    if (`${月}-${日}` > `${今[2].padStart(2, '0')}-${今[3].padStart(2, '0')}`)
        年 = String(Number(年) - 1).padStart(年.length, '0');
    const 余 = 文.slice(月日[0].length).match(/^\s*/)?.[0].length ?? 0;
    return { 日期: `${年}-${月}-${日}`, 长度: 月日[0].length + 余 };
}

/**
 * 文本开头是不是日期(含没年份的「9月17日」)。只回答「是不是」, 不需要知道是哪一年 ——
 * 给「、」切条目用(切分在补日期之前, 那时还没有统一写法)。与 开头日期 同一套规则。
 */
export function 以日期开头(文本: unknown): boolean {
    const 文 = String(文本 ?? '');
    return 开头日期模式.test(文) || 开头月日模式.test(文);
}

/** 文本里出现的所有完整日期(任意写法), 统一成 "YYYY-MM-DD"。没年份的月日不算(没法确定是哪一年)。
 *  支持完整/紧凑日期区间(如 "2019-09-20~2019-09-22" / "2019-09-20~21" / "2019-09-20~09-22"), 按日历展开(最多 31 天), 供往事归档与旧行清理对得上。 */
export function 全部日期文本(文本: unknown): string[] {
    const 结果: string[] = [];
    const 区间日期模式 = new RegExp(
        `${日期模式.source}(?:\\s*(?:~|～|至|到|—|－|–|-)\\s*(?:(?:(\\d{3,6})\\s*[-/.年]\\s*)?(?:(\\d{1,2})\\s*[-/.月]\\s*)?(\\d{1,2})\\s*日?(?!\\s*[:：\\d-])))?`,
        'g',
    );
    for (const m of String(文本 ?? '').matchAll(区间日期模式)) {
        const 起 = 写日期({ 年: m[1], 月: m[2].padStart(2, '0'), 日: m[3].padStart(2, '0') });
        结果.push(起);
        const 止日文本 = m[6];
        if (!止日文本)
            continue;
        const 止年 = m[4] ?? m[1];
        const 止月 = (m[5] ?? m[2]).padStart(2, '0');
        const 止日 = 止日文本.padStart(2, '0');
        const 止 = 写日期({ 年: 止年, 月: 止月, 日: 止日 });
        const 跨 = 日差(止, 起);
        const 起序 = 日序(起);
        if (跨 !== null && 跨 > 0 && 跨 <= 31 && 起序 !== null) {
            for (let k = 1; k <= 跨; k++) {
                const d = new Date(起序 + k * 86400000);
                const 年文 = String(d.getUTCFullYear()).padStart(m[1].length, '0');
                结果.push(`${年文}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`);
            }
        }
        else if (m[4]) {
            // 跨度超过 31 天或倒序的完整年份终点，至少保留终点日期本身
            结果.push(止);
        }
    }
    return 结果;
}

/** "YYYY-MM-DD" → 当天 UTC 零点的毫秒数; 认不出返回 null */
export function 日序(日期文本: unknown): number | null {
    const m = String(日期文本 ?? '').trim().match(整日期模式);
    if (!m)
        return null;
    const d = new Date(0);
    // setUTCFullYear: Date.UTC 对 0~99 年会映射到 1900+(0004 这类世界纪年会被算到 1904)
    d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
    d.setUTCHours(0, 0, 0, 0);
    const ts = d.getTime();
    return Number.isNaN(ts) ? null : ts;
}

/** 两个日期文本之间差几个**日历日**(甲 − 乙); 任一认不出返回 null */
export function 日差(甲: unknown, 乙: unknown): number | null {
    const a = 日序(甲);
    const b = 日序(乙);
    if (a === null || b === null)
        return null;
    return Math.round((a - b) / 86400000);
}

/** 按区间分隔符切开(剧情时间 "开始 至 结束" → ['开始', '结束']) */
export function 切区间(文本: unknown): string[] {
    return String(文本 ?? '').split(区间分隔).map(段 => 段.trim()).filter(Boolean);
}

/** 区间里**最后一段**(= 结束时刻所在那一段); 不是区间时就是整串。认日期/算"今天"都用它 */
export function 区间末(文本: unknown): string {
    const 段们 = 切区间(文本);
    return 段们.length > 0 ? 段们[段们.length - 1] : '';
}

/** 时间戳 → 当天(按剧情时间那套本地年月日)的日序。**要拿时间戳比日差就先过这里**,
 *  别再各算一套(local 一套、UTC 一套) —— 两套引擎算出来的差在跨时区/跨夏令时的时候会打架。 */
export function 日序自时间戳(ts: number | null | undefined): number | null {
    if (ts === null || ts === undefined || !Number.isFinite(ts))
        return null;
    const d = new Date(ts);
    return 日序(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
}

/** 两个日序之间差几个日历日(甲 − 乙); 任一为空返回 null */
export function 日差序(甲: number | null, 乙: number | null): number | null {
    if (甲 === null || 乙 === null)
        return null;
    return Math.round((甲 - 乙) / 86400000);
}

/** 两个时间戳之间差几个日历日(甲 − 乙) */
export function 日差自时间戳(甲: number | null | undefined, 乙: number | null | undefined): number | null {
    return 日差序(日序自时间戳(甲), 日序自时间戳(乙));
}

/** 时间戳 → 日期键 "YYYY-MM-DD"。
 *  **不能对 fmtStoryTime 的结果 slice(0,10)**: 年份可能是 5~6 位(12640-03-01), 那样会截掉日期最后一位 */
export function 日期键自时间戳(ts: number | null | undefined): string {
    if (ts === null || ts === undefined || !Number.isFinite(ts))
        return '';
    const d = new Date(ts);
    return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

