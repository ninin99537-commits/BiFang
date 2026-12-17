// 彼方 · 当前状态（界面所见 == 落盘那份的唯一入口：先落盘，成功才更新界面，失败回滚至存储状态）
import { clearAllData, emptyData, loadData, saveData, writeStateSnapshot } from './快照';
import type { 彼方数据, 快照宿主, 清空结果 } from './快照';
import { useStateStore } from './数据仓';

export type 提交结果 = { ok: true } | { ok: false; 原因: string };

/** 落盘语义；不传 = 手动保存（锚最新楼层、允许覆盖、不消费清空层） */
export type 落盘选项 = {
    锚点楼层?: number;
    处理到楼层?: number;
    消费清空层?: boolean;
    允许覆盖更新快照?: boolean;
};

/** 读界面当前 store 中的状态（读盘上状态请用 从存储重读） */
export function 读当前(): 彼方数据 {
    return useStateStore().data;
}

/** 先落盘，成功才更新界面；失败则从存储重读回滚界面 */
export function 提交下一份(
    host: 快照宿主,
    新状态: 彼方数据,
    说明: string,
    选项: 落盘选项 = {},
): 提交结果 {
    const store = useStateStore();
    let 落盘成功 = false;
    try {
        落盘成功 = 落盘(host, 新状态, 选项);
    }
    catch (error) {
        console.error('[彼方] 提交状态时落盘抛错:', error);
    }
    if (!落盘成功) {
        try {
            store.data = loadData(host);
        }
        catch (error) {
            console.error('[彼方] 提交失败后重读也失败, 退到空状态:', error);
            store.data = emptyData();
        }
        return { ok: false, 原因: 说明 };
    }
    let 实际锚点 = 选项.锚点楼层;
    if (实际锚点 === undefined) {
        try {
            实际锚点 = host.chat.lastMessageId();
        }
        catch {
            实际锚点 = 新状态.锚点楼层;
        }
    }
    store.data = { ...新状态, 锚点楼层: 实际锚点 };
    return { ok: true };
}

function 落盘(host: 快照宿主, 新状态: 彼方数据, 选项: 落盘选项): boolean {
    if (选项.锚点楼层 === undefined)
        return saveData(host, 新状态);
    const 处理到 = typeof 选项.处理到楼层 === 'number'
        ? 选项.处理到楼层
        : (typeof 新状态.处理到楼层 === 'number' ? 新状态.处理到楼层 : 0);
    return writeStateSnapshot(
        host,
        新状态,
        选项.锚点楼层,
        处理到,
        !!选项.消费清空层,
        null,
        选项.允许覆盖更新快照 !== false,
    );
}

/** 从存储重读并同步回界面 */
export function 从存储重读(host: 快照宿主): 彼方数据 {
    const store = useStateStore();
    const 数据 = loadData(host);
    store.data = 数据;
    return 数据;
}

/** 物理删快照后同步界面；失败时从存储重读，保持界面与盘上真实状态一致 */
export function 清空全部(host: 快照宿主): 清空结果 {
    const store = useStateStore();
    const 结果 = clearAllData(host);
    if (!结果.成功) {
        try {
            store.data = loadData(host);
        }
        catch (error) {
            console.error('[彼方] 清空失败后重读也失败, 界面保持不动:', error);
        }
        return 结果;
    }
    store.data = { ...emptyData(), 清空层: 结果.清空层 };
    return 结果;
}
