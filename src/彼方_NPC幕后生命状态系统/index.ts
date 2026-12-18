import { pinia } from './pinia';
import { getSettings, useSettingsStore } from './settings';
import { useStateStore } from './数据仓';
import { captureConsole, restoreConsole, useDebugStore } from './日志仓';
import { 楼层变动后校准日志 } from './日志落盘';
import { updateNpcStates, 取消幕后更新, 注册取消钩子, 等待在途更新, 当前更新锚点, 切分支应忽略 } from './update';
import { 正文过滤 } from './聊天取料';
import { resetWorldbookCaches } from './worldbook';
import { maybeInjectNpcStates } from './worldbook-inject';
import { mountFloatingOrb } from './悬浮球界面';
import { 设提示条模式, 重置提示条状态 } from './toast';
import { setActivePinia } from 'pinia';
import { createTavernHost, type Host } from './host';
import { 构建标识 } from './构建';

const host = createTavernHost();
const 脚本按钮名 = '打开彼方';
setActivePinia(pinia);
captureConsole();
const 同步提示条模式 = () => { try { 设提示条模式(getSettings(host).更新.提示条模式); } catch { /* 忽略初始化读设置失败 */ } };
同步提示条模式();

let epoch = 0, busy = false, pendingLatest = false;
let tickTimer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
const eventDisposers: Array<() => void> = [];

function registerDisposer(handle: unknown) {
    if (typeof handle === 'function') eventDisposers.push(handle as () => void);
    else if (handle && typeof (handle as { stop?: unknown }).stop === 'function') eventDisposers.push(() => (handle as { stop: () => void }).stop());
}
const clearTickTimer = () => { if (tickTimer) { clearTimeout(tickTimer); tickTimer = null; } };
const clearRefreshTimer = () => { if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; } };
const clearTimers = () => { clearTickTimer(); clearRefreshTimer(); };
const invalidateQueue = () => { epoch++; pendingLatest = false; clearTickTimer(); };
const invalidateWork = () => { epoch++; pendingLatest = false; clearTimers(); 取消幕后更新(); };

async function runLatest(host: Host) {
    if (busy) { pendingLatest = true; return; }
    busy = true;
    const ticket = epoch;
    try {
        await 等待在途更新();
        if (ticket !== epoch) return;
        const s = getSettings(host);
        if (s.启用幕后 && s.更新.自动更新) await updateNpcStates(host);
    } finally {
        busy = false;
        if (pendingLatest && ticket === epoch) {
            pendingLatest = false;
            const s = getSettings(host);
            if (s.启用幕后 && s.更新.自动更新) await runLatest(host);
        }
    }
}

function handleChatChanged(host: Host) {
    invalidateWork();
    重置提示条状态();
    同步提示条模式();
    resetWorldbookCaches();
    const stateStore = useStateStore();
    stateStore.reload(host);
    useDebugStore().clear();
    楼层变动后校准日志(host, stateStore.data.锚点楼层);
    useDebugStore().恢复(host);
    maybeInjectNpcStates(host);
}

async function handleMessageReceived(host: Host, message_id: number) {
    const settings = getSettings(host);
    if (!settings.启用幕后 || !settings.更新.自动更新) return;
    if (!Number.isFinite(message_id) || message_id <= 0) {
        console.info('[彼方] 跳过开场白楼层(#0)的自动更新（如需从开场白初始化，可手动点击更新）');
        useDebugStore().recordSkip('开场白楼层(#0)默认不自动更新（可在面板点「更新」初始化）', message_id);
        return;
    }
    let latest;
    try { const msgs = host.chat.messages(message_id); latest = msgs[msgs.length - 1]; } catch { return; }
    if (!latest || latest.message_id <= 0 || latest.role !== 'assistant' || latest.is_hidden) return;
    const replyText = 正文过滤(settings.标签)(String(latest.message || '')).replace(/[\r\n\t]+/g, '').trim();
    const 最小字数 = settings.更新.自动更新最小字数 ?? 150;
    if (最小字数 > 0 && replyText.length < 最小字数) {
        console.warn(`[彼方] 最新正文回复过短(过滤后 ${replyText.length}字, 不足 ${最小字数} 字闸), 疑似被截断, 已跳过本次自动更新`);
        useDebugStore().recordSkip(`最新回复过滤后仅 ${replyText.length} 字（不足 ${最小字数} 字闸），已跳过自动更新`, message_id);
        return;
    }
    const frequency = Math.max(1, settings.更新.更新频率);
    if (frequency > 1) {
        let lastId = -1;
        try { lastId = host.chat.lastMessageId(); } catch { /* 取不到就按无新楼层 */ }
        const 数据 = useStateStore().data;
        const 基准 = Math.max(Number(数据?.处理到楼层 ?? 0), Number(数据?.清空层 ?? 0));
        let 待处理: ReturnType<Host['chat']['messages']>;
        try {
            待处理 = lastId > 基准 ? host.chat.messages(`${基准 + 1}-${lastId}`, { role: 'assistant' }).filter(m => !m.is_hidden) : [];
        } catch { 待处理 = []; }
        if (settings.更新.慢一步) 待处理.pop();
        if (待处理.length < frequency) {
            useDebugStore().recordSkip(`自上次处理(#${基准})以来仅 ${待处理.length} 条可分析 AI 回复（每 ${frequency} 条更新一次），跳过本轮`, message_id);
            return;
        }
    }
    useDebugStore().clearSkip();
    await runLatest(host);
}

$(function () {
    useStateStore().reload(host);
    registerDisposer(注册取消钩子(invalidateQueue));
    const refreshAfterFloorChange = (h: Host) => {
        const stateStore = useStateStore();
        stateStore.reload(h);
        if (楼层变动后校准日志(h, stateStore.data.锚点楼层)) useDebugStore().clear();
        maybeInjectNpcStates(h);
    };
    registerDisposer(host.events.onMessageReceived(message_id => {
        clearTickTimer();
        const ticket = epoch;
        tickTimer = setTimeout(() => { tickTimer = null; if (ticket === epoch) handleMessageReceived(host, message_id).catch(e => console.error('[彼方] 消息处理失败:', e)); }, 1000);
    }));
    registerDisposer(host.events.onMessageDeleted(() => {
        invalidateWork();
        clearRefreshTimer();
        const ticket = epoch;
        refreshTimer = setTimeout(() => { refreshTimer = null; if (ticket === epoch) refreshAfterFloorChange(host); }, 2000);
    }));
    registerDisposer(host.events.onMessageSwiped((messageId?: number) => {
        let lastId = -1;
        try { lastId = host.chat.lastMessageId(); } catch { /* 忽略 */ }
        if (切分支应忽略(messageId, {
            activeAnchor: 当前更新锚点(),
            loadedAnchor: useStateStore().data.锚点楼层,
            slowStep: getSettings(host).更新.慢一步,
            lastMessageId: lastId,
        })) return;
        invalidateWork();
        refreshAfterFloorChange(host);
    }));
    const offGen = host.events.onGenerationAfterCommands(() => { maybeInjectNpcStates(host); });
    registerDisposer(offGen);
    let lastChatId = host.chat.currentChatId();
    registerDisposer(host.events.onChatChanged(new_chat_id => { if (lastChatId !== new_chat_id) { lastChatId = new_chat_id; handleChatChanged(host); } }));
    try {
        host.script.注册按钮(脚本按钮名);
        registerDisposer(host.script.监听按钮(脚本按钮名, () => 界面.打开面板()));
    } catch (error) { console.warn('[彼方] 注册脚本按钮失败(悬浮球不受影响):', error); }
    console.info(`[彼方] NPC幕后生命状态系统已加载 (构建 ${构建标识})`);
});

$(window).on('pagehide', () => {
    try { useSettingsStore().flush(host); } catch { /* 忽略设置冲刷异常 */ }
    try { invalidateWork(); } catch { clearTimers(); }
    while (eventDisposers.length > 0) { try { eventDisposers.pop()?.(); } catch { /* 忽略卸载解绑异常 */ } }
    restoreConsole();
});

const 界面 = mountFloatingOrb(host);
