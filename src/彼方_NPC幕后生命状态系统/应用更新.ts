import { 合并, 回写人际近况 } from './卡合并';
import { 是实质文本变化 } from './变更视图';
import { 是休眠, 已故键, 死亡原因键, 死亡时间键, 休眠键, 是已故, 是恋爱对象, 已照面键, 生理已检键, 生理空检键, 核心变化时刻键, 目标变化时刻键 } from './卡字段';
import { PHYSIO_FIELDS } from './生理规则';
import { 新建立场诊断, 立场值键, 立场档键 } from './立场规则';
import { 应用后台互动 } from './空间与互动';
import { parseStoryTimeRange } from './剧情时间';
import { 认出NPC } from './模型请求';
import { 对齐副模型生理补丁, 允许副模型字段 } from './生理副模型';
import { 读取台账, 未回票编号, 新建台账诊断, 待核对事务 } from './事务台账';
import type { 幕后事务 } from './事务台账';
import type { 彼方数据 } from './快照';
import _ from 'lodash';

const maskBaseUrl = (url: string) => String(url || '').trim().replace(/([?&](?:key|token|api_key|apiKey|apikey)=)[^&]*/gi, '$1***');
const 拆曾用名 = (raw: unknown): string[] => String(raw ?? '').split(/[、,，；;/|]/).map(s => s.trim()).filter(Boolean);
function resolveRenamedNpc(newData: 彼方数据, name: string, card: Record<string, any> | undefined, playerName: string | null) {
    const rawAlias = String(card?.['曾用名'] ?? '').trim();
    if (rawAlias && !newData.NPC[name]) {
        const matched = 拆曾用名(rawAlias).find(旧名 => 旧名 !== name && 旧名 !== playerName && Boolean(newData.NPC[旧名]));
        if (matched) {
            console.info(`[彼方] NPC改名合并: ${matched} → ${name}, 旧卡状态并入新卡`);
            const oldCard = newData.NPC[matched];
            delete newData.NPC[matched];
            newData.名单 = newData.名单.map((n: string) => (n === matched ? name : n));
            return { name, oldCard, oldName: matched };
        }
    }
    return { name, oldCard: newData.NPC[name], oldName: undefined as string | undefined };
}

export type 更新摘要 = { 更新: string[]; 移除: string[]; 已故: string[]; 跳过: string[]; 未回票: Record<string, string[]>; 唤醒?: string[]; };
export type 更新结果 = { 数据: 彼方数据; 摘要: 更新摘要 };
type 已故条目 = { 名: string; 原因: string; 时间: string };

function 归一已故NPC(raw: unknown): 已故条目[] {
    if (!raw || typeof raw !== 'object') return [];
    const 取文本 = (v: unknown) => (typeof v === 'string' || typeof v === 'number') ? String(v).trim() : '';
    const 按名 = new Map<string, 已故条目>();
    const 写入 = (rawName: unknown, val: unknown) => {
        const obj = val && typeof val === 'object' && !Array.isArray(val) ? val as Record<string, unknown> : null;
        const 名 = 取文本(rawName ?? obj?.['名字'] ?? obj?.['名称'] ?? obj?.['name'] ?? obj?.['姓名']);
        if (!名) return;
        const 原因 = 取文本(obj ? (obj['死亡原因'] ?? obj['死因'] ?? obj['原因']) : val);
        const 时间 = 取文本(obj ? (obj['死亡时间'] ?? obj['时间']) : '');
        const 已有 = 按名.get(名);
        if (已有) { if (原因) 已有.原因 = 原因; if (时间) 已有.时间 = 时间; }
        else 按名.set(名, { 名, 原因, 时间 });
    };
    if (Array.isArray(raw)) {
        for (const item of raw) {
            if (typeof item === 'string') 写入(item, '');
            else if (item && typeof item === 'object' && !Array.isArray(item)) 写入(undefined, item);
        }
    } else {
        for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
            if (val !== false) 写入(key, typeof val === 'string' || (val && typeof val === 'object' && !Array.isArray(val)) ? val : '');
        }
    }
    return [...按名.values()];
}

function applyUpdate(data: 彼方数据, parsed: Record<string, any> | null, playerName: string | null = null, autoTrack = true, 生理监测 = true, subPhysioParsed: Record<string, any> | null = null, inSceneHint: readonly string[] = [], 生理走副接口 = false, 本轮楼层?: number, 节流跳过名单?: ReadonlySet<string>): 更新结果 {
    const 本轮时刻 = Date.now();
    const newData: 彼方数据 = { ...data, 名单: [...data.名单], NPC: _.cloneDeep(data.NPC), 统计: { ...data.统计 } };
    const 摘要: 更新摘要 = { 更新: [], 移除: [], 已故: [], 跳过: [], 未回票: {} };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { 数据: newData, 摘要 };
    const 新区间 = parseStoryTimeRange(parsed['剧情时间']), 旧区间 = parseStoryTimeRange(data.剧情时间);
    let storyTimeText = 新区间.text;
    if (storyTimeText && (新区间.endTs !== null || 旧区间.endTs === null)) newData.剧情时间 = storyTimeText;
    else if (storyTimeText) { console.warn(`[彼方] 本轮剧情时间无法解析("${storyTimeText}"), 已保留旧时间基准: ${String(data.剧情时间 ?? '')}`); storyTimeText = String(data.剧情时间 ?? ''); }
    else console.warn('[彼方] AI 输出缺少"剧情时间": 本轮跳过跨度补写(无时间基准), 生理周期推进沿用旧基准');
    const isTrackedNpc = (name: string) => newData.名单.includes(name) || !!newData.NPC[name], 同场集 = new Set(inSceneHint);
    const hasTrackedAlias = (card: Record<string, any> | undefined, name: string) =>
        拆曾用名(card?.['曾用名']).some(旧名 => 旧名 !== name && 旧名 !== playerName && isTrackedNpc(旧名));
    const skippedNewNpcs: string[] = [], updatedNames: string[] = [];
    const 旧卡表: Record<string, Record<string, any> | undefined> = {}, 未回票记录: Record<string, string[]> = {};
    const 立场汇总 = { 非恋爱人数: 0, 收到事件人数: 0, 变更人数: 0, 缺依据: 0, 非法: 0 };
    const 合并一张卡 = (名字: string, 旧卡: Record<string, any> | undefined, 新卡: Record<string, any>, 原名?: string) => {
        const 诊断 = 新建台账诊断(), 立场诊断 = 新建立场诊断(), 旧台账 = 读取台账(旧卡?.['未完成事项']);
        const 需核对 = new Set(待核对事务(旧台账, storyTimeText).map(项 => 项.编号));
        const 未回票 = 未回票编号(旧台账, 新卡?.['未完成事项']).filter(编号 => 需核对.has(编号));
        const 本轮同场 = 同场集.has(名字)
            || (!!原名 && 同场集.has(原名))
            || 拆曾用名(旧卡?.['曾用名']).some(n => 同场集.has(n))
            || 拆曾用名(新卡?.['曾用名']).some(n => 同场集.has(n));
        const 合并后 = 合并(旧卡, 新卡, { 剧情时间: storyTimeText, 写入: '增量', 空值: '跳过', 钩子: '全部', 生理关闭: !生理监测, 主角名: playerName ?? '', 立场诊断, 本轮同场, 本轮时刻, 本轮楼层, npc名: 名字 }, 诊断);
        // 累计停滞追踪：位置严格判异，当前在做/当前状态过滤同义改写；老卡没有该键时从本轮开始计
        const 旧变化时刻 = String(旧卡?.[核心变化时刻键] ?? '').trim();
        const 核心有变 = !旧卡
            || String(旧卡?.['位置'] ?? '').trim() !== String(合并后?.['位置'] ?? '').trim()
            || ['当前在做', '当前状态'].some(k => 是实质文本变化(旧卡?.[k], 合并后?.[k]));
        if (核心有变 || !旧变化时刻) {
            if (storyTimeText) 合并后[核心变化时刻键] = storyTimeText;
            else if (旧变化时刻) 合并后[核心变化时刻键] = 旧变化时刻;
        } else {
            合并后[核心变化时刻键] = 旧变化时刻;
        }
        // 目标/暗线变化时刻追踪：暗线严格判异，当前目标过滤同义改写；老卡缺少该键时从本轮开始计
        const 旧目标时刻 = String(旧卡?.[目标变化时刻键] ?? '').trim();
        const 目标有变 = !旧卡
            || String(旧卡?.['暗线账本'] ?? '').trim() !== String(合并后?.['暗线账本'] ?? '').trim()
            || 是实质文本变化(旧卡?.['当前目标'], 合并后?.['当前目标']);
        if (目标有变 || !旧目标时刻) {
            if (storyTimeText) 合并后[目标变化时刻键] = storyTimeText;
            else if (旧目标时刻) 合并后[目标变化时刻键] = 旧目标时刻;
        } else {
            合并后[目标变化时刻键] = 旧目标时刻;
        }
        const 原已照面 = String(旧卡?.[已照面键] ?? '').trim();
        if (本轮同场 || 是恋爱对象(合并后) || ['相熟', '交好', '亲近'].includes(String(合并后[立场档键] ?? ''))) {
            合并后[已照面键] = '是';
        } else if (!旧卡) {
            合并后[已照面键] = '否';
        } else if (原已照面) {
            合并后[已照面键] = 原已照面;
        }
        if (!是恋爱对象(合并后)) {
            立场汇总.非恋爱人数++;
            const 原始事件 = 新卡?.['立场事件'];
            if (Array.isArray(原始事件) ? 原始事件.length > 0 : (原始事件 !== undefined && 原始事件 !== null && String(原始事件).trim() !== '')) 立场汇总.收到事件人数++;
            if (String(旧卡?.[立场值键] ?? '') !== String(合并后?.[立场值键] ?? '')) 立场汇总.变更人数++;
            立场汇总.缺依据 += 立场诊断.缺依据;
            立场汇总.非法 += 立场诊断.表外类型.length + (立场诊断.非法丢弃 ?? 0);
        }
        const 新台账 = 读取台账(合并后?.['未完成事项']);
        const 作废无原因 = 新台账.filter(t => t.状态 === '已作废' && !t.结果 && 旧台账.find(旧 => 旧.编号 === t.编号)?.状态 !== '已作废');
        if (作废无原因.length > 0) console.info(`[彼方] NPC「${名字}」本轮 ${作废无原因.length} 条事务收成"已作废"但没写原因(账上只有状态, 没有"为什么"): ${作废无原因.map(t => t.编号).join('/')}`);
        if (诊断.重复丢弃 > 0) console.info(`[彼方] NPC「${名字}」本轮 ${诊断.重复丢弃} 条载荷因内容重复被丢弃(其中 ${诊断.重复命中终态} 条命中终态条目)`);
        if (诊断.复活拦截.length > 0) console.warn(`[彼方] NPC「${名字}」${诊断.复活拦截.join('/')} 收到"改回进行中"的重复内容载荷, 已忽略(内容重抄只许收束; 要重开请用编号指名或面板按钮)`);
        if (诊断.相对锚.length > 0) console.info(`[彼方] NPC「${名字}」新事务内容仍是相对时间词且无绝对日期(时间锚纪律): ${诊断.相对锚.join(' / ')}`);
        if (未回票.length > 0) {
            未回票记录[名字] = 未回票;
            console.warn(`[彼方] NPC「${名字}」${旧台账.filter(t => t.状态 === '进行中').length} 条进行中里有 ${未回票.length} 条本轮未表态(注入侧已标"待确认"): ${未回票.join('/')}`);
        }
        const 本轮变动 = 新台账.flatMap(t => {
            const 旧 = 旧台账.find(x => x.编号 === t.编号);
            return !旧 ? [`${t.编号}:新增`] : 旧.状态 !== t.状态 ? [`${t.编号}:${t.状态}`] : [];
        });
        if (本轮变动.length > 0) 合并后['未完成事项变动'] = 本轮变动.join(';');
        else if (合并后?.['未完成事项变动'] !== undefined) delete 合并后['未完成事项变动'];
        return 合并后;
    };
    const deceasedEntries = 归一已故NPC(parsed['已故NPC']);
    const deceasedSet = new Set<string>();
    for (const entry of deceasedEntries) {
        deceasedSet.add(entry.名);
        const 目标名 = newData.NPC[entry.名]
            ? entry.名
            : Object.entries(newData.NPC).find(([, c]) => 拆曾用名(c?.['曾用名']).includes(entry.名))?.[0];
        if (目标名) {
            deceasedSet.add(目标名);
            for (const alias of 拆曾用名(newData.NPC[目标名]?.['曾用名'])) deceasedSet.add(alias);
        }
    }
    // 阶段 1：主角剔除、autoTrack、防诈尸与改名迁移
    const 待合并列表: Array<{ name: string; oldName?: string; oldCard: Record<string, any> | undefined; card: Record<string, any>; isNew: boolean }> = [];
    for (const { 名: name, 卡: card } of 认出NPC(parsed)) {
        if (playerName && name === playerName) {
            delete newData.NPC[name];
            newData.名单 = newData.名单.filter((n: string) => n !== name);
            continue;
        }
        if (!autoTrack && !isTrackedNpc(name) && !hasTrackedAlias(card, name)) { skippedNewNpcs.push(name); continue; }
        const 匹配已故别名 = !newData.NPC[name] ? 拆曾用名(card?.['曾用名']).find(旧名 => 旧名 !== name && 旧名 !== playerName && 是已故(newData.NPC[旧名])) : undefined;
        if (是已故(newData.NPC[name]) || 匹配已故别名) { console.info(`[彼方] NPC「${是已故(newData.NPC[name]) ? name : 匹配已故别名}」已故，忽略模型本轮返回的状态卡覆盖`); continue; }
        const resolved = resolveRenamedNpc(newData, name, card, playerName);
        if (是已故(resolved.oldCard)) { console.info(`[彼方] NPC「${resolved.name}」已故，忽略模型本轮返回的状态卡覆盖`); continue; }
        const 新卡 = { ...card };
        const 旧暗线 = String(resolved.oldCard?.['暗线账本'] ?? '').trim();
        const 是结构化暗线 = /计划[:：]|阶段[:：]/.test(旧暗线);
        if (resolved.oldCard && 是结构化暗线 && 新卡['暗线账本'] !== undefined && !String(新卡['暗线账本'] ?? '').trim() && !/收尾|完成|作废|放弃|结束|办结|了结/.test(旧暗线)) {
            delete 新卡['暗线账本'];
            console.warn(`[彼方] NPC「${resolved.name}」试图清空进行中的暗线账本(旧值未含收尾/完成/作废等收束词)，已忽略本次清空、保留旧账本`);
        }
        待合并列表.push({ name: resolved.name, oldName: resolved.oldName, oldCard: resolved.oldCard, card: 新卡, isNew: !resolved.oldCard });
    }
    // 阶段 1.5：生理副模型白名单交集
    const 副模型对齐补丁: Record<string, Record<string, any>> = {};
    if (生理监测 && subPhysioParsed && typeof subPhysioParsed === 'object' && !Array.isArray(subPhysioParsed)) {
        const 名称索引 = new Map<string, string>(), 本轮新建集合 = new Set<string>();
        const 登记权威名 = (authName: string, cardA?: Record<string, any>, cardB?: Record<string, any>) => {
            if (!authName || deceasedSet.has(authName) || 是已故(cardA) || 是已故(cardB)) return;
            名称索引.set(authName, authName);
            for (const alias of [...拆曾用名(cardA?.['曾用名']), ...拆曾用名(cardB?.['曾用名'])]) {
                if (alias && !名称索引.has(alias)) 名称索引.set(alias, authName);
            }
        };
        for (const [n, c] of Object.entries(newData.NPC)) 登记权威名(n, c);
        for (const item of 待合并列表) {
            登记权威名(item.name, item.oldCard, item.card);
            if (item.isNew && !deceasedSet.has(item.name)) 本轮新建集合.add(item.name);
        }
        Object.assign(副模型对齐补丁, 对齐副模型生理补丁(subPhysioParsed, { 名称索引, 本轮新建集合 }));
    }
    // 阶段 2：单遍合并（含生理副模型补丁）
    const 主模型已合 = new Set<string>();
    const 执行合并 = (name: string, oldCard: Record<string, any> | undefined, inputCard: Record<string, any>, oldName?: string) => {
        newData.NPC[name] = 合并一张卡(name, oldCard, inputCard, oldName);
        旧卡表[name] = oldCard;
        updatedNames.push(name);
    };
    for (const item of 待合并列表) {
        const subPatch = 副模型对齐补丁[item.name];
        let baseCard = item.card;
        if (生理走副接口) {
            baseCard = { ...item.card };
            for (const k of 允许副模型字段) delete baseCard[k];
            delete baseCard['身体参考'];
        }
        执行合并(item.name, item.oldCard, subPatch ? { ...baseCard, ...subPatch } : baseCard, item.oldName);
        主模型已合.add(item.name);
        if (!newData.名单.includes(item.name)) newData.名单.push(item.name);
    }
    if (生理监测) {
        for (const [targetName, subPatch] of Object.entries(副模型对齐补丁)) {
            if (主模型已合.has(targetName) || deceasedSet.has(targetName)) continue;
            const existingCard = newData.NPC[targetName];
            if (existingCard && !是已故(existingCard)) 执行合并(targetName, existingCard, subPatch);
        }
    }
    const deceasedNpcs: string[] = [];
    for (const entry of deceasedEntries) {
        const 匹配名 = newData.NPC[entry.名]
            ? entry.名
            : Object.entries(newData.NPC).find(([, c]) => 拆曾用名(c?.['曾用名']).includes(entry.名))?.[0];
        const card = 匹配名 ? newData.NPC[匹配名] : undefined;
        if (!card || !匹配名) continue;
        const wasDeceased = 是已故(card);
        card[已故键] = '是';
        card[死亡原因键] = entry.原因 || String(card[死亡原因键] ?? '').trim() || '';
        card[死亡时间键] = entry.时间 || String(card[死亡时间键] ?? '').trim() || newData.剧情时间 || data.剧情时间 || '';
        if (休眠键 in card) delete card[休眠键];
        if (!wasDeceased) deceasedNpcs.push(匹配名);
    }
    // 后置遍：本轮新变成「已完成 + 幕后」的事务，回写对方的「人际关系」
    const 回写记录: string[] = [];
    for (const 名 of updatedNames) {
        const 新卡 = newData.NPC[名];
        if (!新卡) continue;
        const 旧已办 = new Set(读取台账(旧卡表[名]?.['未完成事项'])
            .filter((t: 幕后事务) => t.状态 === '已完成' && t.完成方式 === '幕后').map((t: 幕后事务) => t.编号));
        for (const 事务 of 读取台账(新卡['未完成事项'])) {
            if (事务.状态 !== '已完成' || 事务.完成方式 !== '幕后' || 旧已办.has(事务.编号)) continue;
            const 对方 = String(事务.对方 ?? '').trim();
            const 目标卡 = 对方 && 对方 !== 名 ? newData.NPC[对方] : undefined;
            if (!目标卡 || 是已故(目标卡)) continue;
            const 原关系 = 目标卡['人际关系'], 原串 = String(原关系 ?? '');
            const 近况 = `${事务.结果 || 事务.内容}（和${名}一起）`;
            let 新关系 = 回写人际近况(原关系, 名, 近况);
            if (新关系 === 原串) {
                for (const 旧名 of 拆曾用名(新卡['曾用名'])) {
                    if (旧名 !== 名 && (新关系 = 回写人际近况(原关系, 旧名, 近况)) !== 原串) break;
                }
            }
            if (新关系 === 原串) continue;
            目标卡['人际关系'] = 新关系;
            回写记录.push(`${名} → ${对方}`);
        }
    }
    if (回写记录.length > 0) console.info(`[彼方] 幕后完成回写「人际关系」: ${回写记录.join('、')}`);
    const 互动结果 = 应用后台互动(newData, parsed['后台互动'], storyTimeText, inSceneHint, data.NPC, 本轮楼层);
    const 互动唤醒集 = new Set(互动结果.唤醒);
    // ⚠ 零截断纪律：条目**不按字符数砍**（砍半句 = 意思变了，下一轮「暗线行动簿·历史」再喂回模型就是错的）。
    //   长度是提示词里的写作目标（每条 ≤100 字），代码只做 trim / 去空 / 精确去重 / 留末 12 条。
    const 新行动 = Array.isArray(parsed['暗线行动']) ? parsed['暗线行动'].map((s: unknown) => String(s ?? '').trim()).filter(Boolean) : [];
    if (parsed['暗线行动'] !== undefined && !Array.isArray(parsed['暗线行动'])) console.warn('[彼方] 暗线行动 应为字符串数组, 已忽略本轮');
    if (新行动.length > 0 || Array.isArray(data.暗线行动簿)) newData.暗线行动簿 = [...new Set([...(data.暗线行动簿 ?? []), ...新行动])].slice(-12);
    if (立场汇总.非恋爱人数 > 0) {
        const 丢弃总数 = 立场汇总.缺依据 + 立场汇总.非法;
        const 丢弃明细 = 丢弃总数 > 0 ? `（缺依据 ${立场汇总.缺依据} / 非法 ${立场汇总.非法}）` : '（缺依据/非法）';
        console.info(`[彼方] 立场汇总（非恋爱 ${立场汇总.非恋爱人数} 人）：收到立场事件 ${立场汇总.收到事件人数} 人 / 变更立场值 ${立场汇总.变更人数} 人 / 丢弃 ${丢弃总数} 条${丢弃明细}`);
    }
    if (skippedNewNpcs.length > 0) console.info(`[彼方] 「自动建档」已关闭, 本次跳过新角色(未建档): ${skippedNewNpcs.join('、')}`);
    if (生理监测 && (!生理走副接口 || subPhysioParsed !== null)) {
        for (const 名 of newData.名单 ?? []) {
            const 卡 = newData.NPC[名];
            if (!卡 || 是休眠(卡) || 是已故(卡)) continue;
            const 有生理 = PHYSIO_FIELDS.some(f => 卡[f] !== undefined && 卡[f] !== null && String(卡[f] ?? '').trim() !== '');
            const 已判 = String(卡[生理已检键] ?? '').trim();
            if (有生理) {
                卡[生理已检键] = '是';
                delete 卡[生理空检键];
            } else if (已判 === '是' || 已判 === '不适用') {
                delete 卡[生理空检键];
            } else {
                const 次数 = Number(卡[生理空检键] ?? 0);
                const 下一轮 = (Number.isFinite(次数) ? Math.max(0, 次数) : 0) + 1;
                if (下一轮 >= 2) {
                    卡[生理已检键] = '不适用';
                    delete 卡[生理空检键];
                } else {
                    卡[生理空检键] = 下一轮;
                }
            }
        }
    }
    const notUpdatedNpcs = newData.名单.filter((n: string) => !updatedNames.includes(n) && !deceasedNpcs.includes(n) && !是休眠(newData.NPC[n]) && !是已故(newData.NPC[n]) && !节流跳过名单?.has(n) && !互动唤醒集.has(n));
    if (notUpdatedNpcs.length > 0) console.warn(`[彼方] 以下已追踪NPC本次整卡未返回(状态保持旧值, 剧情已推进时可能漏更新): ${notUpdatedNpcs.join('、')}`);
    newData.统计.更新次数 = (newData.统计.更新次数 ?? 0) + 1;
    newData.统计.最后更新 = 本轮时刻;
    return { 数据: newData, 摘要: { 更新: updatedNames, 移除: [], 已故: deceasedNpcs, 跳过: skippedNewNpcs, 未回票: 未回票记录, ...(互动结果.唤醒.length > 0 ? { 唤醒: 互动结果.唤醒 } : {}) } };
}

export { applyUpdate, maskBaseUrl };
