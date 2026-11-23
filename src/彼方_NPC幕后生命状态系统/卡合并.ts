// 彼方 · 卡合并: 把「这一轮新返回的值」与「卡上已有的值」合成一张新卡。
//
// 以前这段挤在 应用更新.ts 的 mergeCard 里: 一个 150 行的循环 + 十来段按字段名写的 if 分支,
// 而同一个字段的规则在玩家手改路径(数据变更.ts 的 合并草稿)上又写了一遍。现在:
//   - **怎么合**由 卡字段.ts 的 `合并方式` 决定(覆盖 / 追加 / 台账 / 词表 / 按类目), 这里只执行;
//   - **按什么顺序**只写在下面 合并() 里 —— 有几条顺序是语义要求, 不是习惯(见每段注释);
//   - **「空」由写入方给**: 模型漏写 = 跳过(沿用旧值), 玩家清空 = 删掉该字段(见 空值语义);
//   - **钩子分两档**: '全部' = 判定型钩子也跑(AI 路径); '仅清理' = 只把不该留在卡上的东西拿掉(玩家手改)。
//
// 不进表的东西不在这里硬塞: 受孕事件 / 恋爱事件 是"一张卡"级的事件载荷, 曾用名是改名的桥,
// 种族时间尺度是带校验的窄字段 —— 它们是下面 合并() 的固定尾部, 不是某个字段的合并方式。

import { CARD_FIELDS, 字段分组表, 废弃键, 改名字段, 合并方式表, 不进快照的键, 上限条数表, 条目校验表, 挤出归档字段, 待归档键, 待归档上限, 已锁字段, 补日期字段 } from './卡字段';
import { 解析知情条目 } from './知情';
import type { NpcStateCard } from './卡字段';
import { RACE_SCALE_FIELDS, normalizeRaceScale, 一致化生理 } from './生理规则';
import { withStoryDate } from './剧情时间';
import { 区间末, 读日期文本, 开头日期, 全部日期文本, 以日期开头 } from './剧情日期';
import { 应用恋爱回合, 校验标签, 是合法情感倾向 } from './恋爱规则';
import { 合并台账, 读取台账 } from './事务台账';
import type { 台账诊断 } from './事务台账';
import { 合并生活状态, 规范化生活状态 } from './生活状态';
// 2026-11-14: lodash 是 webpack externals 注入的全局（webpack.config.ts:4），不在 auto-imports 里 ——
// 一旦把 no-undef 开成 error 就会报悬空，所以显式写出来（default 形式，与 设置.ts 一致）。
import _ from 'lodash';

/** 「空」的语义由**写入方**给：模型漏写一个字段 ≠ 玩家清空一个字段。 */
export type 空值语义 = '跳过' | '删除';
/** 钩子档位：判定型钩子(受孕掷骰 / 生理自洽 / 恋爱结算)只服务 AI 路径 —— 玩家手改本来就是在说"这次我裁决"。 */
export type 钩子档位 = '全部' | '仅清理';
/** 送进来的是**增量**还是**整份**：模型每轮只写有变化的字段(增量), 玩家表单把整格内容传回来(整份)。
 *  同一个"追加/台账/按类目"字段, 两种来源的处理完全不同 —— 增量要并进去, 整份是替换。 */
export type 写入语义 = '增量' | '整份';

export type 合并语境 = {
    /** 本轮剧情时间(生理推进 / 台账紧迫度 / 相对时刻补全的基准) */
    剧情时间: string;
    /** 送进来的是增量还是整份 */
    写入: 写入语义;
    /** 给了但内容是空的(空串 / 空数组)时: 删掉这一格, 还是当没给 */
    空值: 空值语义;
    /** 判定型钩子跑不跑 */
    钩子: 钩子档位;
    /** 生理监测关着: AI 路径下不推进生理、也不接受模型返回的生理字段(数据留着, 只是停) */
    生理关闭?: boolean;
};

/** 列表型字段(近期关键事件 / 恋爱态度)的条目分隔符(硬分隔符): 「；」「;」换行
 *  ——逗号在事件正文里很常见, 不当条目分隔符。 */
const EVENT_SEPARATORS = '；;\n';
/**
 * 「、」是**弱分隔符**: 只有后面紧跟日期(YYYY-MM-DD)时才切 —— 2026-11-22 真机数据。
 *
 * 以前「、」与「；」同级, 一律切。可事件正文里"阿强、阿蓝""老胡阵亡、阿木重伤缺药、燃烧瓶掺水"
 * 这种并列极常见: 一条事件被劈成两三段碎片, 白占 FIFO 的 3 个名额, 把更早的真事件挤掉。
 * 真机实例(2026-11-22 用户导出的快照): 一条事件被劈成 3 段, 正好占满 3 格,
 * 把更早的三条真事件全挤出了「近期关键事件」。
 *
 * 模型用顿号串多条事件的写法("2025-09-07 甲事、2025-09-08 乙事")后面跟着日期, 照旧切开。
 * 恋爱态度不带时间戳, 所以它里面的「、」永远不切(以前也会被劈碎)。
 */
const EVENT_WEAK_SEPARATORS = '、';
/** 弱分隔符后面"紧跟日期"的判据 —— 与补日期 / 去重 / 往事归档同一处认日期(剧情日期.ts)。
 *  用 以日期开头 而不是 开头日期: 切分发生在补日期之前, 这时条目还可能是没年份的「9月17日」,
 *  而「要不要在这里切」只需要知道后面是不是日期, 不需要知道是哪一年 */
const 日期开头 = { test: (文本: string) => 以日期开头(文本) };
/** 括号字符(都算括号, 按深度计数): 括号内的分隔符是描述的一部分, 不能当条目分隔符 */
const OPEN_BRACKETS = '([{（【';
const CLOSE_BRACKETS = ')]}）】';

/**
 * 把 AI 照抄提示词写进数据的「顿号/逗号/分号」三个**词**还原成对应符号。
 * 提示词里写"用顿号分隔"时, 模型会把"顿号"两个字直接写进字段
 * (真机数据: "发旧长条小枕头(睡觉贴身抱着用)顿号软底室内鞋(…)"), 不还原就整串切不开。
 */
function normalizeSeparatorWords(text: string): string {
    return String(text ?? '')
        .replace(/顿号/g, '、')
        .replace(/逗号/g, ',')
        .replace(/分号/g, '；');
}

/**
 * 按分隔符切条目, 但**只在括号外切**。
 * 括号里的顿号/逗号是描述的一部分(如 "旧运动外套(2025-09-18 身上套着、袖子挽到手肘)"),
 * 当成分隔符会把它劈成 "…身上套着" 与 "袖子挽到手肘)" 两条碎片, 碎片再被逐轮追加, 字段就越滚越长。
 * ()（）[]【】{} 都算括号(深度计数); 括号没闭合时宁可整条留着, 也不在"看起来像括号内"的位置切。
 */
/**
 * 声明了 条目补日期 的字段: 模型增量写入的每条都**统一成「YYYY-MM-DD 事件」**(2026-11-22):
 *   · 开头是别的写法(「2039年9月17日」「0137-8-5」「9月17日」)→ 改写成 YYYY-MM-DD
 *   · 开头没有日期 → 补本轮剧情日期(区间末 = 这场戏的「今天」)
 * 为什么要统一而不是「认得出就放过」: 往事归档(已并入往事)按日期在往事里找这件事, 两边写法不同就永远对不上 ——
 * 「9月17日 甲事」会一直堆在待归档里, 直到积压兜底按原文塞进往事。认日期只有 剧情日期.ts 的 开头日期 一处。
 * 全都不用改时原样返回(不重拼分隔符); 剧情时间认不出日期时, 无日期的条目原样留着。只管增量 —— 玩家整份写入不动。
 */
/** 这场戏的「今天」("YYYY-MM-DD", 取剧情时间区间末); 认不出为空串。补日期 / 去重借年份都用它, 只此一处 */
function 剧情今天(语境: 合并语境): string {
    return 读日期文本(区间末(语境.剧情时间));
}

function 条目补日期(名: string, 新值: unknown, 语境: 合并语境): unknown {
    if (语境.写入 !== '增量' || !补日期字段.includes(名) || typeof 新值 !== 'string')
        return 新值;
    const 今天 = 剧情今天(语境);
    const 条们 = splitListItems(新值, EVENT_SEPARATORS, EVENT_WEAK_SEPARATORS);
    const 规范 = 条们.map((条) => {
        const 头 = 开头日期(条, 今天);
        if (头)
            return `${头.日期} ${条.slice(头.长度).trim()}`.trim();
        return 今天 ? `${今天} ${条}` : 条;
    });
    return 规范.every((条, i) => 条 === 条们[i]) ? 新值 : 规范.join('；');
}

/** 面板展示用: 按「；」/换行切条目(顿号后跟日期也切), 与合并时同一口径, 括号里的分隔符不切 */
export function 拆列表条目(text: unknown): string[] {
    return splitListItems(String(text ?? ''), EVENT_SEPARATORS, EVENT_WEAK_SEPARATORS);
}

function splitListItems(text: string, separators: string, weakSeparators = ''): string[] {
    const items: string[] = [];
    let depth = 0;
    let current = '';
    const chars = Array.from(normalizeSeparatorWords(text));
    for (let i = 0; i < chars.length; i++) {
        const char = chars[i];
        if (OPEN_BRACKETS.includes(char)) {
            depth++;
        }
        else if (CLOSE_BRACKETS.includes(char)) {
            if (depth > 0)
                depth--;
        }
        else if (depth === 0 && (separators.includes(char)
            // 弱分隔符: 只在后面紧跟日期时切(见 EVENT_WEAK_SEPARATORS)
            || (weakSeparators.includes(char) && 日期开头.test(chars.slice(i + 1, i + 16).join(''))))) {
            items.push(current);
            current = '';
            continue;
        }
        current += char;
    }
    items.push(current);
    return items.map(item => item.trim()).filter(Boolean);
}

/**
 * 近期关键事件的语义近似去重。
 *
 * AI 常把同一件事换一种说法再次返回，例如：
 * - 2026-05-20 因诊所宣传日需提早出门，临走前叮嘱家中孩子们
 * - 2026-05-20 因诊所宣传日提早出门上班
 *
 * 精确字符串去重认不出这种重复。这里用“同日期 + 最长公共连续文本占较短事件正文 >= 60%”
 * 判断为同一事件，并保留信息更完整（正文更长）的一条。不同日期永不合并。
 */
function dedupeRecentEvents(text: unknown, 今天 = ''): string {
    return 事件去重列表(splitListItems(String(text ?? ''), EVENT_SEPARATORS, EVENT_WEAK_SEPARATORS), 今天).slice(-3).join('；');
}

/** dedupeRecentEvents 的去重部分(不截断): 2026-11-22 拆出来, 让追加合并能拿到"被挤出的是哪几条"。
 *  `今天`("YYYY-MM-DD")给没年份的「9月17日」借年份, 只用来**比较**, 不改写条目原文(旧数据与玩家写的照原样留) */
function 事件去重列表(items: string[], 今天 = ''): string[] {
    const parse = (item: string) => {
        // 认日期走 开头日期(统一成 YYYY-MM-DD): 「0137-8-4」与「0137-08-04」是同一天, 去重时要认成一样
        const 头 = 开头日期(item, 今天);
        return {
            date: 头?.日期 ?? '',
            body: String(头 ? item.slice(头.长度) : item).replace(/[\s，。！？、；;,.!?：:的了需]/g, ''),
        };
    };
    const longestCommonSubstringLength = (a: string, b: string) => {
        if (!a || !b)
            return 0;
        const previous = new Array(b.length + 1).fill(0);
        let longest = 0;
        for (let i = 1; i <= a.length; i++) {
            const current = new Array(b.length + 1).fill(0);
            for (let j = 1; j <= b.length; j++) {
                if (a[i - 1] === b[j - 1]) {
                    current[j] = previous[j - 1] + 1;
                    longest = Math.max(longest, current[j]);
                }
            }
            for (let j = 0; j <= b.length; j++)
                previous[j] = current[j];
        }
        return longest;
    };
    const result: string[] = [];
    for (const item of items) {
        const candidate = parse(item);
        // 显式标注: 回调里的 `existing` 来自 `result`(此时还没定类型), TS 会绕成自引用推断(TS7022)
        const duplicateIndex = result.findIndex((existing: string) => {
            const prior = parse(existing);
            if (!candidate.date || candidate.date !== prior.date)
                return false;
            const shorter = Math.min(candidate.body.length, prior.body.length);
            return shorter > 0 && longestCommonSubstringLength(candidate.body, prior.body) / shorter >= 0.6;
        });
        if (duplicateIndex === -1) {
            result.push(item);
        }
        else if (item.length > result[duplicateIndex].length) {
            result[duplicateIndex] = item;
        }
    }
    return result;
}

/** 给了这一格、但内容是空的：空串，或台账的空数组。
 *  注意这和"没给"是两件事 —— 没给(undefined)两条路径都不动它, 空的才由 空值 决定删不删。 */
function 是显式空(名: string, 值: unknown): boolean {
    if (合并方式表[名] === '台账')
        return Array.isArray(值) && 值.length === 0;
    return typeof 值 === 'string' && !值.trim();
}

/**
 * 把一张卡上的**旧字段名搬到新字段名**, 并清掉旧键(批2·B1 的 V15 三件套)。
 *
 * 为什么需要它: `快照.ts` 的 `成数据()` 是 `{ ...snapshot.NPC }` 整包展开 ——
 * 存量卡与历史快照里的旧键(心里惦记/秘密想法/隐藏目标)原样留在卡上;
 * 而 `字段表` 改名后旧名不在任何分组里 → **内容对玩家不可见, 但仍占每层快照的体积**。
 *
 * **三件一起做**(缺一件就出问题):
 * - 只改名不搬值 → 玩家的存量内容消失;
 * - 只搬值不清旧键 → 旧键继续占体积, 且下次读还是它;
 * - 搬值时不处理"新旧都有" → 丢掉其中一个(见下面的合并规则)。
 *
 * **新旧都有时怎么合**: 新键优先, 旧键内容**追加**在后面(用 `；` 分隔, 去重)。
 * 理由: 两个都可能是真的(旧键是历史、新键是这轮模型写的), 丢掉任何一个都是数据丢失。
 * 追加而不是覆盖, 让"迁移"这一步不产生信息损失。
 *
 * **幂等**: 旧键被删掉之后, 再调一次不会做任何事 —— 所以读取路径每次都可以放心调。
 */
function 迁移旧字段名(卡: Record<string, any> | undefined): Record<string, any> | undefined {
    if (!卡 || typeof 卡 !== 'object')
        return 卡;
    let 有改动 = false;
    const 结果: Record<string, any> = { ...卡 };
    for (const [旧名, 新名] of Object.entries(改名字段)) {
        if (!(旧名 in 结果))
            continue;
        const 旧值 = String(结果[旧名] ?? '').trim();
        const 新值 = String(结果[新名] ?? '').trim();
        delete 结果[旧名];
        有改动 = true;
        if (!旧值)
            continue;
        if (!新值) {
            结果[新名] = 旧值;
            continue;
        }
        // 新旧都有: 新值优先, 旧值追加在后面(同一句不重复)
        if (新值.includes(旧值))
            continue;
        结果[新名] = `${新值}；${旧值}`;
    }
    return 有改动 ? 结果 : 卡;
}

/**
 * 列表型「覆盖」字段的条数兜底（2026-11-22: 人际关系 / 知情 的「最多 3 条」以前只写在提示词里，
 * 模型写 5 条就原样入库 —— 对比 近期关键事件 有 slice(-3)、恋爱标签 有 校验标签 截到 5）。
 *
 * 留**前** N 条（不是后 N 条）：提示词要求按要紧程度挑，模型写在前面的是它认为最要紧的。
 * 没超限时**原样返回**，不重拼 —— 免得只因为过了一遍合并就改写了分隔符。
 * 两条写入路径（模型增量 / 玩家整份）都走这里，与 近期关键事件 同一口径。
 */
function 截断条目(文本: string, 上限: number): string {
    const 条 = splitListItems(文本, EVENT_SEPARATORS);
    return 条.length > 上限 ? 条.slice(0, 上限).join('；') : 文本;
}

/** 追加式合并：新条目追加到末尾，去重后 FIFO 最多 3 条 */
function 合并追加(旧值: unknown, 新值: string, 今天 = ''): string {
    return 追加合并结果(旧值, 新值, 今天).保留.join('；');
}

/**
 * 追加式合并的完整结果: 保留下来的 3 条 + **被 FIFO 挤出的**那几条(2026-11-22, 给「往事」归档用)。
 * 近义去重合并掉的不算挤出(它们并进了保留的那条)。与改动前 合并追加 的产物逐字一致。
 */
function 追加合并结果(旧值: unknown, 新值: string, 今天 = ''): { 保留: string[]; 挤出: string[] } {
    const 旧文 = String(旧值 ?? '').trim();
    const 新文 = String(新值 ?? '').trim();
    let 合并: string[];
    if (!旧文) {
        // 与改动前一致: 旧值为空时不做精确去重, 直接走近义去重
        合并 = splitListItems(新文, EVENT_SEPARATORS, EVENT_WEAK_SEPARATORS);
    }
    else {
        合并 = splitListItems(旧文, EVENT_SEPARATORS, EVENT_WEAK_SEPARATORS);
        for (const 条 of splitListItems(新文, EVENT_SEPARATORS, EVENT_WEAK_SEPARATORS)) {
            if (!合并.includes(条))
                合并.push(条);
        }
    }
    const 去重后 = 事件去重列表(合并, 今天);
    return { 保留: 去重后.slice(-3), 挤出: 去重后.slice(0, -3) };
}

/**
 * 把本轮被挤出的旧事件记进「待归档事件」(2026-11-22)。只在模型增量写入时调用。
 *
 *  · 模型本轮返回了「往事」→ 视为已经归档过, 先清空旧的待归档, 再记本轮新挤出的(它们模型还没见过)
 *  · 积压超过 待归档上限 → 溢出的(较早的)直接按原文并进「往事」末尾, 往事没空位就丢弃并告警 ——
 *    宁可原文入档, 也不让"模型连着几轮没归档"变成静默丢失
 */
/**
 * 待归档的一条能否在「往事」里找到痕迹 —— 判"模型到底并进去了没有"。
 *
 * 有日期就查日期（事件条目格式 `YYYY-MM-DD …`）；没日期退回正文前 12 字的子串匹配。
 * 为什么用"痕迹"而不是精确相等：模型被要求**改写结论而不是逐条追加**，
 * 所以原文不会逐字出现 —— 能对上日期就已经证明它处理过这条。
 */
function 已并入往事(条: string, 往事文: string): boolean {
    // ── 只认**日期**这一种信号 ──
    //
    // 试过"正文 4 字滑窗"的第二判据，被实测否掉（需求方 #793 → 验收 #794 实测）：
    //   概括命中: "验晨尿确认怀孕" vs 往事「自己：确认怀孕」→ 4 字 true ✓
    //   误命中①: "去医疗站打针"   vs 往事「去医疗站复查伤口」→ 4 字 true ✗ **不同的事**
    //   误命中②: "找老周谈心"     vs 往事「和老周谈了一次」 → 4 字 true ✗ **不同的事**
    //   5 字版:   概括那条反而抓不住（概括只有 4 字时窗口永远滑不到）
    // ⇒ 单一滑窗长度无解: 短了误清（**静默丢数据**），长了抓不住概括。
    //
    // 两个方向的代价不对称 —— 误清 = 数据没了；漏判 = 留着，积压后由兜底按原文并进往事，
    // 而往事满了先截后面的（保留前面的），损害有界。所以**只留最有把握的信号：日期**。
    //
    // ⚠ 已知偏差: 模型把几条合并成一句、只保留了一个日期时（如往事写"0137-08-15 确认怀孕九周，
    //   跟家里坦白后被勒令在家养胎"），另一条（09-16）会被判未归档、留下、下一轮再给它看。
    //   这是刻意的保守方向。代价是往事尾部可能多几条原文（兜底塞的），不是丢数据。
    // 两边都过 剧情日期.ts 的同一套认法再比(2026-11-22): 待归档里可能是旧数据的「0137-8-5」「2039年9月17日」,
    // 往事里模型也可能这么写 —— 统一成 YYYY-MM-DD 才比得上。没年份的「9月17日」在往事里不算(认不出是哪年, 宁可漏判)。
    const 头 = 开头日期(条);
    return !!头 && 全部日期文本(往事文).includes(头.日期);
}

function 归档挤出(merged: NpcStateCard, 往事已返回: boolean, 挤出: string[]): void {
    const 旧待 = splitListItems(String(merged[待归档键] ?? ''), EVENT_SEPARATORS);
    // ── 2026-11-22 修：**"返回了往事" ≠ "并了待归档"** ──
    //
    //  以前这里是 `往事已返回 ? [] : 旧待` —— 无条件清空。清空的依据只有"模型返回了往事"，
    //  而代码无法验证它真把待归档并进去了。模型每轮都返回往事（格式合规、内容却只写自己想到的）
    //  时，待归档每轮被清空、永远不积压 → 「积压超过 6 条」的兜底**一次都不会触发** → 持续静默丢数据。
    //
    //  修法：**按条核对**，只有日期能在往事里找到的那几条才算归档过（判据见 已并入往事 的注释）。
    //
    //  ⚠ 为什么"按条"不是"整批"：整批太粗 —— 往事命中一条就把其余全清，反而丢得更多。
    //  ⚠ 为什么不加"片段匹配"：实测会误清不同的事（见 已并入往事 注释）。
    const 已归档 = new Set(旧待.filter(条 => 已并入往事(条, String(merged['往事'] ?? ''))));
    if (往事已返回 && 旧待.length > 0 && 已归档.size < 旧待.length) {
        const 没归的 = 旧待.filter(条 => !已归档.has(条));
        console.warn(`[彼方] 模型返回了「往事」，但 ${没归的.length}/${旧待.length} 条待归档里找不到对应日期 —— 视为未归档, 保留等下一轮(积压超 ${待归档上限} 条后由兜底按原文并入): ${没归的.join(' | ')}`);
    }
    let 待 = 往事已返回 ? 旧待.filter(条 => !已归档.has(条)) : 旧待;
    for (const 条 of 挤出) {
        if (!待.includes(条))
            待.push(条);
    }
    if (待.length > 待归档上限) {
        const 溢出 = 待.slice(0, 待.length - 待归档上限);
        待 = 待.slice(-待归档上限);
        const 往事条 = splitListItems(String(merged['往事'] ?? ''), EVENT_SEPARATORS);
        const 空位 = Math.max(0, (上限条数表['往事'] ?? 0) - 往事条.length);
        // 留较新的溢出(更早的更可能已经不要紧了)
        const 并入 = 空位 > 0 ? 溢出.slice(Math.max(0, 溢出.length - 空位)) : [];
        const 丢弃 = 溢出.slice(0, 溢出.length - 并入.length);
        if (并入.length > 0) {
            merged['往事'] = [...往事条, ...并入].join('；');
            console.info(`[彼方] 「待归档事件」积压超过 ${待归档上限} 条, ${并入.length} 条按原文并进「往事」: ${并入.join(' | ')}`);
        }
        if (丢弃.length > 0)
            console.warn(`[彼方] 「待归档事件」积压且「往事」已满, 丢弃 ${丢弃.length} 条: ${丢弃.join(' | ')}`);
    }
    if (待.length > 0)
        merged[待归档键] = 待.join('；');
    else
        delete merged[待归档键];
}

/** 闭合词表字段：一个合法词都没有时**保留旧值**（旧值也过一遍归一，全非法才算空） */
function 归一标签(旧值: unknown, 新值: string): string | undefined {
    const 归一 = 校验标签(新值);
    if (归一)
        return 归一;
    return 校验标签(String(旧值 ?? '')) || undefined;
}

/** 非空新值按字段声明的 合并方式 算出落库值；返回 undefined = 这一格不动（保留旧值） */
function 按方式合(名: string, 旧值: unknown, 新值: unknown, 语境: 合并语境, 诊断?: 台账诊断): unknown {
    switch (合并方式表[名]) {
        case '追加':
            // 整份(玩家表单) = 这串就是新的全部; 增量(模型) = 往后追加
            return 语境.写入 === '整份'
                ? dedupeRecentEvents(String(新值), 剧情今天(语境))
                : 合并追加(旧值, String(新值), 剧情今天(语境));
        case '台账': {
            // 整份(玩家表单) = 传回来的就是整本账 → 直接换; 增量(模型) = 只报变动的条目 → 并进去
            const 台账 = 语境.写入 === '整份'
                ? 读取台账(新值)
                : 合并台账(读取台账(旧值), 新值, 语境.剧情时间, 诊断);
            return 台账.length > 0 ? 台账 : undefined;
        }
        case '词表':
            return 归一标签(旧值, String(新值));
        case '按类目':
            // 生活状态: AI 写的"今天/昨天 HH:mm"先补成剧情日期, 再按类目合并(模型只回一条时另外两类的时刻不能丢),
            // 最后剥掉「已用/已洗/没吃」这类状态词 —— 判断依据只该是时刻 + 注入时算的"约 N 小时前"(见 生活状态.ts)
            // 整份(玩家手改)不按类目合并: 玩家写的这一格就是他想要的全部。
            return 规范化生活状态(语境.写入 === '整份'
                ? withStoryDate(String(新值).trim(), 语境.剧情时间)
                : 合并生活状态(旧值, withStoryDate(String(新值).trim(), 语境.剧情时间)));
        case '覆盖':
        default: {
            let 文本 = String(新值).trim();
            // 逐条格式校验(2026-11-22: 知情的来源分类)。只管模型增量写入 —— 玩家整份写入是玩家的裁决, 不拦。
            // 先校验再截断: 被丢弃的条目不占上限名额。
            if (条目校验表[名] === '知情来源' && 语境.写入 === '增量') {
                const 条们 = splitListItems(文本, EVENT_SEPARATORS);
                const 解析 = 条们.map(条 => ({ 条, 结果: 解析知情条目(条) }));
                const 留下 = 解析.filter(项 => 项.结果.合格).map(项 => 项.条);
                const 丢弃 = 解析.filter(项 => !项.结果.合格);
                if (丢弃.length > 0)
                    console.warn(`[彼方] 「${名}」丢弃 ${丢弃.length} 条格式不合格的条目: ${丢弃.map(项 => `${项.条}（${项.结果.原因}）`).join(' | ')}`);
                // 一条合格的都没有: 保留旧值(与「恋爱标签」词表同一口径 —— 不因模型写错格式就抹掉旧记录)
                if (留下.length === 0)
                    return undefined;
                if (丢弃.length > 0)
                    文本 = 留下.join('；');
            }
            const 上限 = 上限条数表[名];
            return 上限 ? 截断条目(文本, 上限) : 文本;
        }
    }
}

/**
 * 合并一张卡。
 *
 * 顺序里带 **必须** 的几条（改顺序会真的坏）：
 *   ① 受孕事件 必须在 一致化生理 之前复制进卡 —— 掷骰要读 merged['受孕事件']，一致化生理会消费掉它；
 *   ② 恋爱闸 必须在"复制恋爱事件入卡"之前 —— 恋爱事件不在 CARD_FIELDS 里，进了卡就没有任何路径会删它；
 *   ③ 一致化生理 在字段合并之后 —— 它要看到合完的字段才谈得上"自洽"。
 *
 * 判定型钩子（受孕事件 / 种族尺度 / 曾用名 / 一致化生理 / 恋爱结算）只在 钩子='全部' 时跑；
 * 清理型（废弃键 / 不该落卡的键 / 生活状态与近期关键事件的自愈归一）两档都跑。
 *
 * **两个写入方走同一个入口**，差别全在交给它的东西上：
 *   AI 路径: 写入='增量'(模型只报有变化的)、空值='跳过'、钩子='全部'、字段们=CARD_FIELDS
 *   玩家手改: 写入='整份'(表单传整格)、空值='删除'、钩子='仅清理'、字段们=CARD_FIELDS + 可手编
 */
export function 合并(
    旧卡: NpcStateCard | null | undefined,
    新卡: Record<string, any>,
    语境: 合并语境,
    诊断?: 台账诊断,
    字段们: readonly string[] = CARD_FIELDS,
): NpcStateCard {
    const merged: NpcStateCard = { ...(旧卡 ?? {}) };

    // ==== 清理型: 卡上不该有的键 ====
    // 废弃键(见 卡字段.ts): 退休字段 + 当年就地 delete 的那几个, 一次清干净
    for (const 废弃 of 废弃键)
        delete merged[废弃];
    // ── 运行时/临时键：**从角色表派生**（2026-11-20 C4，需求方 #478）──
    //
    //  原来这里是一行字面量 `delete merged['人设参考']`。
    //  它删的是"AI 误回写的临时载荷" —— 与 `快照.ts` 删是**同一语义**（不入库），
    //  而那边早就在 C10 里改成读表了，这里一直是 C10 的**唯一漏网**。
    //
    //  补上之后，"新增一个临时键只改 `卡字段.ts` 一行"才真的成立：
    //  快照 / 轨迹 / 发模型 / 合并清理**四处自动跟上**。
    //
    //  ⚠ 只删 `持久化 === false` 的 —— 普通状态字段一个都不许碰。
    for (const 临时 of 不进快照的键())
        delete merged[临时];
    // 旧字段名迁移(批2·B1): 改名 + 搬值 + 清旧键。放在"清理型"这一档而不是读取路径里,
    // 是因为**写回也要干净** —— 只在读时兜底的话, 旧键会一直留在卡上, 每次写快照都带着它(V6 的体积)。
    // 读取路径(快照.ts 的 成数据)另有一处同样的兜底, 两处都调同一个 迁移旧字段名。
    //
    // ⚠️ **新卡里也可能带旧名**(批2 探针发现的真缺陷):
    //   - 模型偶发返回旧字段名(它记得旧提示词)
    //   - **导入旧备份**走的是 写入='整份', 载荷里就是旧名
    // 只迁 `merged`(旧卡) 的话, 新卡里的旧名**不在 `字段们` 循环里**(CARD_FIELDS 只有新名)
    // → 值被 `delete merged[废弃]` 之后的清理逻辑漏掉, 然后旧键在最后也被清 → **值直接丢失**。
    // 所以先把新卡也过一遍迁移, 让新卡的旧名变成新名, 后面字段循环才认得它。
    {
        const 迁移后 = 迁移旧字段名(merged);
        if (迁移后 !== merged) {
            for (const 键 of Object.keys(merged))
                delete merged[键];
            Object.assign(merged, 迁移后);
        }
    }
    const 迁过的新卡 = 迁移旧字段名(新卡) ?? 新卡;

    // ==== 开关闸: 关掉的功能不推进、也不吃模型返回的字段(数据留着, 重开再接着走) ====
    const AI路径 = 语境.钩子 === '全部';
    const 生理字段 = new Set(字段分组表['生理'] ?? []);
    const 恋爱字段 = new Set(字段分组表['恋爱'] ?? []);
    const 生理关 = AI路径 && !!语境.生理关闭;
    const 恋爱关 = AI路径 && String(merged['恋爱对象'] ?? '').trim() !== '是';
    const 丢弃: string[] = [];
    /** 本轮被 FIFO 挤出、要进「待归档事件」的旧事件(2026-11-22) */
    const 本轮挤出: string[] = [];
    /** 玩家锁住的字段(2026-11-22): 只挡模型增量写入, 玩家整份写入就是在改它 */
    const 锁住 = 语境.写入 === '增量' ? new Set(已锁字段(merged)) : new Set<string>();
    const 锁拦下: string[] = [];

    // ==== 逐字段: 怎么合由 合并方式 决定 ====
    for (const 名 of 字段们) {
        if (生理关 && 生理字段.has(名)) {
            丢弃.push(名);
            continue;
        }
        if (恋爱关 && 恋爱字段.has(名)) {
            丢弃.push(名);
            continue;
        }
        // 补日期在最前: 下面的「保留」与「挤出」两处都用这一份, 不会一处有日期一处没有
        const 新值 = 条目补日期(名, 迁过的新卡?.[名], 语境);
        if (锁住.has(名)) {
            if (新值 !== undefined && 新值 !== null && String(新值).trim() && String(新值).trim() !== String(merged[名] ?? '').trim())
                锁拦下.push(名);
            continue;
        }
        const 方式 = 合并方式表[名];
        // 这一格"没给": 两条路径都不动它(模型没写 = 沿用旧值; 玩家表单没带这一格 = 不改)
        if (新值 === undefined || 新值 === null) {
            // 例外: 台账是**自愈型**字段 —— 旧卡里可能还是旧格式字符串(读取台账 负责迁移成 T1,
            // 整句"无"会落成空账), 每次合并都过一遍, 否则那一串会一直以字符串形态躺在卡上,
            // 而注入侧读的是台账数组。旧值也没有时不写空数组(不给每张卡新增一个恒空的字段)。
            if (方式 === '台账' && merged[名] !== undefined)
                merged[名] = 合并台账(读取台账(merged[名]), undefined, 语境.剧情时间, 诊断);
            continue;
        }
        // 这一格"给了但是空的": 按 空值 语义删掉或当没给
        if (是显式空(名, 新值)) {
            if (语境.空值 === '删除')
                delete merged[名];
            continue;
        }
        // 挤出归档: 在旧值被覆盖之前算出会被 FIFO 挤掉的那几条(只管模型增量 —— 玩家手删是有意的)
        if (语境.写入 === '增量' && 挤出归档字段.includes(名))
            本轮挤出.push(...追加合并结果(merged[名], String(新值), 剧情今天(语境)).挤出);
        const 值 = 按方式合(名, merged[名], 新值, 语境, 诊断);
        if (值 !== undefined)
            merged[名] = 值;
    }
    if (锁拦下.length > 0)
        console.info(`[彼方] 玩家锁定的字段本轮不接受模型改写: ${锁拦下.join('、')}`);
    if (语境.写入 === '增量') {
        const 往事已返回 = typeof 迁过的新卡?.['往事'] === 'string' && !!迁过的新卡['往事'].trim();
        if (往事已返回 || 本轮挤出.length > 0 || merged[待归档键] !== undefined)
            归档挤出(merged, 往事已返回, 本轮挤出);
    }

    // ==== 清理型: 沿用下来的值也自愈一遍（AI 这轮没返回也照样跑） ====
    // 旧卡里可能还带着"已洗/没吃"这类状态词、或同一天两条近义事件 —— 每次合并都清一次。
    if (typeof merged['生活状态'] === 'string' && merged['生活状态'].trim())
        merged['生活状态'] = 规范化生活状态(withStoryDate(merged['生活状态'], 语境.剧情时间));
    if (merged['近期关键事件'])
        merged['近期关键事件'] = dedupeRecentEvents(merged['近期关键事件'], 剧情今天(语境));

    if (语境.钩子 !== '全部')
        return merged;

    // ==== 判定型钩子: 只有 AI 路径跑 ====
    // 受孕事件: AI 报告的结构化对象(时间/对象/方式/防护/次数)或事件数组, 整块覆盖; 未报告则保留旧值
    let 本次有新受孕事件 = false;
    const 事件更新 = 新卡?.['受孕事件'];
    const 事件合法 = !!事件更新 && typeof 事件更新 === 'object'
        && (!Array.isArray(事件更新) || 事件更新.some(item => item && typeof item === 'object' && !Array.isArray(item)));
    // 生理关着时既不判定也不留载荷: 受孕事件只由 一致化生理 消费删除, 跳过它就会把这个临时键
    // 一路带进快照(快照只防御性清理 恋爱事件)。所以关闭时直接丢掉, 不复制进卡。
    if (事件合法 && !生理关) {
        merged['受孕事件'] = _.cloneDeep(事件更新);
        本次有新受孕事件 = true;
    }
    if (生理关)
        delete merged['受孕事件'];
    // 种族时间尺度(「孕程周数」「哺乳期月数」): AI 按 NPC 种族/世界书设定填写, 只接受范围内的正整数。
    // 非法/缺失一律**保留原值**并告警——缺数字时彼方没有依据, 下游按"不推断、不改写"处理, 绝不默认人类。
    for (const scaleField of RACE_SCALE_FIELDS) {
        const rawScale = 新卡?.[scaleField];
        if (rawScale === undefined)
            continue;
        const normalized = normalizeRaceScale(scaleField, rawScale);
        if (normalized === null) {
            console.warn(`[彼方] ${merged['曾用名'] || ''} 「${scaleField}」取值不合法(${rawScale}), 已忽略并保留原值`);
            continue;
        }
        merged[scaleField] = normalized;
    }
    // 曾用名: AI 在改名时标注的旧名(如"林姐"其实是"林淑仪"), 保留供彼方识别与合并
    if (typeof 新卡?.['曾用名'] === 'string' && 新卡['曾用名'].trim())
        merged['曾用名'] = 新卡['曾用名'].trim();
    // 生理一致性(周期长度/受孕判定/孕期-周期互校/怀孕知晓/阶段名/生理周期日期)全部收进 生理规则.ts:
    // 这里只负责"字段怎么合", 不负责"合完是否自洽"。
    if (生理关) {
        if (丢弃.length > 0)
            console.info(`[彼方] ${merged['曾用名'] || ''} 生理监测已关闭: 本轮丢弃 ${丢弃.length} 个生理字段(数据仍在卡上, 重开开关继续)`);
    }
    else {
        一致化生理({ 卡: merged, 旧卡, 剧情时间: 语境.剧情时间, 本轮更新: 新卡, 本次有新受孕事件 });
    }
    // ==== 恋爱子系统(标记即开关: 没有 恋爱对象="是" 的卡一个字段都不碰) ====
    // 一整块自包含代码: 只读写恋爱字段, 与上面的生理块零字段交集, 所以放末尾没有任何顺序顾虑。
    // **闸必须在"复制恋爱事件入卡"之前**: 恋爱事件不在 CARD_FIELDS 里, 上面的字段循环不管它——
    // 一旦进了卡就没有任何路径会删它, 会随每份快照一路膨胀。未标记时连复制都不做。
    if (String(merged['恋爱对象'] ?? '').trim() === '是') {
        const 恋爱事件 = 新卡?.['恋爱事件'];
        const 事件数组 = Array.isArray(恋爱事件)
            ? 恋爱事件.filter(item => item && typeof item === 'object' && !Array.isArray(item))
            : (恋爱事件 && typeof 恋爱事件 === 'object' ? [恋爱事件] : []);
        if (事件数组.length > 0)
            merged['恋爱事件'] = _.cloneDeep(事件数组);
        else if (恋爱事件 !== undefined && 恋爱事件 !== null)
            console.warn(`[彼方] ${merged['曾用名'] || ''} 「恋爱事件」形态不合法(应为事件数组), 已忽略`);
        // 情感倾向: 只在开局窗口还开着、卡上还没有倾向(或只是惰性补齐的"常规")时接受 AI 按人设报的值;
        // 玩家在开局对话框里选过的不会被覆盖(对话框选了就不是空, 且选"手动"会关窗)
        //
        // ⚠ 2026-11-22（需求方 #767 P2-2）：这里原来是 `情感倾向表[AI倾向]` ——
        //   经**原型链**，`'constructor'` / `'toString'` / `'__proto__'` / `'hasOwnProperty'`
        //   都返回 truthy → 放行 → 写进卡 → 下一轮 `折算事件` 拿
        //   `情感倾向表['constructor'].敏感度` = undefined → 变化量 NaN → 污染好感/情欲值。
        //   与 `恋爱规则.提取情感倾向改写` 是**同一个洞的两处**，必须一起改。
        //   现在统一走 `是合法情感倾向`（`Object.hasOwn`）—— 判据钉住全库不再有
        //   `情感倾向表[` 的下标查值。
        const AI倾向 = String(新卡?.['情感倾向'] ?? '').trim();
        const 卡倾向 = String(merged['情感倾向'] ?? '').trim();
        if (AI倾向 && 是合法情感倾向(AI倾向) && String(merged['恋爱开局'] ?? '').trim() !== '是' && (!卡倾向 || 卡倾向 === '常规'))
            merged['情感倾向'] = AI倾向;
        // 结算(纯函数返回补丁): 逐条折算 → 单轮上限只夹涨 → 时间回落 → 夹0-100 → 情欲地板 → 阶段重算 → 恋爱动向
        Object.assign(merged, 应用恋爱回合(merged, merged['恋爱事件'] ?? [], 语境.剧情时间));
        // 「恋爱标签」的**新值**由字段循环按 合并方式='词表' 归一; 这里只管"本轮没报"的那一半:
        // 沿用下来的旧值也过一遍归一(见 §3.7 v7: 归一化后为空不当清空, 但旧值本身全非法就不该留着)
        const 标签本轮 = typeof 新卡?.['恋爱标签'] === 'string' ? 新卡['恋爱标签'].trim() : '';
        if (!标签本轮 && merged['恋爱标签'] !== undefined) {
            const 归一 = 校验标签(String(merged['恋爱标签'] ?? ''));
            if (归一)
                merged['恋爱标签'] = 归一;
            else
                delete merged['恋爱标签'];
        }
        delete merged['恋爱事件']; // 消费后删除, 永不落盘(照 受孕事件)
    }
    else if (新卡?.['恋爱事件'] !== undefined && 新卡['恋爱事件'] !== null) {
        console.warn(`[彼方] ${merged['曾用名'] || ''} 未标记为恋爱对象却返回了「恋爱事件」, 已忽略`);
    }

    merged['最后更新'] = Date.now();
    // 批2·B2: 逐 NPC 的剧情时刻(不是现实时间戳, 也不是给模型看的字段) —— 由代码维护。
    // 写在这里而不是让模型返回: 它是"这一轮更新把该 NPC 推到了哪个剧情时刻"的事实,
    // 模型没有可靠口径(它只看得到最近 N 条回复), 由代码从本轮剧情时间取更准。
    if (语境.剧情时间) {
        // 语境.剧情时间 是 "开始 至 结束" 或单个时刻; 取结束端(与批1 的跨度口径一致)
        //
        // ⚠ 2026-11-20：这里原来是**私有副本** `split(/\s*(?:至|到|~)\s*/)` —— 缺 `—` / `－`。
        //   模型用破折号转写"至"时（如 `0137-06-12 06:30 — 0137-06-13 08:00`），
        //   那个 split 切不开 → 结束 = **整串** → `最后剧情时刻` 被塞进一整串文本。
        //   验收侧实测确认过：这是**静默字段污染**，不报错。
        //
        //   现在改用 `剧情日期.ts` 的唯一口径（`/至|到|~|—|－/`）。
        //   对 至/到/~ 三种输入产物逐字节不变；对 —/－ 从错变对。
        const 结束 = 区间末(语境.剧情时间);
        if (结束)
            merged['最后剧情时刻'] = 结束;
    }
    return merged;
}


export { 迁移旧字段名 };
