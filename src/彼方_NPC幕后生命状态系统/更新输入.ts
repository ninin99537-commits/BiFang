import { buildUpdateMessages } from './prompts';
import { isDecisionApiActive, isPhysioSubApiActive } from './settings';
import { 执行前置决策路由, 格式化前置路由摘要, type 前置决策结果 } from './决策模型';
import { 名字出现, 上下文, 最近回复, 正文过滤, 时间提示, 补全中文月日时间, 追踪NPC } from './聊天取料';
import { 剧情跨度 } from './剧情时间';
import { getPersonaTextForNpc, 创建本轮求值环境, 建世界书索引, 读取世界书段 } from './worldbook';
import { 压缩记忆回溯 } from './记忆回溯';
import { 是恋爱对象, 待归档键 } from './卡字段';
import { 立场值键, 立场待重判键 } from './立场规则';
import { updateClearLayer, 读取快照序列 } from './快照';
import { 从存储重读 } from './当前状态';
import { 生成近期轨迹, 轨迹上限 } from './轨迹';
import { toastWarning } from './toast';
import { 确保周期长度 } from './生理规则';
import { 卡视图, 播种回写, 是否触发归档 } from './卡视图';
import { 待核对事务 } from './事务台账';
import { 计算同地幕后分组, 计算远程传信候选 } from './空间与互动';
import { 计算规模 } from './规模';
import { 格式化烟火保密切片, 读取烟火保密切片 } from './烟火联动';
import { 提及名字们, 自动唤醒休眠NPC, 自动沉寂休眠NPC } from './提及';

type 取料参数 = { host: any; settings: any; force: any; timing: any; debugStore: any; signal?: AbortSignal; onAnchor?: (anchor: number) => void };

export async function 收集本轮输入(参数: 取料参数) {
    const { host, settings, force, timing, debugStore } = 参数;
    let data = 从存储重读(host);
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

    const 唤醒结果 = 自动唤醒休眠NPC(data.NPC ?? {}, reply);
    const 本轮唤醒名单 = 唤醒结果.唤醒;
    const 本轮唤醒集合 = new Set(本轮唤醒名单);
    if (本轮唤醒名单.length > 0) {
        data = { ...data, NPC: 唤醒结果.NPC };
        console.info(`[彼方] 正文重新提及，已自动唤醒沉寂角色: ${本轮唤醒名单.join('、')}`);
    }

    const 预判沉寂楼层 = settings.更新.自动休眠楼层 ?? 0;
    if (预判沉寂楼层 > 0) {
        const 本轮提及集 = new Set<string>();
        for (const [名, 卡] of Object.entries(data.NPC ?? {})) {
            if (提及名字们(名, 卡).some(n => 名字出现(reply, n))) 本轮提及集.add(名);
        }
        const 预判休眠 = 自动沉寂休眠NPC(data.NPC ?? {}, 锚点楼层, 预判沉寂楼层, {
            剧情时间: data.剧情时间 ?? '', 阈值天数: settings.更新.自动休眠天数 ?? 0, 跳过名: 本轮提及集,
        });
        if (预判休眠.休眠.length > 0) {
            data = { ...data, NPC: 预判休眠.NPC };
            console.info(`[彼方] 更新前预判沉寂休眠（跳过本轮推演省 token）: ${预判休眠.休眠.join('、')}`);
        }
    }

    const tracked = 追踪NPC(host, settings, data);
    const inSceneHint = tracked.filter((name: string) => 提及名字们(name, data.NPC?.[name]).some(n => 名字出现(reply, n)));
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

    const 轨迹结果 = 生成近期轨迹(读取快照序列(host, 轨迹上限.K层), data.清空层 ?? 0, new Set(tracked));
    const recentTrace = 轨迹结果.文本;
    if (recentTrace)
        console.info(`[彼方] 近期轨迹: 用 ${轨迹结果.用了快照数} 份快照, 写出 ${轨迹结果.写出条数} 条变化${轨迹结果.跳过形状不一致 ? `, 跳过 ${轨迹结果.跳过形状不一致} 个形状不一致字段` : ''}${轨迹结果.截掉清空层前 ? `, 清空层截掉 ${轨迹结果.截掉清空层前} 份` : ''}`);

    const currentCards: Record<string, any> = {};
    const 生理走副接口 = isPhysioSubApiActive(settings);
    const 视图时间 = 跨度基准时刻 || data.剧情时间;
    for (const name of tracked) {
        const oldCard = data.NPC[name];
        if (!oldCard) continue;
        播种回写(oldCard, { 本轮剧情时刻: storyTimeHint, 生理开: settings.更新.生理监测, 确保周期长度 });
        const 本轮未出场 = !inSceneHint.includes(name) && !本轮唤醒集合.has(name);
        const 无待核对 = 待核对事务(oldCard['未完成事项'], 视图时间).length === 0;
        const 无待归档 = !(oldCard[待归档键] !== undefined && 是否触发归档(oldCard[待归档键], 视图时间));
        const 短跨度轻流转 = 本轮未出场 && spanResult?.档 === '短' && 无待核对 && 无待归档;
        currentCards[name] = 卡视图(oldCard, {
            剧情时间: 视图时间,
            精简往事: 本轮未出场 && spanResult?.档 === '短',
            短跨度轻流转,
            ...(生理走副接口 ? { 隐藏生理: true } : {}),
        });
    }
    const 同地幕后分组 = 计算同地幕后分组(data.NPC ?? {}, inSceneHint);

    if (settings.更新.注入世界书 && tracked.length > 0) {
        let 已发文本 = worldbook;
        const 已发身份 = new Set<string>(世界书已发身份);
        const 索引 = await 建世界书索引(host, 排除列表);
        for (const name of tracked) {
            const card = currentCards[name];
            if (!card) continue;
            const alias = String(card['曾用名'] ?? '').trim();
            try {
                const personaText = await getPersonaTextForNpc(host, name, alias, 排除列表, 已发文本, 已发身份, 索引, 本轮环境);
                if (personaText?.trim()) {
                    card['人设参考'] = personaText.trim();
                    已发文本 += `\n\n${personaText.trim()}`;
                }
            } catch (error) { console.warn(`[彼方] 获取 NPC「${name}」人设条目失败(不影响本次更新):`, error); }
        }
    }

    const 久未更新: { 名: string; 跨度: string }[] = [];
    for (const name of Object.keys(currentCards)) {
        const 个人 = 剧情跨度(data.NPC[name]?.['最后剧情时刻'], 跨度基准时刻);
        if (!个人 || 个人.档 === '短' || (spanResult && 个人.小时 - spanResult.小时 < 6)) continue;
        久未更新.push({ 名: name, 跨度: 个人.文本 });
    }

    const 烟火保密切片 = settings.更新.联动烟火保密 !== false && Object.keys(currentCards).length > 0
        ? 读取烟火保密切片(host, currentCards, 锚点楼层)
        : null;
    const 烟火保密动态 = 烟火保密切片 ? 格式化烟火保密切片(烟火保密切片) : '';
    if (烟火保密切片)
        console.info(`[彼方] 已联动烟火关联保密事件 (${烟火保密切片.条目.length} 条，来自烟火 #${烟火保密切片.楼层} 楼快照)`);

    let 决策路由: 前置决策结果 | null = null;
    const 本轮决策摘要: string[] = [];
    if (isDecisionApiActive(settings) && (settings.决策?.前置路由 || (生理走副接口 && settings.决策?.生理门控))) {
        const decisionStart = Date.now();
        const 原始追踪卡: Record<string, any> = {};
        for (const name of tracked) {
            if (data.NPC[name]) 原始追踪卡[name] = data.NPC[name];
        }
        决策路由 = await 执行前置决策路由({
            settings, reply, currentStoryTime: data.剧情时间, tracked, inSceneHint,
            currentCards: 原始追踪卡, storySpanResult: spanResult,
            autoTrack: settings.更新.自动建档 !== false, 生理走副接口, signal: 参数.signal,
        });
        timing.前置决策 = Date.now() - decisionStart;
        本轮决策摘要.push(格式化前置路由摘要(决策路由));
        if (决策路由?.跨度补强文本) {
            storySpan = !spanResult ? 决策路由.跨度补强文本 : `${storySpan}；${决策路由.跨度补强文本}`;
        }
    }

    const { messages } = buildUpdateMessages({
        reply, replyCount: recent.length, context, tracked, inSceneHint, currentCards,
        autoTrackEnabled: settings.更新.自动建档 !== false,
        physioEnabled: 生理走副接口 ? false : settings.更新.生理监测, 生理走副接口,
        恋爱对象名单: tracked.filter((name: string) => 是恋爱对象(currentCards[name])),
        立场待开局名单: tracked.filter((name: string) => {
            const 原卡 = data.NPC[name];
            return Boolean(原卡 && !是恋爱对象(原卡) && (!String(原卡[立场值键] ?? '').trim() || String(原卡[立场待重判键] ?? '').trim() === '是'));
        }),
        自定义段: settings.提示词?.自定义段 ?? [],
        预填充: !!settings.更新.预填充,
        worldbook, 烟火保密动态, currentStoryTime: data.剧情时间, storyTimeHint,
        storyTimeHint仅时分: 仅时分提示, storySpan, 极短跨度, 同地幕后分组, 久未更新, 本轮唤醒名单, recentTrace, playerName, playerDescription,
        暗线行动簿: Array.isArray(data.暗线行动簿) ? data.暗线行动簿 : [],
        远程传信候选: 计算远程传信候选(data.NPC ?? {}, inSceneHint),
        决策路由,
        展开宏: (text: string) => { try { return host.macros?.expand?.(text) ?? text; } catch { return text; } },
    });

    const 请求体 = messages
        .map(m => `【${m.role === 'system' ? '系统指令' : m.role === 'user' ? '用户' : '助手'}】\n${m.content}`)
        .join('\n\n────────\n\n');
    const 规模 = 计算规模({ 追踪: tracked.length, 卡片: currentCards, 世界书条数: worldbook条数, 世界书字数: worldbook.length, 请求体 });
    const replyIdsList = recent.map(m => m.message_id);
    debugStore.record({ time: Date.now(), model: settings.接口.模型, replyIds: replyIdsList, replyPreview: reply.slice(0, 150), request: 请求体, 规模, 决策摘要: 本轮决策摘要 });
    console.info(`[彼方] 开始更新幕后NPC状态 (使用最近 ${recent.length} 条回复: #${replyIdsList.join(', #')})`);

    return { data, messages, playerName, recent, storySpan, inSceneHint, 决策路由, 决策摘要: 本轮决策摘要, playerContext: rawContext, reply };
}
