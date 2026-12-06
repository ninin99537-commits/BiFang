// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import { pinia } from './pinia';
import { getSettings } from './settings';
import { useStateStore } from './数据仓';
import { captureConsole, restoreConsole, useDebugStore } from './日志仓';
import { 楼层变动后校准日志 } from './日志落盘';
import { updateNpcStates, 取消幕后更新, 等待在途更新 } from './update';
import { 全部AI楼层, 正文过滤 } from './聊天取料';
import { resetWorldbookCaches } from './worldbook';
import { maybeInjectNpcStates } from './worldbook-inject';
import { mountFloatingOrb } from './悬浮球界面';
import { 设提示条模式, 重置提示条状态 } from './toast';
import { setActivePinia } from 'pinia';
import { createTavernHost } from './host';
import type { Host } from './host';
import { 构建标识 } from './构建';

// 脚本入口就是平台边界: 真实宿主在这里构造一次, 往下只传窄能力(host.worldbook 等)或直接传值。
// 平台全局(getVariables/getChatMessages/getWorldbook…)只在 host.ts 里出现, 见那边的约定。
const host = createTavernHost();
/** 酒馆助手脚本库里的按钮名: 注册与监听共用同一个名字 */
const 脚本按钮名 = '打开彼方';

setActivePinia(pinia);
captureConsole();
try {
    设提示条模式(getSettings(host).更新.提示条模式);
}
catch {
    // 酒馆 API 未就绪时保持默认档，后续更新前会再同步
}
let epoch = 0;
let busy = false;
let pendingLatest = false;
let tickTimer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
const eventDisposers: Array<() => void> = [];

function registerDisposer(handle: unknown) {
    if (typeof handle === 'function') {
        eventDisposers.push(handle as () => void);
    }
    else if (handle && typeof (handle as { stop?: unknown }).stop === 'function') {
        eventDisposers.push(() => (handle as { stop: () => void }).stop());
    }
}

function clearPendingTick() {
    if (tickTimer) {
        clearTimeout(tickTimer);
        tickTimer = null;
    }
}

function clearPendingRefresh() {
    if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
    }
}

function invalidateWork() {
    epoch++;
    pendingLatest = false;
    clearPendingTick();
    clearPendingRefresh();
    取消幕后更新();
}

async function runLatest(host: Host) {
    if (busy) {
        pendingLatest = true;
        return;
    }
    busy = true;
    const ticket = epoch;
    try {
        await 等待在途更新();
        if (ticket !== epoch)
            return;
        const settings = getSettings(host);
        if (settings.启用幕后 && settings.更新.自动更新)
            await updateNpcStates(host);
    }
    finally {
        busy = false;
        if (pendingLatest && ticket === epoch) {
            pendingLatest = false;
            const settings = getSettings(host);
            if (settings.启用幕后 && settings.更新.自动更新)
                await runLatest(host);
        }
    }
}

function handleChatChanged(host: Host) {
    invalidateWork();
    重置提示条状态();
    try {
        设提示条模式(getSettings(host).更新.提示条模式);
    }
    catch {
        // 忽略
    }
    // 切聊天只刷新数据与注入，不再整页重载，避免悬浮球闪烁消失
    resetWorldbookCaches();
    const stateStore = useStateStore();
    stateStore.reload(host);
    // 日志跟着聊天走: 先清掉上一场的, 校准掉已删楼层的幽灵日志, 再从这场聊天的聊天变量里恢复落盘的那一份。
    // 以前这里只有 clear() —— 切回一场老聊天时日志页永远是空的(它其实一直存着)。
    useDebugStore().clear();
    楼层变动后校准日志(host, stateStore.data.锚点楼层);
    useDebugStore().恢复(host);
    // 关着也要走一趟: 换到的这场聊天可能还留着上一个开关状态写下的条目
    maybeInjectNpcStates(host);
}
async function handleMessageReceived(host: Host, message_id: number) {
    const settings = getSettings(host);
    if (!settings.启用幕后)
        return; // 幕后总开关: 关闭时不调用 API 不更新
    if (!settings.更新.自动更新)
        return;
    // 楼层 #0 是角色卡开场白：进入新聊天或切换/重滑开场白时酒馆也会触发 MESSAGE_RECEIVED(0)，不自动更新
    if (!Number.isFinite(message_id) || message_id <= 0) {
        console.info('[彼方] 跳过开场白楼层(#0)的自动更新（如需从开场白初始化，可手动点击更新）');
        return;
    }
    let latest;
    try {
        const messages = host.chat.messages(message_id);
        latest = messages[messages.length - 1];
    }
    catch {
        return;
    }
    if (!latest || latest.message_id <= 0 || latest.role !== 'assistant' || latest.is_hidden)
        return;
    const filter = 正文过滤(settings.标签);
    const replyText = filter(String(latest.message || '')).replace(/[\r\n\t]+/g, '').trim();
    if (replyText.length < 500) {
        console.warn(`[彼方] 最新正文回复过短(过滤后 ${replyText.length}字), 疑似被截断, 已跳过本次自动更新`);
        return;
    }
    const frequency = Math.max(1, settings.更新.更新频率);
    if (frequency > 1) {
        const assistantCount = 全部AI楼层(host).length;
        const 可分析层数 = settings.更新.慢一步 ? assistantCount - 1 : assistantCount;
        if (可分析层数 % frequency !== 0)
            return;
    }
    await runLatest(host);
}
$(function () {
    // 状态快照存在楼层变量里, 随楼层存亡——删除楼层/重roll(新swipe页没有快照)时状态
    // 自动回退。因此事件处理只剩"刷新界面与世界书注入":
    // - MESSAGE_DELETED 只"延迟"刷新, 若 2 秒内收到新消息(regenerate/重roll)则取消,
    //   由 MESSAGE_RECEIVED 的正常更新流程自然同步, 避免中间态闪烁;
    //   手动删除楼层(无后续新消息)才真正刷新。
    // - MESSAGE_SWIPED(切分支): 切回旧swipe页会恢复该页当时的快照, 新页则回退到更早
    //   楼层的快照, 刷新即可。
    function refreshAfterFloorChange(host: Host) {
        const stateStore = useStateStore();
        stateStore.reload(host);
        if (楼层变动后校准日志(host, stateStore.data.锚点楼层))
            useDebugStore().clear();
        // 与切聊天同理: 关着也要走一趟(该删的条目还在)
        maybeInjectNpcStates(host);
    }
    registerDisposer(host.events.onMessageReceived(message_id => {
        // 重roll/regenerate 的新消息到达: 取消待处理的删除刷新(更新完成后会自然同步)
        clearPendingRefresh();
        // 错峰防抖(1000ms，与烟火 1800ms / 剧情导演 2600ms 错开): 避开正文刚渲染完成的瞬间抢占主线程
        clearPendingTick();
        const ticket = epoch;
        tickTimer = setTimeout(() => {
            tickTimer = null;
            if (ticket !== epoch)
                return;
            handleMessageReceived(host, message_id).catch(error => {
                console.error('[彼方] 消息处理失败:', error);
            });
        }, 1000);
    }));
    registerDisposer(host.events.onMessageDeleted(() => {
        invalidateWork();
        clearPendingRefresh();
        // 延迟执行: 若是重roll/regenerate 的"删旧", 新消息到达时 clearPendingRefresh 取消;
        // 手动删除楼层(无后续新消息)才真正刷新; 若 2 秒内切聊(epoch 变更)则早退不刷新
        const ticket = epoch;
        refreshTimer = setTimeout(function () {
            refreshTimer = null;
            if (ticket !== epoch)
                return;
            refreshAfterFloorChange(host);
        }, 2000);
    }));
    registerDisposer(host.events.onMessageSwiped(() => {
        invalidateWork();
        refreshAfterFloorChange(host);
    }));
    const offGenerationAfterCommands = host.events.onGenerationAfterCommands(() => {
        // 与另外三个触发器对齐: **无条件**走一趟(理由见 worldbook-inject.ts 里 maybeInjectNpcStates 的注释)。
        maybeInjectNpcStates(host);
    });
    registerDisposer(offGenerationAfterCommands);
    // 读不到时返回 null, 此时首次 CHAT_CHANGED 事件直接刷新
    let lastChatId = host.chat.currentChatId();
    registerDisposer(host.events.onChatChanged(new_chat_id => {
        if (lastChatId !== new_chat_id) {
            lastChatId = new_chat_id;
            handleChatChanged(host);
        }
    }));
    // 脚本按钮「打开彼方」: 悬浮球被拖出视口 / 被收纳坞收走 / 被别的插件盖住时的备用入口。
    // 注册失败不影响悬浮球这条主路径, 所以整段包在 try 里。
    try {
        host.script.注册按钮(脚本按钮名);
        registerDisposer(host.script.监听按钮(脚本按钮名, () => 界面.打开面板()));
    } catch (error) {
        console.warn('[彼方] 注册脚本按钮失败(悬浮球不受影响):', error);
    }
    console.info(`[彼方] NPC幕后生命状态系统已加载 (构建 ${构建标识})`);
});

// B34: 卸载/热重载时统一清理定时器、事件监听、在途幕后更新并还原 console(与 captureConsole 成对)。
// 挂在本脚本自己的 window 上(与 mountFloatingOrb 里的 pagehide 同源), 脚本停用/热重载时都会走到。
$(window).on('pagehide', () => {
    try {
        invalidateWork();
    }
    catch {
        clearPendingTick();
        clearPendingRefresh();
    }
    while (eventDisposers.length > 0) {
        const dispose = eventDisposers.pop();
        try {
            dispose?.();
        }
        catch {
            // 卸载阶段忽略单个退订异常，避免阻断后续清理
        }
    }
    restoreConsole();
});

// 界面挂载器也是边界: 把同一个宿主交给悬浮球界面
const 界面 = mountFloatingOrb(host);

