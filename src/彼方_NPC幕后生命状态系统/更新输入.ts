import { klona } from 'klona';
import { buildUpdateMessages, buildOnSceneMessages, type 待回应交汇项, type 幕后阻力签, type 强制结账项 } from './prompts';
import { isDecisionApiActive, isPhysioSubApiActive, type 幕后自主度 } from './settings';
import { 执行前置决策路由, 格式化前置路由摘要, type 前置决策结果 } from './决策模型';
import { 名字出现, 上下文, 最近回复, 正文过滤, 时间提示, 补全中文月日时间, 追踪NPC } from './聊天取料';
import { 剧情跨度 } from './剧情时间';
import { 区间末, 读日期文本, 日序 } from './剧情日期';
import { getPersonaTextForNpc, 创建本轮求值环境, 建世界书索引, 读取世界书段, 读取常驻世界书段 } from './worldbook';
import { 压缩记忆回溯 } from './记忆回溯';
import { 是恋爱对象, 待归档键, 是已故, 是休眠, 是自动休眠, 休眠键, 生理已检键, 核心变化时刻键, 目标变化时刻键, 交汇追踪键, 读取交汇追踪 } from './卡字段';
import { 立场值键, 立场待重判键 } from './立场规则';
import { updateClearLayer, 读取楼层之前快照, 读取快照序列 } from './快照';
import { 从存储重读 } from './当前状态';
import { 生成近期轨迹, 轨迹上限 } from './轨迹';
import { 是实质文本变化 } from './变更视图';
import { toastWarning } from './toast';
import { 确保周期长度, PHYSIO_FIELDS } from './生理规则';
import { 卡视图, 播种回写, 是否触发归档, 状态基准时刻 } from './卡视图';
import { 待核对事务 } from './事务台账';
import { 计算同地幕后分组, 计算远程传信候选, 提取已知场所表 } from './空间与互动';
import { 计算规模 } from './规模';
import { 格式化烟火保密切片, 读取烟火保密切片, 读取烟火点名自动休眠NPC, type 烟火保密切片 } from './烟火联动';
import { 提及名字们, 单字名段们, 单字名疑似出现, 自动唤醒休眠NPC, 自动沉寂休眠NPC } from './提及';

/** 幕后时钟同步阈值（分钟）：纯幕后角色个人卡面时刻落后超过该值即触发通道 2 同步，与 1 小时「停滞防打转」提醒解耦 */
export const 幕后同步阈值分钟 = 20;

/** 找出个人卡面时刻（「最后剧情时刻」，缺失时回退状态基准时刻）落后于目标时刻超过阈值的纯幕后角色 */
export function 计算幕后时钟落后名单(
    npcMap: Record<string, any> | null | undefined,
    activeOffscreenNames: readonly string[],
    targetStoryTime: string,
): string[] {
    const 目标 = 区间末(targetStoryTime) || targetStoryTime;
    if (!npcMap || !目标 || activeOffscreenNames.length === 0) return [];
    const 命中: string[] = [];
    for (const 名 of activeOffscreenNames) {
        const 卡 = npcMap[名];
        if (!卡 || typeof 卡 !== 'object') continue;
        const 起点 = 区间末(String(卡['最后剧情时刻'] ?? '').trim()) || 状态基准时刻(卡);
        if (!起点) continue;
        const 跨 = 剧情跨度(起点, 目标);
        if (跨 && Math.round(跨.小时 * 60) > 幕后同步阈值分钟) 命中.push(名);
    }
    return 命中;
}

export function 应触发幕后通道(params: {
    pureOffscreenNames: readonly string[];
    force: boolean;
    span档?: '短' | '中' | '长' | null;
    决策补强档?: '短' | '中' | '长' | '无';
    停滞名单: readonly string[];
    久未更新名单: readonly string[];
    跨日名单: readonly string[];
    待核对名单: readonly string[];
    待归档名单: readonly string[];
    暗线到期名单: readonly string[];
    缺档名单: readonly string[];
    立场待开局名单: readonly string[];
    待回应交汇名单?: readonly string[];
    强制结账名单?: readonly string[];
    时钟落后名单?: readonly string[];
    幕后唤醒名单?: readonly string[];
}): { 运行: boolean; 原因: string } {
    if (params.pureOffscreenNames.length === 0) return { 运行: false, 原因: '无纯幕后活跃角色' };
    if (params.force) return { 运行: true, 原因: '手动触发全量推进' };
    if (params.span档 === '中' || params.span档 === '长' || params.决策补强档 === '中' || params.决策补强档 === '长') {
        return { 运行: true, 原因: '剧情跨度达中/长档' };
    }
    if ((params.幕后唤醒名单?.length ?? 0) > 0) {
        return { 运行: true, 原因: '幕后事件唤醒休眠角色' };
    }
    if ((params.时钟落后名单?.length ?? 0) > 0) {
        return { 运行: true, 原因: `幕后时钟落后超 ${幕后同步阈值分钟} 分钟，同步推进` };
    }
    const 有催更 = params.停滞名单.length > 0
        || params.久未更新名单.length > 0
        || params.跨日名单.length > 0
        || params.待核对名单.length > 0
        || params.待归档名单.length > 0
        || params.暗线到期名单.length > 0
        || params.缺档名单.length > 0
        || params.立场待开局名单.length > 0
        || (params.待回应交汇名单?.length ?? 0) > 0
        || (params.强制结账名单?.length ?? 0) > 0;
    if (有催更) return { 运行: true, 原因: '命中停滞/跨日/到期或待办核对' };
    return { 运行: false, 原因: '短跨度且无幕后停滞/到期，自动节流跳过' };
}

type 取料参数 = { host: any; settings: any; force: any; timing: any; debugStore: any; signal?: AbortSignal; onAnchor?: (anchor: number) => void };

type 快照项 = { NPC?: Record<string, Record<string, any>> };

/** 统计最近快照序列中该 NPC 连续无实质变化的轮次（仅在无时间戳的卡上作为兜底） */
export function 统计连续未变轮次(
    快照序列: readonly 快照项[] | undefined,
    当前卡: Record<string, any> | null | undefined,
    名: string,
    模糊字段: readonly string[],
    严格字段: readonly string[],
): number {
    if (!当前卡 || !Array.isArray(快照序列) || 快照序列.length === 0) return 0;
    let 连续 = 0;
    for (let i = 快照序列.length - 1; i >= 0; i--) {
        const 历史卡 = 快照序列[i]?.NPC?.[名];
        if (!历史卡 || typeof 历史卡 !== 'object') break;
        const 严格变 = 严格字段.some(k => String(历史卡[k] ?? '').trim() !== String(当前卡[k] ?? '').trim());
        const 模糊变 = 模糊字段.some(k => 是实质文本变化(历史卡[k], 当前卡[k]));
        if (严格变 || 模糊变) break;
        连续++;
    }
    return 连续;
}

/** 核心三字段累计未变化超过该小时数（或无时间戳连续 ≥3 轮）→ 注入停滞提醒 */
export const 停滞提醒阈值小时 = 1;
export const 无时间停滞阈值轮次 = 3;
export function 计算停滞提醒(
    data: any,
    tracked: readonly string[],
    基准时刻: string,
    本轮唤醒名单: readonly string[] = [],
    inSceneHint: readonly string[] = [],
    快照序列?: readonly 快照项[],
): Array<{ 名: string; 小时: number; 时长: string }> {
    const 唤醒集 = new Set(本轮唤醒名单 ?? []);
    const 同场集 = new Set(inSceneHint ?? []);
    const 出: Array<{ 名: string; 小时: number; 时长: string }> = [];
    for (const 名 of tracked) {
        if (唤醒集.has(名) || 同场集.has(名)) continue;
        const 卡 = data?.NPC?.[名];
        const 起点 = String(卡?.[核心变化时刻键] ?? '').trim();
        const 累计 = 起点 ? 剧情跨度(起点, 基准时刻) : null;
        if (累计) {
            if (!(累计.小时 >= 停滞提醒阈值小时)) continue;
            const 小时 = Math.round(累计.小时 * 10) / 10;
            const 时长 = 小时 < 1 ? `${Math.max(1, Math.round(小时 * 60))} 分钟` : 小时 < 48 ? `${小时} 小时` : `${(小时 / 24).toFixed(1)} 天`;
            出.push({ 名, 小时, 时长 });
            continue;
        }
        const 连续 = 统计连续未变轮次(快照序列, 卡, 名, ['当前在做', '当前状态'], ['位置']);
        if (连续 >= 无时间停滞阈值轮次) 出.push({ 名, 小时: 连续, 时长: `连续 ${连续} 轮（无时间兜底）` });
    }
    return 出;
}

export function 提取待回应交汇(
    npcMap: Record<string, any> | null | undefined,
    names: readonly string[],
    inSceneHint: readonly string[] = [],
): 待回应交汇项[] {
    const 同场集 = new Set(inSceneHint);
    const 出: 待回应交汇项[] = [];
    for (const 名 of names) {
        if (同场集.has(名)) continue;
        const 追踪 = 读取交汇追踪(npcMap?.[名]?.[交汇追踪键]);
        if (!追踪 || 追踪.阶段 === '已放弃') continue;
        出.push({ 名, 内容: 追踪.内容, 发出时刻: 追踪.发出时刻, 未回应轮次: 追踪.未回应轮次, 阶段: 追踪.阶段 });
    }
    return 出;
}

export const 强制结账阈值小时 = 24;
export const 无时间结账阈值轮次 = 5;

export function 抽幕后阻力签(
    卡: Record<string, any> | null | undefined,
    自主度: 幕后自主度 = '活水',
    rng: () => number = Math.random,
): 幕后阻力签 | '' {
    if (自主度 === '静水') return '';
    const 暗线 = String(卡?.['暗线账本'] ?? '').trim();
    if (!暗线) return '';
    const 风险匹配 = 暗线.match(/暴露风险[:：]\s*(高|中)/);
    if (!风险匹配 && 自主度 !== '野生') return '';
    const 高风险 = 风险匹配?.[1] === '高';
    const r = rng();
    const 顺利阈值 = 高风险 ? 0.3 : 0.45;
    const 遇阻阈值 = 高风险 ? 0.7 : 0.8;
    if (r < 顺利阈值) return '顺利推进';
    if (r < 遇阻阈值) return '遇阻（须付出具体代价或被迫改道）';
    return '行动留破绽（须写入带场所的「异常痕迹」）';
}

export function 计算强制结账(
    npcMap: Record<string, any> | null | undefined,
    names: readonly string[],
    基准时刻: string,
    自主度: 幕后自主度 = '活水',
    inSceneHint: readonly string[] = [],
    rng: () => number = Math.random,
    快照序列?: readonly 快照项[],
): 强制结账项[] {
    if (自主度 === '静水') return [];
    const 同场集 = new Set(inSceneHint);
    const 今天 = 读日期文本(区间末(基准时刻));
    const 今天序 = 今天 ? 日序(今天) : null;
    const 出: 强制结账项[] = [];
    for (const 名 of names) {
        if (同场集.has(名)) continue;
        const 卡 = npcMap?.[名];
        if (!卡 || 是休眠(卡) || 是已故(卡)) continue;
        const 暗线 = String(卡['暗线账本'] ?? '').trim();
        const 期限 = 暗线.match(/期限[：:]?\s*([0-9]{3,6}-[0-9]{2}-[0-9]{2})/)?.[1];
        const 期限序 = 期限 ? 日序(期限) : null;
        const 暗线到期 = 期限序 !== null && 今天序 !== null && 期限序 <= 今天序;
        const 目标 = String(卡['当前目标'] ?? '').trim();
        const 起点 = String(卡[目标变化时刻键] ?? '').trim();
        const 跨度 = (目标 || 暗线) && 起点 ? 剧情跨度(起点, 基准时刻) : null;
        const 超时 = Boolean(跨度 && 跨度.小时 >= 强制结账阈值小时);
        const 无时间轮次 = !跨度 && (目标 || 暗线)
            ? 统计连续未变轮次(快照序列, 卡, 名, ['当前目标'], ['暗线账本'])
            : 0;
        const 轮次兜底 = 无时间轮次 >= 无时间结账阈值轮次;
        if (!暗线到期 && !超时 && !轮次兜底) continue;
        const 原因 = 暗线到期
            ? `暗线期限已到(${期限})`
            : 超时
                ? `目标/暗线滞留约${Math.round(跨度!.小时)}小时`
                : `目标/暗线连续${无时间轮次}轮无实质推进（无时间兜底）`;
        const 阻力签 = 抽幕后阻力签(卡, 自主度, rng);
        出.push({ 名, 原因, ...(阻力签 ? { 阻力签 } : {}) });
    }
    return 出;
}

export function 计算久未更新(
    npcMap: Record<string, any> | null | undefined,
    names: readonly string[],
    targetEndTime: string,
    baseSpan: ReturnType<typeof 剧情跨度>,
): { 名: string; 跨度: string }[] {
    const 久未更新: { 名: string; 跨度: string }[] = [];
    for (const name of names) {
        const 个人 = 剧情跨度(状态基准时刻(npcMap?.[name]), targetEndTime);
        if (!个人 || 个人.档 === '短' || (baseSpan && 个人.小时 - baseSpan.小时 < 6)) continue;
        久未更新.push({ 名: name, 跨度: 个人.文本 });
    }
    return 久未更新;
}

export function 筛选立场待开局(
    npcMap: Record<string, any> | null | undefined,
    names: readonly string[],
): string[] {
    return names.filter(name => {
        const 原卡 = npcMap?.[name];
        return Boolean(原卡 && !是恋爱对象(原卡) && (!String(原卡[立场值键] ?? '').trim() || String(原卡[立场待重判键] ?? '').trim() === '是'));
    });
}

export function 筛选恋爱待开局(
    npcMap: Record<string, any> | null | undefined,
    names: readonly string[],
): string[] {
    return names.filter(name => {
        const 原卡 = npcMap?.[name];
        return Boolean(原卡 && 是恋爱对象(原卡) && String(原卡['恋爱开局'] ?? '').trim() !== '是');
    });
}

function 唤醒自动休眠角色(
    npcMap: Record<string, any>,
    名单: readonly string[],
    锚点楼层: number | undefined,
    唤醒日: string,
    清理旧日期 = false,
): { NPC: Record<string, any>; 唤醒: string[] } {
    const 新NPC = { ...(npcMap ?? {}) };
    const 唤醒: string[] = [];
    for (const 名 of 名单) {
        const 卡 = 新NPC[名];
        if (!卡 || 是已故(卡) || !是自动休眠(卡)) continue;
        const 新卡: Record<string, any> = Object.fromEntries(
            Object.entries(卡).filter(([k]) => k !== 休眠键 && (!清理旧日期 || k !== '最后提及日期')),
        );
        if (typeof 锚点楼层 === 'number' && Number.isFinite(锚点楼层)) 新卡['最后提及楼层'] = 锚点楼层;
        if (唤醒日) 新卡['最后提及日期'] = 唤醒日;
        新NPC[名] = 新卡;
        唤醒.push(名);
    }
    return { NPC: 新NPC, 唤醒 };
}

export async function 收集本轮输入(参数: 取料参数) {
    const { host, settings, force, timing, debugStore } = 参数;
    let data = klona(从存储重读(host));
    const playerName = host.persona.name();
    const playerDescription = host.persona.description().trim();
    if (playerName && data.NPC[playerName]) {
        delete data.NPC[playerName];
        data.名单 = data.名单.filter(name => name !== playerName);
    }

    const recentCount = Math.max(1, settings.更新.读取最近回复数 ?? 3);
    let clearLayer = data.清空层 ?? 0;
    if (!force && clearLayer > 0) {
        let lastId = -1;
        try { lastId = host.chat.lastMessageId(); } catch { /* 保持 -1 */ }
        if (lastId >= 0 && clearLayer > lastId) {
            const oldClearLayer = clearLayer;
            clearLayer = lastId;
            data.清空层 = clearLayer;
            try {
                updateClearLayer(host, clearLayer);
                console.warn(`[彼方] 清空层 #${oldClearLayer} 高于当前最新楼层 #${lastId}, 已自动下移到 #${lastId}(之后的新楼层照常分析)`);
            } catch (error) { console.warn('[彼方] 清空层下移失败(不影响本次更新):', error); }
        }
    }

    let recent = 最近回复(host, recentCount);
    let 清空生效 = false;
    if (clearLayer > 0) {
        const 清空后 = recent.filter((m: any) => m.message_id > clearLayer);
        // 手动更新时：清空后已有新回复就只读新的；完全没有新回复才允许兜底读旧楼层重新初始化。
        if (!force || 清空后.length > 0) {
            recent = 清空后;
            清空生效 = true;
        }
    }
    if (!force && settings.更新.慢一步) recent = recent.slice(0, -1);
    if (recent.length === 0) {
        if (force) toastWarning('彼方: 没有可分析的AI回复（请确认已生成至少一条AI回复）', '彼方');
        else if (settings.更新.慢一步) {
            const 文案 = '彼方：已开启「慢一步」，但当前只有 1 条 AI 回复，跳过本轮更新（至少需要两条）。';
            toastWarning(文案, '彼方');
            console.warn(文案);
        } else console.warn('[彼方] 未找到新的AI回复(清空后或仅剩旧楼层), 跳过本次更新');
        return null;
    }

    const filter = 正文过滤(settings.标签);
    const reply = recent
        .map((m: any, i: number) => `【${i === recent.length - 1 ? '最新回复' : `较早回复 ${i + 1}`}】\n${filter(m.message)}`)
        .join('\n\n');
    const 锚点楼层 = recent[recent.length - 1]?.message_id;
    if (typeof 锚点楼层 === 'number') 参数.onAnchor?.(锚点楼层);

    // 同楼层手动重跑：若本楼已写入过快照（处理到楼层 >= 锚点楼层），回读上一楼快照作为基线，避免跨度归零与已结算指纹自锁；
    // 同时保留本楼手动改动的用户控制开关（名单新增 / 恋爱对象 / 手动休眠 / 恋爱开局清空 / 锁定字段）。
    let 同楼层重跑回读: number | null = null;
    if (force && typeof 锚点楼层 === 'number' && data.处理到楼层 >= 锚点楼层) {
        const 上一楼 = 读取楼层之前快照(host, 锚点楼层);
        if (上一楼) {
            for (const 名 of data.名单 ?? []) {
                if (名 && 名 !== playerName && !上一楼.名单.includes(名)) 上一楼.名单.push(名);
            }
            for (const [名, 现卡] of Object.entries(data.NPC ?? {})) {
                const 旧卡 = 上一楼.NPC?.[名];
                if (!旧卡 || !现卡 || typeof 现卡 !== 'object') continue;
                if (是恋爱对象(现卡) !== 是恋爱对象(旧卡)) {
                    if (是恋爱对象(现卡)) 旧卡['恋爱对象'] = '是';
                    else delete 旧卡['恋爱对象'];
                }
                const 现休眠 = String(现卡[休眠键] ?? '').trim();
                const 旧休眠 = String(旧卡[休眠键] ?? '').trim();
                if (现休眠 === '是') 旧卡[休眠键] = '是';
                else if (旧休眠 === '是' && !现休眠) delete 旧卡[休眠键];
                if (String(旧卡['恋爱开局'] ?? '').trim() === '是' && !String(现卡['恋爱开局'] ?? '').trim()) delete 旧卡['恋爱开局'];
                if (Array.isArray(现卡['锁定字段'])) 旧卡['锁定字段'] = [...现卡['锁定字段']];
                else if ('锁定字段' in 旧卡) delete 旧卡['锁定字段'];
            }
            if (playerName && 上一楼.NPC?.[playerName]) {
                delete 上一楼.NPC[playerName];
                上一楼.名单 = 上一楼.名单.filter(name => name !== playerName);
            }
            同楼层重跑回读 = 上一楼.锚点楼层;
            data = klona({ ...上一楼, 清空层: data.清空层 });
            console.info(`[彼方] 同楼层手动重跑 #${锚点楼层}：已回读上一楼快照 #${同楼层重跑回读} 作为本轮基线（保留本楼手动开关）`);
        }
    }

    // 涉正文分流与在场候选只扫描本轮新增 AI 回复（避免把前两轮旧出场角色拖进通道 1）
    const 已处理楼层 = typeof data.处理到楼层 === 'number' && Number.isFinite(data.处理到楼层) ? data.处理到楼层 : 0;
    const 新增楼层们 = (() => {
        const added = recent.filter((m: any) => m.message_id > 已处理楼层);
        return added.length > 0 ? added : recent.slice(-1);
    })();
    const 新增楼层id集 = new Set(新增楼层们.map((m: any) => m.message_id));
    const 本轮新增正文 = 新增楼层们.map((m: any) => filter(m.message)).join('\n\n');
    // 通道 2 次级键校验仅读取早于本轮的历史 AI 回复，绝不接触本轮新增正文或玩家输入
    const 较早楼层们 = recent.filter((m: any) => !新增楼层id集.has(m.message_id));
    const 历史次级键文本 = 较早楼层们.length > 0 ? filter(较早楼层们[较早楼层们.length - 1].message) : '';

    const 唤醒结果 = 自动唤醒休眠NPC(data.NPC ?? {}, 本轮新增正文);
    let 本轮唤醒名单 = [...唤醒结果.唤醒];
    if (本轮唤醒名单.length > 0) {
        data = { ...data, NPC: 唤醒结果.NPC };
        console.info(`[彼方] 正文重新提及，已自动唤醒沉寂角色: ${本轮唤醒名单.join('、')}`);
    }

    // 幕后事件唤醒：烟火进行中事件直接点名自动休眠角色时，在幕后侧唤醒（不混入涉正文通道 1，严守物理隔离）
    const 幕后唤醒名单: string[] = [];
    if (settings.更新.联动烟火保密 !== false) {
        const 烟火点名 = 读取烟火点名自动休眠NPC(host, data.NPC ?? {}, 锚点楼层);
        if (烟火点名.length > 0) {
            const 唤醒日 = 读日期文本(区间末(data.剧情时间 ?? ''));
            const 结果 = 唤醒自动休眠角色(data.NPC ?? {}, 烟火点名, 锚点楼层, 唤醒日);
            if (结果.唤醒.length > 0) {
                幕后唤醒名单.push(...结果.唤醒);
                data = { ...data, NPC: 结果.NPC };
                console.info(`[彼方] 烟火进行中事件直接点名，已自动唤醒幕后休眠角色: ${幕后唤醒名单.join('、')}`);
            }
        }
    }

    const 预判沉寂楼层 = settings.更新.自动休眠楼层 ?? 0;
    if (预判沉寂楼层 > 0) {
        const 本轮提及集 = new Set<string>([...本轮唤醒名单, ...幕后唤醒名单]);
        for (const [名, 卡] of Object.entries(data.NPC ?? {})) {
            if (提及名字们(名, 卡).some(n => 名字出现(reply, n)) || 单字名段们(名, 卡).some(ch => 单字名疑似出现(reply, ch))) {
                本轮提及集.add(名);
            }
        }
        const 预判休眠 = 自动沉寂休眠NPC(data.NPC ?? {}, 锚点楼层, 预判沉寂楼层, {
            剧情时间: data.剧情时间 ?? '', 阈值天数: settings.更新.自动休眠天数 ?? 0, 跳过名: 本轮提及集,
        });
        if (预判休眠.休眠.length > 0) {
            data = { ...data, NPC: 预判休眠.NPC };
            console.info(`[彼方] 更新前预判沉寂休眠（跳过本轮推演省 token）: ${预判休眠.休眠.join('、')}`);
        }
    }

    let tracked = 追踪NPC(host, settings, data);
    const 精确提及集 = new Set(
        tracked.filter((name: string) => 提及名字们(name, data.NPC?.[name]).some(n => 名字出现(本轮新增正文, n))),
    );
    const 单字语义候选 = tracked.filter((name: string) =>
        !精确提及集.has(name) && 单字名段们(name, data.NPC?.[name]).some(ch => 本轮新增正文.includes(ch)),
    );
    const 单字正则命中集 = new Set(
        单字语义候选.filter((name: string) => 单字名段们(name, data.NPC?.[name]).some(ch => 单字名疑似出现(本轮新增正文, ch))),
    );
    let rawMentionedNames = tracked.filter((name: string) => 精确提及集.has(name) || 单字正则命中集.has(name));
    let inSceneHint = [...rawMentionedNames];
    const replyIds = new Set(recent.map(m => m.message_id));
    const rawContext = 上下文(host, 锚点楼层, filter, 1, replyIds, 清空生效 ? clearLayer : 0);
    const context = 压缩记忆回溯(rawContext);
    timing.前置 = Date.now() - timing.start;

    const worldbookStart = Date.now();
    const 本轮环境 = 创建本轮求值环境(host);
    const 排除列表 = settings.更新.注入世界书排除 ?? [];
    const { 文本: worldbook, 条数: worldbook条数, 已发身份: 世界书已发身份 } = settings.更新.注入世界书
        ? await 读取世界书段(host, [rawContext, reply].filter(Boolean).join('\n\n'), 排除列表, settings.更新.常驻世界书条目 ?? [], 本轮环境)
        : { 文本: '', 条数: 0, 已发身份: new Set<string>() };
    timing.世界书 = Date.now() - worldbookStart;

    const 时间提示结果 = 时间提示(worldbook, reply, context);
    const storyTimeHint = 时间提示结果.形 === '完整' ? 时间提示结果.文本 : '';
    const 仅时分提示 = 时间提示结果.形 === '仅时分' ? 时间提示结果.文本 : '';
    if (仅时分提示) console.info(`[彼方] 本轮正文只提到时分(${仅时分提示})、未给出日期 —— 跨度跳过、不写「最后剧情时刻」、不进权威段`);
    const 跨度基准时刻 = storyTimeHint || (仅时分提示 ? 补全中文月日时间(reply, data.剧情时间 ?? '', 仅时分提示) : '');
    const spanResult = 剧情跨度(data.剧情时间, 跨度基准时刻);
    const 极短跨度 = Boolean(spanResult && spanResult.小时 >= 0 && spanResult.小时 <= 0.5);
    let storySpan = spanResult ? spanResult.文本 : '跳过（无时间）';

    const 启用双通道 = settings.更新.双通道隔离 !== false;
    const 原始快照序列 = 读取快照序列(host, Math.max(轨迹上限.K层, 无时间结账阈值轮次) + (同楼层重跑回读 !== null ? 1 : 0));
    const 快照序列 = 同楼层重跑回读 !== null && typeof 锚点楼层 === 'number'
        ? 原始快照序列.filter(s => s.楼层 < 锚点楼层).slice(-Math.max(轨迹上限.K层, 无时间结账阈值轮次))
        : 原始快照序列;
    let recentTrace = '';
    if (!启用双通道) {
        const 轨迹结果 = 生成近期轨迹(快照序列, data.清空层 ?? 0, new Set(tracked));
        recentTrace = 轨迹结果.文本;
        if (recentTrace)
            console.info(`[彼方] 近期轨迹: 用 ${轨迹结果.用了快照数} 份快照, 写出 ${轨迹结果.写出条数} 条变化${轨迹结果.跳过形状不一致 ? `, 跳过 ${轨迹结果.跳过形状不一致} 个形状不一致字段` : ''}${轨迹结果.截掉清空层前 ? `, 清空层截掉 ${轨迹结果.截掉清空层前} 份` : ''}`);
    }

    const 生理走副接口 = isPhysioSubApiActive(settings);
    let 共享世界书索引: Awaited<ReturnType<typeof 建世界书索引>> | undefined;
    let 已发人设文本 = worldbook;
    const 已发人设身份 = new Set<string>(世界书已发身份);
    const 人设缓存 = new Map<string, string>();
    const 拉取人物人设 = async (name: string, card: Record<string, any> | undefined, 索引: Awaited<ReturnType<typeof 建世界书索引>>): Promise<string> => {
        if (!settings.更新.注入世界书 || !card) return '';
        if (人设缓存.has(name)) return 人设缓存.get(name)!;
        const alias = String(card['曾用名'] ?? '').trim();
        try {
            const personaText = (await getPersonaTextForNpc(host, name, alias, 排除列表, 已发人设文本, 已发人设身份, 索引, 本轮环境, 本轮新增正文))?.trim() ?? '';
            人设缓存.set(name, personaText);
            if (personaText) 已发人设文本 += `\n\n${personaText}`;
            return personaText;
        } catch (error) {
            console.warn(`[彼方] 获取 NPC「${name}」人设条目失败(不影响本次更新):`, error);
            人设缓存.set(name, '');
            return '';
        }
    };

    // 决策前置路由：必须放在建卡/同地分组/人设拉取之前，才能让在场分类与语义唤醒参与本轮派生
    let 决策路由: 前置决策结果 | null = null;
    const 本轮决策摘要: string[] = [];
    const 决策启用 = isDecisionApiActive(settings)
        && (settings.决策?.前置路由 || (生理走副接口 && settings.决策?.生理门控));
    if (决策启用) {
        const decisionStart = Date.now();
        const 原始追踪卡: Record<string, any> = {};
        for (const name of tracked) {
            if (data.NPC[name]) 原始追踪卡[name] = data.NPC[name];
        }
        const 休眠候选 = Object.entries(data.NPC ?? {})
            .filter(([, 卡]) => 卡 && typeof 卡 === 'object' && 是自动休眠(卡 as any))
            .sort((a, b) => Number((b[1] as any)?.['最后提及楼层'] ?? 0) - Number((a[1] as any)?.['最后提及楼层'] ?? 0))
            .slice(0, 4)
            .map(([名, 卡]) => ({
                名,
                线索: [String((卡 as any)['位置'] ?? '').trim(), String((卡 as any)['当前在做'] ?? '').trim()].filter(Boolean).join('；').slice(0, 80) || undefined,
            }));
        // 仅组织命中候选：附上缓存的人设参考后再预筛（与后置切片同口径、零重复 IO）
        let 预卡们: Record<string, Record<string, any>> = data.NPC ?? {};
        if (settings.更新.联动烟火保密 !== false && Object.keys(预卡们).length > 0) {
            预卡们 = { ...预卡们 };
            if (settings.更新.注入世界书 && tracked.length > 0) {
                共享世界书索引 = await 建世界书索引(host, 排除列表);
                for (const name of tracked) {
                    const c = 预卡们[name];
                    if (!c) continue;
                    const persona = await 拉取人物人设(name, c, 共享世界书索引);
                    if (persona) 预卡们[name] = { ...c, 人设参考: persona };
                }
            }
        }
        const 预切片 = settings.更新.联动烟火保密 !== false && Object.keys(预卡们).length > 0
            ? 读取烟火保密切片(host, 预卡们, 锚点楼层)
            : null;
        const 保密候选 = (预切片?.条目 ?? []).flatMap(项 => (项.仅组织命中 ?? []).map(名 => ({
            名, 标题: 项.标题, 组织: 项.组织,
            身份: [String((预卡们[名] as any)?.['身份锚点'] ?? '').trim(), String((预卡们[名] as any)?.['人设参考'] ?? '').trim()].filter(Boolean).join('；').slice(0, 100) || undefined,
        }))).slice(0, 4);
        const 决策在场输入 = [...new Set([...inSceneHint, ...单字语义候选])];
        决策路由 = await 执行前置决策路由({
            settings, reply: 本轮新增正文, currentStoryTime: data.剧情时间, tracked, inSceneHint: 决策在场输入,
            优先在场候选: 单字语义候选,
            currentCards: 原始追踪卡, storySpanResult: spanResult,
            autoTrack: settings.更新.自动建档 !== false, 生理走副接口, 休眠候选, 保密候选, signal: 参数.signal,
        });
        timing.前置决策 = Date.now() - decisionStart;
        本轮决策摘要.push(格式化前置路由摘要(决策路由));
        if (决策路由?.跨度补强文本) {
            storySpan = !spanResult ? 决策路由.跨度补强文本 : `${storySpan}；${决策路由.跨度补强文本}`;
        }
        // 在场四分类：高置信度「未出场」同时剔除出涉正文与在场名单；「仅提及 / 远端联络」仅保留在涉正文、移出在场；单字候选命中在场/提及/远端则补回
        if (决策路由?.在场判定) {
            const 涉正文集合 = new Set(rawMentionedNames);
            const 在场集合 = new Set(inSceneHint);
            for (const [名, 判定] of Object.entries(决策路由.在场判定)) {
                if (判定 === '未出场') {
                    涉正文集合.delete(名);
                    在场集合.delete(名);
                } else if (判定 === '仅提及' || 判定 === '远端联络') {
                    涉正文集合.add(名);
                    在场集合.delete(名);
                } else if (判定 === '在场') {
                    涉正文集合.add(名);
                    在场集合.add(名);
                }
            }
            rawMentionedNames = tracked.filter((name: string) => 涉正文集合.has(name));
            inSceneHint = tracked.filter((name: string) => 在场集合.has(name));
        }
        // 语义唤醒：仅自动休眠可被唤醒；移除休眠键并刷新最后提及，避免当轮被自动沉寂立刻再睡回去
        if (决策路由?.语义唤醒?.length) {
            const 唤醒日 = 读日期文本(区间末(跨度基准时刻 || data.剧情时间));
            const { NPC: 新NPC, 唤醒: 新增唤醒 } = 唤醒自动休眠角色(data.NPC ?? {}, 决策路由.语义唤醒, 锚点楼层, 唤醒日, true);
            if (新增唤醒.length > 0) {
                本轮唤醒名单.push(...新增唤醒);
                data = { ...data, NPC: 新NPC };
                本轮唤醒名单 = [...new Set(本轮唤醒名单)];
                tracked = 追踪NPC(host, settings, data);
                console.info(`[彼方·决策模型] 语义唤醒休眠角色: ${新增唤醒.join('、')}`);
                // 门控基于唤醒前的名单算出来；新唤醒角色若缺生理初始化，本轮不能跳过生理副接口
                if (生理走副接口 && 决策路由.跳过生理副接口) {
                    const 有未初始化 = 新增唤醒.some(名 => {
                        const 卡 = 新NPC[名];
                        if (!卡 || 是已故(卡)) return false;
                        const 有生理 = PHYSIO_FIELDS.some(f => 卡[f] !== undefined && 卡[f] !== null && String(卡[f] ?? '').trim() !== '');
                        const 已判 = String(卡[生理已检键] ?? '').trim();
                        return !有生理 && 已判 !== '是' && 已判 !== '不适用';
                    });
                    if (有未初始化) {
                        决策路由 = { ...决策路由, 跳过生理副接口: false, 跳过生理副接口原因: undefined };
                        console.info(`[彼方·决策模型] 语义唤醒含未初始化生理角色，本轮改为调用生理副接口`);
                    }
                }
            }
        }
    }

    const 停滞提醒 = 计算停滞提醒(data, tracked, 跨度基准时刻 || data.剧情时间, 本轮唤醒名单, inSceneHint, 快照序列);
    const 停滞集 = new Set(停滞提醒.map(x => x.名));
    const currentCards: Record<string, any> = {};
    const 视图时间 = 跨度基准时刻 || data.剧情时间;
    for (const name of tracked) {
        const oldCard = data.NPC[name];
        if (!oldCard) continue;
        播种回写(oldCard, { 本轮剧情时刻: storyTimeHint, 生理开: settings.更新.生理监测, 确保周期长度 });
        const 本轮未出场 = !inSceneHint.includes(name) && !本轮唤醒名单.includes(name);
        const 无待核对 = 待核对事务(oldCard['未完成事项'], 视图时间).length === 0;
        const 无待归档 = !(oldCard[待归档键] !== undefined && 是否触发归档(oldCard[待归档键], 视图时间));
        const 短跨度轻流转 = 本轮未出场 && spanResult?.档 === '短' && 无待核对 && 无待归档;
        currentCards[name] = 卡视图(oldCard, {
            剧情时间: 视图时间,
            精简往事: 本轮未出场 && spanResult?.档 === '短' && !停滞集.has(name),
            短跨度轻流转: 短跨度轻流转 && !停滞集.has(name),
            ...(!settings.更新.生理监测 ? { 完全隐藏生理: true } : 生理走副接口 ? { 隐藏生理: true } : {}),
        });
    }
    const 同地幕后分组 = 启用双通道 ? [] : 计算同地幕后分组(data.NPC ?? {}, [...inSceneHint, ...停滞集]);

    if (settings.更新.注入世界书 && tracked.length > 0) {
        const 索引 = 共享世界书索引 ?? await 建世界书索引(host, 排除列表);
        for (const name of tracked) {
            const card = currentCards[name];
            if (!card) continue;
            const personaText = await 拉取人物人设(name, card, 索引);
            if (personaText) card['人设参考'] = personaText;
        }
    }

    const 久未更新 = 启用双通道 ? [] : 计算久未更新(data.NPC, Object.keys(currentCards), 跨度基准时刻, spanResult);

    const 过滤保密切片 = (切片: 烟火保密切片 | null): 烟火保密切片 | null => {
        if (!切片 || !决策路由?.保密接触判定?.length) return 切片;
        const 剔除集 = new Set(决策路由.保密接触判定.filter(x => !x.可接触).map(x => `${x.标题}\u0000${x.名}`));
        const 新条目 = 切片.条目.map(项 => {
            const 直接集 = new Set(项.直接命中 ?? []);
            // 只剔除「仅组织命中」的模糊关联；若同名字也在直接命中里（外源构造的切片），保留其直接关联
            const 关联人物 = (项.关联人物 ?? []).filter(名 => 直接集.has(名) || !剔除集.has(`${项.标题}\u0000${名}`));
            const 仅组织命中 = (项.仅组织命中 ?? []).filter(名 => !剔除集.has(`${项.标题}\u0000${名}`));
            return { ...项, 关联人物, 仅组织命中: 仅组织命中.length > 0 ? 仅组织命中 : [] };
        }).filter(项 => 项.关联人物.length > 0);
        return 新条目.length > 0 ? { 楼层: 切片.楼层, 条目: 新条目 } : null;
    };
    const 烟火保密切片 = !启用双通道
        ? 过滤保密切片(
            settings.更新.联动烟火保密 !== false && Object.keys(currentCards).length > 0
                ? 读取烟火保密切片(host, currentCards, 锚点楼层)
                : null,
        )
        : null;
    const 烟火保密动态 = 烟火保密切片 ? 格式化烟火保密切片(烟火保密切片) : '';
    if (烟火保密切片)
        console.info(`[彼方] 已联动烟火关联保密事件 (${烟火保密切片.条目.length} 条，来自烟火 #${烟火保密切片.楼层} 楼快照)`);

    const 已知场所表 = 提取已知场所表(data.NPC ?? {});
    const 展开宏 = (text: string) => { try { return host.macros?.expand?.(text) ?? text; } catch { return text; } };
    const 暗线行动簿 = Array.isArray(data.暗线行动簿) ? data.暗线行动簿 : [];

    type 幕后数据包 = {
        pureOffscreenNames: string[];
        offscreenCards: Record<string, any>;
        offscreenTrace: string;
        offscreenWorldbook: { 文本: string; 条数: number; 已发身份: Set<string> };
        offscreen烟火保密动态: string;
        已知场所表: string[];
        暗线行动簿: string[];
        playerName: string;
        playerDescription: string;
        自定义段: any[];
        展开宏: (text: string) => string;
        决策补强档?: '短' | '中' | '长' | '无';
        跨度基准时刻: string;
        已有权威时间: boolean;
        快照序列?: readonly 快照项[];
        幕后唤醒名单?: string[];
    };
    type 双通道数据 = {
        onSceneNames: string[];
        pureOffscreenNames: string[];
        onSceneCards: Record<string, any>;
        onSceneMessages: ReturnType<typeof buildOnSceneMessages>['messages'];
        offscreenData: 幕后数据包 | null;
    };
    let 双通道: 双通道数据 | null = null;

    if (启用双通道) {
        const 涉正文集 = new Set([...rawMentionedNames, ...本轮唤醒名单]);
        const onSceneNames = tracked.filter(n => 涉正文集.has(n));
        const pureOffscreenNames = tracked.filter(n => !涉正文集.has(n));
        const onSceneCards: Record<string, any> = {};
        for (const name of onSceneNames) {
            if (currentCards[name]) onSceneCards[name] = currentCards[name];
        }
        const onSceneTrace = onSceneNames.length > 0
            ? 生成近期轨迹(快照序列, data.清空层 ?? 0, new Set(onSceneNames)).文本
            : '';
        const onScene保密切片 = 过滤保密切片(
            settings.更新.联动烟火保密 !== false && onSceneNames.length > 0
                ? 读取烟火保密切片(host, onSceneCards, 锚点楼层)
                : null,
        );
        const onScene烟火保密动态 = onScene保密切片 ? 格式化烟火保密切片(onScene保密切片) : '';
        const { messages: onSceneMessages } = buildOnSceneMessages({
            reply, replyCount: recent.length, context, tracked: onSceneNames, inSceneHint, currentCards: onSceneCards,
            autoTrackEnabled: settings.更新.自动建档 !== false,
            physioEnabled: 生理走副接口 ? false : settings.更新.生理监测, 生理走副接口,
            恋爱对象名单: onSceneNames.filter((name: string) => 是恋爱对象(onSceneCards[name])),
            恋爱待开局名单: 筛选恋爱待开局(data.NPC, onSceneNames),
            立场待开局名单: 筛选立场待开局(data.NPC, onSceneNames),
            自定义段: settings.提示词?.自定义段 ?? [],
            预填充: !!settings.更新.预填充,
            worldbook, 烟火保密动态: onScene烟火保密动态, currentStoryTime: data.剧情时间, storyTimeHint,
            storyTimeHint仅时分: 仅时分提示, storySpan, 极短跨度, 本轮唤醒名单, recentTrace: onSceneTrace, playerName, playerDescription,
            决策路由, 已知场所表, 涉正文名单: onSceneNames, 展开宏,
        });

        let offscreenData: 幕后数据包 | null = null;
        if (pureOffscreenNames.length > 0) {
            const offscreenWorldbook = settings.更新.注入世界书
                ? await 读取常驻世界书段(host, 排除列表, settings.更新.常驻世界书条目 ?? [], 本轮环境)
                : { 文本: '', 条数: 0, 已发身份: new Set<string>() };
            const offscreenCards: Record<string, any> = {};
            for (const name of pureOffscreenNames) {
                const oldCard = data.NPC[name];
                if (!oldCard) continue;
                offscreenCards[name] = 卡视图(oldCard, {
                    剧情时间: 视图时间,
                    精简往事: false,
                    短跨度轻流转: false,
                    ...(!settings.更新.生理监测 ? { 完全隐藏生理: true } : 生理走副接口 ? { 隐藏生理: true } : {}),
                });
            }
            if (settings.更新.注入世界书) {
                const 索引 = 共享世界书索引 ?? await 建世界书索引(host, 排除列表);
                const offscreen已发身份 = new Set<string>(offscreenWorldbook.已发身份);
                let offscreen已发文本 = offscreenWorldbook.文本;
                for (const name of pureOffscreenNames) {
                    const card = offscreenCards[name];
                    if (!card) continue;
                    const alias = String(card['曾用名'] ?? '').trim();
                    try {
                        const personaText = (await getPersonaTextForNpc(host, name, alias, 排除列表, offscreen已发文本, offscreen已发身份, 索引, 本轮环境, 历史次级键文本))?.trim() ?? '';
                        if (personaText) {
                            card['人设参考'] = personaText;
                            offscreen已发文本 += `\n\n${personaText}`;
                        }
                    } catch (error) {
                        console.warn(`[彼方·双通道] 获取纯幕后 NPC「${name}」人设条目失败(不影响本次更新):`, error);
                    }
                }
            }
            const offscreenTrace = 生成近期轨迹(快照序列, data.清空层 ?? 0, new Set(pureOffscreenNames)).文本;
            const offscreen保密切片 = 过滤保密切片(
                settings.更新.联动烟火保密 !== false && Object.keys(offscreenCards).length > 0
                    ? 读取烟火保密切片(host, offscreenCards, 锚点楼层)
                    : null,
            );
            const offscreen烟火保密动态 = offscreen保密切片 ? 格式化烟火保密切片(offscreen保密切片) : '';
            offscreenData = {
                pureOffscreenNames,
                offscreenCards,
                offscreenTrace,
                offscreenWorldbook,
                offscreen烟火保密动态,
                已知场所表,
                暗线行动簿,
                playerName,
                playerDescription,
                自定义段: settings.提示词?.自定义段 ?? [],
                展开宏,
                决策补强档: 决策路由?.时间跨度?.档,
                跨度基准时刻,
                已有权威时间: Boolean(storyTimeHint),
                快照序列,
                幕后唤醒名单: 幕后唤醒名单.filter(n => pureOffscreenNames.includes(n)),
            };
        }

        双通道 = { onSceneNames, pureOffscreenNames, onSceneCards, onSceneMessages, offscreenData };
    }

    const 幕后自主度: 幕后自主度 = settings.更新.幕后自主度 ?? '活水';
    const 单通道强制结账 = 启用双通道 && 双通道
        ? []
        : 计算强制结账(data.NPC, tracked, 视图时间, 幕后自主度, inSceneHint, Math.random, 快照序列);
    const 幕后阻力备注 = 单通道强制结账
        .filter(x => x.阻力签)
        .map(x => `[幕后阻力签] ${x.名}→${x.阻力签}`);

    const { messages } = 启用双通道 && 双通道
        ? { messages: 双通道.onSceneMessages }
        : buildUpdateMessages({
            reply, replyCount: recent.length, context, tracked, inSceneHint, currentCards,
            autoTrackEnabled: settings.更新.自动建档 !== false,
            physioEnabled: 生理走副接口 ? false : settings.更新.生理监测, 生理走副接口,
            恋爱对象名单: tracked.filter((name: string) => 是恋爱对象(currentCards[name])),
            恋爱待开局名单: 筛选恋爱待开局(data.NPC, tracked),
            立场待开局名单: 筛选立场待开局(data.NPC, tracked),
            自定义段: settings.提示词?.自定义段 ?? [],
            预填充: !!settings.更新.预填充,
            worldbook, 烟火保密动态, currentStoryTime: data.剧情时间, storyTimeHint,
            storyTimeHint仅时分: 仅时分提示, storySpan, 极短跨度, 同地幕后分组, 久未更新, 本轮唤醒名单: [...new Set([...本轮唤醒名单, ...幕后唤醒名单])], 停滞提醒, 待回应交汇: 提取待回应交汇(data.NPC, tracked, inSceneHint), 幕后自主度, 强制结账: 单通道强制结账, recentTrace, playerName, playerDescription,
            暗线行动簿,
            远程传信候选: 计算远程传信候选(data.NPC ?? {}, inSceneHint),
            决策路由,
            展开宏,
        });

    const 请求体 = messages
        .map(m => `【${m.role === 'system' ? '系统指令' : m.role === 'user' ? '用户' : '助手'}】\n${m.content}`)
        .join('\n\n────────\n\n');
    const 规模 = 计算规模({ 追踪: tracked.length, 卡片: currentCards, 世界书条数: worldbook条数, 世界书字数: worldbook.length, 请求体 });
    const replyIdsList = recent.map(m => m.message_id);
    const 写新日志 = (debugStore as any).开始新记录 ?? debugStore.record;
    写新日志({ time: Date.now(), model: settings.接口.模型, replyIds: replyIdsList, replyPreview: reply.slice(0, 150), request: 请求体, 规模, 决策摘要: 本轮决策摘要 });
    console.info(`[彼方] 开始更新幕后NPC状态 (使用最近 ${recent.length} 条回复: #${replyIdsList.join(', #')}${启用双通道 && 双通道 ? `，双通道隔离：涉正文 ${双通道.onSceneNames.length} 人 / 纯幕后 ${双通道.pureOffscreenNames.length} 人` : ''})`);

    return { data, messages, playerName, recent, storySpan, inSceneHint, 决策路由, 决策摘要: 本轮决策摘要, playerContext: rawContext, reply, 本轮唤醒名单, 幕后唤醒名单, 双通道, 幕后阻力备注 };
}
