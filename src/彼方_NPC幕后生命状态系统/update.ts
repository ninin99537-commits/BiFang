import { chatCompletion } from './api';
import { getSettings, isDecisionApiActive, isPhysioSubApiActive } from './settings';
import { 执行后置防全知质检, 应用防全知质检结果, 格式化防全知质检摘要 } from './决策模型';
import { 报告世界书失败, syncNpcStatesWorldbook } from './worldbook-inject';
import { 锚点之后的快照楼层 } from './快照';
import { 提交下一份 } from './当前状态';
import { useDebugStore } from './日志仓';
import { useUpdatingStore } from './任务中断';
import { toastError, toastInfo, toastSuccess, toastWarning, 设提示条模式 } from './toast';
import { 请求并校验 } from './模型请求';
import { applyUpdate, maskBaseUrl } from './应用更新';
import { 收集本轮输入 } from './更新输入';
import { 请求生理副模型 } from './生理副模型';
import { 正文过滤, 名字出现 } from './聊天取料';
import { 记录提及, 自动沉寂休眠NPC, 提及名字们 } from './提及';
import { 写入日志 } from './日志落盘';
import type { Host } from './host';

let isUpdating = false, generation = 0, activeUpdatePromise: Promise<void> | null = null, activeAnchor: number | null = null;
const secs = (ms: number) => (ms / 1000).toFixed(1);
const toErr = (e: unknown) => (e instanceof Error ? e : Error(String(e)));

function 等待在途更新(): Promise<void> { return activeUpdatePromise ?? Promise.resolve(); }
function 取消幕后更新(): void { generation++; useUpdatingStore().cancel('幕后'); }
function 当前更新锚点(): number | null { return activeAnchor; }
function 切分支应忽略(
    messageId: number | undefined,
    state: { activeAnchor: number | null; loadedAnchor: number; slowStep: boolean; lastMessageId: number },
): boolean {
    if (typeof messageId !== 'number' || !Number.isFinite(messageId)) return false;
    if (state.loadedAnchor >= messageId) return false;
    if (state.activeAnchor !== null) return messageId > state.activeAnchor;
    return state.slowStep && messageId > 0 && messageId >= state.lastMessageId;
}

async function updateNpcStates(host: Host, force = false) {
    if (isUpdating) { console.warn('[彼方] 上一次更新尚未完成, 已跳过本次更新'); return; }
    isUpdating = true;
    let done = false;
    const task = (async () => {
        const run = ++generation, originChatId = host.chat.currentChatId();
        const timing = { start: Date.now(), 前置: 0, 世界书: 0, 前置决策: 0, 请求: 0, 请求次数: 0, 解析应用: 0, 防全知质检: 0, 收尾: 0 };
        const 本轮备注: string[] = [];
        const debugStore = useDebugStore(), updatingStore = useUpdatingStore();
        const abortSignal = updatingStore.start('正在分析最近楼层…', '幕后');
        const 已切聊天 = () => originChatId !== null && host.chat.currentChatId() !== originChatId;
        const 检查有效 = () => {
            if (!abortSignal.aborted && generation === run && !已切聊天()) return;
            const err = Error(已切聊天() ? '聊天已切换，旧任务结果不写入当前聊天' : '更新已中断或楼层已变动');
            err.name = '失效更新';
            throw err;
        };
        let parsed = null, parseError: Error | null = null, logAnchorFloor: number | undefined, logChanged: number | undefined;
        try {
            const settings = getSettings(host);
            设提示条模式(settings.更新.提示条模式);
            if (!settings.接口.地址 || !settings.接口.模型) {
                toastWarning('彼方: 尚未配置接口地址或模型, 请先在设置中完成配置', '彼方');
                return;
            }
            const 输入 = await 收集本轮输入({ host, settings, force, timing, debugStore, signal: abortSignal, onAnchor: a => { activeAnchor = a; } });
            if (!输入) return;
            检查有效();
            const { data, messages, playerName, recent, storySpan, inSceneHint } = 输入;
            const 本轮决策摘要 = [...(输入.决策摘要 ?? [])];
            const 生理走副接口 = isPhysioSubApiActive(settings);
            const 跳过生理副 = 生理走副接口 && Boolean(输入.决策路由?.跳过生理副接口);
            if (跳过生理副) {
                const 原因 = 输入.决策路由?.跳过生理副接口原因 || '决策门控判定无需调用';
                console.info(`[彼方·决策模型] 已跳过生理副接口：${原因}`);
                本轮备注.push(`[决策门控] 跳过生理副接口：${原因}`);
            }
            logAnchorFloor = recent[recent.length - 1]?.message_id;
            const mainTask = 请求并校验({
                messages, 预填充: settings.更新.预填充, 现有卡: data.NPC ?? {}, 名单: data.名单 ?? [], 玩家名: playerName,
                自动建档: settings.更新.自动建档 !== false, 生理监测: 生理走副接口 ? false : settings.更新.生理监测,
                signal: abortSignal, 最多尝试: (settings.更新.重试次数 ?? 2) + 1,
                发请求: (msgs, opts) => { 检查有效(); return chatCompletion(host, msgs, { ...opts, timeoutMs: 180_000 }); },
                记日志: partial => { if (!已切聊天()) debugStore.record(partial); },
                报进度: 文字 => { updatingStore.message = 文字; },
                记录请求统计: 统计 => { timing.请求 = 统计.请求耗时; timing.请求次数 = 统计.请求次数; },
            });
            let 请求结果, subPhysioParsed: Record<string, any> | null = null, 副耗时 = 0;
            if (生理走副接口 && !跳过生理副) {
                const 副开始 = Date.now();
                const subTask = 请求生理副模型({ host, settings, data, recent, force, storySpan, signal: abortSignal })
                    .finally(() => { 副耗时 = Date.now() - 副开始; });
                const [mainSettled, subSettled] = await Promise.allSettled([mainTask, subTask]);
                检查有效();
                if (mainSettled.status === 'rejected') { parseError = toErr(mainSettled.reason); throw mainSettled.reason; }
                请求结果 = mainSettled.value;
                if (subSettled.status === 'fulfilled') subPhysioParsed = subSettled.value;
                else console.warn('[彼方·生理副接口] 并行任务异常（已忽略，主模型照常落盘）:', subSettled.reason);
            } else {
                try { 请求结果 = await mainTask; } catch (error) { parseError = toErr(error); throw error; }
                检查有效();
            }
            parsed = 请求结果.parsed;
            const applyStart = Date.now();
            const { 数据: newData, 摘要 } = applyUpdate(data, parsed, playerName, settings.更新.自动建档 !== false, settings.更新.生理监测, subPhysioParsed, inSceneHint, 生理走副接口, logAnchorFloor);
            logChanged = 摘要.更新.length + 摘要.移除.length;
            timing.解析应用 = Date.now() - applyStart;
            if (isDecisionApiActive(settings) && settings.决策?.防全知质检) {
                const antiStart = Date.now();
                const 处置 = settings.决策?.防全知处置 ?? '自动回退';
                const 质检结果 = await 执行后置防全知质检({
                    settings, reply: 输入.reply, playerContext: 输入.playerContext,
                    updatedNames: 摘要.更新, inSceneHint, oldNpcMap: data.NPC ?? {}, newNpcMap: newData.NPC ?? {},
                    signal: abortSignal,
                });
                timing.防全知质检 = Date.now() - antiStart;
                const 处置结果 = 应用防全知质检结果({
                    质检结果, 处置,
                    oldNpcMap: data.NPC ?? {}, newNpcMap: newData.NPC ?? {},
                });
                if (处置结果.备注.length > 0) 本轮备注.push(...处置结果.备注);
                本轮决策摘要.push(格式化防全知质检摘要(质检结果, 处置));
            }
            const 合并备注 = [...(debugStore.log?.备注 ?? []), ...本轮备注];
            debugStore.record({ time: Date.now(), updatedNpcs: 摘要.更新, removedNpcs: 摘要.移除, 备注: 合并备注, 决策摘要: 本轮决策摘要 });
            const finalizeStart = Date.now(), anchorFloor = recent[recent.length - 1].message_id, filter = 正文过滤(settings.标签);
            newData.处理到楼层 = anchorFloor;
            newData.清空层 = 0;
            newData.NPC = 记录提及(newData.NPC ?? {}, recent, filter, newData.剧情时间 ?? '').NPC;
            const 沉寂阈值 = settings.更新.自动休眠楼层 ?? 0;
            if (沉寂阈值 > 0) {
                const 休眠结果 = 自动沉寂休眠NPC(newData.NPC, anchorFloor, 沉寂阈值, { 剧情时间: newData.剧情时间 ?? '', 阈值天数: settings.更新.自动休眠天数 ?? 0 });
                if (休眠结果.休眠.length > 0) {
                    newData.NPC = 休眠结果.NPC;
                    console.info(`[彼方] 连续超过 ${沉寂阈值} 楼未提及（无待续承诺且非恋爱对象），已自动沉寂休眠: ${休眠结果.休眠.join('、')}`);
                }
            }
            检查有效();
            const 提交结果 = 提交下一份(host, newData, '本轮状态没能存进楼层(楼层可能已被删除或变量写入失败)', {
                锚点楼层: anchorFloor, 处理到楼层: anchorFloor, 消费清空层: true, 允许覆盖更新快照: false,
            });
            if (!提交结果.ok) {
                const 冲突楼层 = 锚点之后的快照楼层(host, anchorFloor);
                const 说明 = 冲突楼层.length > 0
                    ? `本轮结果因手动修改未保存: 楼层 #${冲突楼层.join('、#')} 上有更新的快照, 本轮锚点 #${anchorFloor} 之后已有它。界面已回到上一次保存的状态。`
                    : `本轮状态没能存进楼层 #${anchorFloor}(楼层可能已被删除或变量写入失败), 界面已回到上一次保存的状态, 请重新更新一次。`;
                debugStore.record({ time: Date.now(), error: 说明, 备注: debugStore.log?.备注 ?? [] });
                host.toast.warn(`彼方: ${说明}`, '彼方');
            } else if (!已切聊天() && settings.更新.世界书写入 !== '关闭') {
                const 最新正文 = recent.length > 0 ? filter(recent[recent.length - 1].message ?? '') : '';
                const 同场名单 = 最新正文 ? Object.entries(newData.NPC ?? {}).filter(([名, 卡]) => 提及名字们(名, 卡).some(n => 名字出现(最新正文, n))).map(([名]) => 名) : [];
                syncNpcStatesWorldbook(host, newData, settings.更新.世界书写入, { 未回票: 摘要.未回票, 生理监测: settings.更新.生理监测, 同场名单 }).catch(error => 报告世界书失败(host, error));
            }
            timing.收尾 = Date.now() - finalizeStart;
            const 决策耗时段 = `${timing.前置决策 > 0 ? ` + 前置决策 ${secs(timing.前置决策)}s` : ''}`;
            const 质检耗时段 = `${timing.防全知质检 > 0 ? ` + 防全知质检 ${secs(timing.防全知质检)}s` : ''}`;
            const 副耗时段 = 生理走副接口 ? (跳过生理副 ? ' + 生理副接口(门控跳过)' : ` + 生理副接口 ${secs(副耗时)}s(与主接口并行)`) : '';
            console.info(`[彼方] 本次更新总耗时 ${secs(Date.now() - timing.start)}s = 前置 ${secs(timing.前置)}s + 世界书 ${secs(timing.世界书)}s${决策耗时段} + 主接口请求 ${secs(timing.请求)}s(${timing.请求次数}次)${副耗时段} + 解析应用 ${secs(timing.解析应用)}s${质检耗时段} + 收尾 ${secs(timing.收尾)}s`);
            console.info(`[彼方] 幕后NPC状态更新完成: ${摘要.更新.join('、') || '(本次无重要NPC变化)'}${摘要.移除.length > 0 ? `; 已移除: ${摘要.移除.join('、')}` : ''}`);
            if (提交结果.ok) toastSuccess(摘要.更新.length > 0 ? `彼方: 已更新 ${摘要.更新.length} 个NPC的幕后状态${摘要.移除.length > 0 ? `，移除 ${摘要.移除.length} 个NPC` : ''}` : 摘要.移除.length > 0 ? `彼方: 已移除 ${摘要.移除.length} 个NPC` : '彼方: 本次没有重要NPC的幕后状态变化', '彼方');
        } catch (error) {
            if (已切聊天()) { console.info('[彼方] 聊天已切换，旧聊天的在途更新结果已丢弃，未写入当前聊天'); return; }
            if (abortSignal.aborted || generation !== run || (error instanceof Error && error.name === '失效更新')) {
                console.warn(`[彼方] 更新被中断: 已进行 ${secs(Date.now() - timing.start)}s(主接口请求 ${timing.请求次数} 次, 累计 ${secs(timing.请求)}s)`);
                debugStore.record({ time: Date.now(), error: '', 备注: ['用户中断了本次更新或楼层已变动(不是失败)'] });
                toastInfo('彼方: 更新已中断', '彼方');
                return;
            }
            console.error('[彼方] 更新失败:', error);
            const s = getSettings(host), stack = error instanceof Error ? (error.stack ?? '') : '', message = error instanceof Error ? error.message : String(error);
            const detail = [
                '[彼方] 更新失败', `阶段: ${parseError && parsed === null ? 'JSON 解析' : '接口调用/其他'}`,
                `耗时: 总 ${secs(Date.now() - timing.start)}s(前置 ${secs(timing.前置)}s / 世界书 ${secs(timing.世界书)}s / 主接口请求 ${secs(timing.请求)}s×${timing.请求次数}次 / 解析应用 ${secs(timing.解析应用)}s)`,
                `接口: ${maskBaseUrl(s.接口.地址) || '(未填)'} / 模型: ${s.接口.模型 || '(未选)'} / 最大token: ${s.接口.最大token}`,
                `错误: ${message}`, ...(stack ? ['堆栈:', stack] : []),
            ].join('\n');
            debugStore.record({ time: Date.now(), error: detail });
            toastError(message, '彼方更新失败');
        } finally {
            done = true; isUpdating = false; activeUpdatePromise = null; activeAnchor = null; updatingStore.stop('幕后');
            const 当前日志 = !已切聊天() ? debugStore.log : null;
            if (当前日志) {
                const 写成功 = 写入日志(host, {
                    时间: 当前日志.time, 请求: 当前日志.request, 响应: 当前日志.response, 错误: 当前日志.error,
                    ...(logAnchorFloor !== undefined ? { 楼层: logAnchorFloor } : {}), ...(logChanged !== undefined ? { 变更数: logChanged } : {}),
                    ...(当前日志.决策摘要?.length ? { 决策摘要: 当前日志.决策摘要 } : {}),
                    模型: 当前日志.model, replyIds: 当前日志.replyIds, replyPreview: 当前日志.replyPreview,
                    updatedNpcs: 当前日志.updatedNpcs, removedNpcs: 当前日志.removedNpcs,
                    规模: 当前日志.规模, 备注: 当前日志.备注,
                });
                if (!写成功) host.toast.warn('彼方: 日志没能存进聊天变量, 重载后这一轮的记录会消失', '彼方');
                else debugStore.同步历史(host);
            }
        }
    })();
    if (!done) activeUpdatePromise = task;
    return task;
}

export { updateNpcStates, 取消幕后更新, 等待在途更新, 当前更新锚点, 切分支应忽略 };
