// 彼方 · 剧情时间：完整时间戳解析 / 格式化 / 相对时刻补全 / 跨度分档
import { 读日期, 写日期, 切区间, 区间末 } from './剧情日期';

const 补二 = (n: number | string) => String(n).padStart(2, '0');

interface 剧情时间区间 { text: string; startTs: number | null; endTs: number | null }
interface 剧情跨度结果 { 小时: number; 档: '短' | '中' | '长'; 文本: string }

/** 将相对时间（今天/昨天 HH:mm 或 H点M分）补全为剧情日期 */
function withStoryDate(text: string | null | undefined, storyTimeText: string): string | null | undefined {
    if (!text || !storyTimeText) return text;
    const 日 = 读日期(区间末(storyTimeText));
    if (!日) return text;
    const today = 写日期(日);
    const 昨 = new Date(0);
    昨.setUTCFullYear(+日.年, +日.月 - 1, +日.日 - 1);
    const yesterday = `${String(昨.getUTCFullYear()).padStart(4, '0')}-${补二(昨.getUTCMonth() + 1)}-${补二(昨.getUTCDate())}`;
    return String(text).replace(
        /(今天|昨天)\s*(\d{1,2})\s*(?:[:：]\s*(\d{1,2})|点\s*(\d{1,2})?\s*分?)/g,
        (_, 词, h, m1, m2) => `${词 === '今天' ? today : yesterday} ${h}:${m1 ? 补二(m1) : m2 ? 补二(m2) : '00'}`,
    );
}

/** 解析剧情时间为 UTC 时间戳（支持 3~6 位年份、中文年月日与可选秒数） */
function parseStoryTime(text: unknown): number | null {
    const t = String(text ?? '').trim().replace(/年|月/g, '-').replace(/日/g, ' ').replace(/[./]/g, '-').replace(/\s+/g, ' ').trim();
    const match = t.match(/^(\d{3,6})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
    if (!match) return null;
    const [, year, month, day, hour, minute, second] = match;
    const d = new Date(0);
    d.setUTCFullYear(+year, +month - 1, +day);
    d.setUTCHours(+(hour ?? 0), +(minute ?? 0), +(second ?? 0), 0);
    if (
        d.getUTCFullYear() !== +year
        || d.getUTCMonth() !== +month - 1
        || d.getUTCDate() !== +day
        || d.getUTCHours() !== +(hour ?? 0)
        || d.getUTCMinutes() !== +(minute ?? 0)
        || d.getUTCSeconds() !== +(second ?? 0)
    ) return null;
    const ts = d.getTime();
    return Number.isNaN(ts) ? null : ts;
}

function fmtStoryTime(ts: number) {
    const d = new Date(ts);
    return `${String(d.getUTCFullYear()).padStart(4, '0')}-${补二(d.getUTCMonth() + 1)}-${补二(d.getUTCDate())} ${补二(d.getUTCHours())}:${补二(d.getUTCMinutes())}`;
}

function parseStoryTimeRange(raw: unknown): 剧情时间区间 {
    if (typeof raw === 'string') {
        const text = raw.trim();
        const parts = 切区间(text);
        if (parts.length >= 2) {
            return {
                text,
                startTs: parseStoryTime(parts[0].trim().replace(/[./]/g, '-')),
                endTs: parseStoryTime(parts[parts.length - 1].trim().replace(/[./]/g, '-')),
            };
        }
        const ts = text ? parseStoryTime(text) : null;
        return { text, startTs: ts, endTs: ts };
    }
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const 区间 = raw as Record<string, unknown>;
        const start = String(区间['开始'] ?? '').trim();
        const end = String(区间['结束'] ?? '').trim();
        const text = start && end && start !== end ? `${start} 至 ${end}` : end || start;
        const startTs = parseStoryTime(start);
        return { text, startTs, endTs: end ? parseStoryTime(end) : startTs };
    }
    return { text: '', startTs: null, endTs: null };
}

const 跨度文本 = (小时: number) =>
    小时 < 1 ? `${Math.round(小时 * 60)} 分钟` : 小时 < 48 ? `${Math.round(小时)} 小时` : `${(小时 / 24).toFixed(1)} 天`;
const 跨度措辞 = (小时: number, 档说明: string) => `约 ${跨度文本(小时)}（按正文时刻估算）${档说明}`;

function 剧情跨度(上次剧情时间: unknown, 本次时刻: unknown): 剧情跨度结果 | null {
    const 上次 = parseStoryTimeRange(上次剧情时间).endTs;
    const 本次 = parseStoryTime(本次时刻);
    if (上次 === null || 本次 === null) return null;
    const 小时 = (本次 - 上次) / 3600000;
    if (小时 < 0)
        return { 小时, 档: '短', 文本: `${跨度措辞(Math.abs(小时), '')} 的**向前修正**(正文时间比上次推断的更早, 不是时间倒流): 按"同一段生活内"处理` };
    if (小时 <= 6) return { 小时, 档: '短', 文本: 跨度措辞(小时, '(≤6 小时, 同一段生活内)') };
    if (小时 <= 48) return { 小时, 档: '中', 文本: 跨度措辞(小时, '(超过 6 小时、两天以内)') };
    return { 小时, 档: '长', 文本: 跨度措辞(小时, '(超过两天)') };
}

export { fmtStoryTime, parseStoryTime, parseStoryTimeRange, withStoryDate, 剧情跨度 };
export type { 剧情跨度结果 };
