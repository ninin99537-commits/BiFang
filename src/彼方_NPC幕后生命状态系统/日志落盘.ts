// 彼方 · 日志落盘：聊天变量持久化（顶层留最近 1 份 + 附最近 8 轮精简摘要）
import type { Host } from './host';
import type { 规模数据 } from './规模';

const 日志键 = '彼方_日志', 历史上限 = 8;
export interface 日志历史条 { 时间: number; 楼层?: number; 变更数?: number; 错误摘要?: string; }
export interface 落盘日志 {
    时间: number; 请求: string; 响应: string; 错误?: string; 楼层?: number; 变更数?: number;
    决策摘要?: string[]; 历史?: 日志历史条[];
    模型?: string; replyIds?: number[]; replyPreview?: string;
    updatedNpcs?: string[]; removedNpcs?: string[]; 规模?: 规模数据 | null; 备注?: string[];
}
type 日志宿主 = Pick<Host, 'vars'> & { chat?: Pick<Host['chat'], 'lastMessageId'> };

const 有效楼层 = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const 清洗决策摘要 = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const list = v.map(x => String(x ?? '').trim()).filter(Boolean).slice(0, 6);
    return list.length > 0 ? list : undefined;
};
const 清洗编号 = (v: unknown): number[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const list = v.filter(x => typeof x === 'number' && Number.isFinite(x)) as number[];
    return list.length > 0 ? list : undefined;
};
const 清洗文本 = (v: unknown): string | undefined => {
    const 文 = String(v ?? '').trim();
    return 文 || undefined;
};
const 清洗名称表 = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const list = v.map(x => String(x ?? '').trim()).filter(Boolean).slice(0, 100);
    return list.length > 0 ? list : undefined;
};
const 清洗备注 = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const list = v.map(x => String(x ?? '')).filter(x => x.trim().length > 0).slice(-20);
    return list.length > 0 ? list : undefined;
};
const 数字 = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const 清洗规模 = (v: unknown): 规模数据 | null => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const 份 = v as Record<string, unknown>;
    return {
        追踪: 数字(份.追踪), 卡片字数: 数字(份.卡片字数), 世界书条数: 数字(份.世界书条数),
        世界书字数: 数字(份.世界书字数), 估算token: 数字(份.估算token),
    };
};

function 读取日志(host: 日志宿主): 落盘日志 | null {
    try {
        const 份 = host.vars.get({ type: 'chat' })?.[日志键];
        if (!份 || typeof 份 !== 'object' || Array.isArray(份)) return null;
        const 楼层 = 有效楼层(份.楼层);
        const 摘要 = 清洗决策摘要(份.决策摘要);
        const 模型 = 清洗文本(份.模型), replyPreview = 清洗文本(份.replyPreview);
        const replyIds = 清洗编号(份.replyIds), updatedNpcs = 清洗名称表(份.updatedNpcs), removedNpcs = 清洗名称表(份.removedNpcs);
        const 规模 = 清洗规模(份.规模), 备注 = 清洗备注(份.备注);
        const 历史 = Array.isArray(份.历史) ? 份.历史.slice(-历史上限) : undefined;
        return {
            时间: Number(份.时间) || 0,
            请求: String(份.请求 ?? ''),
            响应: String(份.响应 ?? ''),
            ...(份.错误 ? { 错误: String(份.错误) } : {}),
            ...(楼层 !== undefined ? { 楼层 } : {}),
            ...(摘要?.length ? { 决策摘要: 摘要 } : {}),
            ...(历史?.length ? { 历史 } : {}),
            ...(模型 ? { 模型 } : {}),
            ...(replyIds?.length ? { replyIds } : {}),
            ...(replyPreview ? { replyPreview } : {}),
            ...(updatedNpcs?.length ? { updatedNpcs } : {}),
            ...(removedNpcs?.length ? { removedNpcs } : {}),
            ...(规模 ? { 规模 } : {}),
            ...(备注?.length ? { 备注 } : {}),
        };
    } catch (error) {
        console.warn('[彼方] 读取落盘日志失败(不影响本轮更新):', error);
        return null;
    }
}

/** 比较两份日志的"核心内容"（不含滚动历史、变更数）—— 防止同一份结果重复追加历史 */
function 核心内容(份: 落盘日志): string {
    return JSON.stringify({
        时间: 份.时间, 请求: 份.请求, 响应: 份.响应, 错误: 份.错误 ?? '', 楼层: 份.楼层,
        决策摘要: 份.决策摘要 ?? [], 模型: 份.模型 ?? '', replyIds: 份.replyIds ?? [],
        replyPreview: 份.replyPreview ?? '', updatedNpcs: 份.updatedNpcs ?? [], removedNpcs: 份.removedNpcs ?? [],
        规模: 份.规模 ?? null, 备注: 份.备注 ?? [],
    });
}

function 写入日志(host: 日志宿主, 份: 落盘日志): boolean {
    try {
        const 现有 = 读取日志(host), 下一楼层 = 有效楼层(份.楼层), 下一摘要 = 清洗决策摘要(份.决策摘要);
        const 归一: 落盘日志 = {
            ...份, 楼层: 下一楼层, 决策摘要: 下一摘要,
        };
        if (现有 && 核心内容(现有) === 核心内容(归一)) return true;
        const 新条: 日志历史条 = {
            时间: 份.时间,
            ...(下一楼层 !== undefined ? { 楼层: 下一楼层 } : {}),
            ...(份.变更数 !== undefined ? { 变更数: 份.变更数 } : {}),
            // ⚠ 零截断纪律：错误摘要**整句落**（砍半句 = 排障时看到的不是真错因）。
            //   条数有界（`历史上限` = 8 条），不需要再靠砍字控制体积。
            ...(份.错误 ? { 错误摘要: 份.错误 } : {}),
        };
        const 历史 = [...(现有?.历史 ?? []), 新条].slice(-历史上限);
        // ⚠ 零截断纪律：请求/响应**整份落盘**。原来这里各砍 30000 字，还写「完整内容见本轮日志页」——
        //   而日志页读的就是这份落盘数据，等于把"完整"指回被砍过的自己（一句谎话）。
        //   排障要看的正是完整请求/响应，砍半句会让"哪句提示词导致的"根本查不出来。
        const 落盘: 落盘日志 = {
            时间: 归一.时间, 请求: 归一.请求, 响应: 归一.响应,
            ...(归一.错误 ? { 错误: 归一.错误 } : {}),
            ...(下一楼层 !== undefined ? { 楼层: 下一楼层 } : {}),
            ...(归一.模型 ? { 模型: 归一.模型 } : {}),
            ...(归一.replyIds?.length ? { replyIds: 归一.replyIds } : {}),
            ...(归一.replyPreview ? { replyPreview: 归一.replyPreview } : {}),
            ...(归一.updatedNpcs?.length ? { updatedNpcs: 归一.updatedNpcs } : {}),
            ...(归一.removedNpcs?.length ? { removedNpcs: 归一.removedNpcs } : {}),
            ...(归一.规模 ? { 规模: 归一.规模 } : {}),
            ...(归一.备注?.length ? { 备注: 归一.备注 } : {}),
            ...(下一摘要?.length ? { 决策摘要: 下一摘要 } : {}),
            ...(历史.length ? { 历史 } : {}),
        };
        host.vars.update(variables => {
            variables[日志键] = 落盘;
            return variables;
        }, { type: 'chat' });
        return true;
    } catch (error) {
        console.error('[彼方] 日志写入聊天变量失败:', error);
        return false;
    }
}

function 清空日志(host: 日志宿主): void {
    try { host.vars.del(日志键, { type: 'chat' }); }
    catch (error) { console.warn('[彼方] 清空落盘日志失败:', error); }
}

function 楼层变动后校准日志(host: 日志宿主, 最新有效楼层: number): boolean {
    const 份 = 读取日志(host);
    const 楼层 = 有效楼层(份?.楼层);
    if (!份 || 楼层 === undefined) return false;
    let 最后楼层 = -1;
    if (host.chat) {
        try { 最后楼层 = host.chat.lastMessageId(); } catch { return false; }
        if (typeof 最后楼层 !== 'number' || !Number.isFinite(最后楼层) || 最后楼层 < 0) return false;
    }
    const 楼层已删 = host.chat !== undefined && 楼层 > 最后楼层;
    const 快照已退 = !份.错误 && (最新有效楼层 < 0 || 楼层 > 最新有效楼层);
    if (!楼层已删 && !快照已退) return false;
    清空日志(host);
    return true;
}

export { 日志键, 读取日志, 写入日志, 清空日志, 楼层变动后校准日志 };
export type { 日志宿主 };
