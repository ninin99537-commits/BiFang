// 彼方 · 聊天取料：从楼层提取本轮分析素材与剧情时间提示
import { createTextFilter } from '../共用/楼层标签过滤';
import type { Host } from './host';
import { 是休眠, 是已故 } from './卡字段';

const pad2 = (n: string | number) => String(n).padStart(2, '0');
const 取末匹配 = (text: string, re: RegExp) => {
    const m = [...text.matchAll(re)];
    return m.length > 0 ? m[m.length - 1] : null;
};

/** 名字是否出现在正文（≥2字子串；单字要求两侧非字母） */
export function 名字出现(text: string, name: string): boolean {
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return false;
    if (trimmed.length >= 2) return String(text ?? '').includes(trimmed);
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}])${escaped}([^\\p{L}]|$)`, 'u').test(String(text ?? ''));
}

/** 本轮追踪名单（排除休眠/已故，可选含当前角色卡） */
export function 追踪NPC(host: Host, settings: any, data: any): string[] {
    const names = new Set<string>();
    const 可追踪 = (n: string) => {
        const card = data?.NPC?.[n];
        return !!n && !是休眠(card) && !是已故(card);
    };
    for (const name of data?.名单 ?? []) {
        const t = String(name ?? '').trim();
        if (可追踪(t)) names.add(t);
    }
    if (settings?.更新?.追踪当前角色) {
        const charName = host.character.name();
        if (charName && 可追踪(charName)) names.add(charName);
    }
    return [...names];
}

/** 最近 N 条可见 AI 回复（动态扩窗跳过隐藏楼层） */
export function 最近回复(host: Host, count: number) {
    try {
        const lastId = host.chat.lastMessageId();
        if (lastId < 0) return [];
        for (let win = Math.max(count * 4, 10); ; win *= 2) {
            const start = Math.max(0, lastId - win);
            const visible = host.chat.messages(`${start}-${lastId}`, { role: 'assistant' }).filter(m => !m.is_hidden);
            if (visible.length >= count || start === 0) return visible.slice(-count);
        }
    } catch { return []; }
}

/** 最近剧情上下文（上界取 min(replyMessageId, lastId)，排除本轮回复楼层） */
export function 上下文(host: Host, replyMessageId: number, filter: (text: string) => string, window: number, replyIds: Set<number>, minId = 0): string {
    try {
        const 上界 = Math.min(replyMessageId, host.chat.lastMessageId());
        const start = Math.max(0, 上界 - window * 2);
        return host.chat.messages(`${start}-${上界}`)
            .filter(m => m.role !== 'system' && !m.is_hidden && m.message_id > minId && !replyIds.has(m.message_id))
            .slice(-window)
            .map(m => `${m.role === 'user' ? '玩家' : m.name || 'AI'}: ${filter(m.message)}`)
            .join('\n\n');
    } catch { return ''; }
}

/** 全部可见 AI 楼层（纯读不缓存） */
export function 全部AI楼层(host: Host) {
    try {
        const lastId = host.chat.lastMessageId();
        return lastId <= 0 ? [] : host.chat.messages(`0-${lastId}`, { role: 'assistant' }).filter(m => !m.is_hidden);
    } catch { return []; }
}

export function 正文过滤(标签: unknown): (text: string) => string {
    return createTextFilter((标签 ?? {}) as any);
}

export type 时间提示形状 = { 形: '完整'; 文本: string } | { 形: '仅时分'; 文本: string } | { 形: '无' };

/** 从正文/上下文提取剧情时间提示（不读世界书，按完整度区分 完整 / 仅时分 / 无） */
export function 时间提示(_worldbook: string, reply: string, context: string): 时间提示形状 {
    const 拼数字时间 = (datePart: string, hm1?: string, hm2?: string) => {
        const 日 = datePart.replace(/[/.]/g, '-');
        const 时分 = hm2 || hm1;
        if (!时分) return 日;
        const [h, m] = 时分.split(':');
        return `${日} ${pad2(h)}:${pad2(m)}`;
    };
    const 取时分 = (h1: string, m1: string, h2?: string, m2?: string) => `${pad2(h2 ?? h1)}:${pad2(m2 ?? m1)}`;
    const extractFrom = (text: string): 时间提示形状 => {
        if (!text) return { 形: '无' };
        for (const re of [
            /当前时间[^\d]*(\d{3,6}[-/.]\d{1,2}[-/.]\d{1,2})(?:[ T]?(\d{1,2}:\d{1,2})(?:\s*[-~～至到—－–]\s*(\d{1,2}:\d{1,2}))?)?/g,
            /现在(?:是|为)?[^\d]*(\d{3,6}[-/.]\d{1,2}[-/.]\d{1,2})(?:[ T]?(\d{1,2}:\d{1,2})(?:\s*[-~～至到—－–]\s*(\d{1,2}:\d{1,2}))?)?/g,
        ]) {
            const hit = 取末匹配(text, re);
            if (hit) return { 形: '完整', 文本: 拼数字时间(hit[1], hit[2], hit[3]) };
        }
        const cn = 取末匹配(text, /(\d{3,6})年(\d{1,2})月(\d{1,2})日[^\n]*?(\d{1,2}):(\d{1,2})(?:-(\d{1,2}):(\d{1,2}))?/g);
        if (cn) return { 形: '完整', 文本: `${cn[1]}-${pad2(cn[2])}-${pad2(cn[3])} ${取时分(cn[4], cn[5], cn[6], cn[7])}` };
        const num = 取末匹配(text, /(\d{3,6}[-/.]\d{1,2}[-/.]\d{1,2})(?:[ T]?(\d{1,2}:\d{1,2})(?:\s*[-~～至到—－–]\s*(\d{1,2}:\d{1,2}))?)?/g);
        if (num) return { 形: '完整', 文本: 拼数字时间(num[1], num[2], num[3]) };
        const timeHit = 取末匹配(text, /time:([^\n]*)/gi);
        const hm = timeHit?.[1]?.match(/(\d{1,2}):(\d{1,2})(?:-(\d{1,2}):(\d{1,2}))?/);
        if (hm) {
            const pad = pad2, h = hm[3] ?? hm[1], m = hm[4] ?? hm[2];
            return { 形: '仅时分', 文本: `${pad(h)}:${pad(m)}` };
        }
        const star = 取末匹配(text, /☆[^\n]{0,80}?(\d{1,2}):(\d{1,2})(?:-(\d{1,2}):(\d{1,2}))?/g);
        if (star) return { 形: '仅时分', 文本: 取时分(star[1], star[2], star[3], star[4]) };
        return { 形: '无' };
    };
    const fromReply = extractFrom(reply);
    return fromReply.形 !== '无' ? fromReply : extractFrom(context);
}

const 特词: Record<string, number> = { 正: 1, 冬: 11, 腊: 12, 廿: 20, 卅: 30 };
const 位表: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function 解析中文数(文本: string): number | null {
    const 净 = String(文本 ?? '').replace(/^初/, '').trim();
    if (!净) return null;
    if (/^\d+$/.test(净)) return Number.isFinite(Number(净)) ? Number(净) : null;
    if (净 in 特词) return 特词[净];
    if (净.startsWith('廿') || 净.startsWith('卅')) {
        const 尾 = 净.slice(1);
        return 尾 in 位表 ? (净[0] === '廿' ? 20 : 30) + 位表[尾] : null;
    }
    const idx = 净.indexOf('十');
    if (idx === -1) return 净.length === 1 && 净 in 位表 ? 位表[净] : null;
    const 左 = 净.slice(0, idx), 右 = 净.slice(idx + 1);
    const 十 = 左 === '' ? 1 : (左 in 位表 ? 位表[左] : -1);
    const 个 = 右 === '' ? 0 : (右 in 位表 ? 位表[右] : -1);
    return 十 < 0 || 个 < 0 ? null : 十 * 10 + 个;
}

/** 特殊纪年仅时分时，若最后一条 time: 行含中文/数字月日且上轮有年份，则沿用年份拼出跨度用时刻 */
export function 补全中文月日时间(reply: string, 参考剧情时间: string, 仅时分: string): string {
    if (!reply || !参考剧情时间 || !/^\d{2}:\d{2}$/.test(仅时分)) return '';
    const 旧日 = 取末匹配(String(参考剧情时间), /(\d{3,6})[-/.](\d{1,2})[-/.](\d{1,2})/g);
    if (!旧日) return '';
    const 旧年 = Number(旧日[1]), 旧月 = Number(旧日[2]);
    if (!Number.isFinite(旧年) || !Number.isFinite(旧月)) return '';
    const 扫描串 = 取末匹配(reply, /time:([^\n]*)/gi)?.[1] ?? '';
    const 月日 = 扫描串 ? 取末匹配(扫描串, /([正冬腊一二三四五六七八九十\d]{1,3})月(初?[一二三四五六七八九十廿卅\d]{1,3})(?:日|号)?/g) : null;
    if (!月日) return '';
    const 月 = 解析中文数(月日[1]), 日 = 解析中文数(月日[2]);
    if (月 === null || 日 === null || 月 < 1 || 月 > 12 || 日 < 1 || 日 > 31) return '';
    const 补年 = 旧月 >= 11 && 月 <= 2 ? 旧年 + 1 : 旧年;
    return `${String(补年).padStart(旧日[1].length, '0')}-${pad2(月)}-${pad2(日)} ${仅时分}`;
}
