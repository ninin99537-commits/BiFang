// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import { chatCompletion } from './api';
import { getSettings, isPhysioSubApiActive } from './settings';
import { 报告世界书失败, syncNpcStatesWorldbook } from './worldbook-inject';
import { 锚点之后的快照楼层 } from './快照';
// 落盘 + 更新界面走同一个入口（C2）：**先落盘，成功了才更新界面；失败回滚**。
// 原来这里是 `writeStateSnapshot(...)` + `stateStore.data = newData` 两行手写配对，
// 失败那一支仍然把没落盘的 `newData` 交给了界面 —— 见 `当前状态.ts` 文件头。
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

// 流水线入口收一次宿主, 往下传(约定见 host.ts 顶部): 本文件不再自己取宿主,
// 用例把假宿主传给 updateNpcStates 就能把整条更新流程跑一遍。

let isUpdating = false;
let generation = 0;
let activeUpdatePromise: Promise<void> | null = null;

/** 等待当前在途的幕后更新结束（若无在途更新则立即 resolve） */
function 等待在途更新(): Promise<void> {
    return activeUpdatePromise ?? Promise.resolve();
}

/** 中断在途幕后更新（切聊天 / 删楼 / 切分支时调用，避免旧请求结果晚返回写串到新状态） */
function 取消幕后更新(): void {
    generation++;
    useUpdatingStore().cancel('幕后');
}

async function updateNpcStates(host: Host, force = false) {
    if (isUpdating) {
        console.warn('[彼方] 上一次更新尚未完成, 已跳过本次更新');
        return;
    }
    isUpdating = true;
    let done = false;
    const task = (async () => {
    const run = ++generation;
    const originChatId = host.chat.currentChatId();
    // 分段计时: 定位"更新慢"的瓶颈(前置/世界书激活/接口请求/解析应用/收尾)
    const timing = { start: Date.now(), 前置: 0, 世界书: 0, 请求: 0, 请求次数: 0, 解析应用: 0, 收尾: 0 };
    const debugStore = useDebugStore();
    const updatingStore = useUpdatingStore();
    const abortSignal = updatingStore.start('正在分析最近楼层…', '幕后');
    const 已切聊天 = () => originChatId !== null && host.chat.currentChatId() !== originChatId;
    const 检查有效 = () => {
        if (!abortSignal.aborted && generation === run && !已切聊天())
            return;
        const err = Error(已切聊天() ? '聊天已切换，旧任务结果不写入当前聊天' : '更新已中断或楼层已变动');
        err.name = '失效更新';
        throw err;
    };
    let parsed = null;
    let parseError = null;
    let logAnchorFloor: number | undefined;
    try {
        const settings = getSettings(host);
        设提示条模式(settings.更新.提示条模式);
        const { 地址, 模型 } = settings.接口;
        if (!地址 || !模型) {
            toastWarning('彼方: 尚未配置接口地址或模型, 请先在设置中完成配置', '彼方');
            return;
        }
        const 输入 = await 收集本轮输入({ host, settings, force, timing, debugStore });
        if (!输入) return; // 前置条件不满足(如没有可用的 AI 回复): 上面已经提示过用户
        检查有效();
        const { data, messages, playerName, recent, storySpan } = 输入;
        const 生理走副接口 = isPhysioSubApiActive(settings);
        logAnchorFloor = recent[recent.length - 1]?.message_id;
        let 请求结果;
        let subPhysioParsed: Record<string, any> | null = null;
        const mainTask = 请求并校验({
            messages,
            预填充: settings.更新.预填充,
            现有卡: data.NPC ?? {},
            名单: data.名单 ?? [],
            玩家名: playerName,
            自动建档: settings.更新.自动建档 !== false,
            // 2026-11-21（需求方 #671）：生理开关要传进校验层 ——
            // 用来判断"新建 + 生理开 + 一个生理字段都没写"这一档（以前完全静默）
            // 开启生理独立副接口时主模型已剥离生理指令，校验层不要求主模型写生理字段
            生理监测: 生理走副接口 ? false : settings.更新.生理监测,
            signal: abortSignal,
            最多尝试: (settings.更新.重试次数 ?? 2) + 1,
            发请求: (messages, options) => {
                检查有效();
                return chatCompletion(host, messages, options);
            },
            记日志: (partial) => {
                if (!已切聊天())
                    debugStore.record(partial);
            },
            报进度: (文字) => { updatingStore.message = 文字; },
            // 共用请求层在每个出口(成功/失败/中断)都会通知, 失败日志因此不会写成 0 次 0 秒
            记录请求统计: (统计) => {
                timing.请求 = 统计.请求耗时;
                timing.请求次数 = 统计.请求次数;
            },
        });
        if (生理走副接口) {
            const subTask = 请求生理副模型({
                host,
                settings,
                data,
                recent,
                force,
                storySpan,
                signal: abortSignal,
            });
            const [mainSettled, subSettled] = await Promise.allSettled([mainTask, subTask]);
            检查有效();
            if (mainSettled.status === 'rejected') {
                // 主模型失败时原子丢弃副模型结果，不写快照/世界书/楼层
                const err = mainSettled.reason;
                parseError = err instanceof Error ? err : Error(String(err));
                throw err;
            }
            请求结果 = mainSettled.value;
            if (subSettled.status === 'fulfilled') {
                subPhysioParsed = subSettled.value;
            }
            else {
                console.warn('[彼方·生理副接口] 并行任务异常（已忽略，主模型照常落盘）:', subSettled.reason);
                subPhysioParsed = null;
            }
        }
        else {
            try {
                // 取模型输出这一段已独立成模块(模型请求.ts): 发请求 → 解析 → 校验, 不合格就原样重试
                请求结果 = await mainTask;
            }
            catch (error) {
                // 记下来给外层 catch 判定失败阶段用(与拆分前口径一致: 取模型输出这步失败就记作 JSON 解析)
                parseError = error instanceof Error ? error : Error(String(error));
                throw error;
            }
            检查有效();
        }
        // 统计已由 记录请求统计 回调写入(成功/失败/中断都覆盖), 这里不再累加
        parsed = 请求结果.parsed;
        const applyStart = Date.now();
        const autoTrack = settings.更新.自动建档 !== false;
        // applyUpdate 一处算出"这轮发生了什么"(更新/移除/跳过/未回票), 这里只消费摘要
        const { 数据: newData, 摘要 } = applyUpdate(data, parsed, playerName, autoTrack, settings.更新.生理监测, subPhysioParsed);
        debugStore.record({ time: Date.now(), updatedNpcs: 摘要.更新, removedNpcs: 摘要.移除 });
        timing.解析应用 = Date.now() - applyStart;
        const finalizeStart = Date.now();
        // 把更新后的状态整体写入本次分析的最后一条楼层(快照随该楼层存亡:
        // 删除楼层/重roll时状态自动回退), 并同步清空层清零
        const anchorFloor = recent[recent.length - 1].message_id;
        newData.处理到楼层 = anchorFloor;
        newData.清空层 = 0;
        // 2026-11-22: 落盘前记下每个 NPC 最后一次被提到的楼层与剧情日期(隐藏键「最后提及楼层 / 最后提及日期」, 见 提及.ts)。
        // 代码按名字匹配本轮分析的那几条回复(与 更新输入.ts 同一个正文过滤, 认曾用名), 不问模型。
        // 放在 applyUpdate 之后: 本轮新建的 NPC 也能记上。
        newData.NPC = 记录提及(newData.NPC ?? {}, recent, 正文过滤(settings.标签), newData.剧情时间 ?? '').NPC;
        const 沉寂阈值 = settings.更新.自动休眠楼层 ?? 0;
        if (沉寂阈值 > 0) {
            const 休眠结果 = 自动沉寂休眠NPC(newData.NPC, anchorFloor, 沉寂阈值, {
                剧情时间: newData.剧情时间 ?? '',
                阈值天数: settings.更新.自动休眠天数 ?? 0,
            });
            if (休眠结果.休眠.length > 0) {
                newData.NPC = 休眠结果.NPC;
                console.info(`[彼方] 连续超过 ${沉寂阈值} 楼未提及（无待续承诺且非恋爱对象），已自动沉寂休眠: ${休眠结果.休眠.join('、')}`);
            }
        }
        检查有效();
        const 提交结果 = 提交下一份(
            host,
            newData,
            '本轮状态没能存进楼层(楼层可能已被删除或变量写入失败)',
            {
                锚点楼层: anchorFloor,
                处理到楼层: anchorFloor,
                消费清空层: true,
                允许覆盖更新快照: false,
            },
        );
        if (!提交结果.ok) {
            const 冲突楼层 = 锚点之后的快照楼层(host, anchorFloor);
            const 说明 = 冲突楼层.length > 0
                ? `本轮结果因手动修改未保存: 楼层 #${冲突楼层.join('、#')} 上有更新的快照, 本轮锚点 #${anchorFloor} 之后已有它。界面已回到上一次保存的状态。`
                : `本轮状态没能存进楼层 #${anchorFloor}(楼层可能已被删除或变量写入失败), 界面已回到上一次保存的状态, 请重新更新一次。`;
            debugStore.record({ time: Date.now(), error: 说明 });
            host.toast.warn(`彼方: ${说明}`, '彼方');
        }
        // 仅在楼层快照确实落盘成功且未切聊天时才同步世界书：
        // 若提交失败已回滚界面，绝不能把未落盘的 newData 写进世界书导致存档与主AI分裂。
        if (提交结果.ok && !已切聊天() && settings.更新.世界书写入 !== '关闭') {
            const 最新正文 = recent.length > 0 ? 正文过滤(settings.标签)(recent[recent.length - 1].message ?? '') : '';
            const 本轮同场 = 最新正文
                ? Object.entries(newData.NPC ?? {})
                    .filter(([名, 卡]) => 提及名字们(名, 卡).some(n => 名字出现(最新正文, n)))
                    .map(([名]) => 名)
                : [];
            syncNpcStatesWorldbook(host, newData, settings.更新.世界书写入, {
                未回票: 摘要.未回票,
                生理监测: settings.更新.生理监测,
                同场名单: 本轮同场,
            }).catch(error => 报告世界书失败(host, error));
        }
        timing.收尾 = Date.now() - finalizeStart;
        const secs = (ms: number) => (ms / 1000).toFixed(1);
        console.info(`[彼方] 本次更新总耗时 ${secs(Date.now() - timing.start)}s = 前置 ${secs(timing.前置)}s + 世界书 ${secs(timing.世界书)}s + 接口请求 ${secs(timing.请求)}s(${timing.请求次数}次) + 解析应用 ${secs(timing.解析应用)}s + 收尾 ${secs(timing.收尾)}s`);
        console.info(`[彼方] 幕后NPC状态更新完成: ${摘要.更新.join('、') || '(本次无重要NPC变化)'}${摘要.移除.length > 0 ? `; 已移除: ${摘要.移除.join('、')}` : ''}`);
        if (提交结果.ok) {
            toastSuccess(摘要.更新.length > 0
                ? `彼方: 已更新 ${摘要.更新.length} 个NPC的幕后状态${摘要.移除.length > 0 ? `，移除 ${摘要.移除.length} 个NPC` : ''}`
                : 摘要.移除.length > 0
                    ? `彼方: 已移除 ${摘要.移除.length} 个NPC`
                    : '彼方: 本次没有重要NPC的幕后状态变化', '彼方');
        }
    }
    catch (error) {
        if (已切聊天()) {
            console.info('[彼方] 聊天已切换，旧聊天的在途更新结果已丢弃，未写入当前聊天');
            return;
        }
        if (abortSignal.aborted || generation !== run || (error instanceof Error && error.name === '失效更新')) {
            const message = '更新已中断';
            console.warn(`[彼方] 更新被中断: 已进行 ${((Date.now() - timing.start) / 1000).toFixed(1)}s(接口请求 ${timing.请求次数} 次, 累计 ${((timing.请求) / 1000).toFixed(1)}s)`);
            debugStore.record({
                time: Date.now(),
                error: '',
                备注: ['用户中断了本次更新或楼层已变动(不是失败)'],
            });
            toastInfo(`彼方: ${message}`, '彼方');
            return;
        }
        console.error('[彼方] 更新失败:', error);
        const settingsNow = getSettings(host);
        const stack = error instanceof Error ? (error.stack ?? '') : '';
        const message = error instanceof Error ? error.message : String(error);
        const detail = [
            '[彼方] 更新失败',
            `阶段: ${parseError && parsed === null ? 'JSON 解析' : '接口调用/其他'}`,
            `耗时: 总 ${((Date.now() - timing.start) / 1000).toFixed(1)}s(前置 ${(timing.前置 / 1000).toFixed(1)}s / 世界书 ${(timing.世界书 / 1000).toFixed(1)}s / 接口请求 ${(timing.请求 / 1000).toFixed(1)}s×${timing.请求次数}次 / 解析应用 ${(timing.解析应用 / 1000).toFixed(1)}s)`,
            `接口: ${maskBaseUrl(settingsNow.接口.地址) || '(未填)'} / 模型: ${settingsNow.接口.模型 || '(未选)'} / 最大token: ${settingsNow.接口.最大token}`,
            `错误: ${message}`,
            ...(stack ? ['堆栈:', stack] : []),
        ].join('\n');
        debugStore.record({ time: Date.now(), error: detail });
        toastError(message, '彼方更新失败');
    }
    finally {
        done = true;
        isUpdating = false;
        activeUpdatePromise = null;
        updatingStore.stop('幕后');
        // 聊天已切换时绝不把旧聊天的日志写进新聊天的聊天变量
        if (!已切聊天()) {
            const 当前日志 = debugStore.log;
            if (当前日志) {
                const 写成 = 写入日志(host, {
                    时间: 当前日志.time,
                    请求: 当前日志.request,
                    响应: 当前日志.response,
                    错误: 当前日志.error,
                    ...(logAnchorFloor !== undefined ? { 楼层: logAnchorFloor } : {}),
                });
                if (!写成)
                    host.toast.warn('彼方: 日志没能存进聊天变量, 重载后这一轮的记录会消失', '彼方');
            }
        }
    }
    })();
    if (!done)
        activeUpdatePromise = task;
    return task;
}

export { updateNpcStates, 取消幕后更新, 等待在途更新 };

