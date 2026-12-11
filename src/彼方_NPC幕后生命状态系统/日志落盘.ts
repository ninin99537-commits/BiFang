// 彼方 · 日志落盘：聊天变量持久化（顶层留最近 1 份 + 附最近 8 轮精简摘要）
import type { Host } from './host';

const 日志键 = '彼方_日志', 历史上限 = 8;
interface 日志历史条 { 时间: number; 楼层?: number; 变更数?: number; 错误摘要?: string; }
interface 落盘日志 { 时间: number; 请求: string; 响应: string; 错误?: string; 楼层?: number; 变更数?: number; 历史?: 日志历史条[]; }
type 日志宿主 = Pick<Host, 'vars'> & { chat?: Pick<Host['chat'], 'lastMessageId'> };

const 有效楼层 = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const 组装日志 = (时间: number, 请求: string, 响应: string, 错误?: string, 楼层?: number, 历史?: 日志历史条[]): 落盘日志 => ({
    时间, 请求, 响应, ...(错误 ? { 错误 } : {}), ...(楼层 !== undefined ? { 楼层 } : {}), ...(历史?.length ? { 历史 } : {}),
});

function 读取日志(host: 日志宿主): 落盘日志 | null {
    try {
        const 份 = host.vars.get({ type: 'chat' })?.[日志键];
        if (!份 || typeof 份 !== 'object' || Array.isArray(份)) return null;
        return 组装日志(Number(份.时间) || 0, String(份.请求 ?? ''), String(份.响应 ?? ''), 份.错误 ? String(份.错误) : undefined, 有效楼层(份.楼层), Array.isArray(份.历史) ? 份.历史.slice(-历史上限) : undefined);
    } catch (error) {
        console.warn('[彼方] 读取落盘日志失败(不影响本轮更新):', error);
        return null;
    }
}

function 写入日志(host: 日志宿主, 份: 落盘日志): boolean {
    try {
        const 现有 = 读取日志(host), 下一楼层 = 有效楼层(份.楼层);
        if (现有 && 现有.时间 === 份.时间 && 现有.请求 === 份.请求 && 现有.响应 === 份.响应 && (现有.错误 ?? '') === (份.错误 ?? '') && 现有.楼层 === 下一楼层)
            return true;
        const 新条: 日志历史条 = { 时间: 份.时间, ...(下一楼层 !== undefined ? { 楼层: 下一楼层 } : {}), ...(份.变更数 !== undefined ? { 变更数: 份.变更数 } : {}), ...(份.错误 ? { 错误摘要: 份.错误.slice(0, 120) } : {}) };
        const 历史 = [...(现有?.历史 ?? []), 新条].slice(-历史上限);
        host.vars.update(variables => {
            variables[日志键] = 组装日志(份.时间, 份.请求, 份.响应, 份.错误, 下一楼层, 历史);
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
    if (host.chat) { try { 最后楼层 = host.chat.lastMessageId(); } catch { 最后楼层 = -1; } }
    const 楼层已删 = host.chat !== undefined && 楼层 > 最后楼层;
    const 快照已退 = !份.错误 && (最新有效楼层 < 0 || 楼层 > 最新有效楼层);
    if (!楼层已删 && !快照已退) return false;
    清空日志(host);
    return true;
}

export { 日志键, 读取日志, 写入日志, 清空日志, 楼层变动后校准日志 };
export type { 落盘日志, 日志宿主 };
