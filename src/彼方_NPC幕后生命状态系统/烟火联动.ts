// 彼方 · 烟火保密事件联动（增强版方案 B：只读烟火快照 + 代码关联预筛 + 防剧透隔离）
// ---------------------------------------------------------------------------
// 为什么不靠打开烟火的「注入保密事件」：
//   烟火的「注入保密事件」会把秘密写进主世界书，直接暴露给主 AI；
//   而关闭它时，烟火推进的保密行动（比如反派自己的暗中谋划受挫/推进）彼方里的当事反派也看不到。
//
// 本模块零依赖 `src/烟火_世界运转/`（保证彼方独立发布仓库可单独构建），
// 复用 `共用/楼层快照.ts` 纯只读读取烟火最新有效楼层快照里的**进行中保密事件**，
// 并用代码先做关联预筛：
//   ✅ 只保留与已追踪（且未休眠）NPC 姓名/曾用名或所属组织命中的保密事件，显式标出「可能当事人物」；
//   ❌ 不关联任何已追踪 NPC 的保密事件直接丢弃，根本不发给模型；
//   ❌ 不透传烟火的时间字段（避免彼方拿滞后快照对齐时钟）。

import type { Host } from './host';
import { 是休眠, 是已故 } from './卡字段';
import { 取最新有效, type 快照索引, type 快照载荷, type 快照存储 } from '../共用/楼层快照';

/** 烟火在聊天变量与楼层变量里使用的存储键名（与 烟火/保存世界状态.ts 一致） */
const YANHUO_STORAGE_KEY = '烟火';

/** 最多喂给彼方的关联保密事件条数，防止长档塞爆提示词 */
export const 保密联动上限 = 6;

export interface 烟火保密关联条 {
    标题: string;
    阶段: string;
    地点?: string;
    组织?: string;
    代表人物?: string;
    描述: string;
    最近进展?: string;
    关联人物: string[];
}

export interface 烟火保密切片 {
    /** 快照所在楼层（仅作日志诊断，不进提示词） */
    楼层: number;
    条目: 烟火保密关联条[];
}

type 只读烟火宿主 = Pick<Host, 'vars' | 'chat'>;

function 净文本(value: unknown): string {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** 拆出曾用名 / 多组织名 */
function 拆词(raw: unknown): string[] {
    return String(raw ?? '')
        .split(/[,，、;；/|｜\n]/)
        .map(s => s.trim())
        .filter(Boolean);
}

/** 拆出组织别名（兼容字符串或字符串数组，去空） */
function 拆别名(raw: unknown): string[] {
    if (Array.isArray(raw))
        return raw.flatMap(item => 拆词(item));
    return 拆词(raw);
}

/** 从卡的未完成事项里抽出文本（兼容数组台账与旧文本） */
function 台账文本(raw: unknown): string {
    if (!raw)
        return '';
    if (Array.isArray(raw)) {
        return raw
            .filter(item => item && typeof item === 'object' && 净文本((item as any).状态) !== '已作废')
            .map(item => 净文本((item as any).内容))
            .filter(Boolean)
            .join(' ');
    }
    return 净文本(raw);
}

/** 文本里是否出现某人名（≥2 字按子串；单字避免误命中中文词内部，仅要求两侧非字母汉字或完整匹配） */
function 命中人名(文本: string, 名: string): boolean {
    const t = 名.trim();
    if (!t || !文本)
        return false;
    if (t.length >= 2)
        return 文本.includes(t);
    return new RegExp(`(^|[^\\p{L}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u').test(文本);
}

/**
 * 从一份烟火快照载荷中，按已追踪（未休眠）NPC 做代码级关联预筛，提取相关保密事件切片（纯函数，便于单测）。
 * - 只提取 `公开性 === '保密'`（兼容旧词 `'隐秘'`）且未结束的事件；
 * - 未命中任何已追踪 NPC 的保密事件直接丢弃；
 * - 绝不带出烟火的 `世界.时间` 或事件时间戳，防止彼方误拿滞后快照对齐剧情时钟。
 */
export function 提取烟火保密切片(
    载荷: Record<string, any> | null | undefined,
    活跃卡们: Record<string, Record<string, any>> | null | undefined,
): 烟火保密切片 | null {
    if (!载荷 || typeof 载荷 !== 'object' || !活跃卡们 || typeof 活跃卡们 !== 'object')
        return null;
    const rawEvents = 载荷.事件;
    if (!Array.isArray(rawEvents) || rawEvents.length === 0)
        return null;

    // 预处理所有未休眠、未已故的已追踪 NPC 检索轮廓
    const 人物廓: Array<{ 名: string; 别名们: string[]; 语料: string }> = [];
    for (const [原名, 卡] of Object.entries(活跃卡们)) {
        const 名 = 净文本(原名);
        if (!名 || !卡 || typeof 卡 !== 'object' || 是休眠(卡) || 是已故(卡))
            continue;
        const 别名们 = [...new Set([名, ...拆词(卡['曾用名'])])];
        const 语料 = [
            净文本(卡['身份锚点']),
            净文本(卡['人际关系']),
            净文本(卡['当前目标']),
            净文本(卡['藏起来的打算']),
            台账文本(卡['未完成事项']),
            净文本(卡['人设参考']),
        ].filter(Boolean).join('\n');
        人物廓.push({ 名, 别名们, 语料 });
    }
    if (人物廓.length === 0)
        return null;

    const 组织表 = 载荷.组织 && typeof 载荷.组织 === 'object' && !Array.isArray(载荷.组织)
        ? 载荷.组织 as Record<string, any>
        : null;
    const 候选: Array<{ 条: 烟火保密关联条; 权重: number; 序: number }> = [];
    for (let 序 = 0; 序 < rawEvents.length; 序++) {
        const ev = rawEvents[序];
        if (!ev || typeof ev !== 'object' || Array.isArray(ev))
            continue;
        const 公开性 = 净文本(ev['公开性'] ?? ev['隐秘']);
        if (公开性 !== '保密' && 公开性 !== '隐秘')
            continue;
        const 原阶段 = 净文本(ev['阶段']);
        const 阶段 = 原阶段 === '进行' ? '进行中' : 原阶段 === '尾声' ? '收尾' : (原阶段 || '进行中');
        if (阶段 === '已结束')
            continue;
        const 标题 = 净文本(ev['标题']);
        if (!标题)
            continue;
        const 描述 = 净文本(ev['描述']);
        const 地点 = 净文本(ev['地点']);
        const 组织 = 净文本(ev['组织'] ?? ev['势力']);
        const 代表人物 = 净文本(ev['代表人物']);
        const 背景 = 净文本(ev['背景'] ?? ev['前情']);
        const 演变 = Array.isArray(ev['演变']) ? ev['演变'] : [];
        const 末步 = 演变.length > 0 && 演变[演变.length - 1] && typeof 演变[演变.length - 1] === 'object'
            ? 净文本(演变[演变.length - 1]['变化'])
            : '';

        const 事件全文 = [标题, 代表人物, 描述, 背景, 末步].filter(Boolean).join(' ');
        const 原组织词们 = 拆词(组织);
        const 组织别名们: string[] = [];
        if (组织表 && 组织) {
            const 待查名 = new Set([组织, ...原组织词们]);
            for (const 名 of 待查名) {
                const 别名 = 组织表[名]?.别名;
                if (别名 != null)
                    组织别名们.push(...拆别名(别名));
            }
        }
        const 组织词们 = [...new Set([...原组织词们, ...组织别名们])].filter(w => w.length >= 2);

        const 直接命中: string[] = [];
        const 组织命中: string[] = [];
        for (const 人 of 人物廓) {
            if (人.别名们.some(别名 => 命中人名(事件全文, 别名))) {
                直接命中.push(人.名);
                continue;
            }
            if (组织词们.length > 0 && 人.语料 && 组织词们.some(词 => 人.语料.includes(词))) {
                组织命中.push(人.名);
            }
        }
        const 关联人物 = [...直接命中, ...组织命中];
        if (关联人物.length === 0)
            continue;

        const 权重 = (直接命中.length > 0 ? 100 : 0) + (组织命中.length > 0 ? 30 : 0) + (末步 ? 10 : 0);
        候选.push({
            条: {
                标题,
                阶段,
                ...(地点 ? { 地点 } : {}),
                ...(组织 ? { 组织 } : {}),
                ...(代表人物 ? { 代表人物 } : {}),
                描述: 描述 || 背景,
                ...(末步 ? { 最近进展: 末步 } : {}),
                关联人物,
            },
            权重,
            序,
        });
    }

    if (候选.length === 0)
        return null;
    // 直接点名的保密事件排前面，同权重按较新的事件（原数组靠后）排前
    候选.sort((a, b) => b.权重 - a.权重 || b.序 - a.序);
    const 楼层 = typeof 载荷.楼层 === 'number' && Number.isFinite(载荷.楼层) ? 载荷.楼层 : -1;
    return {
        楼层,
        条目: 候选.slice(0, 保密联动上限).map(x => x.条),
    };
}

/** 格式化为紧凑的只读文本；无命中条目时返回空串（让条件段整段消失） */
export function 格式化烟火保密切片(切片: 烟火保密切片 | null | undefined): string {
    if (!切片 || 切片.条目.length === 0)
        return '';
    return 切片.条目.map(项 => {
        const 标签 = [
            项.阶段,
            项.组织 ? `组织：${项.组织}` : '',
            项.代表人物 ? `代表人物：${项.代表人物}` : '',
            项.地点 ? `地点：${项.地点}` : '',
        ].filter(Boolean).join('｜');
        const 尾 = 项.最近进展 ? `｜最近进展：${项.最近进展}` : '';
        return `- [可能当事人物：${项.关联人物.join('、')}] ${项.标题}（${标签}）：${项.描述}${尾}`;
    }).join('\n');
}

/** 烟火的提交号协议（与 烟火/保存世界状态.ts 对齐，纯只读验证） */
function 烟火已接受快照(snapshot: any, 提交表: Record<string, string>, 分支键: string): any | null {
    if (!snapshot || typeof snapshot !== 'object')
        return null;
    const expected = 提交表?.[分支键];
    if (!snapshot.提交号)
        return expected ? null : snapshot;
    if (snapshot.提交号 === expected)
        return snapshot;
    const prev = snapshot.前一快照;
    if (!prev || typeof prev !== 'object')
        return null;
    if (!prev.提交号 && !expected)
        return prev;
    return prev.提交号 === expected ? prev : null;
}

/**
 * 纯只读读取当前聊天中烟火截至 `截至楼层` 的最新有效快照，并按已追踪 NPC 提取关联保密事件切片。
 * - 绝不写入、裁剪或删除烟火的任何变量；
 * - 未安装烟火、聊天未就绪、无快照或无关联保密事件时静默返回 null。
 */
export function 读取烟火保密切片(
    host: 只读烟火宿主,
    活跃卡们: Record<string, Record<string, any>>,
    截至楼层?: number,
): 烟火保密切片 | null {
    try {
        let 清空截止: number | null = null;
        let 世代 = 0;
        let 提交表: Record<string, string> = {};
        const 已接受结果 = new Map<number, any>();

        const 只读存储: 快照存储 = {
            读索引: () => {
                try {
                    const raw = host.vars.get({ type: 'chat' })?.[YANHUO_STORAGE_KEY];
                    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.快照楼层))
                        return null;
                    const 清空层 = Number.isFinite(raw.清空层) ? raw.清空层 : 0;
                    清空截止 = raw.清空截止 === null ? null : Number.isFinite(raw.清空截止) ? raw.清空截止 : (清空层 > 0 ? 清空层 : null);
                    世代 = Number.isFinite(raw.世代) ? raw.世代 : 0;
                    提交表 = raw.提交 && typeof raw.提交 === 'object' && !Array.isArray(raw.提交) ? raw.提交 : {};
                    return raw as 快照索引;
                }
                catch {
                    return null;
                }
            },
            写索引: () => false,
            楼层还在: 楼层 => {
                try {
                    return (host.chat.messages(楼层)?.length ?? 0) > 0;
                }
                catch {
                    return false;
                }
            },
            读楼层: 楼层 => {
                try {
                    const raw = host.vars.get({ type: 'message', message_id: 楼层 })?.[YANHUO_STORAGE_KEY];
                    return raw && typeof raw === 'object' ? raw as 快照载荷 : null;
                }
                catch {
                    return null;
                }
            },
            写楼层: () => {},
            删楼层: () => {},
            末层: () => host.chat.lastMessageId(),
        };

        const 读 = 取最新有效(只读存储, {
            跳过: 楼层 => (typeof 截至楼层 === 'number' && Number.isFinite(截至楼层) && 楼层 > 截至楼层)
                || (清空截止 != null && 楼层 <= 清空截止),
            有效: (载荷, 楼层) => {
                if ((载荷.世代 ?? 0) !== 世代)
                    return false;
                const 真实swipe = host.chat.swipeId?.(楼层);
                const swipe = typeof 真实swipe === 'number' && Number.isFinite(真实swipe)
                    ? 真实swipe
                    : Number((host.chat.messages(楼层)?.[0] as any)?.swipe_id ?? 0);
                const 分支键 = `${楼层}:${Number.isFinite(swipe) ? swipe : 0}`;
                const 接受 = 烟火已接受快照(载荷, 提交表, 分支键);
                if (!接受)
                    return false;
                已接受结果.set(楼层, 接受);
                return true;
            },
        });
        if (读.未就绪 || !读.载荷)
            return null;
        const 快照 = 已接受结果.get(读.楼层) ?? 读.载荷;
        return 提取烟火保密切片(快照, 活跃卡们);
    }
    catch {
        return null;
    }
}
