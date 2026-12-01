// 彼方 · 日志落盘(批次 3-3): 把"最近一次更新"的请求/响应存进**聊天变量**, 重载后还读得到。
//
// 为什么存聊天变量而不是楼层变量: 它只是"最近一轮的现场", 不随楼层增长; 清空数据时跟着清掉。
// 为什么单独一个文件: 快照层(快照.ts)明确不碰 pinia, 而日志仓(日志仓.ts)是 pinia store ——
// 两边都要用同一个键名与同一份形状, 于是把它放在这个既没有 pinia 也没有平台全局的小模块里。
// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import type { Host } from './host';

/** 聊天变量里的键名(需求钉死; 只留 1 份, 每轮整体覆盖) */
const 日志键 = '彼方_日志';

/** 落盘的那一份。字段与需求一致: 时间 / 请求 / 响应 / 错误(可选) / 楼层(可选, 删楼回滚校准用)。 */
interface 落盘日志 {
    时间: number;
    请求: string;
    响应: string;
    错误?: string;
    楼层?: number;
}

/** 只读写变量表的宿主(快照层与日志仓都拿得到这一项)；提供 chat 时支持删楼/切分支后的幽灵日志校准 */
type 日志宿主 = Pick<Host, 'vars'> & { chat?: Pick<Host['chat'], 'lastMessageId'> };

/** 读回上一次落盘的日志; 没有/形状不对/读失败都返回 null(不抛) */
function 读取日志(host: 日志宿主): 落盘日志 | null {
    try {
        const 份 = host.vars.get({ type: 'chat' })?.[日志键];
        if (!份 || typeof 份 !== 'object' || Array.isArray(份))
            return null;
        const 楼层 = typeof 份.楼层 === 'number' && Number.isFinite(份.楼层) ? 份.楼层 : undefined;
        return {
            时间: Number(份.时间) || 0,
            请求: String(份.请求 ?? ''),
            响应: String(份.响应 ?? ''),
            ...(份.错误 ? { 错误: String(份.错误) } : {}),
            ...(楼层 !== undefined ? { 楼层 } : {}),
        };
    }
    catch (error) {
        console.warn('[彼方] 读取落盘日志失败(不影响本轮更新):', error);
        return null;
    }
}

/**
 * 写一份日志(整体覆盖该键, 别的聊天变量键不动)。返回是否写成功 ——
 * 调用方据此决定要不要提示; 提示不在这一层弹(与快照层同一纪律)。
 */
function 写入日志(host: 日志宿主, 份: 落盘日志): boolean {
    try {
        const 现有 = 读取日志(host);
        const 下一楼层 = typeof 份.楼层 === 'number' && Number.isFinite(份.楼层) ? 份.楼层 : undefined;
        if (
            现有
            && 现有.时间 === 份.时间
            && 现有.请求 === 份.请求
            && 现有.响应 === 份.响应
            && (现有.错误 ?? '') === (份.错误 ?? '')
            && 现有.楼层 === 下一楼层
        ) {
            return true;
        }
        host.vars.update(variables => {
            variables[日志键] = {
                时间: 份.时间,
                请求: 份.请求,
                响应: 份.响应,
                ...(份.错误 ? { 错误: 份.错误 } : {}),
                ...(下一楼层 !== undefined ? { 楼层: 下一楼层 } : {}),
            };
            return variables;
        }, { type: 'chat' });
        return true;
    }
    catch (error) {
        console.error('[彼方] 日志写入聊天变量失败:', error);
        return false;
    }
}

/** 清空日志(清空数据时一并清; 没有该键也不算失败) */
function 清空日志(host: 日志宿主): void {
    try {
        host.vars.del(日志键, { type: 'chat' });
    }
    catch (error) {
        console.warn('[彼方] 清空落盘日志失败:', error);
    }
}

/**
 * 删楼 / 切分支 / 切聊天恢复后校准落盘日志，避免保留指向已删除楼层或已回退分支的“幽灵日志”：
 * - 日志锚定的楼层已不存在（`楼层 > lastMessageId()`）：无论成败都清掉；
 * - 无报错的成功日志对应的快照已回退（`最新有效楼层 < 0 || 楼层 > 最新有效楼层`）：清掉；
 * - 报错日志只要其楼层还在就保留（方便用户排查该楼层为什么失败）；旧日志缺 `楼层` 字段时不动。
 * 返回 true 表示已清理过期日志。
 */
function 楼层变动后校准日志(host: 日志宿主, 最新有效楼层: number): boolean {
    const 份 = 读取日志(host);
    if (!份 || typeof 份.楼层 !== 'number' || !Number.isFinite(份.楼层))
        return false;
    let 最后楼层 = -1;
    if (host.chat) {
        try {
            最后楼层 = host.chat.lastMessageId();
        }
        catch {
            最后楼层 = -1;
        }
    }
    const 楼层已删 = host.chat !== undefined && 份.楼层 > 最后楼层;
    const 快照已退 = !份.错误 && (最新有效楼层 < 0 || 份.楼层 > 最新有效楼层);
    if (!楼层已删 && !快照已退)
        return false;
    清空日志(host);
    return true;
}

export { 日志键, 读取日志, 写入日志, 清空日志, 楼层变动后校准日志 };
export type { 落盘日志, 日志宿主 };
