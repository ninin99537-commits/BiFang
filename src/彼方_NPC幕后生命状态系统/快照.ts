// 彼方 · 状态快照（v3）：聊天变量存轻量元数据，状态本体存在楼层变量中随楼层存亡。
import { klona } from 'klona';
import { toastError } from './toast';
import type { Host } from './host';
import type { 幕后事务 } from './事务台账';
import { 清空日志 } from './日志落盘';
import { 迁移旧字段名 } from './卡合并';
import { 归一旧名分, 归一旧好感阶段 } from './恋爱规则';
import { 规划迁移, 超出上限的楼层 } from './快照迁移';
import { 不进快照的键 } from './卡字段';
import { 取最新有效 } from '../共用/楼层快照';
import type { 快照存储, 快照索引 } from '../共用/楼层快照';

type 快照宿主 = Pick<Host, 'vars' | 'chat'> & { events?: Pick<Host['events'], 'emit'> };
const STORAGE_KEY = '彼方';
const DATA_VERSION = 3;
const SNAPSHOT_LIMIT = 10;

interface 快照元数据 { 版本: number; 快照楼层: number[]; 清空层: number; }
interface 快照载荷 {
    版本: number; 楼层: number; 处理到楼层: number; 名单: string[];
    NPC: Record<string, Record<string, any>>;
    统计: { 更新次数: number; 最后更新: number };
    剧情时间: string; 面板顺序?: string[]; 暗线行动簿?: string[];
}
export interface 彼方数据 {
    版本: number; 名单: string[]; 面板顺序?: string[];
    NPC: Record<string, { 未完成事项?: 幕后事务[]; [其它字段: string]: any }>;
    统计: { 更新次数: number; 最后更新: number };
    剧情时间: string; 清空层: number; 锚点楼层: number; 处理到楼层: number;
    暗线行动簿?: string[];
    [其它字段: string]: any;
}
export interface 清空结果 { 成功: boolean; 清空层: number; 失败原因?: string; }

// ── 楼层变量安全读写 helper ──
const 安全执行 = <T>(fn: () => T, 兜底: T): T => { try { return fn(); } catch { return 兜底; } };
const 楼层消息 = (host: 快照宿主, floorId: number): any => 安全执行(() => host.chat.messages(floorId)[0] ?? null, null);
const 读楼层变量 = (host: 快照宿主, floorId: number): Record<string, any> | null =>
    安全执行(() => {
        const raw = host.vars.get({ type: 'message', message_id: floorId })?.[STORAGE_KEY] ?? null;
        return raw && typeof raw === 'object' ? raw : null;
    }, null);
const 写楼层变量 = (host: 快照宿主, floorId: number, 载荷: unknown): void => {
    host.vars.update(v => { v[STORAGE_KEY] = 载荷; return v; }, { type: 'message', message_id: floorId });
};
const 删楼层变量 = (host: 快照宿主, floorId: number): void => {
    安全执行(() => { host.vars.del(STORAGE_KEY, { type: 'message', message_id: floorId }); }, undefined);
};

const emptyMeta = (): 快照元数据 => ({ 版本: DATA_VERSION, 快照楼层: [], 清空层: 0 });
function emptyData(): 彼方数据 {
    return { 版本: DATA_VERSION, 名单: [], NPC: {}, 统计: { 更新次数: 0, 最后更新: 0 }, 剧情时间: '', 清空层: 0, 锚点楼层: -1, 处理到楼层: 0, 暗线行动簿: [] };
}

function saveMeta(host: 快照宿主, meta: 快照元数据, 静默 = false): boolean {
    try {
        host.vars.update(v => { v[STORAGE_KEY] = klona(meta); return v; }, { type: 'chat' });
        return true;
    }
    catch (error) {
        console.error('[彼方] 保存元数据失败:', error);
        if (!静默) toastError(`彼方: 保存元数据失败 ${error instanceof Error ? error.message : String(error)}`, '彼方');
        return false;
    }
}

function loadMeta(host: 快照宿主): 快照元数据 {
    const raw = 安全执行<Record<string, any> | null>(() => host.vars.get({ type: 'chat' })?.[STORAGE_KEY] ?? null, null);
    if (!raw || typeof raw !== 'object') return emptyMeta();
    if (Array.isArray(raw.快照楼层)) {
        return {
            版本: DATA_VERSION,
            快照楼层: raw.快照楼层.filter((f: unknown) => typeof f === 'number' && Number.isFinite(f)),
            清空层: typeof raw.清空层 === 'number' ? raw.清空层 : 0,
        };
    }
    return migrateLegacyData(host, raw);
}

function listAssistantFloors(host: 快照宿主) {
    return 安全执行(() => {
        const lastId = host.chat.lastMessageId();
        return lastId < 0 ? [] : host.chat.messages(`0-${lastId}`, { role: 'assistant' }).filter(m => !m.is_hidden);
    }, []);
}

/** v2 及更早的旧聊天变量结构迁移为楼层快照（规划在 快照迁移.ts，本函数只负责 IO）。 */
function migrateLegacyData(host: 快照宿主, raw: Record<string, any>): 快照元数据 {
    const lastId = 安全执行(() => host.chat.lastMessageId(), -1);
    if (lastId < 0) {
        console.warn('[彼方] 聊天尚未就绪，暂不执行旧版数据迁移（保留原数据）');
        return emptyMeta();
    }
    const meta = emptyMeta();
    安全执行(() => {
        host.vars.update(variables => {
            variables['彼方_旧版备份'] = klona(raw);
            return variables;
        }, { type: 'chat' });
    }, undefined);
    try {
        const assistants = listAssistantFloors(host);
        const 规划 = 规划迁移(raw, assistants.map(楼层 => 楼层.message_id));
        meta.清空层 = 规划.清空层;
        if (规划.项们.length === 0) {
            saveMeta(host, meta);
            return meta;
        }
        for (const 项 of 规划.项们) {
            const 数据: 彼方数据 = {
                ...项.数据,
                版本: DATA_VERSION,
                清空层: 规划.清空层,
                锚点楼层: 项.楼层,
                处理到楼层: 项.已处理楼层,
            };
            const payload = buildSnapshotPayload(host, 数据, 项.楼层, 项.已处理楼层);
            if (!payload)
                throw Error(`楼层 #${项.楼层} 不存在, 迁移中止`);
            写楼层变量(host, payload.楼层, payload);
            meta.快照楼层.push(项.楼层);
        }
        for (const 楼层 of 超出上限的楼层(meta.快照楼层, SNAPSHOT_LIMIT))
            删楼层变量(host, 楼层);
        meta.快照楼层 = meta.快照楼层.slice(-SNAPSHOT_LIMIT);
        if (saveMeta(host, meta))
            安全执行(() => { host.vars.del('彼方_旧版备份', { type: 'chat' }); }, undefined);
        console.info(`[彼方] 已把旧版聊天变量数据迁移为楼层快照: 楼层=[${meta.快照楼层.join(', ')}]${规划.丢弃 > 0 ? `, 丢弃 ${规划.丢弃} 条换算不出楼层的旧快照` : ''}`);
        return meta;
    }
    catch (error) {
        console.warn('[彼方] 旧版数据迁移失败, 已保留旧数据待下次重试:', error);
        return emptyMeta();
    }
}

function 建快照存储(host: 快照宿主): 快照存储 {
    return {
        读索引: () => 安全执行(() => {
            const raw = host.vars.get({ type: 'chat' })?.[STORAGE_KEY];
            return raw && typeof raw === 'object' && Array.isArray(raw.快照楼层) ? { ...raw, 快照楼层: [...raw.快照楼层] } as 快照索引 : null;
        }, null),
        写索引: 索引 => saveMeta(host, {
            版本: DATA_VERSION,
            快照楼层: [...索引.快照楼层],
            清空层: typeof (索引 as any).清空层 === 'number' ? (索引 as any).清空层 : 0,
        }),
        楼层还在: 楼层 => !!楼层消息(host, 楼层),
        读楼层: 楼层 => 读楼层变量(host, 楼层) as 快照载荷 | null,
        写楼层: (楼层, 载荷) => 写楼层变量(host, 楼层, 载荷),
        删楼层: 楼层 => 删楼层变量(host, 楼层),
        末层: () => host.chat.lastMessageId(),
    };
}

function loadData(host: 快照宿主): 彼方数据 {
    try {
        const meta = loadMeta(host);
        const floors = [...meta.快照楼层].sort((a, b) => a - b);
        const 存储 = 建快照存储(host);
        const 读结果 = 取最新有效(存储);

        if (读结果.未就绪) {
            console.warn(`[彼方] 聊天尚未就绪（拿不到有效末层），本次只按空状态展示，不动快照索引（现有 ${floors.length} 层：${floors.join(', ')}）`);
            return { ...emptyData(), 清空层: meta.清空层 };
        }
        if (读结果.载荷) {
            if (读结果.已删楼层.length > 0) {
                meta.快照楼层 = meta.快照楼层.filter(f => !读结果.已删楼层.includes(f));
                saveMeta(host, meta);
            }
            return { ...成彼方数据(读结果.载荷 as Record<string, any>, 读结果.楼层), 清空层: meta.清空层 };
        }
        if (读结果.平台状态可疑) {
            console.warn('[彼方] 平台状态可疑（有楼层在范围内读不到），本次不认领也不写盘，下次再判。');
            return { ...emptyData(), 清空层: meta.清空层 };
        }
        const 认领结果 = meta.快照楼层.length > 0 ? 认领重排快照(host, meta, 读结果, 存储) : null;
        if (认领结果) return 认领结果;
        if (读结果.已删楼层.length > 0) {
            meta.快照楼层 = meta.快照楼层.filter(f => !读结果.已删楼层.includes(f));
            saveMeta(host, meta);
        }
        return { ...emptyData(), 清空层: meta.清空层 };
    }
    catch (error) {
        console.warn('[彼方] 读取状态失败, 使用空状态:', error);
        return emptyData();
    }
}

/** 把快照载荷翻成彼方数据（旧字段名迁移、名分与好感阶段旧值归一的统一读卡入口） */
function 成彼方数据(snapshot: Record<string, any>, floorId: number): 彼方数据 {
    const 原NPC = snapshot.NPC && typeof snapshot.NPC === 'object' ? snapshot.NPC : {};
    const 迁移后NPC: Record<string, any> = {};
    for (const [名, 卡] of Object.entries(原NPC)) {
        const 迁过 = (迁移旧字段名(卡 as Record<string, any>) ?? 卡) as Record<string, any>;
        if (迁过 && typeof 迁过 === 'object') {
            if (typeof 迁过['名分'] === 'string') 迁过['名分'] = 归一旧名分(迁过['名分']);
            if (typeof 迁过['好感阶段'] === 'string') 迁过['好感阶段'] = 归一旧好感阶段(迁过['好感阶段']);
        }
        迁移后NPC[名] = 迁过;
    }
    return {
        ...emptyData(),
        名单: Array.isArray(snapshot.名单) ? [...snapshot.名单] : [],
        NPC: 迁移后NPC,
        统计: { 更新次数: 0, 最后更新: 0, ...(snapshot.统计 && typeof snapshot.统计 === 'object' ? snapshot.统计 : {}) },
        剧情时间: typeof snapshot.剧情时间 === 'string' ? snapshot.剧情时间 : '',
        暗线行动簿: Array.isArray(snapshot.暗线行动簿) ? snapshot.暗线行动簿.map((s: unknown) => String(s ?? '').trim()).filter(Boolean).slice(-12) : [],
        ...(Array.isArray(snapshot.面板顺序) ? { 面板顺序: snapshot.面板顺序.map(String) } : {}),
        清空层: 0,
        锚点楼层: floorId,
        处理到楼层: typeof snapshot.处理到楼层 === 'number' ? snapshot.处理到楼层 : 0,
    };
}

/** 删楼导致楼层号重排时，认领最近一份仍挂在消息上的快照。 */
function 认领重排快照(
    host: 快照宿主,
    meta: 快照元数据,
    读结果: ReturnType<typeof 取最新有效>,
    存储: 快照存储,
): 彼方数据 | null {
    let 候选: { 楼层: number; 载荷: Record<string, any> } | null
        = [...读结果.编号对不上].sort((a, b) => b.楼层 - a.楼层)[0] ?? null;
    if (!候选) {
        const 最后 = 安全执行(() => host.chat.lastMessageId(), -1);
        const 下界 = meta.清空层 > 0 ? Math.max(-1, meta.清空层) : -1;
        for (let id = 最后; id > 下界 && id > 最后 - 500; id--) {
            const 快照 = 存储.读楼层(id);
            if (快照 && typeof 快照 === 'object' && typeof 快照.楼层 === 'number' && Array.isArray(快照.名单) && 快照.NPC && typeof 快照.NPC === 'object') {
                候选 = { 楼层: id, 载荷: 快照 };
                break;
            }
        }
    }
    if (!候选) return null;
    const { 楼层: floorId, 载荷: snapshot } = 候选;
    const 修正: Record<string, any> = { ...snapshot, 楼层: floorId, 处理到楼层: floorId };
    try {
        host.vars.insertOrAssign({ [STORAGE_KEY]: 修正 }, { type: 'message', message_id: floorId });
    } catch (error) {
        console.warn(`[彼方] 认领快照写回楼层 #${floorId} 失败，放弃更新索引:`, error);
        return null;
    }
    meta.快照楼层 = [floorId];
    saveMeta(host, meta);
    const 位移 = 读结果.编号对不上.map(x => x.楼层 - Number(x.载荷.楼层 ?? 0)).filter(n => Number.isFinite(n));
    console.warn(`[彼方] 楼层号与快照对不上(编号重排): 已按 #${floorId} 认领(原编号 ${snapshot.楼层}), 恢复 ${Array.isArray(修正.名单) ? 修正.名单.length : 0} 个 NPC。位移: ${位移.join(' / ') || '(无)'}`);
    return { ...成彼方数据(修正, floorId), 清空层: meta.清空层 };
}

function buildSnapshotPayload(host: 快照宿主, data: 彼方数据, anchorFloor: number, processedFloor: number): 快照载荷 | null {
    if (!楼层消息(host, anchorFloor)) return null;
    const 要清的键 = 不进快照的键();
    const cleanedNpc: Record<string, Record<string, any>> = {};
    for (const [name, card] of Object.entries(data.NPC ?? {})) {
        if (!card || typeof card !== 'object') continue;
        const cleaned: Record<string, any> = { ...card };
        for (const 键 of 要清的键) delete cleaned[键];
        cleanedNpc[name] = cleaned;
    }
    return {
        版本: DATA_VERSION,
        楼层: anchorFloor,
        处理到楼层: processedFloor,
        名单: [...(data.名单 ?? [])],
        NPC: klona(cleanedNpc),
        统计: { 更新次数: data.统计?.更新次数 ?? 0, 最后更新: data.统计?.最后更新 ?? 0 },
        剧情时间: data.剧情时间 ?? '',
        ...(Array.isArray(data.面板顺序) && data.面板顺序.length > 0 ? { 面板顺序: [...data.面板顺序] } : {}),
        ...(Array.isArray(data.暗线行动簿) && data.暗线行动簿.length > 0 ? { 暗线行动簿: [...data.暗线行动簿].slice(-12) } : {}),
    };
}

const 锚点之后有快照 = (meta: 快照元数据, anchorFloor: number): boolean => meta.快照楼层.some(f => f > anchorFloor);
const 锚点之后的快照楼层 = (host: 快照宿主, anchorFloor: number): number[] => loadMeta(host).快照楼层.filter(f => f > anchorFloor);

/** 增量孤儿清理水位（同聊首次全扫 0..anchor，后续仅扫新增楼层） */
let 孤儿清理水位: { 聊天: string; 锚点: number } | null = null;

function 清理孤儿快照楼层(host: 快照宿主, anchorFloor: number, retained: number[], 强制全扫 = false): void {
    const retainedSet = new Set(retained);
    const 聊天 = 安全执行(() => host.chat.currentChatId?.() ?? null, null);
    const 同聊续扫 = !强制全扫 && 聊天 !== null && 孤儿清理水位 !== null && 孤儿清理水位.聊天 === 聊天 && anchorFloor >= 孤儿清理水位.锚点;
    const 起始 = 同聊续扫 ? Math.max(0, 孤儿清理水位!.锚点) : 0;
    for (let fid = 起始; fid <= anchorFloor; fid++) {
        if (retainedSet.has(fid)) continue;
        安全执行(() => {
            const fv = host.vars.get({ type: 'message', message_id: fid });
            if (fv && Object.prototype.hasOwnProperty.call(fv, STORAGE_KEY))
                host.vars.del(STORAGE_KEY, { type: 'message', message_id: fid });
        }, undefined);
    }
    if (聊天 !== null) 孤儿清理水位 = { 聊天, 锚点: anchorFloor };
}

function writeStateSnapshot(host: 快照宿主, data: 彼方数据, anchorFloor: number, processedFloor: number, consumeClearLayer: boolean, metaInput: 快照元数据 | null = null, 允许覆盖更新快照 = true): boolean {
    const meta = metaInput ?? loadMeta(host);
    if (!允许覆盖更新快照 && 锚点之后有快照(meta, anchorFloor)) {
        const 更新的楼层 = meta.快照楼层.filter(f => f > anchorFloor);
        console.warn(`[彼方] 本轮结果因手动修改未保存: 楼层 #${更新的楼层.join('、#')} 上有更新的快照, 锚点 #${anchorFloor} 之后已有它。`);
        return false;
    }
    const payload = buildSnapshotPayload(host, data, anchorFloor, processedFloor);
    if (!payload) {
        console.warn(`[彼方] 楼层 #${anchorFloor} 不存在, 无法保存快照`);
        return false;
    }
    let 更新前名单: string[] = [];
    for (let i = meta.快照楼层.length - 1; i >= 0; i--) {
        const fid = meta.快照楼层[i];
        if (fid > anchorFloor) continue;
        const prev = 读楼层变量(host, fid);
        if (prev && Array.isArray(prev.名单)) { 更新前名单 = prev.名单.map(String); break; }
    }
    try { 写楼层变量(host, payload.楼层, payload); }
    catch (error) {
        console.error(`[彼方] 写入楼层快照失败(楼层 #${anchorFloor}):`, error);
        return false;
    }
    meta.快照楼层 = [...meta.快照楼层.filter(f => f !== anchorFloor), anchorFloor].sort((a, b) => a - b);
    const 待删楼层: number[] = [];
    while (meta.快照楼层.length > SNAPSHOT_LIMIT) 待删楼层.push(meta.快照楼层.shift()!);
    if (consumeClearLayer) meta.清空层 = 0;
    if (!saveMeta(host, meta)) {
        console.error(`[彼方] 快照已写进楼层 #${anchorFloor}, 但索引没登记成功 —— 下次读回会跳过它`);
        return false;
    }
    for (const fid of 待删楼层) 删楼层变量(host, fid);
    清理孤儿快照楼层(host, anchorFloor, meta.快照楼层);
    console.info(`[彼方] 快照写入楼层 #${anchorFloor} (NPC=${Object.keys(payload.NPC).length}个: ${Object.keys(payload.NPC).join('、') || '(空)'}; 更新次数=${payload.统计?.更新次数}; 保留快照楼层=[${meta.快照楼层.join(',')}]${consumeClearLayer ? ', 清空层已生效清零' : ''})`);
    console.info(`[彼方] 本轮更新前名单: [${更新前名单.join('、') || '(空)'}] → 更新后名单: [${(payload.名单 ?? []).join('、') || '(空)'}]`);
    host.events?.emit?.('bifang:updated', { floor: anchorFloor });
    return true;
}

function saveData(host: 快照宿主, data: 彼方数据): boolean {
    try {
        return writeStateSnapshot(host, data, host.chat.lastMessageId(), typeof data.处理到楼层 === 'number' ? data.处理到楼层 : 0, false, null, true);
    }
    catch (error) {
        console.error('[彼方] 保存NPC状态失败:', error);
        return false;
    }
}

function updateClearLayer(host: 快照宿主, clearLayer: number) {
    const meta = loadMeta(host);
    meta.清空层 = clearLayer;
    saveMeta(host, meta);
}

function clearAllData(host: 快照宿主): 清空结果 {
    const meta = loadMeta(host);
    let 当前楼层: number;
    try { 当前楼层 = host.chat.lastMessageId(); }
    catch (error) {
        console.error('[彼方] 清空失败: 读不到当前楼层:', error);
        return { 成功: false, 清空层: meta.清空层, 失败原因: '读不到当前楼层' };
    }
    const fresh = { ...emptyMeta(), 清空层: 当前楼层 };
    if (!saveMeta(host, fresh, true))
        return { 成功: false, 清空层: meta.清空层, 失败原因: '清空层没能写入聊天变量' };
    for (const floorId of meta.快照楼层) 删楼层变量(host, floorId);
    清理孤儿快照楼层(host, 当前楼层, [], true);
    清空日志(host);
    return { 成功: true, 清空层: 当前楼层 };
}

/** 读取严格早于 `beforeFloor` 的最新有效快照（供同楼层手动重跑时回退到上一楼基线） */
function 读取楼层之前快照(host: 快照宿主, beforeFloor: number): 彼方数据 | null {
    if (!Number.isFinite(beforeFloor)) return null;
    try {
        const meta = loadMeta(host);
        const floors = [...meta.快照楼层].filter(f => f < beforeFloor).sort((a, b) => a - b);
        for (let i = floors.length - 1; i >= 0; i--) {
            const fid = floors[i];
            if (!楼层消息(host, fid)) continue;
            const snapshot = 读楼层变量(host, fid);
            if (!snapshot || snapshot.楼层 !== fid) continue;
            return { ...成彼方数据(snapshot, fid), 清空层: meta.清空层 };
        }
    }
    catch (error) {
        console.warn(`[彼方] 读取楼层 #${beforeFloor} 之前快照失败:`, error);
    }
    return null;
}

function 读取快照序列(host: 快照宿主, K: number): Array<{ 楼层: number; NPC: Record<string, Record<string, any>> }> {
    const 结果: Array<{ 楼层: number; NPC: Record<string, Record<string, any>> }> = [];
    try {
        const floors = [...loadMeta(host).快照楼层].sort((a, b) => a - b);
        for (let i = floors.length - 1; i >= 0 && 结果.length < K; i--) {
            const floorId = floors[i];
            if (!楼层消息(host, floorId)) continue;
            const snapshot = 读楼层变量(host, floorId);
            if (!snapshot || snapshot.楼层 !== floorId) continue;
            结果.push({ 楼层: floorId, NPC: (snapshot.NPC && typeof snapshot.NPC === 'object' ? snapshot.NPC : {}) as Record<string, Record<string, any>> });
        }
    }
    catch (error) {
        console.warn('[彼方] 读取快照序列失败(本轮不生成近期轨迹):', error);
        return [];
    }
    return 结果.reverse();
}

export { DATA_VERSION, SNAPSHOT_LIMIT, STORAGE_KEY, clearAllData, emptyData, loadData, saveData, updateClearLayer, writeStateSnapshot, 读取楼层之前快照, 读取快照序列, 锚点之后的快照楼层, 成彼方数据 };
export type { 快照宿主 };
