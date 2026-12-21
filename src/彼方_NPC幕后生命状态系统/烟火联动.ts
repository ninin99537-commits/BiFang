// 彼方 · 烟火保密事件联动（零依赖烟火源码，只读烟火快照 + 代码关联预筛 + 防剧透隔离）
import type { Host } from './host';
import { 是休眠, 是自动休眠, 是已故 } from './卡字段';
import { 名字出现 } from './聊天取料';
import { 取最新有效, type 快照索引, type 快照载荷, type 快照存储 } from '../共用/楼层快照';

const YANHUO_STORAGE_KEY = '烟火';
export const 保密联动上限 = 6;

export interface 烟火保密关联条 {
    标题: string; 阶段: string; 地点?: string; 组织?: string; 代表人物?: string;
    描述: string; 最近进展?: string; 关联人物: string[]; 直接命中?: string[]; 仅组织命中?: string[];
}
export interface 烟火保密切片 { 楼层: number; 条目: 烟火保密关联条[]; }
type 只读烟火宿主 = Pick<Host, 'vars' | 'chat'>;

const 净文本 = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const 拆词 = (raw: unknown): string[] => Array.isArray(raw)
    ? raw.flatMap(拆词)
    : String(raw ?? '').split(/[,，、;；/|｜\n]/).map(s => s.trim()).filter(Boolean);

/** 从烟火快照载荷提取与已追踪（未休眠/未已故）NPC关联的保密事件切片，不透传时间字段 */
export function 提取烟火保密切片(载荷: Record<string, any> | null | undefined, 活跃卡们: Record<string, Record<string, any>> | null | undefined): 烟火保密切片 | null {
    if (!载荷 || typeof 载荷 !== 'object' || !活跃卡们 || typeof 活跃卡们 !== 'object') return null;
    const rawEvents = 载荷.事件;
    if (!Array.isArray(rawEvents) || rawEvents.length === 0) return null;

    const 人物廓 = Object.entries(活跃卡们).flatMap(([原名, 卡]) => {
        const 名 = 净文本(原名);
        if (!名 || !卡 || typeof 卡 !== 'object' || 是休眠(卡) || 是已故(卡)) return [];
        return [{
            名,
            别名们: [...new Set([名, ...拆词(卡['曾用名'])])],
            语料: [净文本(卡['身份锚点']), 净文本(卡['人设参考'])].filter(Boolean).join('\n'),
        }];
    });
    if (人物廓.length === 0) return null;

    const 组织表 = 载荷.组织 && typeof 载荷.组织 === 'object' && !Array.isArray(载荷.组织) ? 载荷.组织 as Record<string, any> : null;
    const 候选: Array<{ 条: 烟火保密关联条; 权重: number; 序: number }> = [];
    for (let 序 = 0; 序 < rawEvents.length; 序++) {
        const ev = rawEvents[序];
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) continue;
        const 公开性 = 净文本(ev['公开性'] ?? ev['隐秘']);
        if (公开性 !== '保密' && 公开性 !== '隐秘') continue;
        const 原阶段 = 净文本(ev['阶段']);
        const 阶段 = 原阶段 === '进行' ? '进行中' : 原阶段 === '尾声' ? '收尾' : (原阶段 || '进行中');
        const 标题 = 净文本(ev['标题']);
        if (阶段 === '已结束' || !标题) continue;

        const 参与组织们 = [...new Set(
            拆词(ev['参与组织'])
                .map(s => s.replace(/[：:].*$/, '').trim())
                .filter(Boolean),
        )];
        const 描述 = 净文本(ev['描述']), 地点 = 净文本(ev['地点']), 组织 = 净文本(ev['组织'] ?? ev['势力']) || 参与组织们.join('、');
        const 代表人物 = 净文本(ev['代表人物']), 背景 = 净文本(ev['背景'] ?? ev['前情']);
        const 演变 = Array.isArray(ev['演变']) ? ev['演变'] : [], 末项 = 演变[演变.length - 1];
        const 末步 = 末项 && typeof 末项 === 'object' ? 净文本(末项['变化']) : '';
        const 事件全文 = [标题, 代表人物, 描述, 背景, 末步].filter(Boolean).join(' ');

        const 原组织词们 = [...new Set([...拆词(ev['组织'] ?? ev['势力']), ...参与组织们])];
        const 组织别名们 = 组织表 && 原组织词们.length > 0
            ? [...new Set([组织, ...原组织词们])].flatMap(名 => 组织表[名]?.别名 != null ? 拆词(组织表[名].别名) : [])
            : [];
        const 组织词们 = [...new Set([...原组织词们, ...组织别名们])].filter(w => w.length >= 2);

        const 直接命中: string[] = [], 组织命中: string[] = [];
        for (const 人 of 人物廓) {
            if (人.别名们.some(别名 => 名字出现(事件全文, 别名))) 直接命中.push(人.名);
            else if (组织词们.length > 0 && 人.语料 && 组织词们.some(词 => 人.语料.includes(词))) 组织命中.push(人.名);
        }
        const 关联人物 = [...直接命中, ...组织命中];
        if (关联人物.length === 0) continue;

        候选.push({
            条: {
                标题, 阶段, 描述: 描述 || 背景, 关联人物,
                ...(直接命中.length > 0 ? { 直接命中 } : {}),
                ...(地点 ? { 地点 } : {}), ...(组织 ? { 组织 } : {}), ...(代表人物 ? { 代表人物 } : {}),
                ...(末步 ? { 最近进展: 末步 } : {}), ...(组织命中.length > 0 ? { 仅组织命中: 组织命中 } : {}),
            },
            权重: (直接命中.length > 0 ? 100 : 0) + (组织命中.length > 0 ? 30 : 0) + (末步 ? 10 : 0),
            序,
        });
    }
    if (候选.length === 0) return null;
    候选.sort((a, b) => b.权重 - a.权重 || b.序 - a.序);
    return {
        楼层: typeof 载荷.楼层 === 'number' && Number.isFinite(载荷.楼层) ? 载荷.楼层 : -1,
        条目: 候选.slice(0, 保密联动上限).map(x => x.条),
    };
}

/** 格式化为紧凑只读文本；无命中条目时返回空串 */
export function 格式化烟火保密切片(切片: 烟火保密切片 | null | undefined): string {
    if (!切片 || 切片.条目.length === 0) return '';
    return 切片.条目.map(项 => {
        const 标签 = [项.阶段, 项.组织 && `组织：${项.组织}`, 项.代表人物 && `代表人物：${项.代表人物}`, 项.地点 && `地点：${项.地点}`].filter(Boolean).join('｜');
        const 尾 = 项.最近进展 ? `｜最近进展：${项.最近进展}` : '';
        const 组织注 = 项.仅组织命中?.length ? `｜仅同组织候选(勿默认知情)：${项.仅组织命中.join('、')}` : '';
        return `- [可能当事人物：${项.关联人物.join('、')}] ${项.标题}（${标签}）：${项.描述}${尾}${组织注}`;
    }).join('\n');
}

function 烟火已接受快照(snapshot: any, 提交表: Record<string, string>, 分支键: string): any | null {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const expected = 提交表?.[分支键];
    if (!snapshot.提交号) return expected ? null : snapshot;
    if (snapshot.提交号 === expected) return snapshot;
    const prev = snapshot.前一快照;
    if (!prev || typeof prev !== 'object') return null;
    return !prev.提交号 && !expected ? prev : (prev.提交号 === expected ? prev : null);
}

/** 从烟火快照载荷中提取被进行中事件「直接点名」（按姓名或曾用名）的自动休眠 NPC；严格跳过手动休眠与已故，不做仅组织猜测 */
export function 提取烟火点名自动休眠NPC(
    载荷: Record<string, any> | null | undefined,
    全部卡们: Record<string, Record<string, any>> | null | undefined,
): string[] {
    if (!载荷 || typeof 载荷 !== 'object' || !全部卡们 || typeof 全部卡们 !== 'object') return [];
    const rawEvents = 载荷.事件;
    if (!Array.isArray(rawEvents) || rawEvents.length === 0) return [];

    const 休眠廓 = Object.entries(全部卡们).flatMap(([原名, 卡]) => {
        const 名 = 净文本(原名);
        if (!名 || !卡 || typeof 卡 !== 'object' || 是已故(卡) || !是自动休眠(卡)) return [];
        return [{ 名, 别名们: [...new Set([名, ...拆词(卡['曾用名'])])] }];
    });
    if (休眠廓.length === 0) return [];

    const 命中 = new Set<string>();
    for (const ev of rawEvents) {
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) continue;
        const 原阶段 = 净文本(ev['阶段']);
        const 阶段 = 原阶段 === '进行' ? '进行中' : 原阶段 === '尾声' ? '收尾' : (原阶段 || '进行中');
        const 标题 = 净文本(ev['标题']);
        if (阶段 === '已结束' || !标题) continue;

        const 公开性 = 净文本(ev['公开性'] ?? ev['隐秘']);
        const 是保密 = 公开性 === '保密' || 公开性 === '隐秘';
        const 代表人物 = 净文本(ev['代表人物']);
        const 描述 = 净文本(ev['描述']);
        const 背景 = 是保密 ? 净文本(ev['背景'] ?? ev['前情']) : '';
        const 演变 = Array.isArray(ev['演变']) ? ev['演变'] : [], 末项 = 演变[演变.length - 1];
        const 末步 = 末项 && typeof 末项 === 'object' ? 净文本(末项['变化']) : '';
        const 检文 = [标题, 代表人物, 描述, 背景, 末步].filter(Boolean).join(' ');
        if (!检文) continue;

        for (const 人 of 休眠廓) {
            if (!命中.has(人.名) && 人.别名们.some(别名 => 名字出现(检文, 别名))) {
                命中.add(人.名);
            }
        }
    }
    return [...命中];
}

function 读取最新烟火载荷(host: 只读烟火宿主, 截至楼层?: number): Record<string, any> | null {
    const safe = <T>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };
    return safe(() => {
        let 清空截止: number | null = null, 世代 = 0, 提交表: Record<string, string> = {};
        const 已接受结果 = new Map<number, any>();
        const 只读存储: 快照存储 = {
            读索引: () => safe(() => {
                const raw = host.vars.get({ type: 'chat' })?.[YANHUO_STORAGE_KEY];
                if (!raw || typeof raw !== 'object' || !Array.isArray(raw.快照楼层)) return null;
                const 清空层 = Number.isFinite(raw.清空层) ? raw.清空层 : 0;
                清空截止 = raw.清空截止 === null ? null : Number.isFinite(raw.清空截止) ? raw.清空截止 : (清空层 > 0 ? 清空层 : null);
                世代 = Number.isFinite(raw.世代) ? raw.世代 : 0;
                提交表 = raw.提交 && typeof raw.提交 === 'object' && !Array.isArray(raw.提交) ? raw.提交 : {};
                return raw as 快照索引;
            }, null),
            写索引: () => false,
            楼层还在: 楼层 => safe(() => (host.chat.messages(楼层)?.length ?? 0) > 0, false),
            读楼层: 楼层 => safe(() => {
                const raw = host.vars.get({ type: 'message', message_id: 楼层 })?.[YANHUO_STORAGE_KEY];
                return raw && typeof raw === 'object' ? raw as 快照载荷 : null;
            }, null),
            写楼层: () => {}, 删楼层: () => {}, 末层: () => host.chat.lastMessageId(),
        };
        const 读 = 取最新有效(只读存储, {
            跳过: 楼层 => typeof 截至楼层 === 'number' && Number.isFinite(截至楼层) && 楼层 > 截至楼层,
            有效: (载荷, 楼层) => {
                if ((载荷.世代 ?? 0) !== 世代) return false;
                if (世代 === 0 && 清空截止 != null && 楼层 <= 清空截止) return false;
                const 真实swipe = host.chat.swipeId?.(楼层);
                const swipe = typeof 真实swipe === 'number' && Number.isFinite(真实swipe) ? 真实swipe : Number((host.chat.messages(楼层)?.[0] as any)?.swipe_id ?? 0);
                const 接受 = 烟火已接受快照(载荷, 提交表, `${楼层}:${Number.isFinite(swipe) ? swipe : 0}`);
                if (!接受) return false;
                已接受结果.set(楼层, 接受);
                return true;
            },
        });
        return 读.未就绪 || !读.载荷 ? null : (已接受结果.get(读.楼层) ?? 读.载荷);
    }, null);
}

/** 纯只读读取当前聊天中烟火截至 `截至楼层` 的最新有效快照并提取保密事件切片 */
export function 读取烟火保密切片(host: 只读烟火宿主, 活跃卡们: Record<string, Record<string, any>>, 截至楼层?: number): 烟火保密切片 | null {
    const 载荷 = 读取最新烟火载荷(host, 截至楼层);
    return 载荷 ? 提取烟火保密切片(载荷, 活跃卡们) : null;
}

/** 纯只读读取当前聊天中烟火截至 `截至楼层` 的最新有效快照，找出被进行中事件直接点名的自动休眠 NPC */
export function 读取烟火点名自动休眠NPC(host: 只读烟火宿主, 全部卡们: Record<string, Record<string, any>>, 截至楼层?: number): string[] {
    const 载荷 = 读取最新烟火载荷(host, 截至楼层);
    return 载荷 ? 提取烟火点名自动休眠NPC(载荷, 全部卡们) : [];
}
