// 把模型的输出变成新的状态数据(候选2 拆出来的第二块)。
// 这一段以前和"取料/请求/收尾"一起挤在 updateNpcStates 里:
//   字段合并(已独立成 卡合并.ts) / 改名归并(resolveRenamedNpc) / 统计与移除(applyUpdate),
//   以及一件只服务于它们的小工具(接口地址脱敏; 剧情时间提示已随取料搬进 聊天取料.ts)。
// 它们不碰平台(不需要宿主), 只做纯数据变换 —— 所以能单独读、单独验证。

import { 合并, 回写人际近况 } from './卡合并';
import { 是休眠, 已故键, 死亡原因键, 死亡时间键, 休眠键, 是已故, 是恋爱对象 } from './卡字段';
import { 新建立场诊断, 立场值键 } from './立场规则';
import { parseStoryTimeRange } from './剧情时间';
import { 认出NPC } from './模型请求';
import { 对齐副模型生理补丁 } from './生理副模型';
import { 读取台账, 未回票编号, 新建台账诊断, 待核对事务 } from './事务台账';
import type { 幕后事务 } from './事务台账';
import type { 彼方数据 } from './快照';
// 2026-11-14: lodash 是 webpack externals 注入的全局（webpack.config.ts:4），不在 auto-imports 里 ——
// 一旦把 no-undef 开成 error 就会报悬空，所以显式写出来（default 形式，与 设置.ts 一致）。
import _ from 'lodash';

/** 脱敏接口地址(隐藏地址中可能携带的 token/key 查询参数), 用于错误日志。
 *  这行注释原先落在 update.ts 的 updateNpcStates 头上(从导出脚本还原时串了行, 文档挂到了它不描述的函数上), 这里归位。 */
function maskBaseUrl(url: string) {
    const value = String(url || '').trim();
    return value.replace(/([?&](?:key|token|api_key|apiKey|apikey)=)[^&]*/gi, '$1***');
}
function 拆曾用名(raw: unknown): string[] {
    return String(raw ?? '').split(/[、,，；;/|]/).map(s => s.trim()).filter(Boolean);
}

/**
 * 处理 NPC 改名合并: AI 输出状态卡时若带「曾用名」, 且该曾用名正好是已建档的旧卡 key,
 * 说明正文揭示了同一角色的真实姓名(如"林姐"→"林淑仪")。此时:
 * - 把旧卡内容作为合并基底(合并 的 旧卡), 新卡字段覆盖旧卡 → 状态连续不割裂
 * - 删除旧卡 key, 名单同步用新名替换旧名, 避免两张卡并存/名单重复
 * 返回 { name, oldCard } 供调用方 合并 使用; 无改名时返回原 name + 原旧卡。
 */
function resolveRenamedNpc(newData: 彼方数据, name: string, card: Record<string, any> | undefined, playerName: string | null): { name: string; oldCard: Record<string, any> | undefined } {
    const rawAlias = String(card?.['曾用名'] ?? '').trim();
    if (rawAlias && !newData.NPC[name]) {
        const aliases = 拆曾用名(rawAlias);
        const matched = aliases.find(旧名 => 旧名 !== name && 旧名 !== playerName && Boolean(newData.NPC[旧名]));
        if (matched) {
            console.info(`[彼方] NPC改名合并: ${matched} → ${name}, 旧卡状态并入新卡`);
            const oldCard = newData.NPC[matched];
            delete newData.NPC[matched];
            newData.名单 = newData.名单.map((n: string) => (n === matched ? name : n));
            return { name, oldCard };
        }
    }
    return { name, oldCard: newData.NPC[name] };
}

/**
 * `applyUpdate` 的**临时输出**(调用方传一个空对象进来收, 不落库、不进快照):
 * `未回票` = 本轮每个 NPC 里没被模型过问的「进行中」编号, 供世界书注入当轮加"（未表态，待确认）"。
 * 为什么用出参而不是挂在返回值上: `newData` 会整体写进楼层快照, 任何挂上去的临时数据都会**持久化**;
 * 而这个标记的正确寿命只有一轮(换聊天/重写世界书时就该消失)。
 */
/**
 * 本轮**实际发生了什么** —— 由 applyUpdate 一处算出, 供日志页 / 提示 / 世界书注入消费。
 * 以前这件事由调用方(update.ts)拿着 parsed 再走一遍来推, 于是"什么算一次更新"有两张分类表;
 * 现在只有这一份。
 */
export type 更新摘要 = {
    /** 实际合并进数据的 NPC(含改名后的新名) */
    更新: string[];
    /** 本轮被移除的 NPC */
    移除: string[];
    /** 本轮新标为已故的 NPC */
    已故: string[];
    /** 自动建档关闭时被跳过的新角色 */
    跳过: string[];
    /** 本轮没被模型过问的「进行中」事务编号(逐轮临时, 不落库) */
    未回票: Record<string, string[]>;
};
export type 更新结果 = { 数据: 彼方数据; 摘要: 更新摘要 };

function 空摘要(): 更新摘要 {
    return { 更新: [], 移除: [], 已故: [], 跳过: [], 未回票: {} };
}

type 已故条目 = { 名: string; 原因: string; 时间: string };

/** 容错归一化模型顶层上报的「已故NPC」：兼容对象映射、对象数组与字符串数组；原因与时间零截断 */
function 归一已故NPC(raw: unknown): 已故条目[] {
    if (!raw || typeof raw !== 'object')
        return [];
    const 取文本 = (v: unknown): string => (typeof v === 'string' || typeof v === 'number') ? String(v).trim() : '';
    const 按名 = new Map<string, 已故条目>();
    const 写入 = (rawName: unknown, rawReason: unknown, rawTime: unknown) => {
        const 名 = 取文本(rawName);
        if (!名)
            return;
        const 原因 = 取文本(rawReason);
        const 时间 = 取文本(rawTime);
        const 已有 = 按名.get(名);
        if (已有) {
            if (原因)
                已有.原因 = 原因;
            if (时间)
                已有.时间 = 时间;
        }
        else {
            按名.set(名, { 名, 原因, 时间 });
        }
    };
    if (Array.isArray(raw)) {
        for (const item of raw) {
            if (typeof item === 'string') {
                写入(item, '', '');
            }
            else if (item && typeof item === 'object' && !Array.isArray(item)) {
                const obj = item as Record<string, unknown>;
                写入(
                    obj['名字'] ?? obj['名称'] ?? obj['name'] ?? obj['姓名'],
                    obj['死亡原因'] ?? obj['死因'] ?? obj['原因'],
                    obj['死亡时间'] ?? obj['时间'],
                );
            }
        }
    }
    else {
        for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
            if (val === false)
                continue;
            if (typeof val === 'string') {
                写入(key, val, '');
            }
            else if (val && typeof val === 'object' && !Array.isArray(val)) {
                const obj = val as Record<string, unknown>;
                写入(
                    key,
                    obj['死亡原因'] ?? obj['死因'] ?? obj['原因'],
                    obj['死亡时间'] ?? obj['时间'],
                );
            }
            else {
                写入(key, '', '');
            }
        }
    }
    return [...按名.values()];
}

/**
 * 把 AI 输出合并进数据。
 *
 * **参数顺序注意**: 2026-11-14 起去掉了从未被读的 `timeJump`(时间跳跃在提示词层生效:
 * 更新输入.ts → buildPrompts → `时间跳跃: ...`, 与本函数无关)。按**位置**传参的调用点
 * 需要同步去掉那一位, 否则后面的实参会整体左移(`autoTrack` 会收到 `null`, 等价于"自动建档关闭")。
 */
function applyUpdate(data: 彼方数据, parsed: Record<string, any> | null, playerName: string | null = null, autoTrack = true, 生理监测 = true, subPhysioParsed: Record<string, any> | null = null): 更新结果 {
    const newData: 彼方数据 = {
        ...data,
        名单: [...data.名单],
        NPC: _.cloneDeep(data.NPC),
        统计: { ...data.统计 },
    };
    const 摘要 = 空摘要();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        return { 数据: newData, 摘要 };
    const storyRange = parseStoryTimeRange(parsed['剧情时间']);
    const storyTimeText = storyRange.text;
    if (!storyTimeText) {
        // AI 完全省略"剧情时间"时不能静默通过: 生理推进失去基准, 下一轮的**跨度补写**也会失去基准。
        // 这里要明确说出"跳过", 而不是只说"用旧基准" —— 旧基准会让跨度算成 0,
        // 模型就会以为"刚刚才过", 比不算更糟(批1·A2 的负判据)。
        console.warn('[彼方] AI 输出缺少"剧情时间": 本轮跳过跨度补写(无时间基准), 生理周期推进沿用旧基准');
    }
    if (storyTimeText)
        newData.剧情时间 = storyTimeText;
    // 谁是 NPC、卡在哪: 由 模型请求.认出NPC 一处认(新旧两种输出格式都在那边兼容)
    // 「自动建档」关闭时: 只允许合并**已追踪**的 NPC(名单内或已有卡), AI 返回的新角色一律跳过——
    // 已有卡但不在名单的(如改名后的新键)仍放行, 由 resolveRenamedNpc 的改名合并逻辑处理
    const isTrackedNpc = (name: string) => newData.名单.includes(name) || !!newData.NPC[name];
    const skippedNewNpcs: string[] = [];
    const updatedNames: string[] = [];
    /** 本轮每个被合并 NPC 的**旧卡**(改名后按新名索引) —— 后置遍要用它判断"这条是不是本轮才办完的"。
     *  不能在后置遍里现查 `data.NPC[名]`: 改名的 NPC 在旧数据里是**旧名**那个键, 现查会查不到。 */
    const 旧卡表: Record<string, Record<string, any> | undefined> = {};
    /** 本轮每个 NPC 的未回票编号(逐轮临时, 只进摘要, 不落库) */
    const 未回票记录: Record<string, string[]> = {};
    /** 本轮非恋爱 NPC 的立场结算汇总（仅用于末尾一行诊断日志，区分“模型未报”与“被规则拦截”） */
    const 立场汇总 = { 非恋爱人数: 0, 收到事件人数: 0, 变更人数: 0, 缺依据: 0, 非法: 0 };
    /**
     * 合并一张卡, 并把台账层的三条**静默路径**汇总成日志(每轮每 NPC 至多三行)。
     * 为什么必须留痕: 这三条路径过去全是无声的——载荷被丢(内容重复)、改动被吞(重抄+改状态)、
     * 条目根本没被过问(缺席即继续)。出问题时无从查起, 而"看不见"本身会掩盖模型服从度的真相。
     */
    const 合并一张卡 = (名字: string, 旧卡: Record<string, any> | undefined, 新卡: Record<string, any>) => {
        const 诊断 = 新建台账诊断();
        const 立场诊断 = 新建立场诊断();
        const 旧台账 = 读取台账(旧卡?.['未完成事项']);
        // 只有"待核对"(明确约定日期已过)的进行中才要求表态; 无具体日期/未到期承诺没变化不回是正常的
        const 需核对 = new Set(待核对事务(旧台账, storyTimeText).map(项 => 项.编号));
        const 未回票 = 未回票编号(旧台账, 新卡?.['未完成事项']).filter(编号 => 需核对.has(编号));
        const 合并后 = 合并(旧卡, 新卡, { 剧情时间: storyTimeText, 写入: '增量', 空值: '跳过', 钩子: '全部', 生理关闭: !生理监测, 主角名: playerName ?? '', 立场诊断 }, 诊断);
        if (!是恋爱对象(合并后)) {
            立场汇总.非恋爱人数++;
            const 原始事件 = 新卡?.['立场事件'];
            const 有立场载荷 = Array.isArray(原始事件)
                ? 原始事件.length > 0
                : (原始事件 !== undefined && 原始事件 !== null && String(原始事件).trim() !== '');
            if (有立场载荷)
                立场汇总.收到事件人数++;
            if (String(旧卡?.[立场值键] ?? '') !== String(合并后?.[立场值键] ?? ''))
                立场汇总.变更人数++;
            立场汇总.缺依据 += 立场诊断.缺依据;
            立场汇总.非法 += 立场诊断.表外类型.length + (立场诊断.非法丢弃 ?? 0);
        }
        // v3.1 温度计: 本轮**新变成**"已作废"、账上却没留下任何理由的条目(§2-3 要求作废必带原因)。
        // 只计数不改行为——死活仍是模型的语义裁决, 代码不拦, 但"作废时到底给没给理由"从此看得见。
        // 为什么不塞进 台账诊断: 那个结构的形状被用例逐字段深比对钉着, 而这条能完全由前后台账推出来。
        const 作废无原因 = 读取台账(合并后?.['未完成事项']).filter(事务 =>
            事务.状态 === '已作废' && !事务.结果
            && 旧台账.find(旧 => 旧.编号 === 事务.编号)?.状态 !== '已作废');
        if (作废无原因.length > 0)
            console.info(`[彼方] NPC「${名字}」本轮 ${作废无原因.length} 条事务收成"已作废"但没写原因(账上只有状态, 没有"为什么"): ${作废无原因.map(事务 => 事务.编号).join('/')}`);
        if (诊断.重复丢弃 > 0)
            console.info(`[彼方] NPC「${名字}」本轮 ${诊断.重复丢弃} 条载荷因内容重复被丢弃(其中 ${诊断.重复命中终态} 条命中终态条目)`);
        if (诊断.复活拦截.length > 0)
            console.warn(`[彼方] NPC「${名字}」${诊断.复活拦截.join('/')} 收到"改回进行中"的重复内容载荷, 已忽略(内容重抄只许收束; 要重开请用编号指名或面板按钮)`);
        if (诊断.相对锚.length > 0)
            console.info(`[彼方] NPC「${名字}」新事务内容仍是相对时间词且无绝对日期(时间锚纪律): ${诊断.相对锚.join(' / ')}`);
        if (未回票.length > 0) {
            未回票记录[名字] = 未回票;
            const 进行中条数 = 旧台账.filter(事务 => 事务.状态 === '进行中').length;
            console.warn(`[彼方] NPC「${名字}」${进行中条数} 条进行中里有 ${未回票.length} 条本轮未表态(注入侧已标"待确认"): ${未回票.join('/')}`);
        }
        // 本轮变动(隐藏字段, 只给面板看): 让"事实档案"能标出这一轮哪条承诺变了。
        // 形状固定为 "T3:已完成;T5:新增", 读侧按冒号/分号解析; 没有变动就删掉字段, 不留空串。
        const 本轮变动: string[] = [];
        for (const 事务 of 读取台账(合并后?.['未完成事项'])) {
            const 旧事务 = 旧台账.find(旧 => 旧.编号 === 事务.编号);
            if (!旧事务) {
                本轮变动.push(`${事务.编号}:新增`);
            }
            else if (旧事务.状态 !== 事务.状态)
                本轮变动.push(`${事务.编号}:${事务.状态}`);
        }
        if (本轮变动.length > 0)
            合并后['未完成事项变动'] = 本轮变动.join(';');
        else if (合并后?.['未完成事项变动'] !== undefined)
            delete 合并后['未完成事项变动'];
        return 合并后;
    };
    const removedNpcs: string[] = [];
    if (typeof parsed['移除NPC'] !== 'undefined') {
        removedNpcs.push(...(Array.isArray(parsed['移除NPC']) ? parsed['移除NPC'].map(String).filter(Boolean) : []));
    }
    const removedSet = new Set(removedNpcs);
    const deceasedEntries = 归一已故NPC(parsed['已故NPC']);
    const deceasedSet = new Set(deceasedEntries.map(e => e.名));

    // 阶段 1：先完成主角剔除、autoTrack、防诈尸、resolveRenamedNpc 改名迁移（尚未跑 合并一张卡 / 一致化生理），
    // 以便在存在生理副模型输出时，先用主模型最终存活 NPC 做权威白名单交集并入补丁，确保每张卡每轮只跑一遍 一致化生理。
    const 待合并列表: Array<{ name: string; oldCard: Record<string, any> | undefined; card: Record<string, any>; isNew: boolean }> = [];
    for (const { 名: name, 卡: card } of 认出NPC(parsed)) {
        // 主角: 跳过合并, 并清理误建的主角卡/名单项
        if (playerName && name === playerName) {
            delete newData.NPC[name];
            newData.名单 = newData.名单.filter((n: string) => n !== name);
            continue;
        }
        // 自动建档关闭: 新角色(未在名单且无卡)不建档不追踪, 记录后跳过
        if (!autoTrack && !isTrackedNpc(name)) {
            skippedNewNpcs.push(name);
            continue;
        }
        // 防诈尸护栏：更新前已故的角色（含多别名 曾用名 命中），在改名合并前拦截，防止先删旧卡再 continue 造成档案丢失
        const 匹配已故别名 = !newData.NPC[name]
            ? 拆曾用名(card?.['曾用名']).find(旧名 => 旧名 !== name && 旧名 !== playerName && 是已故(newData.NPC[旧名]))
            : undefined;
        if (是已故(newData.NPC[name]) || 匹配已故别名) {
            console.info(`[彼方] NPC「${是已故(newData.NPC[name]) ? name : 匹配已故别名}」已故，忽略模型本轮返回的状态卡覆盖`);
            continue;
        }
        const resolved = resolveRenamedNpc(newData, name, card, playerName);
        if (是已故(resolved.oldCard)) {
            console.info(`[彼方] NPC「${resolved.name}」已故，忽略模型本轮返回的状态卡覆盖`);
            continue;
        }
        待合并列表.push({ name: resolved.name, oldCard: resolved.oldCard, card: { ...card }, isNew: !resolved.oldCard });
    }

    // 阶段 1.5：生理副模型白名单交集（在 resolveRenamedNpc 之后、合并一张卡 / 一致化生理 之前并入）
    const 副模型对齐补丁: Record<string, Record<string, any>> = {};
    if (生理监测 && subPhysioParsed && typeof subPhysioParsed === 'object' && !Array.isArray(subPhysioParsed)) {
        const 名称索引 = new Map<string, string>();
        const 本轮新建集合 = new Set<string>();
        const 登记权威名 = (authName: string, cardA?: Record<string, any>, cardB?: Record<string, any>) => {
            if (!authName || removedSet.has(authName) || deceasedSet.has(authName))
                return;
            if (是已故(cardA) || 是已故(cardB))
                return;
            名称索引.set(authName, authName);
            for (const alias of [...拆曾用名(cardA?.['曾用名']), ...拆曾用名(cardB?.['曾用名'])]) {
                if (alias && !名称索引.has(alias))
                    名称索引.set(alias, authName);
            }
        };
        for (const [existingName, existingCard] of Object.entries(newData.NPC)) {
            登记权威名(existingName, existingCard);
        }
        for (const item of 待合并列表) {
            登记权威名(item.name, item.oldCard, item.card);
            if (item.isNew && !removedSet.has(item.name) && !deceasedSet.has(item.name))
                本轮新建集合.add(item.name);
        }
        Object.assign(副模型对齐补丁, 对齐副模型生理补丁(subPhysioParsed, { 名称索引, 本轮新建集合 }));
    }

    // 阶段 2：单遍 合并一张卡（含唯一一遍 一致化生理）
    const 主模型已合 = new Set<string>();
    for (const item of 待合并列表) {
        const subPatch = 副模型对齐补丁[item.name];
        const mergedInputCard = subPatch ? { ...item.card, ...subPatch } : item.card;
        newData.NPC[item.name] = 合并一张卡(item.name, item.oldCard, mergedInputCard);
        旧卡表[item.name] = item.oldCard;
        updatedNames.push(item.name);
        主模型已合.add(item.name);
        if (!newData.名单.includes(item.name))
            newData.名单.push(item.name);
    }
    // 已有存活 NPC 本轮主模型未返回、但副模型抽到明确生理补丁时，补跑唯一一遍 合并一张卡
    if (生理监测) {
        for (const [targetName, subPatch] of Object.entries(副模型对齐补丁)) {
            if (主模型已合.has(targetName) || removedSet.has(targetName) || deceasedSet.has(targetName))
                continue;
            const existingCard = newData.NPC[targetName];
            if (!existingCard || 是已故(existingCard))
                continue;
            newData.NPC[targetName] = 合并一张卡(targetName, existingCard, subPatch);
            旧卡表[targetName] = existingCard;
            updatedNames.push(targetName);
        }
    }
    for (const name of removedNpcs) {
        delete newData.NPC[name];
    }
    if (removedNpcs.length > 0) {
        newData.名单 = newData.名单.filter((name: string) => !removedNpcs.includes(name));
    }
    // 处理顶层「已故NPC」：仅作用于已存在角色，保留原有档案与名单项，写入已故标记/原因/时间（零截断）并与休眠互斥
    const deceasedNpcs: string[] = [];
    for (const entry of deceasedEntries) {
        const card = newData.NPC[entry.名];
        if (!card)
            continue;
        const wasDeceased = 是已故(card);
        const prevReason = String(card[死亡原因键] ?? '').trim();
        const prevTime = String(card[死亡时间键] ?? '').trim();
        card[已故键] = '是';
        card[死亡原因键] = entry.原因 || prevReason || '';
        card[死亡时间键] = entry.时间 || prevTime || newData.剧情时间 || data.剧情时间 || '';
        if (休眠键 in card)
            delete card[休眠键];
        if (!wasDeceased)
            deceasedNpcs.push(entry.名);
    }
    // ── 后置遍（2026-11-26, P11）：A 的事**幕后办完** → 回写 B 的「人际关系」 ──
    //
    // ⚠ **必须放在逐卡合并的循环之外。**
    //   `合并()` 是**单卡**函数, 它看不到 `newData` —— B 这一轮有没有被 AI 返回、
    //   B 卡叫什么名字, 它一概不知道。放进循环里就只能在"B 恰好也在本轮返回"时生效,
    //   而那正是最自然、最容易写出来的版本（N3 的变异就是它）。
    //
    // ⚠ **只认本轮新变成「已完成 + 幕后」的条目。**
    //   每轮重扫全部历史已办, 会把 B 的近况反复覆盖成同一句话 —— 看似幂等,
    //   但玩家手改过的近况会被下一轮悄悄冲掉（那是"我裁决过一次"被无声推翻）。
    //
    // ⚠ **回写只碰 `人际关系`。** 代码里没有"给 B 写 `未完成事项`"这条路（N1 的结构保证）:
    //   B 侧的计划不该由 A 的账本生成 —— 那是"生成", 本批明确不做。
    const 回写记录: string[] = [];
    for (const 名 of updatedNames) {
        const 新卡 = newData.NPC[名];
        if (!新卡)
            continue;
        const 旧已办 = new Set(读取台账(旧卡表[名]?.['未完成事项'])
            .filter((事务: 幕后事务) => 事务.状态 === '已完成' && 事务.完成方式 === '幕后')
            .map((事务: 幕后事务) => 事务.编号));
        for (const 事务 of 读取台账(新卡['未完成事项'])) {
            if (事务.状态 !== '已完成' || 事务.完成方式 !== '幕后')
                continue;
            if (旧已办.has(事务.编号))
                continue; // 上一轮就已经是幕后完成 → 不重复回写
            const 对方 = String(事务.对方 ?? '').trim();
            if (!对方 || 对方 === 名)
                continue;
            const 目标卡 = newData.NPC[对方];
            // B 本轮没被返回 / 已被移除 / 已故 / 根本不在名单 → 静默跳过。
            // A 的关闭**照常生效**(它已经在上面合并完了), 这里只是少了一次派生。
            if (!目标卡 || 是已故(目标卡))
                continue;
            const 原关系 = 目标卡['人际关系'];
            // 近况 = 结果（没有结果就用内容）+ "（和X一起）"。
            // ⚠ 用 `事务.结果 || 事务.内容`: 与 渲染台账 的 `结果 || 内容` 同一口径 ——
            //   幕后完成一般都有结果, 但缺结果时用内容也比写"已完成（未记结果）"更像人话。
            const 近况 = `${事务.结果 || 事务.内容}（和${名}一起）`;
            let 新关系 = 回写人际近况(原关系, 名, 近况);
            // 本轮 A 改过名时, B 的 `人际关系` 里很可能还是**旧名**那条
            // （`曾用名` 正是这个桥, 见 resolveRenamedNpc）。用旧名再试一次 ——
            // 否则改名那一轮的派生会静默丢掉, 而 B 卡上的旧名要等它自己下一轮才改。
            if (新关系 === String(原关系 ?? '')) {
                for (const 旧名 of 拆曾用名(新卡['曾用名'])) {
                    if (旧名 === 名)
                        continue;
                    新关系 = 回写人际近况(原关系, 旧名, 近况);
                    if (新关系 !== String(原关系 ?? ''))
                        break;
                }
            }
            // 逐字没变 = 没有这一条 / 这一条没有「，」/ 已经写过同样的近况 → 一个字节都不写
            if (新关系 === String(原关系 ?? ''))
                continue;
            目标卡['人际关系'] = 新关系;
            回写记录.push(`${名} → ${对方}`);
        }
    }
    if (回写记录.length > 0)
        console.info(`[彼方] 幕后完成回写「人际关系」: ${回写记录.join('、')}`);
    if (立场汇总.非恋爱人数 > 0) {
        const 丢弃总数 = 立场汇总.缺依据 + 立场汇总.非法;
        const 丢弃明细 = 丢弃总数 > 0 ? `（缺依据 ${立场汇总.缺依据} / 非法 ${立场汇总.非法}）` : '（缺依据/非法）';
        console.info(`[彼方] 立场汇总（非恋爱 ${立场汇总.非恋爱人数} 人）：收到立场事件 ${立场汇总.收到事件人数} 人 / 变更立场值 ${立场汇总.变更人数} 人 / 丢弃 ${丢弃总数} 条${丢弃明细}`);
    }
    // 自动建档关闭时, 提示本次被跳过的新角色(仅提示, 不影响其他更新)
    if (skippedNewNpcs.length > 0) {
        console.info(`[彼方] 「自动建档」已关闭, 本次跳过新角色(未建档): ${skippedNewNpcs.join('、')}`);
    }
    // 已追踪且未休眠/未已故、但本次整卡未被 AI 返回的 NPC: 警告(增量更新下核心四字段应每次必返, 整卡省略=状态停留旧值——
    // 休眠中/已故及本轮新标已故的 NPC 本来就不参与常规更新, 不算漏更新)
    const notUpdatedNpcs = newData.名单.filter((name: string) => !updatedNames.includes(name) && !removedNpcs.includes(name) && !deceasedNpcs.includes(name) && !是休眠(newData.NPC[name]) && !是已故(newData.NPC[name]));
    if (notUpdatedNpcs.length > 0) {
        console.warn(`[彼方] 以下已追踪NPC本次整卡未返回(状态保持旧值, 剧情已推进时可能漏更新): ${notUpdatedNpcs.join('、')}`);
    }
    newData.统计.更新次数 = (newData.统计.更新次数 ?? 0) + 1;
    newData.统计.最后更新 = Date.now();
    摘要.更新 = updatedNames;
    摘要.移除 = removedNpcs;
    摘要.已故 = deceasedNpcs;
    摘要.跳过 = skippedNewNpcs;
    摘要.未回票 = 未回票记录;
    return { 数据: newData, 摘要 };
}

export { applyUpdate, maskBaseUrl };
