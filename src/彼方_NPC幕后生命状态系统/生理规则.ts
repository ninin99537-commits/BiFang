// 彼方 · 生理规则: 周期阶段 / 受孕判定 / 孕期哺乳期 / 怀孕知晓(纯函数, 不依赖酒馆平台)
// 从 update.ts 原样搬出(仅改归属, 行为未变)。这里的常量与规则, 与 prompts.ts 里写给模型的
// 中文说明是同一套规则的两份表述——集中在此是为了让两份能被逐条对照, 不再各改各的。

import { 日期键自时间戳, 日差自时间戳 } from './剧情日期';
import { fmtStoryTime, parseStoryTime, parseStoryTimeRange } from './剧情时间';

/** 生理字段(仅当某 NPC 卡里出现了任一生理字段、即被判定为女性/双性等可怀孕角色时, 才要求全部补全) */
const PHYSIO_FIELDS = ['生理周期', '是否怀孕', '周期影响', '当前防护', '近期性行为'];
/** 周期长度随机范围(可怀孕角色首次建档时确定, 之后锁死, 不随 AI 覆盖变化) */
const PHYSIO_CYCLE_MIN = 21;
const PHYSIO_CYCLE_MAX = 35;
/** 从"生理周期"文本提取当前 Day(如 "排卵期 Day 13/25" → 13; "孕期 孕6周+3天" → null) */
function extractCycleDay(physioText: unknown): number | null {
    const m = String(physioText ?? '').match(/Day\s*(\d+)/i);
    return m ? +m[1] : null;
}
/**
 * 受孕事件「防护」的**合法枚举**（2026-11-26, P12）。
 *
 * 与 `prompts.ts` 里写给模型的枚举是**同一份口径**：无 / 外射 / 避孕套 / 避孕药。
 * 允许后面带括号补注（`外射(拔出体外)`、`避孕套（全程）`）—— 那是提示词示例的写法。
 */
const 防护枚举 = ['无', '外射', '避孕套', '避孕药'] as const;
/**
 * 卡上隐藏标记：上次发现「受孕事件.防护」缺失/认不出时置「是」，面板据此标黄。
 *
 * ⚠ **合规轮必须清掉它**（见 `applyConceptionCheck` 开头那段）——
 *   不清就会"恒黄"，而恒黄的告警等于没有告警（和"横幅恒红"同一个病）。
 */
const 防护缺失标记 = '__受孕判定_防护缺失已警告';
/**
 * 事件「防护」是否落在枚举里。
 *
 * ── 为什么是"精确匹配 + 可带括号补注"，不是 `includes` ──
 *
 *  `String(protection).includes('无')` 会把「无效」「无法确认」也认成合法值 ——
 *  那是把**认不出**伪装成**认得出**，方向正好错（该告警的变成静默通过）。
 *  枚举值本身很短（2~3 字），精确比较不会误伤任何真实写法。
 *
 * ── 为什么"认不出"必须与"无"分开 ──
 *
 *  `无` 是**合法枚举**（×1，判定照常）；**空/认不出是缺陷信号**。
 *  以前两者被合并成同一分支（`calcConceptionRate` 末尾那个 `: 1` 兜底），
 *  于是"AI 漏填了防护"与"AI 说没有防护"在数据上长得完全一样 —— 那才是漏洞。
 */
function 防护认得(protection: unknown): boolean {
    const 文 = String(protection ?? '').trim();
    if (!文)
        return false;
    return 防护枚举.some(值 => 文 === 值 || 文.startsWith(`${值}(`) || 文.startsWith(`${值}（`));
}
/** 计算某 NPC 在指定 Day 发生受孕行为的单次受孕率(0~1), 基于锁定周期长度与防护。
 *  `cycleLen` 标 number 是**按契约**说的: 「周期长度」是隐藏键, 只由 确保周期长度 写入(随机整数),
 *  模型不能返回它。**本函数故意不做兜底**: 非法值(字符串/NaN/负数)在入口 确保周期长度 处就已被
 *  判为"没有"并重播成合法整数, 所以到这里必然是 number。若在这里加 `?? 0` / `Number()`, 坏值会
 *  静默落到 `base = 0.01` 那条"安全期"分支 —— 一个看得见的错误就变成一个查不出的错值。 */
function calcConceptionRate(cycleLen: number, day: number, protection: unknown) {
    if (!cycleLen || !day)
        return 0;
    const ovuDay = cycleLen - 14; // 排卵日 = 周期长度-14
    const dist = day - ovuDay;    // 正=排卵后, 负=排卵前
    let base = 0.01; // 窗口外(安全期)保底 1%
    if (dist === 0)
        base = 0.25;              // 排卵日当天
    else if (dist >= -2 && dist <= -1)
        base = 0.20;              // 排卵前1-2天
    else if (dist >= -5 && dist <= -3)
        base = 0.10;              // 排卵前3-5天
    else if (dist === 1)
        base = 0.05;              // 排卵后1天
    const prot = String(protection ?? '').trim();
    // 外射: 现实典型使用失败率约为不避孕的 1/4(年失败约 20% vs 85%), 取 ×0.2
    const factor = prot.includes('避孕药') ? 0.01
        : prot.includes('避孕套') ? 0.02
            : prot.includes('外射') ? 0.2
                : prot.includes('无') ? 1
                    : 1;
    return Math.min(1, base * factor);
}
/** 解析受孕事件的"次数"为整数(钳制 1~20): 兼容数字/数字字符串/常见中文数字(一~十, 如"三次"→3, "2~3次"→2); 无效或缺省返回 1 */
function parseConceptionCount(value: unknown): number {
    let n = Number(value);
    if (!Number.isFinite(n)) {
        const t = String(value ?? '').trim();
        const numMatch = t.match(/\d+/);
        if (numMatch) {
            n = Number(numMatch[0]);
        }
        else {
            // 中文数字表: 用 `Record<string, number>` 而不是字面量推断 —— 查的是"文本里的任意字符",
            // 字面量推断只允许已知的九个键。查不到即 undefined, 下面两处都有兜底(三元 / else if), 不是 bug。
            const digit: Record<string, number> = { '一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
            const first = t.charAt(0);
            if (first === '十')
                n = digit[t.charAt(1)] ? 10 + digit[t.charAt(1)] : 10; // 十/十一次
            else if (digit[first])
                n = t.charAt(1) === '十' ? digit[first] * 10 : digit[first]; // 三次→3, 二十次→20
        }
    }
    if (!Number.isFinite(n))
        return 1;
    return Math.max(1, Math.min(20, Math.floor(n)));
}
/** 同日多次的加成: 精子存活期内多次并不独立, 第 2 次起每次 +10%, 封顶 ×1.3 */
function sameDayCountFactor(count: number) {
    return Math.min(1.3, 1 + 0.1 * (Math.max(1, count) - 1));
}
/**
 * 受孕判定记录(隐藏字段)。
 *
 * ── 格式（2026-11-22 扩成三段，需求方 #733）──
 *
 *   旧：`YYYY-MM-DD|已判概率`               例 `0137-08-15|0.2500`
 *   新：`YYYY-MM-DD|已判概率|当日累计次数`    例 `0137-08-15|0.2500|2`
 *
 * ── 为什么加第三段 ──
 *
 *  同一个事实（今天几次）有**两种载体**，而旧代码只认其中一种：
 *
 *    写法 A：一条 `{ 次数: 2 }`      → 累计 2 次 → 27.5%
 *    写法 B：两条 各 `{ 次数: 1 }`    → 旧代码第二条被跳过 → 25.0%
 *
 *  写法 B 更自然（AI 更容易报两条独立事件），却是唯一**没有边际加成**的那个。
 *  而且它**不报错**，日志读起来像正常去重，偏差方向恒为**少算**。
 *
 * ── ⚠ 第三段存的是「累计次数」，不是「已判事件数」 ──
 *
 *  需求方 #733 原本写的是"当日已判事件数 + 本次事件自己的次数"，**那个会漂**：
 *
 *    一条 次数=2  → 只算 **1 条事件**，但它是 **2 次**
 *    再一条 次数=1 → 记事件数：1+1=2（还是 2 次）→ 27.5% ✗
 *    真值（一条 次数=3）            → 30.0%
 *
 *  记「累计次数」才能让 **任意拆分后的总数相同**（判据 ①b 钉这个）。
 *
 * ── ⚠ 已知边角：记录只有一格，同轮内跨天会覆盖 ──
 *
 *  场景：**同一轮内**事件顺序 `[08-15, 08-16, 08-15]`
 *
 *    第一条 08-15 判 → 记录 "08-15|…|1"
 *    第二条 08-16 判 → 记录被**覆盖**成 "08-16|…|1"
 *    第三条 08-15 又来 → dateKey(08-15) ≠ 记录(08-16) → **重新掷骰**
 *
 *  为什么第三道闸（`evTs < 生理周期日期`）挡不住它：
 *  **那条闸比的是"基准"，而这三个事件都在同一次调用里、基准还没更新。**
 *
 *  ── 但跨轮的危害已经被第三道闸挡住了 ──
 *
 *    08-15 判过 → 记录被 08-16 覆盖 → 记录里看不出 08-15
 *    但下一次更新若再带 08-15 的事件 → evTs(08-15) < 基准(08-16) → **第三道闸拦住** ✓
 *
 *  → **验收裁定"跨天覆盖"够用**（2026-11-22），因为主要危害已被第三道闸挡住；
 *    残余边角是"同轮内跨天且顺序交错"，概率极低。
 *    **本批不改逻辑**（改它要动字段形状，是另一批）。
 */
const CONCEPTION_RECORD_FIELD = '受孕判定记录';
/** 三段格式（新）：日期 | 已判概率 | 当日累计次数 */
const 受孕记录三段 = /^(\d{3,6}-\d{2}-\d{2})\|([\d.]+)\|(\d+)$/;
/** 两段格式（旧，存量）：日期 | 已判概率 —— 第三段按 1 算 */
const 受孕记录两段 = /^(\d{3,6}-\d{2}-\d{2})\|([\d.]+)$/;

/**
 * 读受孕判定记录 → `{ 已判概率, 累计次数 }`。
 *
 * ⚠ **兼容两段（存量）**：两段格式的语义是"当日已判过一次"，
 *   所以累计次数按 **1** 算 —— 按 0 算会把存量那一次的功劳抹掉
 *   （下一次 `次数=1` 会得到 `累计=1` → 无加成，且可能被"已判概率更高"跳过）。
 *
 * ⚠ **为什么不复用 `日记录.读当日值`**：它只返回值、不返回次数。
 *   而这里是"值 + 次数"两样都要。三段解析放这一处（`好感日涨` 仍是两段，不受影响）。
 */
function readConceptionRecord(card: Record<string, any>, dateKey: string): { 已判概率: number; 累计次数: number } {
    if (!dateKey)
        return { 已判概率: 0, 累计次数: 0 };
    const 原文 = String(card?.[CONCEPTION_RECORD_FIELD] ?? '').trim();

    // ① 三段（新格式）
    const 三段 = 原文.match(受孕记录三段);
    if (三段) {
        if (三段[1] !== dateKey)
            return { 已判概率: 0, 累计次数: 0 }; // 跨天 → 从 0 起算
        const 概率 = Number(三段[2]);
        const 次数 = Number(三段[3]);
        return {
            已判概率: Number.isFinite(概率) ? Math.min(1, Math.max(0, 概率)) : 0,
            累计次数: Number.isFinite(次数) && 次数 >= 1 ? Math.floor(次数) : 1,
        };
    }

    // ② 两段（旧格式，存量）→ 累计次数按 1 算
    const 两段 = 原文.match(受孕记录两段);
    if (两段) {
        if (两段[1] !== dateKey)
            return { 已判概率: 0, 累计次数: 0 };
        const 概率 = Number(两段[2]);
        return {
            已判概率: Number.isFinite(概率) ? Math.min(1, Math.max(0, 概率)) : 0,
            累计次数: 1, // ← 存量：那条记录至少对应 1 次
        };
    }

    // ③ 认不出 → 当作没判过
    return { 已判概率: 0, 累计次数: 0 };
}
/**
 * 彼方自动受孕判定: AI 报告了"受孕事件"(阴道内射/阴道外射外阴附近)时, 由彼方代码
 * 掷 D100 并判定是否怀孕, 结果写回卡——不依赖 AI 自觉遵守规则。
 * 触发条件: 方式∈{阴道内射, 阴道外射(外阴附近)}, 且该 NPC 未怀孕(孕期不再判定),
 * 且该事件**发生在本次剧情时间窗口内**(旧事件——如剧情已跨过一晚仍被 AI 沿用的——不再判定)。
 * 同一剧情日只算一次机会: "次数">1 只给小幅加成(sameDayCountFactor), 同日跨轮/数组多项
 * 都按"当日最高概率"补掷差额, 当日总怀孕率 = 当日最高那项的概率(记录在「受孕判定记录」)。
 * "受孕事件"支持 单事件对象 或 事件数组(不同方式/防护分别报告, 如 3次内射+2次外射)。
 */
function applyConceptionCheck(merged: Record<string, any>, oldCard: Record<string, any> | null | undefined, storyTimeText = '', 随机: () => number = Math.random) {
    const ev = merged['受孕事件'];
    if (!ev || typeof ev !== 'object')
        return false;
    let 本轮判孕 = false;
    /** 本轮**有没有任何一项**受孕事件的「防护」缺失/认不出（P12）。循环后统一写/清标记。 */
    let 本轮有防护缺失 = false;
    try {
        // 兼容两种报告格式: 单事件对象(旧格式) / 事件数组(多种方式/防护分别报告, 如 3次内射+2次外射)
        // 返回值收成 `Record<string, any>[]`: 过滤掉非对象项之后, 每项就是一张"AI 报告的动态字段"表
        // (方式/防护/时间/次数), 这些键由提示词约定、不归卡字段表管, 所以不做更强形状。
        // 用类型谓词而不是 `as`: 谓词就是过滤条件本身, 条件改了类型自然跟着改, 不会漂。
        const asList = (v: unknown): Array<Record<string, any>> => (Array.isArray(v) ? v : [v])
            .filter((item): item is Record<string, any> => !!item && typeof item === 'object' && !Array.isArray(item));
        const events = asList(ev);
        const oldEvents = asList(oldCard?.['受孕事件']);
        const range = parseStoryTimeRange(storyTimeText);
        for (const item of events) {
            // 副模型/主模型显式标注的「回忆过去」事件直接跳过，防止回忆描写触发误掷骰
            const nature = String(item['事件性质'] ?? '').trim();
            if (nature === '回忆过去' || nature.includes('回忆')) {
                console.info(`[彼方] 受孕事件标注为「${nature}」, 非本轮新发生, 跳过判定`);
                continue;
            }
            const way = String(item['方式'] ?? '').trim();
            const isConceptive = way.includes('阴道内射') || way.includes('阴道外射');
            if (!isConceptive)
                continue; // 口内/肛内/体外不判定
            // 防御: 方式混合了内射与外射(AI 未按提示词分项报告)——无法拆分各自次数/防护, 只告警不拆
            if (way.includes('阴道内射') && way.includes('阴道外射'))
                console.warn(`[彼方] 受孕事件"方式"混合了内射与外射, 已按单一事件判定(提示词已要求分项报告)`);
            // 防御: 方式为"阴道外射"但防护填"无/空"——外射本身就是防护, 按"外射"系数(×0.2)判定,
            // 否则会按无防护的完整受孕率计算(比外射高约5倍), 误判
            let protection = item['防护'];
            if (way.includes('阴道外射') && !way.includes('阴道内射')
                && (!String(protection ?? '').trim() || String(protection).trim() === '无')) {
                protection = '外射';
                console.warn(`[彼方] 受孕事件方式为"阴道外射"但防护填"无/空", 已按外射系数判定`);
            }
            // ── 防护必填校验（2026-11-26, P12）──
            //
            //  ⚠ **必须紧跟外射兜底之后**：兜底是"同一事件内的逻辑后件"
            //    （方式=外射 ⟹ 防护=外射，而 `外射` 本身就在枚举里），它跑完之后
            //    「阴道外射 + 防护空」已经变成合法的 `外射`，**照常判定**。
            //    顺序反了就会把这一类误 skip（那是把合法事件判成缺陷）。
            //
            //  ⚠ `continue` **只跳这一项**，不跳整个数组 —— 数组里完全可能
            //    一项合规、一项不合规（提示词要求按方式/防护分项报告）。
            //
            //  ⚠ 标记**不能在循环里"合规就清"**：数组里"坏的一项 + 好的一项"时，
            //    后者会把前者刚设的标清掉 → 缺陷被静默抹掉。所以只在循环结束后按
            //    "本轮有没有任何一项不合规"统一写/清（见循环之后那段）。
            if (!防护认得(protection)) {
                本轮有防护缺失 = true;
                // 防刷屏: 同一张卡只 warn 一次（照 缺Day 那条的形状）。
                if (!merged[防护缺失标记]) {
                    console.warn(`[彼方] ${merged['曾用名'] || ''} 受孕事件的「防护」缺失或认不出(实际=${JSON.stringify(item['防护'] ?? null)}, 方式=${way}), `
                        + `已跳过这一项的受孕判定。`
                        + `请让模型按枚举填「防护」(无/外射/避孕套/避孕药) —— 空 ≠ 无: "无"是断言, 空是不知道。`);
                }
                continue;
            }
            // 旧事件过滤(防反复判定): AI 每次更新会把旧卡里的受孕事件原样带上(如剧情已过了一晚),
            // 若事件时间明显早于本次剧情开始(或晚于剧情结束), 说明不是本次新发生的行为, 跳过判定。
            // 并行副模型对齐：显式标注「本轮新发生」或来自副模型时，若因并行微差导致 evTs 缺失或略微落出主模型权威窗口，
            // 钳位到 [range.startTs, range.endTs] 内再交由后续受孕率与当日幂等检查处理。
            const rawEventTime = item['时间'] ?? item['时间描述'];
            let evTs = parsePregnancyEventTime(rawEventTime, storyTimeText);
            const needWindowClamp = nature === '本轮新发生' || item['__来自副模型'] === true;
            if (needWindowClamp && range.startTs !== null && range.endTs !== null) {
                if (evTs === null) {
                    evTs = range.endTs;
                    console.info(`[彼方] 并行副接口新发生事件缺少可解析时间(${rawEventTime ?? '空'}), 已钳位到主模型窗口结束时刻=${fmtStoryTime(evTs)}`);
                }
                else if (evTs < range.startTs) {
                    console.info(`[彼方] 并行副接口新发生事件时间(${rawEventTime})略早于主模型窗口起点, 已钳位到 ${fmtStoryTime(range.startTs)}`);
                    evTs = range.startTs;
                }
                else if (evTs > range.endTs) {
                    console.info(`[彼方] 并行副接口新发生事件时间(${rawEventTime})略晚于主模型窗口终点, 已钳位到 ${fmtStoryTime(range.endTs)}`);
                    evTs = range.endTs;
                }
            }
            else if (needWindowClamp && evTs === null && range.endTs !== null) {
                evTs = range.endTs;
                console.info(`[彼方] 并行副接口新发生事件缺少可解析时间(${rawEventTime ?? '空'}), 已钳位到主模型窗口结束时刻=${fmtStoryTime(evTs)}`);
            }
            if (evTs !== null && range.startTs !== null && (evTs < range.startTs || (range.endTs !== null && evTs > range.endTs))) {
                console.info(`[彼方] 受孕事件为旧事件(不在本次剧情时间窗口内), 跳过判定: 事件=${rawEventTime} 剧情=${storyTimeText}`);
                continue;
            }
            // 事件时间无法解析时, 若与旧卡里的受孕事件时间完全相同, 视为旧事件被沿用, 同样跳过
            if (evTs === null && storyTimeText && rawEventTime
                && oldEvents.some(oldEv => oldEv['时间'] && String(oldEv['时间']) === String(rawEventTime))) {
                console.info(`[彼方] 受孕事件时间无法解析且与旧卡相同, 视为旧事件, 跳过判定`);
                continue;
            }
            // ── 第三道闸（2026-11-22，需求方 #740）：**不依赖本轮剧情文本**的兜底 ──
            //
            //  ── 前两道闸在什么情况下全空 ──
            //
            //    第一道：`evTs !== null && range.startTs !== null && 窗口外`
            //    第二道：`evTs === null && 与旧卡时间相同`
            //
            //    **`range.startTs === null`（剧情时间缺失/不认识）时，第一道整段失效。**
            //    而第二道只在 `evTs === null` 时才起作用。
            //
            //    于是：**事件时间可解析 + 剧情时间不可解析** → 两道闸全空 →
            //    旧事件被当成新事件 → 而 `受孕判定记录` 只记一天 → 跨天的旧事件
            //    dateKey 是别天 → **重新掷骰**。
            //
            //    后果：同一个事件被重复掷，玩家可能"莫名其妙怀上"。
            //
            //  ── 兜底用什么基准 ──
            //
            //    **`生理周期日期`** —— 它是代码自己维护的"上次推进到哪一天"，
            //    **不依赖本轮剧情时间文本**，所以剧情时间缺失时它仍然有效。
            //
            //    ⚠ 为什么不用 `最后剧情时刻`：
            //      · 它在 `卡合并.ts` 里写，**晚于** `一致化生理`（本函数被它调用）
            //        → 读到的是上一轮的值，也可用
            //      · 但它是**全局性**的（每个 NPC 都有），而 `生理周期日期` 是**生理专属**的
            //        —— 判受孕时一定有生理字段（否则前面 `!day || !cycleLen` 就 continue 了），
            //        所以 `生理周期日期` 在这个上下文里**必然存在且语义更贴**
            //
            //    ⚠ 基准**只进不退**（`一致化生理` 末尾那段
            //      `if (oldPhysioTs === null || curPhysioTs >= oldPhysioTs)` 保证），
            //      所以它不会因为剧情时间回退而变小。
            //
            //    ⚠⚠ 2026-11-22（需求方 #771 P2-8）：这里原来写的是
            //      「只进不退 → 不会误把新事件当旧的」—— **逻辑说反了**。
            //
            //      真相是：**"只进不退"正是"剧情回退时把新事件误判为旧事件"的原因。**
            //
            //        剧情推进到 08-15 → 基准被写到 08-15（只进不退）
            //        玩家 re-roll / 删楼，剧情时间回到 08-10
            //        → 基准**仍是 08-15**（不回退）
            //        → 之后 08-12 发生的新事件：`evTs(08-12) < 基准ts(08-15)` → **被判成旧事件跳过**
            //
            //      这不是"避免了误判"，而是**制造了一次误判**。
            //      它是有意的取舍（宁可漏判也不重判），但**不能写成"不会误判"**。
            //      判据 `bifang-批3-注释与代码一致.test.ts` 钉住这段措辞不再说反。
            //
            //    ⚠ 原注释在这里写过一个**裸行号**（指向末尾那段 `>=` 比较）。
            //      行号会漂（写的时候在文件前段，现在已经在很后面了），
            //      所以改成上面这种"函数名 + 片段"的定位 —— 一次操作内能确认是不是同一处。
            //
            //  ── ⚠ 为什么这条兜底必须"只在 evTs 可解析时"生效 ──
            //
            //    `evTs === null` 时无法比较先后，交给第二道闸（与旧卡时间相同）。
            //    这里**不能**"evTs 为 null 就跳过" —— 那会把"时间写不出来的新事件"
            //    也一并丢掉（AI 有时写"昨晚"这种模糊时间，那是**真的新发生**）。
            const 基准ts = 解析旧日期文本(merged['生理周期日期']);
            if (evTs !== null && 基准ts !== null && evTs < 基准ts) {
                console.info(`[彼方] 受孕事件早于上次推进到的时刻(事件=${item['时间']}, 基准=${merged['生理周期日期']}), 视为旧事件, 跳过判定`);
                continue;
            }
            // 已怀孕: 不再判定(孕期无排卵, 不会二次怀孕)——本事件或数组中前一项已判孕时, 后续全部跳过
            if (String(merged['是否怀孕'] ?? '') === 'true' || String(merged['是否怀孕']) === '是')
                break;
            const phy = merged['生理周期'] || '';
            if (String(phy).includes('孕期'))
                break;
            const day = extractCycleDay(phy);
            const cycleLen = merged['周期长度'];
            if (!day || !cycleLen) {
                // ── 2026-11-22 第三处（需求方 #751）：**取不到 Day 时不能静默跳过** ──
                //
                //  ── 原来的行为 ──
                //
                //    `continue` —— 不判定，**不打任何日志**（连 console.warn 都没有）。
                //
                //    后果：AI 没写 `生理周期` → 没有 Day → **受孕判定一次都不会跑**，
                //    而且**没有任何痕迹**。玩家只会看到"怎么这么多次都没怀上"。
                //
                //  ── 和「生理链总开关」同根，但触发条件不同 ──
                //
                //    · 那条：**一个生理字段都没有** → 周期长度不播种 → 整条链不启动
                //      （已在提示词层堵了：教模型"至少写生理周期"）
                //    · 这条：**有生理字段但没写 生理周期** → 有周期长度、没有 Day → 卡在这里
                //
                //    ⚠ **不合并到那条警告上**（需求方 #751 倾向，我同意）：
                //      触发条件不同，合并会让日志**指错方向**
                //      （玩家看到"没有任何生理字段"，而实际他有，只是缺 Day）。
                //
                //  ── ⚠ 防刷屏：同一张卡只警告一次 ──
                //
                //    如果这张卡长期缺 Day，**每轮都 warn 会很吵** ——
                //    而吵的日志会被训练成"忽略所有 warn"（和"横幅恒红"同一个病）。
                //
                //    做法：用**卡上的一个隐藏标记**记住"已经警告过"。
                //    ⚠ 不用模块级 Set：那是进程内状态，刷新页面就重置 → 又会刷屏；
                //      而且同一张卡在不同 NPC 之间会串（Set 里只有一个名字）。
                //
                //    ⚠ 标记用**字段名带前缀**，避免和 AI 可能返回的字段撞名。
                const 缺Day警告标记 = '__受孕判定_缺Day已警告';
                if (!merged[缺Day警告标记]) {
                    console.warn(`[彼方] ${merged['曾用名'] || ''} 有受孕事件但取不到「生理周期」的 Day(周期长度=${cycleLen ?? '空'}, 生理周期=${JSON.stringify(phy)}), 本轮跳过受孕判定。`
                        + `这条只提示一次 —— 后续轮次不再重复。请让模型为该 NPC 补上「生理周期」(如 "卵泡期 Day 8/28")。`);
                    merged[缺Day警告标记] = '是';
                }
                continue;
            }
            // ── 2026-11-22 第二处（需求方 #744）：**受孕概率要用「事件当天」的 Day** ──
            //
            //  ── 原来的错 ──
            //
            //    `merged['生理周期']` 是**剧情结束时刻**的 Day ——
            //    因为 `一致化生理` 的顺序是「3. 按剧情时间校正 Day → 4. 受孕判定」。
            //
            //    而事件发生在**过程中**：
            //
            //      事件在 Day 12（排卵前 2 天，**20%**）
            //      剧情推进到 Day 18（黄体期，窗口外，**1%**）
            //      → 用 Day 18 算 → **概率被低估 20 倍**
            //
            //  ⚠ 2026-11-22（需求方 #771 P2-7）：这里原来写的是
            //    「Day 12 排卵前一天，25% / Day 18 黄体期，5% → 低估 5 倍」—— **三个数字全错**。
            //    按 `calcConceptionRate` 的表（周期 28 → 排卵日 14）：
            //
            //      | Day | dist | base | 注释里写的 |
            //      |---|---|---|---|
            //      | 12 | −2 | **0.20（20%）** | ~~25%~~ |
            //      | 18 | +4 | **0.01（1%）**  | ~~5%~~ |
            //      | 倍数 | | **20 倍** | ~~5 倍~~ |
            //
            //    对照表（周期 28 → 排卵日 14）：
            //      · `dist === 0`（Day 14，**排卵日当天**）才是 25%
            //      · `dist −1 ~ −2`（Day 12~13）都是 **20%**
            //      · `dist +1`（Day 15，排卵后一天）才是 5%
            //      · 其余（含 Day 18 的 +4）都是 **1%**（窗口外保底）
            //
            //    我在 `e093ac9` 的提交说明里纠正过这组数字，但**源码注释一直没跟着改** ——
            //    这正是"注释是断言，不是说明"那条：注释错了就等于埋了一个假事实。
            //
            //    **因为时间总在前进，偏差方向恒为低估。**
            //
            //  ── 修法 ──
            //
            //    事件当天 Day = 当前 Day − (剧情结束时刻 − 事件时刻 的天数)
            //
            //  ── ⚠ 三个边界（需求方 #744 点名）──
            //
            //    ① **跨周期**：差值让 Day ≤ 0 时，要按周期取模回绕（1 基）：
            //         ((D − n − 1) mod cycleLen) + 1
            //       ⚠ 一轮跨多天时 n 可能 > cycleLen（跨不止一个周期），**必须取模**。
            //    ② **evTs 为 null**（事件时间不可解析）→ 退回当前 Day，**打日志**
            //    ③ **事件晚于结束时刻**（剧情时间回退/异常）→ n < 0 → 不能反推出"未来的 Day"，
            //       退回当前 Day，**打日志**
            //
            //  ⚠ n === 0（绝大多数轮次）时**逐字节不变** —— 下面 `dayForRate === day`。
            const 事件当天Day = (() => {
                // ② evTs 不可解析 → 不反推
                if (evTs === null) {
                    console.info(`[彼方] 受孕事件时间不可解析(${item['时间'] ?? '空'}), 按剧情结束时刻的 Day ${day} 判定`);
                    return day;
                }
                const 结束ts = range.endTs;
                if (结束ts === null) {
                    // 结束时刻也不可解析 → 没法算差，退回当前 Day（不额外打日志：上面那条已经说了）
                    return day;
                }
                // ③ 事件晚于结束（或同刻）→ n <= 0，不反推
                const 天差 = Math.round((结束ts - evTs) / 86400000);
                if (天差 <= 0) {
                    if (天差 < 0)
                        console.info(`[彼方] 受孕事件时间晚于剧情结束时刻(事件=${item['时间']}, 结束=${fmtStoryTime(结束ts)}), 按结束时刻的 Day ${day} 判定`);
                    return day;
                }
                // ① 反推 + 跨周期取模
                const 反推 = day - 天差;
                if (反推 >= 1)
                    return 反推;
                // 跨到上一（或更早的）周期：((D − n − 1) mod cycleLen) + 1，1 基
                // ⚠ JS 的 % 对负数返回负数，所以要先 + cycleLen 再取模（或用双重取模）
                const 回绕 = ((反推 % cycleLen) + cycleLen) % cycleLen;
                return 回绕 === 0 ? cycleLen : 回绕;
            })();
            const rate = calcConceptionRate(cycleLen, 事件当天Day, protection);
            // 同日合并判定: 次数只给小幅加成(封顶 ×1.3); 同一剧情日已判过的概率不再重复掷,
            // 只补掷"新概率超过已判概率"的那部分条件概率: (p新 - p旧) / (1 - p旧)
            //
            // ── 2026-11-22（需求方 #733）：**当日累计次数要算上已判过的那些** ──
            //
            //  旧代码：`count = parseConceptionCount(item['次数'])` —— 只看**这一条自己**的次数
            //
            //    写法 A：一条 次数=2 → 累计 2 → 27.5%
            //    写法 B：两条 各次数=1 → 第一条 累计 1 → 25%；第二条 25% ≤ 已判 25% → **跳过**
            //            当日总概率 25.0%（而不是 27.5%）
            //
            //  → 同一个事实两种写法，差 2.5 个百分点，方向恒为**少算**。
            //
            //  新代码：`累计次数 = 已判记录里的累计次数 + 这一条自己的次数`
            //
            //  ⚠ 记的是「累计次数」不是「已判事件数」——
            //    一条 次数=2 只算 1 条事件，但它是 2 次。记事件数会让 2+1 算成累计 2（漂）。
            const 本次次数 = parseConceptionCount(item['次数']);
            const dayTs = evTs !== null ? evTs : range.endTs;
            const dateKey = 日期键自时间戳(dayTs);
            const 记录 = dateKey ? readConceptionRecord(merged, dateKey) : { 已判概率: 0, 累计次数: 0 };
            const judged = 记录.已判概率;
            const 累计次数 = 记录.累计次数 + 本次次数;
            const dayRate = Math.min(1, rate * sameDayCountFactor(累计次数));
            const ovuDay = cycleLen - 14;
            if (dayRate <= judged) {
                console.info(`[彼方] 受孕判定: ${dateKey} 当日已按 ${(judged * 100).toFixed(1)}% 判过, 本次 ${(dayRate * 100).toFixed(1)}% 不再重复掷骰`);
                continue;
            }
            const extra = judged >= 1 ? 0 : (dayRate - judged) / (1 - judged);
            // 直接比较浮点: 旧写法 roll<=round(p*100) 会把 <0.5% 的概率(如避孕药)四舍五入成 0
            const rollRaw = 随机();
            const pregnant = rollRaw < extra;
            const roll = (rollRaw * 100).toFixed(1);
            // 记录写三段：日期 | 已判概率 | 当日累计次数（需求方 #733）
            if (dateKey)
                merged[CONCEPTION_RECORD_FIELD] = `${dateKey}|${dayRate.toFixed(4)}|${累计次数}`;
            console.info(`[彼方] 受孕判定: ${merged['是否怀孕'] !== undefined ? 'AI输出=' + merged['是否怀孕'] : '新卡'} 周期=${cycleLen} Day=${事件当天Day}${事件当天Day !== day ? `(事件当天; 结束时刻是 Day ${day})` : ''}(排卵日${ovuDay}) 方式=${way} 防护=${item['防护'] || '无'} 次数=${本次次数}(当日累计${累计次数}) 单次=${(rate * 100).toFixed(1)}% 当日=${(dayRate * 100).toFixed(1)}%${judged ? `(已判${(judged * 100).toFixed(1)}%, 补掷${(extra * 100).toFixed(1)}%)` : ''} 掷骰=${roll} → ${pregnant ? '怀孕!' : '未怀'}`);
        if (pregnant) {
            merged['是否怀孕'] = 'true';
            if (!String(phy).includes('孕期'))
                merged['生理周期'] = `孕期 孕0周+0天`;
            // 防全知: 刚受孕的 NPC 本人完全不知情, 知晓状态固定为"未知"
            merged['怀孕知晓'] = '未知';
            // 阶段联动: 受孕后原"周期影响"(如排卵期性欲高涨)与孕期矛盾, 且该字段会注入主AI——
            // 刚受孕本人无感, 用中性文本覆盖, 下一轮 AI 可按剧情自然更新
            if (typeof merged['周期影响'] === 'string' && CYCLE_STAGE_INFLUENCE_RE.test(merged['周期影响']))
                merged['周期影响'] = '刚受孕, 暂无明显身体变化';
                // 记录受孕日期(剧情时间): 优先用受孕事件时间, 解析失败用剧情结束时刻。
                // 这是孕周推进的**绝对基准**——之后孕周一律按"当前剧情日期 - 受孕日期"重算,
                // 彻底摆脱 AI/旧卡孕周被写快后越推越快的问题。
                const pregTs = evTs !== null ? evTs : range.endTs;
                if (pregTs !== null)
                    merged['受孕日期'] = fmtStoryTime(pregTs);
                console.info(`[彼方] ${merged['曾用名'] || ''} 判定为怀孕, 生理周期转孕期(本人尚不知晓), 受孕日期=${merged['受孕日期'] || '(未知)'}`);
                本轮判孕 = true;
                break; // 已怀孕, 数组中剩余项不再判定
            }
            else if (String(merged['是否怀孕'] ?? '') !== 'false') {
                merged['是否怀孕'] = 'false';
            }
        }
        // ── 防护黄标的统一写/清（P12）──
        //
        //  为什么不在循环里"合规就清"：数组里"一项坏 + 一项好"时，后一项会把
        //  前一项刚设的标清掉 → 缺陷被静默抹掉（假绿）。所以这里按**本轮整体**决定：
        //    · 有任何一项不合规 → 置「是」（面板标黄）
        //    · 全部合规 → 删掉（**必须删**：不删就恒黄，恒黄的告警等于没有告警）
        if (本轮有防护缺失)
            merged[防护缺失标记] = '是';
        else if (merged[防护缺失标记] !== undefined)
            delete merged[防护缺失标记];
    }
    finally {
        // 无论是否判定(已怀孕/孕期/方式非受孕/数据缺失/旧事件), 都从卡中清空受孕事件——
        // 避免残留后下一轮 AI 沿用旧事件再次触发重复判定/怀孕。
        delete merged['受孕事件'];
    }
    return 本轮判孕;
}
/** 解析受孕事件的"时间"字段为时间戳: 兼容 "0137-06-09 21:40" 与缺年份的 "06-09 21:40"(用剧情时间补年份); 解析失败返回 null。
 *
 * ── ⚠ 2026-11-22（需求方 #767 P2-6）：缺年份且剧情时间也取不到年份时，**返回 null，不再猜现实年份** ──
 *
 *  ── 原来的错 ──
 *
 *    ```ts
 *    const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
 *    ```
 *
 *  设定在 0137 年的卡上，事件写 `"06-09 21:40"` 而剧情时间也没给年份时，
 *  会被补成 **2026 年** → 后果是双向的坏：
 *
 *    · 过不了第三道闸（`evTs < 生理周期日期`，2026 > 0137）→ **该判的事件被当旧事件跳过**
 *    · 但它**已经**被当作 `evTs` 参与了比较，而且受孕成功时还会写出
 *      `"2026-06-09|…"` 形态的日期键 → **卡上多一条来自未来的记录**
 *
 *  ── 为什么"猜"比"跳过"更糟 ──
 *
 *  这与 `1fdd3ac` 自己写下的原则直接矛盾：
 *
 *    > **永不做**缺数据就猜一个（那是编数据，比静默跳过更糟）
 *
 *  猜出来的年份**看起来像真数据**（格式完全合法），所以没人会去查它；
 *  而 `null` 会让第二道闸按"时间不可解析"处理 —— 那条路径有日志、有明确语义。
 *
 *  ── 修法 ──
 *
 *  `yearMatch` 取不到 → `return null`。交给第二道闸（`evTs === null` 分支）：
 *  按剧情结束时刻的 Day 判定，并打一条日志说明"事件时间不可解析"。
 *  **事件本身仍然会被判定**（不会因为缺年份就整条丢掉）—— 丢的只是"反推事件当天"这个精度。
 */
function parsePregnancyEventTime(timeText: unknown, storyTimeText: unknown): number | null {
    let t = String(timeText ?? '').trim();
    if (!t)
        return null;
    // 缺年份(如 "06-09 21:40")时, 用**剧情时间里的年份**补全
    if (!/^\d{3,6}[-/.]/.test(t)) {
        const yearMatch = String(storyTimeText ?? '').match(/(\d{3,6})[-/.]\d{1,2}[-/.]\d{1,2}/);
        // ⚠ 取不到年份 → 不猜（见上面的长注释）。现实年份与剧情纪年无关。
        if (!yearMatch)
            return null;
        t = `${yearMatch[1]}-${t}`;
    }
    return parseStoryTime(t);
}
/** 从"生理周期"孕期文本提取孕周(如 "孕期 孕6周+3天" → 6; 提取不到返回 null) */
function extractPregnancyWeek(physioText: unknown): number | null {
    const m = String(physioText ?? '').match(/孕\s*(\d+)\s*周/);
    return m ? +m[1] : null;
}
/** 由 Day 与锁定周期长度推算阶段名(与提示词规则一致): 排卵日 = 周期长度 - 14;
 *  月经期 Day1~5, 卵泡期 Day6~排卵日-2, 排卵期 排卵日±1, 黄体期 排卵日+2~周期长度 */
function cycleStageName(day: number, cycleLen: number) {
    const ovuDay = cycleLen - 14;
    if (day >= 1 && day <= 5)
        return '月经期';
    if (day >= 6 && day <= ovuDay - 2)
        return '卵泡期';
    if (day >= ovuDay - 1 && day <= ovuDay + 1)
        return '排卵期';
    return '黄体期';
}
/** 各阶段「周期影响」的通用描述: 阶段名被彼方代码修正时, 联动替换与旧阶段矛盾的影响文本
 * (通用描述保证阶段一致; 下一轮 AI 可按剧情自然细化重写) */
const CYCLE_STAGE_INFLUENCE = {
    '月经期': '经期身体略感疲惫, 腹部隐隐不适, 情绪偏低',
    '卵泡期': '卵泡期精力逐渐回升, 情绪平稳',
    '排卵期': '排卵期性欲高涨、情绪积极、更主动',
    '黄体期': '黄体期情绪趋于平稳, 略感倦怠(经前阶段)',
};
/** 生理周期是否为幼年期/未初潮（无月经周期，不向主 AI 渲染生理周期与周期影响，避免画风违和及旧体虚描述焊死） */
const 幼年期周期正则 = /(?:幼年|未初潮|儿童期|未发育)/;
function 是幼年期周期(卡: Record<string, any> | null | undefined): boolean {
    return 幼年期周期正则.test(String(卡?.['生理周期'] ?? '').trim());
}
/** 非恋爱对象向主 AI 注入「周期影响」时过滤掉性欲/发情类暗示短语，保留腹痛/疲惫/情绪积极等中性身体状态 */
const 性欲暗示词正则 = /(?:性欲|情欲|发情|欲求|性冲动|性致|渴望亲密)/;
function 渲染注入周期影响(卡: Record<string, any> | null | undefined, 是恋爱: boolean): string {
    if (!卡 || typeof 卡 !== 'object' || 是幼年期周期(卡))
        return '';
    const 原文 = String(卡['周期影响'] ?? '').trim();
    if (!原文)
        return '';
    if (是恋爱)
        return 原文;
    if (!性欲暗示词正则.test(原文))
        return 原文;
    const 片段们 = 原文
        .split(/[、，,；;]+/)
        .map(s => s.trim())
        .filter(s => s && !性欲暗示词正则.test(s));
    return 片段们.join('、');
}
/** 「周期影响」文本是否描述的是某个普通周期阶段(月经期/卵泡期/排卵期/黄体期) */
const CYCLE_STAGE_INFLUENCE_RE = /(月经期|卵泡期|排卵期|黄体期|经前期)/;
/**
 * 生理周期兜底校正: 以旧卡中(AI 维护的)"生理周期日期"到本次剧情结束时刻的
 * **日历日差**推进 Day/孕周, 纠正 AI 偶发失误(同一天/过一晚就 +1~+2 天)。
 * 仅供兜底——AI 自行正确推进时不冲突; 旧卡无基准/剧情时间不可解析/时间倒退时跳过。
 * - 同一日历日(未跨午夜): 强制 Day/孕周保持与旧卡一致(不改动)
 * - 跨过午夜进入新的一天(即使只差几分钟, 如 23:45 → 00:20): Day+1
 * - 过了几个日历日: Day = 旧Day + 日历日差, 超过锁定周期长度归零进入新周期; 孕期按总天数推进
 */
/**
 * 解析卡上的旧日期文本(时间戳)。
 * 兼容早期数据: fmtStoryTime 曾经没补零, 所以卡上可能躺着 "137-06-12 07:45" 这种 3 位年份 ——
 * 补零到 4 位再解析。这个坑原本在「生理周期日期」与「受孕日期」两处各写了一遍, 现在是同一条。
 */
function 解析旧日期文本(文本: unknown): number | null {
    const raw = String(文本 ?? '').trim();
    if (!raw)
        return null;
    const ts = parseStoryTime(raw);
    if (ts !== null)
        return ts;
    const m = raw.match(/^(\d{1,3})([-/.]\d)/);
    return m ? parseStoryTime(m[1].padStart(4, '0') + m[2] + raw.slice(m[0].length)) : null;
}
function correctPhysioByStoryTime(merged: Record<string, any>, oldCard: Record<string, any> | null | undefined, storyTimeText: string) {
    const oldDate = oldCard?.['生理周期日期'];
    if (!oldDate)
        return;
    const range = parseStoryTimeRange(storyTimeText);
    const endTs = range.endTs;
    const oldTs = 解析旧日期文本(oldDate);
    if (endTs === null || oldTs === null)
        return;
    // 按日历日差推进(忽略时分): 跨午夜(23:45→00:20)算 1 天, 同日算 0 天。
    // 注意: 剧情时间与上次同刻或倒退(endTs <= oldTs)时**不跳过**——days 会被
    // Math.max(0) 压成 0, 强制把 Day/孕周拉回旧卡值, 防止 AI 乱写(如手动重更时
    // AI 把 Day6 又写成 Day20, 却因 endTs==oldTs 而跳过校正直接入库)。
    const days = Math.max(0, 日差自时间戳(endTs, oldTs) ?? 0);
    const oldPhy = String(oldCard?.['生理周期'] ?? '').trim();
    if (!oldPhy)
        return;
    // 孕期: 优先按「受孕日期」重算孕周 = (当前剧情结束日期 - 受孕日期)的天数,
    // 彻底不依赖 AI/旧卡孕周(它们可能被 AI 写快后越推越快)。
    // 无受孕日期(存量旧卡)时退回: 旧卡孕周 + 天数差。
    const oldPreg = oldPhy.match(/孕期\s*孕(\d+)\s*周\s*\+\s*(\d+)\s*天/);
    // 关键: 旧卡是孕期, 但 AI 已把生理周期改为**非孕期**(哺乳期/普通周期) = AI 明确结束
    // 孕期(剧情写了分娩/孩子出生)。此时**不强制改回孕期**——否则 AI 输出哺乳期会被
    // 下面的孕期分支(受孕日期重算/旧卡孕周推进)覆盖回孕期, 导致"分娩了还显示孕期"。
    if (oldPreg && !String(merged['生理周期'] ?? '').includes('孕期')) {
        return;
    }
    const pregDate = merged['受孕日期'] || oldCard?.['受孕日期'];
    if (pregDate) {
        const pregTs = parseStoryTime(String(pregDate).trim());
        if (pregTs !== null && endTs !== null && endTs > pregTs) {
            const totalDays = Math.max(0, 日差自时间戳(endTs, pregTs) ?? 0);
            merged['生理周期'] = `孕期 孕${Math.floor(totalDays / 7)}周+${totalDays % 7}天`;
            return;
        }
    }
    if (oldPreg) {
        const total = (+oldPreg[1]) * 7 + (+oldPreg[2]) + days;
        merged['生理周期'] = `孕期 孕${Math.floor(total / 7)}周+${total % 7}天`;
        return;
    }
    // 普通周期: 以旧卡 Day 为基准推进, 超过周期长度归零进入新周期
    const oldDay = extractCycleDay(oldPhy);
    const cycleLen = merged['周期长度'];
    if (oldDay === null || !cycleLen || typeof merged['生理周期'] !== 'string' || !merged['生理周期'])
        return;
    const newDay = ((oldDay - 1 + days) % cycleLen) + 1;
    merged['生理周期'] = String(merged['生理周期'])
        .replace(/Day\s*\d+(?:\/\d+)?/i, `Day ${newDay}/${cycleLen}`);
}
/** 「怀孕知晓」的合法取值: 反映 NPC 本人对自己怀孕的知晓程度(防全知) */
const PREGNANCY_KNOWN_UNKNOWN = '未知';
const PREGNANCY_KNOWN_SUSPECT = '疑似';
const PREGNANCY_KNOWN_CONFIRMED = '已确认';
const PREGNANCY_KNOWN_VALUES = [PREGNANCY_KNOWN_UNKNOWN, PREGNANCY_KNOWN_SUSPECT, PREGNANCY_KNOWN_CONFIRMED];
/**
 * 种族时间尺度字段: 由 AI 按 NPC 的种族/世界书设定填写(人类约 40 周 / 6 个月)。
 * 彼方**只用这两个数字做算术**, 不靠种族名字猜——查不到的种族一律不推断、不改写数据:
 * "孕程周数" = 从受孕到分娩的周数; "哺乳期月数" = 产后哺乳时长的月数。
 */
const RACE_SCALE_FIELDS = ['孕程周数', '哺乳期月数'];
/** 人类标准孕程(周)。**仅**用于「AI 未报告该 NPC 数值」时的兜底基准, 绝不用于强制改写已有数据 */
const GESTATION_WEEKS_HUMAN = 40;
/** 合法范围(周 / 月): 超出视为 AI 乱写, 与"未填写"同等对待 */
const GESTATION_WEEKS_RANGE = [1, 200];
const LACTATION_MONTHS_RANGE = [1, 120];
/** 解析受范围约束的正整数(兼容数字与数字字符串); 越界/非数字/缺失一律返回 null */
function parseBoundedInt(value: unknown, min: number, max: number): number | null {
    if (value === undefined || value === null)
        return null;
    const n = Number(String(value).trim());
    if (!Number.isFinite(n))
        return null;
    const i = Math.floor(n);
    return i >= min && i <= max ? i : null;
}
/** 归一化 AI 报来的时间尺度为规范数字字符串; 非法/越界返回 null(调用方应保留原值, 不写入) */
function normalizeRaceScale(field: string, raw: unknown): string | null {
    const range = field === '孕程周数' ? GESTATION_WEEKS_RANGE
        : field === '哺乳期月数' ? LACTATION_MONTHS_RANGE
            : null;
    if (!range)
        return null;
    const n = parseBoundedInt(raw, range[0], range[1]);
    return n === null ? null : String(n);
}
/** 读取「孕程周数」; 未填/非法返回 null = **没有依据** */
function extractGestationWeeks(card: Record<string, unknown> | null | undefined): number | null {
    return parseBoundedInt(card?.['孕程周数'], GESTATION_WEEKS_RANGE[0], GESTATION_WEEKS_RANGE[1]);
}
/** 读取「哺乳期月数」; 未填/非法返回 null = **没有依据** */
function extractLactationMonths(card: Record<string, unknown> | null | undefined): number | null {
    return parseBoundedInt(card?.['哺乳期月数'], LACTATION_MONTHS_RANGE[0], LACTATION_MONTHS_RANGE[1]);
}
/**
 * 哺乳期是否已超出该 NPC 的「哺乳期月数」(按 30 天/月计)。
 * 返回 null = **无从判断**(未填哺乳期月数, 或时间不可解析) → 调用方只告警, **绝不改写数据**;
 * 缺这个数字时唯一正确的默认是"不动手"(交回 AI 按种族设定处理), 而不是假人类 6 个月。
 */
function lactationExpired(startTs: number | null, endTs: number | null, card: Record<string, unknown> | null | undefined): boolean | null {
    const months = extractLactationMonths(card);
    if (months === null || startTs === null || endTs === null)
        return null;
    return endTs - startTs > months * 30 * 86400000;
}
/**
 * 按孕程比例判定「怀孕知晓」: 人类标准是孕 4 周起可能怀疑、6 周起才确认,
 * 这两个阈值按该 NPC 的「孕程周数」等比放大(孕程正好 40 周时与人类标准完全一致, 原行为不变)。
 * 未填孕程周数时退回人类标准: 这里是**补一个缺失字段**(非改写已有数据), 且下一轮 AI 会按种族更正;
 * 若留空反而会破坏「五、防全知」——主 AI 拿不到知晓度就会超前知情。
 */
function pregnancyKnowledgeByWeek(week: number | null, gestationWeeks: number | null | undefined): string {
    if (week === null)
        return PREGNANCY_KNOWN_UNKNOWN;
    const gestation = gestationWeeks ?? GESTATION_WEEKS_HUMAN;
    return week < 4 * gestation / GESTATION_WEEKS_HUMAN ? PREGNANCY_KNOWN_UNKNOWN
        : week < 6 * gestation / GESTATION_WEEKS_HUMAN ? PREGNANCY_KNOWN_SUSPECT
            : PREGNANCY_KNOWN_CONFIRMED;
}
/**
 * 防全知兜底: 保证孕期 NPC 一定有「怀孕知晓」字段(该字段只属于怀孕角色)。
 * - 未怀孕: 清理残留的知晓字段;
 * - 孕期但缺字段(存量旧卡升级): 按当前孕周推断初始知晓度——孕0~4周本人不知情(未知),
 *   孕4~6周停经开始怀疑(疑似), 孕6周+早孕反应/验孕早已确认(已确认), 符合现实认知。
 *   阈值按该 NPC 的「孕程周数」等比放大(见 pregnancyKnowledgeByWeek); 人类 40 周时结果与旧版一致。
 */
function ensurePregnancyKnowledge(merged: Record<string, any>) {
    const pregnant = String(merged['是否怀孕'] ?? '') === 'true' || String(merged['是否怀孕']) === '是' || String(merged['生理周期'] ?? '').includes('孕期');
    if (!pregnant) {
        delete merged['怀孕知晓'];
        return;
    }
    if (typeof merged['怀孕知晓'] === 'string' && merged['怀孕知晓'].trim())
        return;
    const week = extractPregnancyWeek(merged['生理周期']);
    merged['怀孕知晓'] = pregnancyKnowledgeByWeek(week, extractGestationWeeks(merged));
}

/**
 * 周期长度兜底: 可怀孕角色(卡里出现任一生理字段)首次建档时随机一个锁定长度。
 * 返回是否真的写入(含"把字符串归一成数字"这种写入)。输入侧(更新输入.ts)与合并侧(一致化生理)
 * 共用这一条规则, 免得"随机 21~35、之后锁死"在两处各写一遍。
 *
 * **"已有值"的判定是"合法数值", 不是"键存在"**: 旧数据/手改可能留下 `"28"`(字符串)、`{}`、`true`、
 * `0`、`-5` 这类值。放它们过去, 下游 `calcConceptionRate` 的 `cycleLen - 14` 会得到 `NaN`,
 * 而那里的 `base` 有 `0.01` 初值兜着 —— 结果**不会**崩, 而是静默按"安全期 1%"算, 谁也发现不了。
 *
 * 两种非法分开处理, 因为后果不同:
 * - **能解析成正数**(如 `"28"`): 归一成 number 写回, **保住原来的锁定值**。
 *   直接重播会悄悄改掉这个角色的周期长度 —— 而"首次确定后锁死"是本模块的核心约定。
 * - **算不出正数**(`"abc"` / `NaN` / `Infinity` / `{}` / `true` / `0` / `-5` / 空串): 当"没有"处理, 重播一个。
 *
 * 自愈一律发生在**入口写回卡**, 计算函数(`calcConceptionRate` 等)不做兜底。
 */
function 确保周期长度(卡: Record<string, any>, 随机: () => number = Math.random): boolean {
    const 现有 = 卡['周期长度'];
    // 只把"数字"和"能当数字读的字符串"认作已有值。`Number(true)`=1、`Number([])`=0 这种隐式转换
    // 会把完全不相干的类型蒙混成合法值, 所以这里只认 string, 不认 boolean/object。
    const 归一 = typeof 现有 === 'number' ? 现有
        : typeof 现有 === 'string' && 现有.trim() !== '' ? Number(现有)
            : Number.NaN;
    if (Number.isFinite(归一) && 归一 > 0) {
        if (typeof 现有 !== 'number') {
            卡['周期长度'] = 归一; // "28" → 28: 类型修好, 锁定值不变
            return true;
        }
        return false;
    }
    const 有生理 = PHYSIO_FIELDS.some(field => 卡[field] !== undefined && 卡[field] !== null && String(卡[field] ?? '').trim() !== '');
    if (!有生理)
        return false;
    // 中心加权 26~32: 两次均匀抽样取平均, 29 附近最常见, 两端较少。
    // 人设/旧卡已有**合法**周期长度时永远沿用, 不会被重新随机。
    卡['周期长度'] = 26 + Math.floor((随机() + 随机()) * 3.5);
    return true;
}

/**
 * 生理一致性: 把一张"字段已经合完"的卡弄成生理上自洽的状态。
 *
 * 这是生理规则对合并器暴露的**唯一**入口 —— 以前这十几段兜底摊在 mergeCard 里(受孕日期反推、
 * 周期校正、受孕判定、孕期↔周期互校、哺乳到期、怀孕知晓单向闸、Day 分母、阶段名重算、
 * 生理周期日期只进不退), 改一条生理规则要读合并器。现在合并器只调用它一次。
 *
 * 参数是一份对象: 卡与旧卡由调用方持有(本函数原地改写并返回卡), 剧情时间是本轮的绝对基准,
 * 本轮更新用来判断"AI 这一轮报了什么"(怀孕知晓单向闸), 本次有新受孕事件控制是否掷骰。
 */
function 一致化生理(参数: {
    卡: Record<string, any>;
    旧卡: Record<string, any> | null | undefined;
    剧情时间: string;
    本轮更新: Record<string, any>;
    本次有新受孕事件?: boolean;
    /** 掷骰与随机周期长度用的随机源(缺省 Math.random); 用例传固定值就能断言出确定结果 */
    随机?: () => number;
}): Record<string, any> {
    const { 卡, 旧卡, 剧情时间, 本轮更新 } = 参数;
    const 随机 = 参数.随机 ?? Math.random;
    // 1. 周期长度: 首次出现的可怀孕角色锁定一个长度(Day 分母与排卵日都靠它)
    确保周期长度(卡, 随机);
    // 2. 受孕日期兜底(存量孕期卡): 孕期但缺「受孕日期」时, 用旧卡孕周反推,
    //    作为后续孕周推进的绝对基准。必须放在 correctPhysioByStoryTime 之前。
    {
        const phyForPregDate = typeof 卡['生理周期'] === 'string' ? 卡['生理周期'] : '';
        if (phyForPregDate.includes('孕期') && !卡['受孕日期']) {
            // 旧卡有孕周就用旧卡的; 没有(新建卡, 按人设直接写了"孕期 孕20周+3天")就用本卡自己的孕周,
            // 否则受孕日期会落成"今天", 下一轮按它重算把孕周清零
            const 旧孕期 = String(旧卡?.['生理周期'] ?? '');
            const oldPhyStr = extractPregnancyWeek(旧孕期) !== null ? 旧孕期 : phyForPregDate;
            const oldWeekNum = extractPregnancyWeek(oldPhyStr);
            const oldDaysNum = oldPhyStr.match(/孕\s*\d+\s*周\s*\+\s*(\d+)\s*天/);
            const physioEndTs = parseStoryTimeRange(剧情时间).endTs;
            if (physioEndTs !== null) {
                const totalDays = (oldWeekNum !== null ? oldWeekNum * 7 : 0) + (oldDaysNum ? +oldDaysNum[1] : 0);
                卡['受孕日期'] = fmtStoryTime(physioEndTs - totalDays * 86400000);
                console.info(`[彼方] ${卡['曾用名'] || ''} 孕期旧卡补记受孕日期=${卡['受孕日期']}`);
            }
        }
    }
    // 3. 按剧情时间校正 Day/孕周(防 AI 凭轮次惯性乱跳)
    correctPhysioByStoryTime(卡, 旧卡, 剧情时间);
    // 4. 受孕判定: 只对"本轮新发生"的事件掷骰
    const 本轮掷骰怀孕 = 参数.本次有新受孕事件 ? applyConceptionCheck(卡, 旧卡, 剧情时间, 随机) === true : false;
    // 4.5 怀孕只有两个来源: 建卡时按人设写入, 或本轮掷骰命中。
    //     已有生理档案且旧卡未孕的角色, AI 直接把"生理周期"写成孕期 = 绕过掷骰, 撤回到旧卡的周期。
    {
        const 旧卡有生理 = PHYSIO_FIELDS.some(field => 旧卡?.[field] !== undefined && 旧卡?.[field] !== null && String(旧卡?.[field] ?? '').trim() !== '');
        const 旧卡孕 = String(旧卡?.['是否怀孕'] ?? '') === 'true' || String(旧卡?.['是否怀孕']) === '是' || String(旧卡?.['生理周期'] ?? '').includes('孕期');
        const 新卡孕 = String(卡['生理周期'] ?? '').includes('孕期');
        if (旧卡有生理 && !旧卡孕 && 新卡孕 && !本轮掷骰怀孕) {
            卡['生理周期'] = 旧卡?.['生理周期'] ?? '';
            卡['是否怀孕'] = 'false';
            delete 卡['受孕日期'];
            delete 卡['怀孕知晓'];
            correctPhysioByStoryTime(卡, 旧卡, 剧情时间);
            console.warn(`[彼方] ${卡['曾用名'] || ''} AI 未经受孕判定把生理周期写成孕期, 已撤回(怀孕只能来自建卡人设或受孕事件掷骰)`);
        }
    }
    // 5. 孕期 ↔ 生理周期 的一致性兜底
    const isPregnantNow = String(卡['是否怀孕'] ?? '') === 'true' || String(卡['是否怀孕']) === '是';
    const phyNow = typeof 卡['生理周期'] === 'string' ? 卡['生理周期'] : '';
    if (phyNow.includes('哺乳期')) {
        卡['是否怀孕'] = 'false';
        delete 卡['受孕日期'];
        delete 卡['怀孕知晓'];
        // 记录哺乳期开始日期(首次进入时, 供后续判断哺乳期是否超期)
        const physioEndNow = parseStoryTimeRange(剧情时间).endTs;
        if (!卡['哺乳期开始日期'] && physioEndNow !== null)
            卡['哺乳期开始日期'] = fmtStoryTime(physioEndNow);
        // 哺乳期超期处理: 时长按该 NPC 的「哺乳期月数」判定, 30 天/月。
        // **未填「哺乳期月数」= 彼方没有依据 → 只告警、绝不改数据**, 交回 AI 按种族设定决定。
        const lactStartRaw = String(卡['哺乳期开始日期'] ?? '').trim();
        if (lactStartRaw && physioEndNow !== null) {
            const lactStartTs = parseStoryTime(lactStartRaw);
            const expired = lactationExpired(lactStartTs, physioEndNow, 卡);
            if (expired === true) {
                卡['生理周期'] = `月经期 Day 1/${卡['周期长度'] || 28}`;
                delete 卡['哺乳期开始日期'];
                // 阶段联动: 哺乳期强制恢复普通周期后, 原"周期影响"(哺乳相关描述)已不适用
                if (typeof 卡['周期影响'] === 'string' && 卡['周期影响'].includes('哺乳'))
                    卡['周期影响'] = CYCLE_STAGE_INFLUENCE['月经期'];
                console.warn(`[彼方] ${卡['曾用名'] || ''} 哺乳期已超过${extractLactationMonths(卡)}个月(自${lactStartRaw}), 已恢复普通周期(月经期 Day 1)`);
            }
            else if (expired === null) {
                console.info(`[彼方] ${卡['曾用名'] || ''} 哺乳期时长无从判断(未填「哺乳期月数」或时间不可解析), 不改写, 交回 AI 按种族设定处理(自${lactStartRaw})`);
            }
        }
    }
    else if (isPregnantNow && !phyNow.includes('孕期')) {
        // 旧卡是否孕期: 是 → AI 误把孕期改成普通周期, 强制恢复; 否 → AI 无受孕判定
        // 依据凭空写"是否怀孕=true", 纠正回 false(防止"之前怀孕的角色又怀孕")
        const oldCardIsPreg = String(旧卡?.['是否怀孕'] ?? '') === 'true' || String(旧卡?.['是否怀孕']) === '是' || String(旧卡?.['生理周期'] ?? '').includes('孕期');
        if (oldCardIsPreg) {
            const oldWeek = extractPregnancyWeek(String(旧卡?.['生理周期'] ?? ''));
            卡['生理周期'] = oldWeek !== null ? `孕期 孕${oldWeek}周+0天` : `孕期 孕0周+0天`;
            console.warn(`[彼方] ${卡['曾用名'] || ''} 生理周期被AI写回普通周期, 已强制恢复为孕期`);
        }
        else {
            卡['是否怀孕'] = 'false';
            console.warn(`[彼方] ${卡['曾用名'] || ''} AI 无受孕判定依据把"是否怀孕"写成 true, 已纠正为 false`);
        }
    }
    else if (!isPregnantNow && phyNow.includes('孕期')) {
        卡['是否怀孕'] = 'true';
        console.warn(`[彼方] ${卡['曾用名'] || ''} 生理周期为孕期但"是否怀孕"未标记, 已补标记`);
    }
    // 5.5 孕期超程兜底（参考哺乳期超期逻辑）：当未描写分娩的大跨度时间跳跃导致已孕天数远超「孕程周数 ?? 40」周（超程 > 14 天）时由代码安全收尾
    {
        const curPhy = String(卡['生理周期'] ?? '');
        if (curPhy.includes('孕期')) {
            const gestationWeeks = extractGestationWeeks(卡) ?? GESTATION_WEEKS_HUMAN;
            const physioEndNow = parseStoryTimeRange(剧情时间).endTs;
            const pregDateRaw = String(卡['受孕日期'] ?? '').trim();
            const pregTs = pregDateRaw ? 解析旧日期文本(pregDateRaw) : null;
            let totalPregDays: number | null = null;
            if (pregTs !== null && physioEndNow !== null && physioEndNow > pregTs) {
                totalPregDays = 日差自时间戳(physioEndNow, pregTs);
            }
            else {
                const m = curPhy.match(/孕\s*(\d+)\s*周(?:\s*\+\s*(\d+)\s*天)?/);
                if (m)
                    totalPregDays = (+m[1]) * 7 + (m[2] ? +m[2] : 0);
            }
            const gestationDays = gestationWeeks * 7;
            if (totalPregDays !== null && totalPregDays > gestationDays + 14) {
                const overdueDays = totalPregDays - gestationDays;
                const lactMonths = extractLactationMonths(卡) ?? 6;
                卡['是否怀孕'] = 'false';
                delete 卡['受孕日期'];
                delete 卡['怀孕知晓'];
                if (overdueDays > lactMonths * 30) {
                    卡['生理周期'] = `月经期 Day 1/${卡['周期长度'] || 28}`;
                    delete 卡['哺乳期开始日期'];
                    if (typeof 卡['周期影响'] === 'string' && /孕|妊娠/.test(卡['周期影响']))
                        卡['周期影响'] = CYCLE_STAGE_INFLUENCE['月经期'];
                    console.warn(`[彼方] ${卡['曾用名'] || ''} 孕期已超程(已孕${totalPregDays}天, 孕程${gestationWeeks}周)且越过哺乳期, 已自动恢复普通周期(月经期 Day 1)`);
                }
                else {
                    卡['生理周期'] = '哺乳期';
                    if (pregTs !== null)
                        卡['哺乳期开始日期'] = fmtStoryTime(pregTs + gestationDays * 86400000);
                    else if (physioEndNow !== null)
                        卡['哺乳期开始日期'] = fmtStoryTime(physioEndNow);
                    if (typeof 卡['周期影响'] === 'string' && /孕|妊娠/.test(卡['周期影响']))
                        卡['周期影响'] = '产后哺乳期, 身体处于恢复阶段';
                    console.warn(`[彼方] ${卡['曾用名'] || ''} 孕期已超程(已孕${totalPregDays}天, 孕程${gestationWeeks}周), 已自动收尾转入哺乳期`);
                }
            }
        }
    }
    // 6. 结束孕期后的清理: 既非孕期也非哺乳期(已恢复普通周期)时, 受孕日期不应残留
    const phyAfterOverdue = String(卡['生理周期'] ?? '');
    if (!phyAfterOverdue.includes('孕期') && !phyAfterOverdue.includes('哺乳期'))
        delete 卡['受孕日期'];
    // 7. 怀孕知晓: 只接受合法取值; 单向闸(只能 未知→疑似→已确认 前进, 不能倒退)
    if (本轮更新['怀孕知晓'] !== undefined) {
        const known = String(本轮更新['怀孕知晓'] ?? '').trim();
        if (PREGNANCY_KNOWN_VALUES.includes(known)) {
            const oldKnown = String(卡['怀孕知晓'] ?? '').trim();
            // 单向闸的顺序表: 用 `Record<string, number>` 而不是字面量推断 —— 查的是卡上/AI 给的任意字符串,
            // 字面量只认三个已知键。查不到即 undefined, 下面用 `?? -1` 兜底(旧值认不出时 -1 表示"最靠前",
            // 任何合法新值都能通过, 即"认不出就当没设过"), 不是 bug。
            const order: Record<string, number> = { [PREGNANCY_KNOWN_UNKNOWN]: 0, [PREGNANCY_KNOWN_SUSPECT]: 1, [PREGNANCY_KNOWN_CONFIRMED]: 2 };
            const oldIdx = order[oldKnown] ?? -1;
            const newIdx = order[known] ?? -1;
            if (newIdx >= oldIdx) {
                卡['怀孕知晓'] = known;
            }
            else {
                console.warn(`[彼方] ${卡['曾用名'] || ''} 怀孕知晓倒退被拦截(${oldKnown}→${known}), 保持旧值`);
            }
        }
    }
    // 8. 防全知兜底: 未怀孕清理该字段; 孕期缺该字段(旧卡升级)按孕周补初始知晓度
    ensurePregnancyKnowledge(卡);
    // 9. 哺乳期开始日期清理: 不再处于哺乳期时清除
    if (!String(卡['生理周期'] ?? '').includes('哺乳期'))
        delete 卡['哺乳期开始日期'];
    // 10. 周期字段的分母修正: AI 常惯性写 "Day X/28", 用锁定的周期长度替换分母
    if (卡['周期长度'] && typeof 卡['生理周期'] === 'string' && 卡['生理周期']) {
        const lockedLen = 卡['周期长度'];
        卡['生理周期'] = String(卡['生理周期'])
            .replace(/Day\s*\d+\/\d+/gi, (m) => m.replace(/\/\d+$/, `/${lockedLen}`));
    }
    // 11. 阶段名重算(排卵日=周期长度-14): 阶段由 Day 决定, 防 AI 惯性写错阶段名
    {
        const finalPhy = typeof 卡['生理周期'] === 'string' ? 卡['生理周期'] : '';
        const dayOnly = finalPhy.match(/Day\s*(\d+)/i);
        if (dayOnly && 卡['周期长度']) {
            const stage = cycleStageName(+dayOnly[1], 卡['周期长度']);
            const stageRe = CYCLE_STAGE_PREFIX_RE;
            const oldStageMatch = finalPhy.match(stageRe);
            const oldStage = oldStageMatch ? oldStageMatch[1] : '';
            卡['生理周期'] = oldStage
                ? finalPhy.replace(stageRe, `${stage} `)
                : `${stage} ${finalPhy}`;
            // 阶段被修正时联动「周期影响」: 影响文本包含旧阶段名时, 用新阶段的通用描述覆盖
            if (oldStage && oldStage !== stage
                && typeof 卡['周期影响'] === 'string' && 卡['周期影响'].includes(oldStage)) {
                卡['周期影响'] = CYCLE_STAGE_INFLUENCE[stage];
                console.warn(`[彼方] ${卡['曾用名'] || ''} 生理周期阶段被修正(${oldStage}→${stage}), "周期影响"已同步替换`);
            }
        }
    }
    // 12. 清理旧版生理字段残留(累计受孕率/受孕率记录/生理结算 已被新系统取代)
    delete 卡['累计受孕率'];
    delete 卡['受孕率记录'];
    delete 卡['生理结算'];
    // 13. 生理周期日期: 记录"上次推进到哪一天"的剧情结束时刻; 只进不退
    //     (重roll/删楼层后基准变小会让之后的天数差虚增, Day 越推越快)
    const hasPhysioNow = PHYSIO_FIELDS.some(field => 卡[field] !== undefined && 卡[field] !== null && String(卡[field] ?? '').trim() !== '');
    if (hasPhysioNow) {
        const physioRange = parseStoryTimeRange(剧情时间);
        if (physioRange.endTs) {
            const curPhysioTs = physioRange.endTs;
            const oldPhysioTs = 解析旧日期文本(卡['生理周期日期']);
            if (oldPhysioTs === null || curPhysioTs >= oldPhysioTs)
                卡['生理周期日期'] = fmtStoryTime(curPhysioTs);
        }
    }
    else {
        delete 卡['生理周期日期'];
    }
    return 卡;
}

/** 生理周期的 7 个阶段名(UI 派生「阶段 <select>」用, 不在 .vue 里手抄第二份)。
 *  与 `cycleStageName()` 的返回值一致; `经前期 / 孕期 / 哺乳期` 不由 Day 推导, 只作为可选值出现。 */
const CYCLE_STAGE_VALUES = ['月经期', '卵泡期', '排卵期', '黄体期', '经前期', '孕期', '哺乳期'] as const;

/** 阶段名出现在「生理周期」文本开头时, 用它把旧阶段名换掉(第 11 步重算) */
const CYCLE_STAGE_PREFIX_RE = new RegExp(`^(${CYCLE_STAGE_VALUES.join('|')})\\s*`);

export {
    PHYSIO_FIELDS,
    PHYSIO_CYCLE_MIN,
    PHYSIO_CYCLE_MAX,
    GESTATION_WEEKS_RANGE,
    LACTATION_MONTHS_RANGE,
    CYCLE_STAGE_VALUES,
    CYCLE_STAGE_PREFIX_RE,
    确保周期长度,
    一致化生理,
    extractCycleDay,
    calcConceptionRate,
    sameDayCountFactor,
    CONCEPTION_RECORD_FIELD,
    readConceptionRecord,
    parseConceptionCount,
    applyConceptionCheck,
    防护枚举,
    防护认得,
    防护缺失标记,
    parsePregnancyEventTime,
    extractPregnancyWeek,
    cycleStageName,
    CYCLE_STAGE_INFLUENCE,
    CYCLE_STAGE_INFLUENCE_RE,
    是幼年期周期,
    渲染注入周期影响,
    correctPhysioByStoryTime,
    PREGNANCY_KNOWN_UNKNOWN,
    PREGNANCY_KNOWN_SUSPECT,
    PREGNANCY_KNOWN_CONFIRMED,
    PREGNANCY_KNOWN_VALUES,
    RACE_SCALE_FIELDS,
    normalizeRaceScale,
    extractGestationWeeks,
    extractLactationMonths,
    lactationExpired,
    pregnancyKnowledgeByWeek,
    ensurePregnancyKnowledge,
};
