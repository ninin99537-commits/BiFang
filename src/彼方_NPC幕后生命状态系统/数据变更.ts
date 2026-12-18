// 彼方数据变更入口：增删改卡、锁字段、休眠/已故、事务状态、面板顺序、清空与导入导出。
import { klona } from 'klona';
import type { Host } from './host';
import { getSettings } from './settings';
import { 全部生理键, 全部可编辑字段, 扩展编辑字段, 可锁字段, 已锁字段, 锁定键, 休眠键, 是休眠, 已故键, 死亡原因键, 死亡时间键, 是已故, 主动交汇键, 交汇追踪键 } from './卡字段';
import { 合并 } from './卡合并';
import type { 空值语义 } from './卡合并';
import { 清空全部, 提交下一份 } from './当前状态';
import { emptyData } from './快照';
import type { 彼方数据, 清空结果 } from './快照';
import { 世界书失败文案, 计算当前同场名单, syncNpcStatesWorldbook } from './worldbook-inject';
import type { 世界书写入目标 } from './settings';
import { toastSuccess, toastWarning } from './toast';
import { 合并台账, 读取台账, 台账字段, 改一条事务, 合法状态, 清理休眠台账 } from './事务台账';

type 变更宿主 = Pick<Host, 'vars' | 'chat' | 'worldbook' | 'toast'>;
export type { 彼方数据 };
export { 扩展编辑字段 };

export interface 变更环境 {
    世界书写入: 世界书写入目标;
    保存: (数据: 彼方数据) => boolean | void;
    清空: () => 清空结果 | void;
    同步世界书: (数据: 彼方数据, 写入: boolean) => unknown;
    现在: () => number;
}

export function 建变更环境(host: 变更宿主): 变更环境 {
    const s = getSettings(host);
    const 目标 = s.启用幕后 ? s.更新.世界书写入 : '关闭';
    return {
        世界书写入: 目标,
        保存: 数据 => 提交下一份(host, 数据, '状态没能存进楼层(楼层可能已被删除或变量写入失败)').ok,
        清空: () => 清空全部(host),
        同步世界书: (数据, 写入) => {
            const cur = getSettings(host);
            const 当前目标 = cur.启用幕后 && 写入 ? cur.更新.世界书写入 : '关闭';
            return syncNpcStatesWorldbook(host, 数据, 当前目标, {
                生理监测: cur.更新.生理监测,
                同场名单: 计算当前同场名单(host, 数据, cur.标签),
            });
        },
        现在: Date.now,
    };
}

/** 三态变更返回：提交（新引用） / 未改动（原引用） / 失败（按来源区分落盘、输入、外部） */
export type 变更返回 =
    | { kind: '提交'; 数据: 彼方数据; 说明: string }
    | { kind: '未改动'; 数据: 彼方数据; 说明: string; 原因: string }
    | { kind: '失败'; 数据: 彼方数据; 说明: string; 原因: string; 失败来源: '落盘' | '输入' | '外部' };
export type 变更结果类别 = '成功' | '未改动' | '失败';

const 未改动 = (数据: 彼方数据, 原因: string, 前缀 = '未改动'): 变更返回 =>
    ({ kind: '未改动', 数据, 说明: `${前缀}: ${原因}`, 原因 });
const 失败返回 = (数据: 彼方数据, 失败来源: '落盘' | '输入' | '外部', 前缀: string, 原因: string): 变更返回 =>
    ({ kind: '失败', 数据, 说明: `${前缀}: ${原因}`, 原因, 失败来源 });

function 同步世界书(数据: 彼方数据, 环境: 变更环境) {
    if (环境.世界书写入 === '关闭') return;
    const 报错 = (error: unknown) => {
        console.error('[彼方] 同步世界书条目失败:', error);
        toastWarning(世界书失败文案(error), '彼方');
    };
    try {
        const 结果: any = 环境.同步世界书(数据, Object.keys(数据.NPC ?? {}).length > 0);
        if (结果 && typeof 结果.catch === 'function') 结果.catch(报错);
    } catch (error) { 报错(error); }
}

/** 统一提交管道：落盘 → 判失败 →（可选）重同步世界书 → 返回三态 */
function 提交并同步(原数据: 彼方数据, 新数据: 彼方数据, 说明: string, 环境: 变更环境, 重同步 = true): 变更返回 {
    if (环境.保存(新数据) === false) return 失败返回(原数据, '落盘', '未保存', '快照没能写进楼层');
    if (重同步) 同步世界书(新数据, 环境);
    return { kind: '提交', 数据: 新数据, 说明 };
}

function 写草稿卡(数据: 彼方数据, 名字: string, 草稿: Record<string, any>, 空值: 空值语义, 加名单: boolean, 说明: string, 环境: 变更环境): 变更返回 {
    const 名单 = [...(数据.名单 ?? [])];
    if (加名单 && !名单.includes(名字)) 名单.push(名字);
    const 卡 = 合并(数据.NPC?.[名字], 草稿 ?? {}, { 剧情时间: String(数据?.剧情时间 ?? ''), 写入: '整份', 空值, 钩子: '仅清理', npc名: 名字 }, undefined, 全部可编辑字段);
    卡['最后更新'] = 环境.现在();
    return 提交并同步(数据, { ...数据, 名单, NPC: { ...(数据.NPC ?? {}), [名字]: 卡 } }, 说明, 环境);
}

function 更新单卡(
    数据: 彼方数据,
    名字: string,
    环境: 变更环境,
    变更: (卡: 彼方数据['NPC'][string]) => { 新卡: 彼方数据['NPC'][string]; 说明: string } | 变更返回,
): 变更返回 {
    const 卡 = 数据?.NPC?.[名字];
    if (!卡) return 未改动(数据, `找不到 ${名字} 的状态卡`);
    const 结果 = 变更(卡);
    if ('kind' in 结果) return 结果;
    const 新卡 = { ...结果.新卡, 最后更新: 环境.现在() };
    return 提交并同步(数据, { ...数据, 名单: [...(数据.名单 ?? [])], NPC: { ...(数据.NPC ?? {}), [名字]: 新卡 } }, 结果.说明, 环境);
}

export function 处理变更结果(
    结果: 变更返回,
    提示: { 成功?: (文本: string) => void; 警告?: (文本: string) => void; 前缀?: string } = {},
): 变更结果类别 {
    const 成功 = 提示.成功 ?? (文本 => toastSuccess(文本, '彼方'));
    const 警告 = 提示.警告 ?? (文本 => toastWarning(文本, '彼方'));
    const 前缀 = 提示.前缀 ?? '彼方: ';
    if (结果.kind === '提交') { 成功(前缀 + 结果.说明); return '成功'; }
    if (结果.kind === '未改动') { 警告(前缀 + 结果.说明); return '未改动'; }
    const 文案 = 结果.失败来源 === '落盘' ? '没保存' : 结果.失败来源 === '输入' ? '这份数据不能用' : '操作没完成';
    警告(`${前缀}${文案}：${结果.原因}`);
    return '失败';
}

export const 加NPC = (数据: 彼方数据, 名字: string, 草稿: Record<string, any>, 环境: 变更环境): 变更返回 =>
    写草稿卡(数据, 名字, 草稿, '跳过', true, `已添加 NPC: ${名字}`, 环境);

export function 移除NPC(数据: 彼方数据, 名字: string, 环境: 变更环境): 变更返回 {
    const NPC = { ...(数据.NPC ?? {}) };
    delete NPC[名字];
    return 提交并同步(数据, { ...数据, 名单: (数据.名单 ?? []).filter(名 => 名 !== 名字), NPC }, `已移除 NPC: ${名字}`, 环境);
}

export function 撤销单人本轮变更(
    数据: 彼方数据,
    名字: string,
    上一快照NPC: Record<string, any> | null | undefined,
    环境: 变更环境,
): 变更返回 {
    if (!上一快照NPC || typeof 上一快照NPC !== 'object' || Array.isArray(上一快照NPC)) {
        return 未改动(数据, '找不到上一份快照，无法撤销');
    }
    const 旧卡 = 上一快照NPC[名字];
    if (!旧卡 || typeof 旧卡 !== 'object') {
        if (!(名字 in (数据.NPC ?? {})) && !(数据.名单 ?? []).includes(名字)) {
            return 未改动(数据, `当前状态中没有 ${名字}`);
        }
        const 新NPC = { ...(数据.NPC ?? {}) };
        delete 新NPC[名字];
        const 新名单 = (数据.名单 ?? []).filter(名 => 名 !== 名字);
        return 提交并同步(数据, { ...数据, 名单: 新名单, NPC: 新NPC }, `已撤销本轮新建人物: ${名字}`, 环境);
    }
    const 恢复卡 = klona(旧卡);
    const 新名单 = (数据.名单 ?? []).includes(名字) ? [...(数据.名单 ?? [])] : [...(数据.名单 ?? []), 名字];
    const 新NPC = { ...(数据.NPC ?? {}), [名字]: 恢复卡 };
    return 提交并同步(数据, { ...数据, 名单: 新名单, NPC: 新NPC }, `已将 ${名字} 恢复至上一份快照状态`, 环境);
}

export const 更新状态卡 = (数据: 彼方数据, 名字: string, 草稿: Record<string, any>, 环境: 变更环境): 变更返回 =>
    写草稿卡(数据, 名字, 草稿, '删除', false, `已保存 ${名字} 的状态`, 环境);

export function 切换字段锁(数据: 彼方数据, 名字: string, 字段: string, 环境: 变更环境): 变更返回 {
    return 更新单卡(数据, 名字, 环境, 卡 => {
        if (!可锁字段.includes(字段)) return 未改动(数据, `「${字段}」不能锁定`);
        const 现在 = 已锁字段(卡);
        const 锁上 = !现在.includes(字段);
        const 新锁 = 锁上 ? [...现在, 字段] : 现在.filter(名 => 名 !== 字段);
        const 新卡 = { ...卡 };
        if (新锁.length > 0) 新卡[锁定键] = 新锁;
        else delete 新卡[锁定键];
        return { 新卡, 说明: 锁上 ? `已锁定 ${名字} 的「${字段}」: 幕后不再改写它` : `已解锁 ${名字} 的「${字段}」` };
    });
}

export function 清除主动交汇(数据: 彼方数据, 名字: string, 环境: 变更环境): 变更返回 {
    return 更新单卡(数据, 名字, 环境, 卡 => {
        if (!String(卡?.[主动交汇键] ?? '').trim() && !卡?.[交汇追踪键]) return 未改动(数据, `${名字} 没有主动交汇记录`);
        const 新卡 = { ...卡 };
        delete 新卡[主动交汇键];
        delete 新卡[交汇追踪键];
        return { 新卡, 说明: `已清除 ${名字} 的主动交汇` };
    });
}

export function 切换休眠(数据: 彼方数据, 名字: string, 环境: 变更环境): 变更返回 {
    return 更新单卡(数据, 名字, 环境, 卡 => {
        const 去休眠 = !是休眠(卡);
        const 新卡 = { ...卡 };
        if (去休眠) { 新卡[休眠键] = '是'; 清理休眠台账(新卡); }
        else delete 新卡[休眠键];
        return { 新卡, 说明: 去休眠 ? `已将 ${名字} 设为休眠（保留档案，不参与更新与注入）` : `已唤醒 ${名字}（恢复幕后更新与注入）` };
    });
}

export function 标记已故(数据: 彼方数据, 名字: string, 信息: { 死亡原因?: string; 死亡时间?: string }, 环境: 变更环境): 变更返回 {
    return 更新单卡(数据, 名字, 环境, 卡 => {
        const 原先已故 = 是已故(卡);
        const 新卡: Record<string, any> = {
            ...卡,
            [已故键]: '是',
            [死亡原因键]: String(信息?.死亡原因 ?? '').trim(),
            [死亡时间键]: String(信息?.死亡时间 ?? '').trim() || String(数据.剧情时间 ?? '').trim(),
        };
        delete 新卡[休眠键];
        return { 新卡, 说明: 原先已故 ? `已更新 ${名字} 的已故档案` : `已将 ${名字} 标记为已故（停止幕后推演，世界书仅保留已故档案）` };
    });
}

export function 取消已故(数据: 彼方数据, 名字: string, 环境: 变更环境): 变更返回 {
    return 更新单卡(数据, 名字, 环境, 卡 => {
        const 新卡 = { ...卡 };
        delete 新卡[已故键];
        delete 新卡[死亡原因键];
        delete 新卡[死亡时间键];
        return { 新卡, 说明: `已将 ${名字} 恢复为在世（恢复幕后更新与注入）` };
    });
}

export function 改事务状态(数据: 彼方数据, 名字: string, 编号: string, 新状态: unknown, 结果: string, 环境: 变更环境): 变更返回 {
    return 更新单卡(数据, 名字, 环境, 卡 => {
        const 状态 = 合法状态(新状态);
        if (!状态) return 未改动(数据, `${String(新状态 ?? '') || '(空)'} 不是合法状态`);
        const 新台账 = 改一条事务(读取台账(卡[台账字段]), 编号, 状态, 结果);
        if (!新台账) return 未改动(数据, `${名字} 的台账里没有 ${编号}`);
        return { 新卡: { ...卡, [台账字段]: 新台账 }, 说明: `${名字} ${编号} → ${状态}` };
    });
}

export function 新增事务(数据: 彼方数据, 名字: string, 内容: string, 环境: 变更环境): 变更返回 {
    return 更新单卡(数据, 名字, 环境, 卡 => {
        const 文本 = String(内容 ?? '').trim();
        if (!文本) return 未改动(数据, '内容是空的');
        const 旧台账 = 读取台账(卡[台账字段]);
        const 新台账 = 合并台账(旧台账, [{ 内容: 文本 }], 数据.剧情时间 ?? '');
        const 新增的 = 新台账.find(事务 => !旧台账.some(旧 => 旧.编号 === 事务.编号));
        if (!新增的) return 未改动(数据, `账上已有内容相同的事务(${文本})`, '未新增');
        return { 新卡: { ...卡, [台账字段]: 新台账 }, 说明: `${名字} 新增 ${新增的.编号}: ${文本}` };
    });
}

export function 清空生理数据(数据: 彼方数据, 环境: 变更环境): 变更返回 {
    let 清了几张 = 0;
    const NPC = Object.fromEntries(Object.entries(数据.NPC ?? {}).map(([名, 卡]) => {
        const 副本 = { ...(卡 ?? {}) };
        if (全部生理键.some(键 => 键 in 副本)) 清了几张 += 1;
        for (const 键 of 全部生理键) delete 副本[键];
        return [名, 副本];
    }));
    if (清了几张 === 0) return 未改动(数据, '没有可清的生理数据');
    return 提交并同步(数据, { ...数据, NPC }, `已清空 ${清了几张} 个 NPC 的生理数据`, 环境);
}

/** 写面板显示顺序：只影响显示，不改变注入产物，因此故意不重同步世界书 */
export function 设置面板顺序(数据: 彼方数据, 顺序: string[], 环境: 变更环境): 变更返回 {
    const 新顺序 = Array.isArray(顺序) ? 顺序.map(名 => String(名 ?? '').trim()).filter(Boolean) : [];
    const 旧顺序 = Array.isArray(数据?.面板顺序) ? 数据.面板顺序 : [];
    if (新顺序.length === 旧顺序.length && 新顺序.every((名, i) => 名 === 旧顺序[i]))
        return 未改动(数据, '顺序没有变化');
    return 提交并同步(数据, { ...数据, 面板顺序: 新顺序 }, '已保存面板顺序（只影响显示，不改变注入给 AI 的顺序）', 环境, false);
}

export function 清空彼方数据(数据: 彼方数据, 环境: 变更环境): 变更返回 {
    const 清空返回 = 环境.清空();
    if (清空返回 && !清空返回.成功) return 失败返回(数据, '外部', '未清空', 清空返回.失败原因 ?? '清空没生效');
    const 空数据 = { ...emptyData(), 清空层: 清空返回?.清空层 ?? 0 };
    同步世界书(空数据, 环境);
    return { kind: '提交', 数据: 空数据, 说明: '数据已清空，清空后只分析清空之后的新楼层' };
}

const 备份版本 = 1;

export function 导出数据(数据: 彼方数据): string {
    return JSON.stringify({
        备份版本,
        导出时间: new Date().toISOString(),
        数据: {
            名单: 数据?.名单 ?? [],
            NPC: 数据?.NPC ?? {},
            统计: 数据?.统计 ?? { 更新次数: 0, 最后更新: 0 },
            剧情时间: 数据?.剧情时间 ?? '',
            暗线行动簿: Array.isArray(数据?.暗线行动簿) ? 数据.暗线行动簿.slice(-12) : [],
            ...(Array.isArray(数据?.面板顺序) && 数据.面板顺序.length > 0 ? { 面板顺序: [...数据.面板顺序] } : {}),
        },
    }, null, 2);
}

export function 导入数据(文本: string, 数据: 彼方数据, 环境: 变更环境): 变更返回 {
    let 解析: any;
    try { 解析 = JSON.parse(String(文本 ?? '')); }
    catch { return 失败返回(数据, '输入', '未导入', '不是合法的 JSON'); }
    const 载荷 = 解析 && typeof 解析 === 'object' && !Array.isArray(解析) && 解析.数据 ? 解析.数据 : 解析;
    if (!载荷 || typeof 载荷 !== 'object' || Array.isArray(载荷))
        return 失败返回(数据, '输入', '未导入', '内容不是一份数据');
    if (!Array.isArray(载荷.名单) || !载荷.NPC || typeof 载荷.NPC !== 'object' || Array.isArray(载荷.NPC))
        return 失败返回(数据, '输入', '未导入', '缺少「名单」或「NPC」');
    const 新剧情时间 = typeof 载荷.剧情时间 === 'string' ? 载荷.剧情时间 : '';
    const 清理NPC: Record<string, any> = {};
    for (const [名, 卡] of Object.entries(载荷.NPC as Record<string, any>)) {
        if (!卡 || typeof 卡 !== 'object' || Array.isArray(卡)) continue;
        清理NPC[名] = 合并(卡, {}, { 剧情时间: 新剧情时间, 写入: '整份', 空值: '跳过', 钩子: '仅清理', npc名: 名 }, undefined, 全部可编辑字段);
    }
    const 新数据: 彼方数据 = {
        ...数据,
        名单: 载荷.名单.map((名: unknown) => String(名 ?? '').trim()).filter(Boolean),
        NPC: 清理NPC,
        统计: 载荷.统计 && typeof 载荷.统计 === 'object' ? 载荷.统计 : { 更新次数: 0, 最后更新: 0 },
        剧情时间: 新剧情时间,
        暗线行动簿: Array.isArray(载荷.暗线行动簿) ? 载荷.暗线行动簿.map((s: unknown) => String(s ?? '').trim()).filter(Boolean).slice(-12) : [],
        ...(Array.isArray(载荷.面板顺序)
            ? { 面板顺序: 载荷.面板顺序.map((名: unknown) => String(名 ?? '').trim()).filter(Boolean) }
            : (Array.isArray(数据?.面板顺序) ? { 面板顺序: [...数据.面板顺序] } : {})),
    };
    return 提交并同步(数据, 新数据, `已导入 ${新数据.名单.length} 个人物`, 环境);
}



