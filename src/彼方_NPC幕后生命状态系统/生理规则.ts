// 彼方 · 生理规则: 周期阶段 / 受孕判定 / 孕期哺乳期 / 怀孕知晓(纯函数, 不依赖酒馆平台)

import { 日期键自时间戳, 日差自时间戳 } from './剧情日期';
import { fmtStoryTime, parseStoryTime, parseStoryTimeRange } from './剧情时间';

const PHYSIO_FIELDS = ['生理周期', '周期影响', '近期性行为'];
const PHYSIO_CYCLE_MIN = 21;
const PHYSIO_CYCLE_MAX = 35;
const 防护枚举 = ['无', '外射', '避孕套', '避孕药'] as const;
const 防护缺失标记 = '__受孕判定_防护缺失已警告';
const CONCEPTION_RECORD_FIELD = '受孕判定记录';
const 受孕记录三段 = /^(\d{3,6}-\d{2}-\d{2})\|([\d.]+)\|(\d+)$/;
const 受孕记录两段 = /^(\d{3,6}-\d{2}-\d{2})\|([\d.]+)$/;

const hasPhysioFields = (c: Record<string, any> | null | undefined) =>
    PHYSIO_FIELDS.some(f => c?.[f] !== undefined && c?.[f] !== null && String(c?.[f] ?? '').trim() !== '');
const isPregCard = (c: Record<string, any> | null | undefined) =>
    String(c?.['生理周期'] ?? '').includes('孕期');
const fmtPregDays = (days: number) => `孕期 孕${Math.floor(days / 7)}周+${days % 7}天`;

function extractCycleDay(physioText: unknown): number | null {
    const m = String(physioText ?? '').match(/Day\s*(\d+)/i);
    return m ? +m[1] : null;
}
function 防护认得(protection: unknown): boolean {
    const 文 = String(protection ?? '').trim();
    return !!文 && 防护枚举.some(值 => 文 === 值 || 文.startsWith(`${值}(`) || 文.startsWith(`${值}（`));
}
/** 计算单次受孕率(0~1), 基于锁定周期长度与防护 */
function calcConceptionRate(cycleLen: number, day: number, protection: unknown) {
    if (!cycleLen || !day) return 0;
    const dist = day - (cycleLen - 14);
    const base = dist === 0 ? 0.25 : dist >= -2 && dist <= -1 ? 0.20 : dist >= -5 && dist <= -3 ? 0.10 : dist === 1 ? 0.05 : 0.01;
    const prot = String(protection ?? '').trim();
    const factor = prot.includes('避孕药') ? 0.01 : prot.includes('避孕套') ? 0.02 : prot.includes('外射') ? 0.2 : 1;
    return Math.min(1, base * factor);
}
/** 解析受孕事件次数(钳制 1~20, 兼容阿拉伯数字与中文数字; 缺省返回 1) */
function parseConceptionCount(value: unknown): number {
    let n = Number(value);
    if (!Number.isFinite(n)) {
        const t = String(value ?? '').trim();
        const numMatch = t.match(/\d+/);
        if (numMatch) n = Number(numMatch[0]);
        else {
            const d: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
            const first = t.charAt(0);
            if (first === '十') n = d[t.charAt(1)] ? 10 + d[t.charAt(1)] : 10;
            else if (d[first]) n = t.charAt(1) === '十' ? d[first] * 10 : d[first];
        }
    }
    return Number.isFinite(n) ? Math.max(1, Math.min(20, Math.floor(n))) : 1;
}
/** 同日多次加成: 第 2 次起每次 +10%, 封顶 ×1.3 */
const sameDayCountFactor = (count: number) => Math.min(1.3, 1 + 0.1 * (Math.max(1, count) - 1));

/** 读受孕判定记录(兼容三段新格式与两段存量格式) */
function readConceptionRecord(card: Record<string, any>, dateKey: string): { 已判概率: number; 累计次数: number } {
    if (!dateKey) return { 已判概率: 0, 累计次数: 0 };
    const m = String(card?.[CONCEPTION_RECORD_FIELD] ?? '').trim().match(受孕记录三段)
        ?? String(card?.[CONCEPTION_RECORD_FIELD] ?? '').trim().match(受孕记录两段);
    if (!m || m[1] !== dateKey) return { 已判概率: 0, 累计次数: 0 };
    const 概率 = Number(m[2]);
    const 已判概率 = Number.isFinite(概率) ? Math.min(1, Math.max(0, 概率)) : 0;
    if (m[3] === undefined) return {
        已判概率,
        累计次数: 1, // ← 存量：两段旧记录至少对应 1 次
    };
    const 次数 = Number(m[3]);
    return { 已判概率, 累计次数: Number.isFinite(次数) && 次数 >= 1 ? Math.floor(次数) : 1 };
}

/** 彼方自动受孕判定: 按事件方式/防护/时间窗口校验后掷骰并写回卡 */
function applyConceptionCheck(merged: Record<string, any>, oldCard: Record<string, any> | null | undefined, storyTimeText = '', 随机: () => number = Math.random, npc名 = '') {
    const ev = merged['受孕事件'];
    if (!ev || typeof ev !== 'object') return false;
    let 本轮判孕 = false;
    let 本轮有防护缺失 = false;
    try {
        const asList = (v: unknown): Array<Record<string, any>> => (Array.isArray(v) ? v : [v])
            .filter((item): item is Record<string, any> => !!item && typeof item === 'object' && !Array.isArray(item));
        const events = asList(ev);
        const oldEvents = asList(oldCard?.['受孕事件']);
        const range = parseStoryTimeRange(storyTimeText);
        for (const item of events) {
            const nature = String(item['事件性质'] ?? '').trim();
            if (nature === '回忆过去' || nature.includes('回忆')) {
                console.info(`[彼方] 受孕事件标注为「${nature}」, 非本轮新发生, 跳过判定`);
                continue;
            }
            const way = String(item['方式'] ?? '').trim();
            const hasIn = way.includes('阴道内射');
            const hasOut = way.includes('阴道外射');
            if (!hasIn && !hasOut) continue;
            if (hasIn && hasOut)
                console.warn(`[彼方] 受孕事件"方式"混合了内射与外射, 已按单一事件判定(提示词已要求分项报告)`);
            let protection = item['防护'];
            if (hasOut && !hasIn && (!String(protection ?? '').trim() || String(protection).trim() === '无')) {
                protection = '外射';
                console.warn(`[彼方] 受孕事件方式为"阴道外射"但防护填"无/空", 已按外射系数判定`);
            }
            // 防护校验紧跟外射兜底之后; 单项不合规只 continue, 标记在循环结束后统一写/清
            if (!防护认得(protection)) {
                本轮有防护缺失 = true;
                if (!merged[防护缺失标记]) {
                    console.warn(`[彼方] ${npc名} 受孕事件的「防护」缺失或认不出(实际=${JSON.stringify(item['防护'] ?? null)}, 方式=${way}), 已跳过这一项的受孕判定。请让模型按枚举填「防护」(无/外射/避孕套/避孕药) —— 空 ≠ 无: "无"是断言, 空是不知道。`);
                }
                continue;
            }
            const rawEventTime = item['时间'] ?? item['时间描述'];
            let evTs = parsePregnancyEventTime(rawEventTime, storyTimeText);
            if (nature === '本轮新发生' || item['__来自副模型'] === true) {
                if (evTs === null && range.endTs !== null) {
                    evTs = range.endTs;
                    console.info(`[彼方] 并行副接口新发生事件缺少可解析时间(${rawEventTime ?? '空'}), 已钳位到主模型窗口结束时刻=${fmtStoryTime(evTs)}`);
                }
                else if (evTs !== null && range.startTs !== null && range.endTs !== null) {
                    if (evTs < range.startTs) {
                        const 下界基准 = 解析旧日期文本(merged['生理周期日期']);
                        const 钳位目标 = 下界基准 !== null && 下界基准 >= range.startTs && 下界基准 <= range.endTs ? 下界基准 : range.startTs;
                        console.info(`[彼方] 并行副接口新发生事件时间(${rawEventTime})略早于主模型窗口起点, 已钳位到 ${fmtStoryTime(钳位目标)}`);
                        evTs = 钳位目标;
                    }
                    else if (evTs > range.endTs) {
                        console.info(`[彼方] 并行副接口新发生事件时间(${rawEventTime})略晚于主模型窗口终点, 已钳位到 ${fmtStoryTime(range.endTs)}`);
                        evTs = range.endTs;
                    }
                }
            }
            if (evTs !== null && range.startTs !== null && (evTs < range.startTs || (range.endTs !== null && evTs > range.endTs))) {
                console.info(`[彼方] 受孕事件为旧事件(不在本次剧情时间窗口内), 跳过判定: 事件=${rawEventTime} 剧情=${storyTimeText}`);
                continue;
            }
            if (evTs === null && storyTimeText && rawEventTime
                && oldEvents.some(oldEv => oldEv['时间'] && String(oldEv['时间']) === String(rawEventTime))) {
                console.info(`[彼方] 受孕事件时间无法解析且与旧卡相同, 视为旧事件, 跳过判定`);
                continue;
            }
            // 第三道闸：生理周期日期由 一致化生理 末尾 curPhysioTs >= oldPhysioTs 保证只进不退；
            // "只进不退"正是"剧情回退时把新事件误判为旧事件"的原因（宁可漏判也不重判）。
            const 基准ts = 解析旧日期文本(merged['生理周期日期']);
            if (evTs !== null && 基准ts !== null && evTs < 基准ts) {
                console.info(`[彼方] 受孕事件早于上次推进到的时刻(事件=${item['时间']}, 基准=${merged['生理周期日期']}), 视为旧事件, 跳过判定`);
                continue;
            }
            if (isPregCard(merged)) break;
            const phy = merged['生理周期'] || '';
            if (String(phy).includes('哺乳期') || 是幼年期周期(merged)) continue;
            const day = extractCycleDay(phy);
            const cycleLen = merged['周期长度'];
            if (!day || !cycleLen) {
                const 缺Day警告标记 = '__受孕判定_缺Day已警告';
                if (!merged[缺Day警告标记]) {
                    console.warn(`[彼方] ${npc名} 有受孕事件但取不到「生理周期」的 Day(周期长度=${cycleLen ?? '空'}, 生理周期=${JSON.stringify(phy)}), 本轮跳过受孕判定。这条只提示一次 —— 后续轮次不再重复。请让模型为该 NPC 补上「生理周期」(如 "卵泡期 Day 8/28")。`);
                    merged[缺Day警告标记] = '是';
                }
                continue;
            }
            // 事件当天 Day 反推（周期 28 排卵日 14）：Day 12 为 20%，Day 18 为 1%，用结束时刻 Day 会低估 20 倍（非旧注释误写的 ~~5 倍~~，三个数字全错）
            // | 倍数 | | **20 倍** | ~~5 倍~~ |
            const 事件当天Day = (() => {
                if (evTs === null) {
                    console.info(`[彼方] 受孕事件时间不可解析(${item['时间'] ?? '空'}), 按剧情结束时刻的 Day ${day} 判定`);
                    return day;
                }
                const 结束ts = range.endTs;
                if (结束ts === null) return day;
                const 天差 = 日差自时间戳(结束ts, evTs) ?? 0;
                if (天差 <= 0) {
                    if (天差 < 0)
                        console.info(`[彼方] 受孕事件时间晚于剧情结束时刻(事件=${item['时间']}, 结束=${fmtStoryTime(结束ts)}), 按结束时刻的 Day ${day} 判定`);
                    return day;
                }
                const 反推 = day - 天差;
                if (反推 >= 1) return 反推;
                const 回绕 = ((反推 % cycleLen) + cycleLen) % cycleLen;
                return 回绕 === 0 ? cycleLen : 回绕;
            })();
            const rate = calcConceptionRate(cycleLen, 事件当天Day, protection);
            const 本次次数 = parseConceptionCount(item['次数']);
            const dateKey = 日期键自时间戳(evTs !== null ? evTs : range.endTs);
            const 记录 = dateKey ? readConceptionRecord(merged, dateKey) : { 已判概率: 0, 累计次数: 0 };
            const judged = 记录.已判概率;
            const 累计次数 = 记录.累计次数 + 本次次数;
            const dayRate = Math.min(1, rate * sameDayCountFactor(累计次数));
            if (dayRate <= judged) {
                console.info(`[彼方] 受孕判定: ${dateKey} 当日已按 ${(judged * 100).toFixed(1)}% 判过, 本次 ${(dayRate * 100).toFixed(1)}% 不再重复掷骰`);
                continue;
            }
            const extra = judged >= 1 ? 0 : (dayRate - judged) / (1 - judged);
            const rollRaw = 随机();
            const pregnant = rollRaw < extra;
            if (dateKey)
                merged[CONCEPTION_RECORD_FIELD] = `${dateKey}|${dayRate.toFixed(4)}|${累计次数}`;
            console.info(`[彼方] 受孕判定: ${npc名 || '卡'} 周期=${cycleLen} Day=${事件当天Day}${事件当天Day !== day ? `(事件当天; 结束时刻是 Day ${day})` : ''}(排卵日${cycleLen - 14}) 方式=${way} 防护=${item['防护'] || '无'} 次数=${本次次数}(当日累计${累计次数}) 单次=${(rate * 100).toFixed(1)}% 当日=${(dayRate * 100).toFixed(1)}%${judged ? `(已判${(judged * 100).toFixed(1)}%, 补掷${(extra * 100).toFixed(1)}%)` : ''} 掷骰=${(rollRaw * 100).toFixed(1)} → ${pregnant ? '怀孕!' : '未怀'}`);
            if (pregnant) {
                const pregTs = evTs !== null ? evTs : range.endTs;
                const pregDays = pregTs !== null && range.endTs !== null && range.endTs > pregTs
                    ? Math.max(0, 日差自时间戳(range.endTs, pregTs) ?? 0)
                    : 0;
                if (!String(phy).includes('孕期')) merged['生理周期'] = fmtPregDays(pregDays);
                const initKnown = pregnancyKnowledgeByWeek(Math.floor(pregDays / 7), extractGestationWeeks(merged));
                merged['怀孕知晓'] = initKnown;
                if (typeof merged['周期影响'] === 'string' && CYCLE_STAGE_INFLUENCE_RE.test(merged['周期影响']))
                    merged['周期影响'] = pregDays >= 28 ? '孕早期, 身体开始出现妊娠反应' : '刚受孕, 暂无明显身体变化';
                if (pregTs !== null) merged['受孕日期'] = fmtStoryTime(pregTs);
                console.info(`[彼方] ${npc名} 判定为怀孕, 生理周期转孕期(${initKnown === PREGNANCY_KNOWN_UNKNOWN ? '本人尚不知晓' : `怀孕知晓=${initKnown}`}), 受孕日期=${merged['受孕日期'] || '(未知)'}`);
                本轮判孕 = true;
                break;
            }
        }
        if (本轮有防护缺失) merged[防护缺失标记] = '是';
        else if (merged[防护缺失标记] !== undefined) delete merged[防护缺失标记];
    }
    finally {
        delete merged['受孕事件'];
    }
    return 本轮判孕;
}

/** 解析受孕事件时间(缺年份时仅用剧情时间补全, 取不到年份返回 null 不猜现实年份) */
function parsePregnancyEventTime(timeText: unknown, storyTimeText: unknown): number | null {
    let t = String(timeText ?? '').trim();
    if (!t) return null;
    if (!/^\d{3,6}[-/.]/.test(t)) {
        const yearMatch = String(storyTimeText ?? '').match(/(\d{3,6})[-/.]\d{1,2}[-/.]\d{1,2}/);
        if (!yearMatch)
            return null;
        t = `${yearMatch[1]}-${t}`;
    }
    return parseStoryTime(t);
}
function extractPregnancyWeek(physioText: unknown): number | null {
    const m = String(physioText ?? '').match(/孕\s*(\d+)\s*周/);
    return m ? +m[1] : null;
}
function cycleStageName(day: number, cycleLen: number) {
    const ovuDay = cycleLen - 14;
    if (day >= 1 && day <= 5) return '月经期';
    if (day >= 6 && day <= ovuDay - 2) return '卵泡期';
    return day >= ovuDay - 1 && day <= ovuDay + 1 ? '排卵期' : '黄体期';
}
const CYCLE_STAGE_INFLUENCE = {
    月经期: '经期身体略感疲惫, 腹部隐隐不适, 情绪偏低',
    卵泡期: '卵泡期精力逐渐回升, 情绪平稳',
    排卵期: '排卵期性欲高涨、情绪积极、更主动',
    黄体期: '黄体期情绪趋于平稳, 略感倦怠(经前阶段)',
};
const 幼年期周期正则 = /(?:幼年|未至?初潮|儿童期|未发育)/;
const 是幼年期周期 = (卡: Record<string, any> | null | undefined): boolean =>
    幼年期周期正则.test(String(卡?.['生理周期'] ?? '').trim()) || 幼年期周期正则.test(String(卡?.['周期影响'] ?? '').trim());
const 性欲暗示词正则 = /(?:性欲|情欲|发情|欲求|性冲动|性致|渴望亲密)/;
const 生理元描述正则 = /(?:(?:本轮|首次|初次)[^，。,；;]{0,12}(?:登场|出场|初始化|建档|记录))|(?:初始化[^，。,；;]{0,8}(?:基础)?(?:周期|阶段|记录))|(?:(?:未出现|无)[^，。,；;]{0,6}(?:任何|显式)?生理(?:相关)?事件)/;
const 是生理元描述 = (文本: unknown): boolean => 生理元描述正则.test(String(文本 ?? '').trim());
const CYCLE_STAGE_INFLUENCE_RE = /(月经期|卵泡期|排卵期|黄体期|经前期)/;
function 渲染注入周期影响(卡: Record<string, any> | null | undefined, 是恋爱: boolean): string {
    if (!卡 || typeof 卡 !== 'object' || 是幼年期周期(卡)) return '';
    const 原文 = String(卡['周期影响'] ?? '').trim();
    if (!原文 || 是恋爱 || !性欲暗示词正则.test(原文)) return 原文;
    return 原文.split(/[、，,；;]+/).map(s => s.trim()).filter(s => s && !性欲暗示词正则.test(s)).join('、');
}
function 解析旧日期文本(文本: unknown): number | null {
    const raw = String(文本 ?? '').trim();
    if (!raw) return null;
    const ts = parseStoryTime(raw);
    if (ts !== null) return ts;
    const m = raw.match(/^(\d{1,3})([-/.]\d)/);
    return m ? parseStoryTime(m[1].padStart(4, '0') + m[2] + raw.slice(m[0].length)) : null;
}
function correctPhysioByStoryTime(merged: Record<string, any>, oldCard: Record<string, any> | null | undefined, storyTimeText: string) {
    const endTs = parseStoryTimeRange(storyTimeText).endTs;
    const oldTs = 解析旧日期文本(oldCard?.['生理周期日期']);
    const oldPhy = String(oldCard?.['生理周期'] ?? '').trim();
    if (endTs === null || oldTs === null || !oldPhy) return;
    const days = Math.max(0, 日差自时间戳(endTs, oldTs) ?? 0);
    const oldPreg = oldPhy.match(/孕期\s*孕(\d+)\s*周(?:\s*\+\s*(\d+)\s*天)?/);
    if (oldPreg && !String(merged['生理周期'] ?? '').includes('孕期')) return;
    const pregDate = merged['受孕日期'] || oldCard?.['受孕日期'];
    if (pregDate) {
        const pregTs = parseStoryTime(String(pregDate).trim());
        if (pregTs !== null && endTs > pregTs) {
            merged['生理周期'] = fmtPregDays(Math.max(0, 日差自时间戳(endTs, pregTs) ?? 0));
            return;
        }
    }
    if (oldPreg) { merged['生理周期'] = fmtPregDays((+oldPreg[1]) * 7 + (+(oldPreg[2] ?? 0)) + days); return; }
    const oldDay = extractCycleDay(oldPhy);
    const cycleLen = merged['周期长度'];
    if (oldDay === null || !cycleLen || typeof merged['生理周期'] !== 'string' || !merged['生理周期']) return;
    const newDay = ((oldDay - 1 + days) % cycleLen) + 1;
    merged['生理周期'] = String(merged['生理周期']).replace(/Day\s*\d+(?:\/\d+)?/i, `Day ${newDay}/${cycleLen}`);
}

const PREGNANCY_KNOWN_UNKNOWN = '未知';
const PREGNANCY_KNOWN_SUSPECT = '疑似';
const PREGNANCY_KNOWN_CONFIRMED = '已确认';
const PREGNANCY_KNOWN_VALUES = [PREGNANCY_KNOWN_UNKNOWN, PREGNANCY_KNOWN_SUSPECT, PREGNANCY_KNOWN_CONFIRMED];
const RACE_SCALE_FIELDS = ['孕程周数', '哺乳期月数'];
const GESTATION_WEEKS_HUMAN = 40;
const LACTATION_MONTHS_HUMAN = 6;
const GESTATION_WEEKS_RANGE = [1, 200];
const LACTATION_MONTHS_RANGE = [1, 120];

function parseBoundedInt(value: unknown, min: number, max: number): number | null {
    if (value === undefined || value === null) return null;
    const n = Number(String(value).trim());
    const i = Math.floor(n);
    return Number.isFinite(n) && i >= min && i <= max ? i : null;
}
function normalizeRaceScale(field: string, raw: unknown): string | null {
    const r = field === '孕程周数' ? GESTATION_WEEKS_RANGE : field === '哺乳期月数' ? LACTATION_MONTHS_RANGE : null;
    const n = r ? parseBoundedInt(raw, r[0], r[1]) : null;
    return n === null ? null : String(n);
}
const extractGestationWeeks = (c: Record<string, unknown> | null | undefined) => parseBoundedInt(c?.['孕程周数'], GESTATION_WEEKS_RANGE[0], GESTATION_WEEKS_RANGE[1]);
const extractLactationMonths = (c: Record<string, unknown> | null | undefined) => parseBoundedInt(c?.['哺乳期月数'], LACTATION_MONTHS_RANGE[0], LACTATION_MONTHS_RANGE[1]);
function lactationExpired(startTs: number | null, endTs: number | null, card: Record<string, unknown> | null | undefined): boolean | null {
    const months = extractLactationMonths(card) ?? LACTATION_MONTHS_HUMAN;
    return startTs === null || endTs === null ? null : endTs - startTs > months * 30 * 86400000;
}
function pregnancyKnowledgeByWeek(week: number | null, gestationWeeks: number | null | undefined): string {
    if (week === null) return PREGNANCY_KNOWN_UNKNOWN;
    const g = gestationWeeks ?? GESTATION_WEEKS_HUMAN;
    return week < 4 * g / GESTATION_WEEKS_HUMAN ? PREGNANCY_KNOWN_UNKNOWN
        : week < 6 * g / GESTATION_WEEKS_HUMAN ? PREGNANCY_KNOWN_SUSPECT : PREGNANCY_KNOWN_CONFIRMED;
}
function ensurePregnancyKnowledge(merged: Record<string, any>) {
    if (!isPregCard(merged)) { delete merged['怀孕知晓']; return; }
    if (typeof merged['怀孕知晓'] === 'string' && merged['怀孕知晓'].trim()) return;
    merged['怀孕知晓'] = pregnancyKnowledgeByWeek(extractPregnancyWeek(merged['生理周期']), extractGestationWeeks(merged));
}

function 确保周期长度(卡: Record<string, any>, 随机: () => number = Math.random): boolean {
    const 现有 = 卡['周期长度'];
    const 归一 = typeof 现有 === 'number' ? 现有 : typeof 现有 === 'string' && 现有.trim() !== '' ? Number(现有) : Number.NaN;
    if (Number.isFinite(归一) && 归一 > 0) {
        if (typeof 现有 !== 'number') { 卡['周期长度'] = 归一; return true; }
        return false;
    }
    if (!hasPhysioFields(卡)) return false;
    卡['周期长度'] = 26 + Math.floor((随机() + 随机()) * 3.5);
    return true;
}

const 终止妊娠信号正则 = /流产|终止妊娠|小产|滑胎|堕胎|打胎|确认未孕|并未怀孕|没怀孕|确诊未孕|孩子已出生|产下|诞下|生了|顺产|剖腹产|分娩|生产|生下|产后/;

/** 生理一致性总入口 */
function 一致化生理(参数: {
    卡: Record<string, any>; 旧卡: Record<string, any> | null | undefined;
    剧情时间: string; 本轮更新: Record<string, any>; 本次有新受孕事件?: boolean; 随机?: () => number; npc名?: string;
}): Record<string, any> {
    const { 卡, 旧卡, 剧情时间, 本轮更新 } = 参数;
    const npc名 = 参数.npc名 ?? '';
    const 随机 = 参数.随机 ?? Math.random;
    const physioEndTs = parseStoryTimeRange(剧情时间).endTs;
    const clearPreg = () => { delete 卡['受孕日期']; delete 卡['怀孕知晓']; };
    const toPeriodDay1 = () => { 卡['生理周期'] = `月经期 Day 1/${卡['周期长度'] || 28}`; delete 卡['哺乳期开始日期']; };
    确保周期长度(卡, 随机);

    const phyForPregDate = typeof 卡['生理周期'] === 'string' ? 卡['生理周期'] : '';
    if (phyForPregDate.includes('孕期') && !卡['受孕日期'] && physioEndTs !== null) {
        const 旧孕期 = String(旧卡?.['生理周期'] ?? '');
        const oldPhyStr = extractPregnancyWeek(旧孕期) !== null ? 旧孕期 : phyForPregDate;
        const totalDays = (extractPregnancyWeek(oldPhyStr) ?? 0) * 7 + (+(oldPhyStr.match(/孕\s*\d+\s*周\s*\+\s*(\d+)\s*天/)?.[1] ?? 0));
        卡['受孕日期'] = fmtStoryTime(physioEndTs - totalDays * 86400000);
        console.info(`[彼方] ${npc名} 孕期旧卡补记受孕日期=${卡['受孕日期']}`);
    }
    correctPhysioByStoryTime(卡, 旧卡, 剧情时间);
    const 本轮掷骰怀孕 = 参数.本次有新受孕事件 ? applyConceptionCheck(卡, 旧卡, 剧情时间, 随机, npc名) === true : false;

    if (hasPhysioFields(旧卡) && !isPregCard(旧卡) && String(卡['生理周期'] ?? '').includes('孕期') && !本轮掷骰怀孕) {
        卡['生理周期'] = 旧卡?.['生理周期'] ?? '';
        clearPreg();
        correctPhysioByStoryTime(卡, 旧卡, 剧情时间);
        console.warn(`[彼方] ${npc名} AI 未经受孕判定把生理周期写成孕期, 已撤回(怀孕只能来自建卡人设或受孕事件掷骰)`);
    }

    const phyNow = typeof 卡['生理周期'] === 'string' ? 卡['生理周期'] : '';
    if (isPregCard(旧卡) && !phyNow.includes('孕期') && !phyNow.includes('哺乳期')) {
        const 信号文本 = [本轮更新?.['生理周期'], 本轮更新?.['周期影响'], 本轮更新?.['近期关键事件']].map(v => String(v ?? '')).join(' ');
        if (终止妊娠信号正则.test(信号文本)) {
            clearPreg();
        } else {
            卡['生理周期'] = String(旧卡?.['生理周期'] ?? '');
            correctPhysioByStoryTime(卡, 旧卡, 剧情时间);
            console.warn(`[彼方] ${npc名} 生理周期被AI写回普通周期, 已强制恢复为孕期`);
        }
    }

    const phyAfterRestore = typeof 卡['生理周期'] === 'string' ? 卡['生理周期'] : '';
    if (phyAfterRestore.includes('哺乳期')) {
        clearPreg();
        if (!卡['哺乳期开始日期'] && physioEndTs !== null) 卡['哺乳期开始日期'] = fmtStoryTime(physioEndTs);
        const lactStartRaw = String(卡['哺乳期开始日期'] ?? '').trim();
        if (lactStartRaw && physioEndTs !== null) {
            const expired = lactationExpired(parseStoryTime(lactStartRaw), physioEndTs, 卡);
            if (expired === true) {
                toPeriodDay1();
                if (typeof 卡['周期影响'] === 'string' && 卡['周期影响'].includes('哺乳')) 卡['周期影响'] = CYCLE_STAGE_INFLUENCE['月经期'];
                console.warn(`[彼方] ${npc名} 哺乳期已超过${extractLactationMonths(卡) ?? LACTATION_MONTHS_HUMAN}个月(自${lactStartRaw}), 已恢复普通周期(月经期 Day 1)`);
            }
            else if (expired === null)
                console.info(`[彼方] ${npc名} 哺乳期时长无从判断(未填「哺乳期月数」或时间不可解析), 不改写, 交回 AI 按种族设定处理(自${lactStartRaw})`);
        }
    }

    const curPhy = String(卡['生理周期'] ?? '');
    if (curPhy.includes('孕期')) {
        const gestationWeeks = extractGestationWeeks(卡) ?? GESTATION_WEEKS_HUMAN;
        const pregTs = 解析旧日期文本(卡['受孕日期']);
        const m = curPhy.match(/孕\s*(\d+)\s*周(?:\s*\+\s*(\d+)\s*天)?/);
        const totalPregDays = (pregTs !== null && physioEndTs !== null && physioEndTs > pregTs)
            ? 日差自时间戳(physioEndTs, pregTs) : (m ? (+m[1]) * 7 + (m[2] ? +m[2] : 0) : null);
        const gestationDays = gestationWeeks * 7;
        if (totalPregDays !== null && totalPregDays > gestationDays + 14) {
            clearPreg();
            if (totalPregDays - gestationDays > (extractLactationMonths(卡) ?? 6) * 30) {
                toPeriodDay1();
                if (typeof 卡['周期影响'] === 'string' && /孕|妊娠/.test(卡['周期影响'])) 卡['周期影响'] = CYCLE_STAGE_INFLUENCE['月经期'];
                console.warn(`[彼方] ${npc名} 孕期已超程(已孕${totalPregDays}天, 孕程${gestationWeeks}周)且越过哺乳期, 已自动恢复普通周期(月经期 Day 1)`);
            }
            else {
                卡['生理周期'] = '哺乳期';
                if (pregTs !== null) 卡['哺乳期开始日期'] = fmtStoryTime(pregTs + gestationDays * 86400000);
                else if (physioEndTs !== null) 卡['哺乳期开始日期'] = fmtStoryTime(physioEndTs);
                if (typeof 卡['周期影响'] === 'string' && /孕|妊娠/.test(卡['周期影响'])) 卡['周期影响'] = '产后哺乳期, 身体处于恢复阶段';
                console.warn(`[彼方] ${npc名} 孕期已超程(已孕${totalPregDays}天, 孕程${gestationWeeks}周), 已自动收尾转入哺乳期`);
            }
        }
    }

    const phyAfterOverdue = String(卡['生理周期'] ?? '');
    if (!phyAfterOverdue.includes('孕期') && !phyAfterOverdue.includes('哺乳期')) delete 卡['受孕日期'];
    if (本轮更新['怀孕知晓'] !== undefined) {
        const known = String(本轮更新['怀孕知晓'] ?? '').trim();
        if (PREGNANCY_KNOWN_VALUES.includes(known)) {
            const curWeek = extractPregnancyWeek(卡['生理周期']);
            const gestation = extractGestationWeeks(卡) ?? GESTATION_WEEKS_HUMAN;
            const 太早不知 = 本轮掷骰怀孕 && curWeek !== null && curWeek < 4 * gestation / GESTATION_WEEKS_HUMAN && known !== PREGNANCY_KNOWN_UNKNOWN;
            if (太早不知) {
                console.warn(`[彼方] ${npc名} 本轮刚受孕(孕${curWeek}周), 尚未到可察觉窗口, 忽略模型提前写入「${known}」, 保持未知`);
            } else {
                const oldKnown = String(卡['怀孕知晓'] ?? '').trim();
                const order: Record<string, number> = { [PREGNANCY_KNOWN_UNKNOWN]: 0, [PREGNANCY_KNOWN_SUSPECT]: 1, [PREGNANCY_KNOWN_CONFIRMED]: 2 };
                if ((order[known] ?? -1) >= (order[oldKnown] ?? -1)) 卡['怀孕知晓'] = known;
                else console.warn(`[彼方] ${npc名} 怀孕知晓倒退被拦截(${oldKnown}→${known}), 保持旧值`);
            }
        }
    }
    ensurePregnancyKnowledge(卡);
    if (!String(卡['生理周期'] ?? '').includes('哺乳期')) delete 卡['哺乳期开始日期'];

    if (卡['周期长度'] && typeof 卡['生理周期'] === 'string' && 卡['生理周期']) {
        const lockedLen = 卡['周期长度'];
        卡['生理周期'] = String(卡['生理周期']).replace(/Day\s*\d+\/\d+/gi, m => m.replace(/\/\d+$/, `/${lockedLen}`));
        let finalPhy = 卡['生理周期'];
        const dayOnly = finalPhy.match(/Day\s*(\d+)/i);
        if (dayOnly) {
            const rawDay = +dayOnly[1];
            const dayNum = Math.max(1, Math.min(lockedLen, rawDay));
            if (dayNum !== rawDay) {
                finalPhy = finalPhy.replace(/Day\s*\d+(\/\d+)?/i, (_: string, denom?: string) => `Day ${dayNum}${denom ? `/${lockedLen}` : ''}`);
                卡['生理周期'] = finalPhy;
            }
            const stage = cycleStageName(dayNum, lockedLen);
            const oldStage = finalPhy.match(CYCLE_STAGE_PREFIX_RE)?.[1] ?? '';
            卡['生理周期'] = oldStage ? finalPhy.replace(CYCLE_STAGE_PREFIX_RE, `${stage} `) : `${stage} ${finalPhy}`;
            const 当前影响 = typeof 卡['周期影响'] === 'string' ? 卡['周期影响'].trim() : '';
            if (oldStage && oldStage !== stage && 当前影响 && (当前影响.includes(oldStage) || !String(本轮更新?.['周期影响'] ?? '').trim())) {
                卡['周期影响'] = CYCLE_STAGE_INFLUENCE[stage];
                console.warn(`[彼方] ${npc名} 生理周期阶段被修正(${oldStage}→${stage}), "周期影响"已同步替换`);
            } else if (!是幼年期周期(卡) && (是生理元描述(当前影响) || (!当前影响 && !hasPhysioFields(旧卡)))) {
                卡['周期影响'] = CYCLE_STAGE_INFLUENCE[stage];
            }
        }
    }
    if (是生理元描述(卡['周期影响'])) {
        if (String(卡['生理周期'] ?? '').includes('哺乳期')) 卡['周期影响'] = '产后哺乳期, 身体处于恢复阶段';
        else delete 卡['周期影响'];
    }
    delete 卡['累计受孕率']; delete 卡['受孕率记录']; delete 卡['生理结算']; delete 卡['是否怀孕'];

    if (hasPhysioFields(卡)) {
        if (physioEndTs) {
            const curPhysioTs = physioEndTs;
            const oldPhysioTs = 解析旧日期文本(卡['生理周期日期']);
            if (oldPhysioTs === null || curPhysioTs >= oldPhysioTs) 卡['生理周期日期'] = fmtStoryTime(curPhysioTs);
        }
    }
    else delete 卡['生理周期日期'];
    return 卡;
}

const CYCLE_STAGE_VALUES = ['月经期', '卵泡期', '排卵期', '黄体期', '经前期', '孕期', '哺乳期'] as const;
const CYCLE_STAGE_PREFIX_RE = new RegExp(`^(${CYCLE_STAGE_VALUES.join('|')})\\s*`);

export {
    PHYSIO_FIELDS, PHYSIO_CYCLE_MIN, PHYSIO_CYCLE_MAX, GESTATION_WEEKS_RANGE, LACTATION_MONTHS_RANGE,
    CYCLE_STAGE_VALUES, CYCLE_STAGE_PREFIX_RE, 确保周期长度, 一致化生理, extractCycleDay,
    calcConceptionRate, sameDayCountFactor, CONCEPTION_RECORD_FIELD, readConceptionRecord,
    parseConceptionCount, applyConceptionCheck, 防护枚举, 防护认得, 防护缺失标记,
    parsePregnancyEventTime, extractPregnancyWeek, cycleStageName, CYCLE_STAGE_INFLUENCE,
    CYCLE_STAGE_INFLUENCE_RE, 是幼年期周期, 是生理元描述, 渲染注入周期影响, correctPhysioByStoryTime,
    PREGNANCY_KNOWN_UNKNOWN, PREGNANCY_KNOWN_SUSPECT, PREGNANCY_KNOWN_CONFIRMED, PREGNANCY_KNOWN_VALUES,
    RACE_SCALE_FIELDS, normalizeRaceScale, extractGestationWeeks, extractLactationMonths,
    lactationExpired, pregnancyKnowledgeByWeek, ensurePregnancyKnowledge,
};
