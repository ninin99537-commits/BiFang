import type { Host } from './host';
// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import { buildInjectionPrompt, 渲染冷档案正文, 渲染明细正文, 渲染明细表, 渲染明细头, 渲染明细尾 } from './prompts';
import type { 逐轮上下文 } from './prompts';
import { ACU_BLOCKED_KEYWORDS, BIFANG_HEAD_ENTRY_NAME, BIFANG_ROLE_KEY, BIFANG_TAIL_ENTRY_NAME, BIFANG_WORLDBOOK_ENTRY_NAME, isBifangEntry, sanitizeBifangEntryName, 取条目角色, 是概要条, 是明细头, 是明细头或尾, 是明细尾 } from './彼方条目';
import { 世界书关键词们, 提及名字们 } from './提及';
import { 名字出现, 最近回复, 正文过滤 } from './聊天取料';
import { useMainPromptStore } from './日志仓';
import type { 主提示词统计 } from './日志仓';
import type { 彼方数据 } from './快照';
import type { 世界书写入目标 } from './settings';
import { getSettings } from './settings';
import { loadData } from './快照';
import { 是休眠, 是自动休眠, 是已故 } from './卡字段';
import { 串行写世界书 } from '../共用/世界书锁';

/**
 * 把彼方幕后状态写入一本世界书里的常驻条目(蓝灯常开):
 * - 角色卡主世界书: 主AI读取激活世界书时读到; 数据库剧情推进读取角色绑定世界书(主世界书)时也读到;
 * - 聊天世界书: 一场聊天一本, 群聊里各成员绑的卡不同也不会写串;
 * - 关闭: 把彼方条目从两本里都删掉(不知道上次写的是哪本, 索性都清一遍)。
 * 目标那本没绑时由 getOrCreateChat 建一本并绑上, 于是"开着开关但没绑书"不会静默不写。
 * 换目标不清理另一本: 旧条目留在原处, 由用户自己删。
 *
 * 平台访问全部走 host.worldbook(见 host.ts), 本函数不直接碰酒馆全局——
 * 于是测试里能塞一本假世界书进来, 把"新建 / 更新 / 改名 / 删除 / 没绑世界书"几种情形都跑一遍。
 * 这里保留的是**领域规则**(条目叫什么名、蓝灯常开、防递归、内容怎么渲染), 与平台无关。
 *
 * `未回票` 是**逐轮临时**的(来自本轮合并, 不落库): 本轮没被模型过问的进行中编号, 用来给那几条
 * 加上"（未表态，待确认）"。切聊天时 `handleChatChanged` 会不带它重写世界书 → 标记自然消失,
 * 语义正确——它描述的只是"这一轮"。
 */

/** 要写入的那本世界书; 关闭时返回 null, 取不到/建不出也返回 null */
async function 目标世界书(host: Pick<Host, 'worldbook'>, 目标: 世界书写入目标): Promise<string | null> {
    if (目标 === '角色卡主世界书')
        return host.worldbook.boundNames().primary;
    if (目标 === '聊天世界书') {
        try {
            return await host.worldbook.getOrCreateChat();
        }
        catch (error) {
            // 建/取书本身炸了(平台侧失败): 把原因带上去, 否则上层只能说"取不到", 排查无从下手
            throw Error(`取聊天世界书失败: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
    }
    return null;
}

/** 关掉开关时要清理的世界书: 两本都试, 都不建新书 */
function 已有世界书(host: Pick<Host, 'worldbook'>): string[] {
    const names = [];
    const primary = host.worldbook.boundNames().primary;
    if (primary)
        names.push(primary);
    const chat = host.worldbook.chatName();
    if (chat && !names.includes(chat))
        names.push(chat);
    return names;
}

/**
 * 失败文案的唯一来源: 五个调用方(启动/切聊天、AI 更新、界面改设置、数据变更、清空)
 * 与 报告世界书失败 共用同一句, 同一种失败玩家读到的话才一样。
 *
 * 必须是"哪一步失败 + 怎么改": 只说"同步失败"等于让玩家去猜。
 */
function 世界书失败文案(error: unknown): string {
    return `写入世界书失败：${error instanceof Error ? error.message : String(error)}`;
}

/**
 * 同步世界书失败的**唯一上报出口**: 四个调用方(启动/切聊天、AI 更新、界面改设置、数据变更)
 * 都走它, 于是同一件事只弹一条 —— 以前注入层自己弹一条、调用方再弹一条, 玩家看到两条。
 */
/** 比较两个字符串数组是否逐项一致 */
function 字符串数组等价(a: unknown, b: unknown): boolean {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
        return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i])
            return false;
    }
    return true;
}

/** 防递归标记是否已经落齐 */
function 防递归已齐(entry: any): boolean {
    return entry?.recursion?.prevent_incoming === true
        && entry?.recursion?.prevent_outgoing === true
        && (entry?.recursion?.delay_until ?? null) === null;
}

/**
 * 校验条目的 extra 标记是否已满足期望。
 * ⚠ 真实酒馆的 `TavernHelper.getWorldbook()` 返回的标准化条目对象**不含 `extra` 键**
 * （`'extra' in entry === false`），而单测/原始结构中会显式带 `extra: null` 或 `{ bifang: true, ... }`：
 * - 宿主不返回 `extra` 键时按“无法观测不判脏”，避免每次点发送都白白整书重写；
 * - 宿主显式返回了 `extra`（含 `extra: null` 孤儿）时严格比对，确保孤儿仍被识别并修复。
 */
function 扩展标记已齐(entry: any, 期望: Record<string, any>): boolean {
    if (!entry || typeof entry !== 'object')
        return false;
    if (!('extra' in entry))
        return true;
    const 实 = entry.extra;
    if (!实 || typeof 实 !== 'object')
        return false;
    for (const [k, v] of Object.entries(期望)) {
        if (typeof v === 'boolean') {
            if (Boolean(实[k]) !== v)
                return false;
        }
        else if (实[k] !== v) {
            return false;
        }
    }
    return true;
}

function 报告世界书失败(host: Pick<Host, 'toast'>, error: unknown): void {
    console.error('[彼方] 同步世界书条目失败:', error);
    host.toast.warn(世界书失败文案(error), '彼方');
}

/**
 * 同步幕后状态到世界书条目。
 *
 * @param 上下文 **逐轮上下文**（2026-11-20 C4）：`未回票` / `剧情时间` / `生理监测`。
 *   原来它们是三个位置参数（其中两个可选、穿五层），加字段极易错位 ——
 *   现在收成一个具名对象，调用点不会再因为"少传一个"而整体左移。
 */
interface 渲染缓存项 {
    指纹: string;
    content: string;
    明细表: { 表头: string; 行们: string[] } | null;
    头内容: string;
    尾内容: string;
    冷档案内容们: string[];
    统计: 主提示词统计;
}

/** 单份最近渲染缓存：数据/目标/逐轮上下文未变时免去重复字符串拼装，同时保留世界书读取与自愈能力 */
let 最近渲染缓存: 渲染缓存项 | null = null;

function 规范化指纹值(_key: string, value: unknown): unknown {
    if (value instanceof Set)
        return Array.from(value).sort();
    if (value instanceof Map)
        return Array.from(value.entries());
    return value;
}

function 计算渲染指纹(
    目标: 世界书写入目标,
    上下文: 逐轮上下文,
    npcEntries: Array<[string, any]>,
    自动休眠条目: Array<[string, any]>,
    已故条目: Array<[string, any]>,
): string {
    try {
        const { 自动休眠: _忽略, 已故条目: _忽略已故, ...上下文其余 } = 上下文 as Record<string, unknown>;
        return JSON.stringify({
            目标,
            生理监测: Boolean(上下文.生理监测),
            上下文: 上下文其余,
            活跃: npcEntries,
            自动休眠: 自动休眠条目,
            已故: 已故条目,
        }, 规范化指纹值);
    }
    catch {
        return '';
    }
}

async function syncNpcStatesWorldbook(host: Pick<Host, 'worldbook'> & { persona?: Pick<Host['persona'], 'name'> }, data: 彼方数据, 目标: 世界书写入目标, 上下文: 逐轮上下文 = {}) {
    if (目标 === '关闭') {
        for (const name of 已有世界书(host))
            await 串行写世界书(name, () => host.worldbook.remove(name, isBifangEntry));
        return;
    }
    const wbName = await 目标世界书(host, 目标);
    if (!wbName) {
        // 群聊里没有"当前角色卡"(this_chid 为空), 所以「角色卡主世界书」这一档在群聊里根本取不到书名。
        // 群聊能写的只有聊天世界书(一场一本, 不随发言者漂移)—— 原因里要说清楚, 否则用户会去反复改卡上的绑定。
        const 群聊 = host.worldbook.groupMemberNames().length > 0;
        throw Error(目标 === '角色卡主世界书'
            ? (群聊
                ? '群聊里没有「当前角色卡」，写不进角色卡主世界书；请把「写入世界书」改成「聊天世界书」'
                : '当前角色卡没有绑定主世界书；请先在角色卡上绑定一本世界书')
            : '没能取到当前聊天的世界书；请先在聊天上绑定一本世界书');
    }
    return await 串行写世界书(wbName, async () => {
    const 全部条目 = Object.entries(data.NPC ?? {});
    const npcEntries = 全部条目.filter(([, 卡]) => !是休眠(卡) && !是已故(卡));
    const 自动休眠条目 = 全部条目.filter(([, 卡]) => !是已故(卡) && 是自动休眠(卡));
    const 已故条目 = 全部条目.filter(([, 卡]) => 是已故(卡));
    if (npcEntries.length === 0 && 自动休眠条目.length === 0 && 已故条目.length === 0) {
        // 空名单 = 一条都不该留。`isBifangEntry` 覆盖全部种类（概要/头/明细/尾）。
        //
        // ⚠ P14：这里**必须**是"全删"，而不是"只删明细" —— 否则空名单之后会残留
        //   一对**没有行的头尾**（新形状独有的孤儿）。判据 H10。
        const 全部空检 = await host.worldbook.entries(wbName);
        if (全部空检.some(isBifangEntry))
            await host.worldbook.remove(wbName, isBifangEntry);
        return;
    }
    // 剧情时间从 data 取（它是卡外的事实），逐轮上下文里那一份只作覆盖用
    const 本轮上下文: 逐轮上下文 = {
        ...上下文,
        剧情时间: 上下文.剧情时间 ?? String(data?.剧情时间 ?? ''),
        主角名: 上下文.主角名 ?? host.persona?.name?.() ?? '',
        ...(自动休眠条目.length > 0 ? { 自动休眠: 自动休眠条目 } : {}),
        ...(已故条目.length > 0 ? { 已故条目 } : {}),
    };
    const 渲染指纹 = 计算渲染指纹(目标, 本轮上下文, npcEntries, 自动休眠条目, 已故条目);
    let 渲染结果: 渲染缓存项;
    if (渲染指纹 && 最近渲染缓存 && 最近渲染缓存.指纹 === 渲染指纹) {
        渲染结果 = 最近渲染缓存;
    }
    else {
        const content = buildInjectionPrompt(npcEntries, 本轮上下文);
        const 明细表 = npcEntries.length > 0 ? 渲染明细表(npcEntries, 本轮上下文) : null;
        const 头内容 = 明细表 ? 渲染明细头(明细表.表头) : '';
        const 尾内容 = 明细表 ? 渲染明细尾() : '';
        const 冷档案内容们 = 自动休眠条目.map(([名, 卡]) => 渲染冷档案正文(名, 卡 ?? {}, 本轮上下文));
        const 概要字数 = content.length;
        const 明细条数 = (明细表 ? 明细表.行们.length : 0) + 冷档案内容们.length;
        const 明细字数 = (明细表 ? 明细表.行们.reduce((总, 行) => 总 + 行.length, 0) : 0)
            + 冷档案内容们.reduce((总, 文) => 总 + 文.length, 0);
        const 头尾字数 = 明细表 ? 头内容.length + 尾内容.length : 0;
        渲染结果 = {
            指纹: 渲染指纹,
            content,
            明细表,
            头内容,
            尾内容,
            冷档案内容们,
            统计: {
                概要字数,
                明细条数,
                明细字数,
                头尾字数,
                总字数: 概要字数 + 明细字数 + 头尾字数,
            },
        };
        if (渲染指纹)
            最近渲染缓存 = 渲染结果;
    }
    const { content, 明细表, 头内容, 尾内容, 冷档案内容们, 统计 } = 渲染结果;
    // 日志页「彼方写入世界书的内容」记录: 与写入条目的内容完全一致(同一个渲染函数),
    // 顺带记下概要与明细（含自动休眠冷档案）的体积统计, 方便玩家判断给主 AI 注入了多少字；
    // 若与当前 store 已记录内容及统计完全一致则跳过重复写入。
    const mainPromptStore = useMainPromptStore();
    const 已记录同内容 = mainPromptStore.prompt === content
        && mainPromptStore.stats?.概要字数 === 统计.概要字数
        && mainPromptStore.stats?.明细条数 === 统计.明细条数
        && mainPromptStore.stats?.明细字数 === 统计.明细字数
        && mainPromptStore.stats?.头尾字数 === 统计.头尾字数
        && mainPromptStore.stats?.总字数 === 统计.总字数;
    if (!已记录同内容)
        mainPromptStore.record(content, 统计);

    // ── 概要 + 头 + 尾：三条 constant，**按 role 分别维护** ──
    //
    // ── ⚠ 为什么不能"所有彼方 constant 一起处理"（P14 的核心修法）──
    //
    //  旧写法是「`isBifangEntry && constant` → 覆盖 content + delete role」。
    //  加了头/尾之后它们**也是 constant** ⇒ 会做两件灾难：
    //
    //    ① **把头/尾的 content 写成概要正文** ⇒ 世界书里变成**三条一模一样的概要**
    //       ⇒ 同一份内容**注入三遍**（三份 token；玩家在面板里看到三条同名同内容，
    //       无从判断哪条是对的）。**这比"消失"更糟 —— 消失至少是缺，重复是付费买错。**
    //    ② **每轮 `delete bifangRole`** ⇒ 下轮 `取条目角色` 又认不出 ⇒ 又落回
    //       `isLegacyBifangEntry` ⇒ 又污染 order 基准 ⇒ **自我强化坏循环**（永不报错）。
    //       而且它与 H15（"补写 role='概要'"）**正面冲突**：写上去下一轮就被删。
    //
    //  ⇒ 按 role 分派：每个分支写自己的 content + 自己的 role。判据 H11 / H16。
    //
    //  ⚠ **零列时（`明细表 === null`）头/尾不进这一批**（判据 H14），
    //    但**概要照常进** —— 见上面那段"但概要照常写"。
    //    所以这里是 `[...概要, ...(明细表 ? [头, 尾] : [])]`，不是"三条恒定"。
    const 本轮条目: Array<{
        名: string;
        角色: '概要' | '头' | '尾';
        内容: string;
        序号: number;
    }> = [
        { 名: BIFANG_WORLDBOOK_ENTRY_NAME, 角色: '概要', 内容: content, 序号: 99999 },
        ...(明细表
            ? [
                { 名: BIFANG_HEAD_ENTRY_NAME, 角色: '头' as const, 内容: 头内容, 序号: 100000 },
                // 尾的序号要排在**所有明细之后** —— 明细占 100001…100000+N，所以尾 = 100000+N+1
                { 名: BIFANG_TAIL_ENTRY_NAME, 角色: '尾' as const, 内容: 尾内容, 序号: 100000 + npcEntries.length + 1 },
            ]
            : []),
    ];

    // 现有条目按 role 归类（`undefined` 归到「概要」—— 存量卡向后兼容，判据 H15）
    //
    // ⚠ P21（2026-11-26）：**头/尾必须用新谓词认，不能只靠 `isBifangEntry`。**
    //
    //   真机上 28 条 头/尾 孤儿的 `extra` 全是 `null` ⇒ `isBifangEntry` 四条腿全不中
    //   ⇒ 这里看不见它们 ⇒ 下面的 `已有角色` 判定"没有头/尾" ⇒ **每轮又建一对**。
    //   （详见 `彼方条目.是明细头` 的函数头。）
    //
    //   ⇒ 筛选条件加上 `是明细头或尾(entry)` —— 它的三条腿里包含"正文标记"，
    //     所以 `extra` 丢了、名字也被改过，只要正文还是那个标记就认得出。
    //
    //   ⚠ 但**不要**把它写成"名字以 `【彼方】` 开头"：那会误删用户手建的条目（Z5）。
    const 全部 = await host.worldbook.entries(wbName);
    const 现有 = 全部.filter(e => isBifangEntry(e) || 是明细头或尾(e));
    /**
     * 按角色归类。
     *
     * ⚠ P21：头/尾**必须**用新谓词（`是明细头` / `是明细尾`），不能只判 `取条目角色` ——
     *   后者读的是 `extra.bifangRole`，而真机孤儿那个字段是 `null`。
     */
    const 按角色 = (角色: '概要' | '头' | '尾') =>
        现有.filter(e => (角色 === '概要' ? 是概要条(e) : 角色 === '头' ? 是明细头(e) : 是明细尾(e)));
    /** 本轮 update 之前，哪些角色**本来就有**条目（决定要不要 create） */
    const 已有角色 = new Set<'概要' | '头' | '尾'>(
        本轮条目.map(项 => 项.角色).filter(角色 => 按角色(角色).length > 0),
    );
    /**
     * 建新条目时的 position 模板 —— 从**现有彼方条目**复制 `type/role/depth`。
     *
     * ⚠ `depth` 不能硬编码 0：源码默认是 0，但**真机是 4**（P2b 的教训）。
     *   第一版我在这里写死 `depth: 0`，于是"建了头之后下一轮明细的 depth 跟着变成 0"——
     *   用例「position.depth 复制旧条（4，不是硬编码 0）」当场红。
     */
    const 位置模板: Record<string, any> = 现有[0]?.position ?? {};

    // ── 每条按 role **各自归一为 1 条**（不是"所有 constant 归一条"）──
    //
    //  ⚠ 这是 P14 补-1：旧代码「多条 constant = 一定是历史残留 → 归一到 1 条」
    //    在加了头/尾之后会把**概要/头/尾 三条当成多余常驻条**归掉，头或尾**静默消失**。
    //    判据 H11。
    for (const { 角色 } of 本轮条目) {
        const 同类 = 按角色(角色);
        if (同类.length <= 1)
            continue;
        // 保留优先级：**role 正确的**（正常形态）> 靠名字/正文认出来的（被手改过）
        //
        // ⚠ P21：这里从 `取条目角色(e) === 角色` 换成新谓词 —— 否则真机那批
        //   `extra: null` 的孤儿一条都判不成"role 正确"，会退化成"保第一"。
        const 留下 = 同类.find(e => (角色 === '头' ? 是明细头(e) && 取条目角色(e) === '头'
            : 角色 === '尾' ? 是明细尾(e) && 取条目角色(e) === '尾'
                : 取条目角色(e) === 角色)) ?? 同类[0];
        console.warn(`[彼方] 世界书「${wbName}」里有 ${同类.length} 条彼方「${角色}」条目，已归一为 1 条（保留「${留下?.name}」，删除其余）: ${同类.map(e => e.name).join('、')}`);
        const 留下uid = 留下?.uid;
        await host.worldbook.remove(wbName, (e: any) => {
            // ⚠ P21：谓词换成"彼方条目 **或** 明细头/尾" —— 真机孤儿 `isBifangEntry` 认不出
            if (!isBifangEntry(e) && !是明细头或尾(e))
                return false;
            // 只删**同一角色**的多余条目 —— 别的角色不碰
            //
            // ⚠ P21：判定也要用新谓词（`是明细头` / `是明细尾`），不能只判 `取条目角色`。
            const 这条角色 = 角色 === '概要'
                ? (是概要条(e) ? '概要' : undefined)
                : 角色 === '头'
                    ? (是明细头(e) ? '头' : undefined)
                    : (是明细尾(e) ? '尾' : undefined);
            if (这条角色 !== 角色)
                return false;
            // ⚠ 排除保留的那条。**先按 uid 比；uid 缺失时退回"是不是同一个对象"** ——
            //   假宿主/某些实现里条目没有 uid，只比 uid 会让"排除"整个失效
            //   （第一版就是这样：`!(undefined !== undefined && ...)` 恒为 true，
            //    于是**连保留的那条也被删了** —— 归一之后头/尾直接消失）。
            if (留下uid !== undefined)
                return e.uid !== 留下uid;
            return e !== 留下;
        });
    }

    // ── 写入：按 role 分派（**一次 update 处理三条**，每条写自己的内容与 role）──
    //
    //  ⚠ **`role === undefined` 的彼方 constant 照改**（判据 H15 的向后兼容）：
    //    存量概要没有 role，若这里要求"必须有 role"，存量卡会被当成旧条跳过
    //    → 概要永久冻结 → 表头/明细都停在旧内容上。
    //
    //  ⚠ 但这意味着"玩家手建的、恰好被 `isBifangEntry` 认成彼方的 constant 条目"
    //    也会被改写。**这是有意的取舍**（与 P2b 以来的行为一致）。
    //    **不要**改成"检查 `extra.bifang === false` 表示玩家接管" ——
    //    那是被驳回的「形状 D」的翻版：真机孤儿连 `extra` 都是 **null**
    //    （既不是 true 也不是 false），玩家手建的条目也不会有这个字段。
    //    照它实现等于把孤儿放回来（见下面 `同步明细条` 里那段同名说明）。
    const 需更新常驻 = 现有.some((entry: any) => {
        if (entry?.strategy?.type !== 'constant')
            return false;
        const 角色 = 取条目角色(entry)
            ?? (是明细头(entry) ? '头' : 是明细尾(entry) ? '尾' : undefined);
        const 目标 = 角色 === undefined
            ? 本轮条目.find(项 => 项.角色 === '概要')
            : 本轮条目.find(项 => 项.角色 === 角色);
        if (!目标)
            return false;
        return entry.name !== sanitizeBifangEntryName(目标.名)
            || entry.content !== 目标.内容
            || Number(entry.position?.order) !== 目标.序号
            || !防递归已齐(entry)
            || !扩展标记已齐(entry, { bifang: true, [BIFANG_ROLE_KEY]: 目标.角色 });
    });
    if (需更新常驻) {
        await host.worldbook.update(wbName, wb => wb.map((entry: any) => {
            // ⚠ P21：条件从 `isBifangEntry(entry)` 扩成"彼方条目 **或** 明细头/尾" ——
            //   否则真机那批 `extra: null` 的孤儿**永远走不到这里**，也就永远补不上 extra（Z7）。
            if ((!isBifangEntry(entry) && !是明细头或尾(entry)) || entry.strategy?.type !== 'constant')
                return entry;   // 明细是 selective，不在这里处理
            // 角色判定：`取条目角色` 优先，读不到就靠名字/正文标记（P21）
            const 角色 = 取条目角色(entry)
                ?? (是明细头(entry) ? '头' : 是明细尾(entry) ? '尾' : undefined);
            // undefined = 存量概要（向后兼容）；其余按 role 找对应那一条
            const 目标 = 角色 === undefined
                ? 本轮条目.find(项 => 项.角色 === '概要')
                : 本轮条目.find(项 => 项.角色 === 角色);
            if (!目标)
                return entry;   // 认不出的 role → 不动（留给人看，不静默改）
            // role 与"它应该是"不一致 → info 说明修正了什么（判据 H16 的可见性；仅在宿主暴露 extra 时打印，避免 getWorldbook 省略 extra 导致每轮刷屏）
            if ('extra' in entry && 角色 !== 目标.角色)
                console.info(`[彼方] 世界书条目「${entry.name}」的角色标记由 ${角色 ?? '（无）'} 修正为「${目标.角色}」`);
            return {
                ...entry,
                name: sanitizeBifangEntryName(目标.名),
                content: 目标.内容,
                position: { ...(entry.position ?? {}), order: 目标.序号 },
                // ⚠ P21 Z7：`extra` 无条件写正 —— 这就是"保留那一条也必须补正"的落点。
                //   去重之后留下的条目若本来没有 extra，这里补上；有则覆盖成正确值。
                extra: { ...(entry.extra ?? {}), bifang: true, [BIFANG_ROLE_KEY]: 目标.角色 },
                recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
            };
        }));
    }

    // 缺哪条就补建哪条（改名/被删后走这条）
    //
    //  ⚠ 判据必须用 **update 之前**的 `已有角色`，不能用 `按角色()` ——
    //    后者读的是 `现有`（update 之前的快照），而 update 已经把三条都写进去了；
    //    用 `按角色().length === 0` 会在"本来就有"的轮次里**重复 create**（条目翻倍）。
    const 建 = 本轮条目
        .filter(项 => !已有角色.has(项.角色))
        .map(项 => ({
            角色: 项.角色,   // ⚠ P21：把角色带进 `建`，Z6 补写 extra 时要用（不能从条目上猜）
            name: 项.名,
            content: 项.内容,
            enabled: true,
            probability: 100,
            strategy: {
                type: 'constant' as const,
                keys: [] as string[],
                keys_secondary: { logic: 'not_any' as const, keys: [] as string[] },
                scan_depth: 'same_as_global' as const,
            },
            position: {
                type: 'after_character_definition' as const,
                role: 'system' as const,
                // ⚠ depth 从**现有条目**复制（源码默认 0，真机是 4）—— 硬编码 0 会让
                //    "建了头之后，下一轮明细的 depth 跟着变成 0"（P2b 的教训在这里又出现一次：
                //    第一版我在这里写死 0，用例的「depth 复制旧条（4）」当场红）。
                depth: Number(位置模板?.depth ?? 0),
                order: 项.序号,
            },
            recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
            extra: { bifang: true, [BIFANG_ROLE_KEY]: 项.角色 },
        }));
    if (建.length > 0)
        await host.worldbook.create(wbName, 建);

    // ── Z6（P21）：**创建后回读**，确认 extra 真的落盘了 ──
    //
    // ⚠ **这是防御，不是根因修复。** 已实测 `create` 不丢 `extra`
    //   （需求位 2026-11-26 在临时世界书验过），所以真机那 28 条孤儿
    //   **不是**"某次 create 后被宿主丢了" —— 它们更可能是更早的构建 / 别的写入路径
    //   建的，**建的时候就没写 extra**。
    //
    // ⇒ 这条挡的是"**将来某条路径又建出无 extra 的条目**"：
    //   建完立刻读回来验，发现丢了就补写 + warn 一条（这一定是宿主或别的写入路径的问题，值得知道）。
    //
    // ⚠ 为什么值得 warn 而不是静默补：**"补成功了"和"根本没丢"在日志上看起来一样** ——
    //   不 warn 的话，这个信号永远沉在水下，下一个遇到同样问题的人还得重新查一遍。
    if (建.length > 0) {
        const 回读 = (await host.worldbook.entries(wbName))
            .filter((e: any) => 建.some(项 => e?.name === 项.name));
        const 缺extra = 回读.filter((e: any) => e && typeof e === 'object' && 'extra' in e && (e?.extra?.bifang !== true || !取条目角色(e)));
        if (缺extra.length > 0) {
            console.warn(`[彼方] 世界书「${wbName}」刚建的 ${回读.length} 条里有 ${缺extra.length} 条丢了 extra.bifang 标记`
                + `（${缺extra.map((e: any) => e?.name).join('、')}）—— 已补写。`
                + '这通常不是本插件的问题（create 本身会保留 extra），值得查一下是不是别的工具/导入流程改写了条目');
            // 按名字补写（不按 uid：刚建的那批在回读里可能还没有 uid）
            const 补写名 = new Set(缺extra.map((e: any) => e?.name));
            await host.worldbook.update(wbName, wb => wb.map((entry: any) => {
                if (!补写名.has(entry?.name))
                    return entry;
                const 项 = 建.find(x => x.name === entry.name);
                if (!项)
                    return entry;
                return {
                    ...entry,
                    extra: { ...(entry.extra ?? {}), bifang: true, [BIFANG_ROLE_KEY]: 项.角色 },
                };
            }));
        }
    }

    // ── 零列时：把**残留的头/尾**删掉（判据 H14 的另一半）──
    //
    //  上一轮有明细（有头有尾），这一轮数据坏到零列 → 本轮条目不包含头/尾 →
    //  若不显式删，它们会**留在世界里**：一个表头 + 一段读法，指向**不存在的行**。
    //  那正是需求位驳回 C 方案的理由（"读法指向不存在的东西"）—— 所以这里必须删干净。
    //
    // ── ⚠ 这里**故意没有** `try/finally`（复查 2026-11-26 指出，写下来防后来人"修"）──
    //
    //  这一段清理与下面的明细同步都在 `create` 之后，而整个主体**没有 `finally`**。
    //  也就是说：**`create` 抛错时，上面那批残留不会被清理。这是正确的失败语义。**
    //
    //  为什么"不清"才是对的：
    //    ① 写入本身已经失败了 —— 此刻去清理，会把世界书改成"一半新一半没动"的
    //       中间态，而调用方拿到的只是一个错误，**没人知道清理发生过**；
    //    ② 更糟的是它制造**"清理成功"的假象**：下一轮如果 `create` 又成功，
    //       看上去一切正常，而中间那轮的注入内容无从复原（已经没人能说出它长什么样）。
    //    ③ 残留是**可见的**（头/尾还在，下一轮同步会覆盖或删掉它们），
    //       而"清理成功但写盘失败"是**不可见的** —— 两者都坏时，选可见的那个（规矩 ㉑）。
    //
    //  ⇒ 后来人若照着"资源清理要 finally"把这两段包进去，请先读上面三条。
    //    **这不是遗漏，是取舍。**
    if (!明细表) {
        if (全部.some(是明细头或尾)) {
            await host.worldbook.remove(wbName, (e: any) => {
                // ⚠ P21：用新谓词 —— `取条目角色` 对真机孤儿返回 undefined，会漏删
                return 是明细头或尾(e);
            });
        }
        // 无活跃明细且无自动休眠冷档案时，一并清掉所有明细条；若还有冷档案，交给下方 同步明细条 统一先删后建
        if (自动休眠条目.length === 0 && 全部.some((e: any) => String(e?.name ?? '').startsWith(明细条名前缀)))
            await host.worldbook.remove(wbName, (e: any) => String(e?.name ?? '').startsWith(明细条名前缀));
    }

    // ── N 条活跃明细 + M 条自动休眠绿灯冷档案（每人一条绿灯，按 NPC 名字激活）──
    if (明细表 || 自动休眠条目.length > 0)
        await 同步明细条(host, wbName, npcEntries, 本轮上下文, 明细表, 自动休眠条目, 冷档案内容们, 建.length === 0 ? 全部 : undefined);
    });
}

/** 明细条的条目名前缀。**从角色名派生**（P2b 打回后改，见下面 `明细条目名`）。 */
const 明细条名前缀 = '【彼方】NPC明细·';

/**
 * 明细条的条目名 —— **从角色名派生，不补计数器**（P2b 打回项，2026-11-25）。
 *
 * ── 为什么不用序号（`-1`、`-2`…）──
 *
 *  ① **序号会重排指向别人**：删掉名单中间一个 NPC，下一轮 `-1/-2` 重新指向剩下的人 ——
 *    名字没变、指向的人变了。判据 9 要禁止的正是这个。
 *  ② **序号对玩家零信息**：世界书面板里看到一堆 `【彼方】NPC明细-1/-2/…`，看不出谁是谁。
 *    序号当初只是为了避开 `sanitizeBifangEntryName` 撞车才引入的。
 *
 *  从角色名派生之后三件事一起成立：玩家一眼看出谁是谁 / **名字天然稳定**（同一角色名 → 同一条目名，
 *  不需要任何持久化计数器）/ "删人重排指向别人"从根上消失。
 *
 * ── 三种形态（需求位 #96/#99 裁定，**位数固定 8 位，永不按批次加长**）──
 *
 *  无屏蔽词            → `【彼方】NPC明细·<角色名>`              （不加 hash）
 *  有屏蔽词、净化后非空 → `【彼方】NPC明细·<净化后名>-<8位hash>`
 *  有屏蔽词、净化后为空 → `【彼方】NPC明细·<8位hash>`             （**没有那个 `-`**）
 *
 * ── ⚠ 为什么"撞了才加长"是错的（我第一版就是这么写的，被 #96/#99 打回）──
 *
 *  若实现成"撞了 → 加长到 8 位 → 还撞继续加长"，那：
 *
 *    同一角色，轮 1 与某人撞了 → 8 位；轮 2 那个人被删、不撞了 → 退回 4 位。
 *    ⇒ **名字随"同批还有谁"变化**，违反判据 9'①③。
 *
 *  更讽刺的是：禁止序号前缀的理由正是"名字会随同批别人变" —— 加长兜底犯了同一个错。
 *  而且"撞了才加长"会让**同一角色在不同聊天里名字不同**（同批人不同）—— 跨聊天改名比撞车更难查。
 *
 *  ⇒ 所以这里是**纯函数**：只吃角色名，不看任何同批状态（没有 `已用` 参数、没有撞车检测）。
 *    8 位 = 43 亿桶，50 人撞车约 3×10⁻⁷；真撞了就接受同名，不再加长 ——
 *    **"名字是角色名的纯函数"比多防那 3×10⁻⁷ 更重要。**
 *
 * ── ⚠ 必须先净化、再加 hash（需求位 #85）──
 *
 *  若把 hash 贴在**未净化**的名字后面（`·状态专家-a3f2`），整名仍含"状态"
 *  → `sanitizeBifangEntryName`（整名含屏蔽词就**整个**换成统一安全名）照样触发，
 *  **hash 会连名字一起被抹掉**。净化后的整名不含屏蔽词 → sanitize 原样返回。
 */
function 明细条目名(名: string): string {
    const 候选 = `${明细条名前缀}${名}`;
    // 判据就是"sanitize 会不会改写这个名字"：不改写 → 直接用（最常见）
    if (sanitizeBifangEntryName(候选) === 候选)
        return 候选;
    const 净化后 = 剥屏蔽词(名);
    return 净化后
        ? `${明细条名前缀}${净化后}-${短哈希(名, 8)}`
        : `${明细条名前缀}${短哈希(名, 8)}`;
}

/** 从角色名里剥掉 ACU 屏蔽词（含大小写无关的那几个）。剥完可能为空。 */
function 剥屏蔽词(名: string): string {
    let 剩下 = String(名 ?? '');
    for (const 词 of ACU_BLOCKED_KEYWORDS)
        剩下 = 剩下.replace(new RegExp(词.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '');
    return 剩下.replace(/[\s\-_·]+/g, '').trim();
}

/** 稳定短哈希（djb2 变体），取前 `位数` 位十六进制。只用于条目名区分，**不是安全哈希**。 */
function 短哈希(文本: string, 位数 = 8): string {
    let h = 5381;
    for (let i = 0; i < 文本.length; i++)
        h = ((h << 5) + h + 文本.charCodeAt(i)) >>> 0;
    // 32 位哈希最多 8 位十六进制；要 12/16 位时拼两轮不同种子的结果
    if (位数 <= 8)
        return h.toString(16).padStart(8, '0').slice(0, 位数);
    let h2 = 52711;
    for (let i = 0; i < 文本.length; i++)
        h2 = ((h2 << 5) + h2 + 文本.charCodeAt(i) * 31) >>> 0;
    const 拼 = h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
    return 拼.slice(0, 位数);
}

/**
 * 把 N 条明细同步进世界书（P2b §3）。
 *
 * ── 三个必须照做的点（任务单 v3，都是踩过的）──
 *
 *  ① **真名写 `extra.bifangName`，不是 `addMemo`/`comment`** —— 写入类型里没有那两个字段，
 *     照写会**静默丢掉角色名**（`@types/function/worldbook.d.ts:64-144` 全文 0 命中）。
 *  ② **`order = 旧条 order + 1 + i`** —— `+ i` 时 i=0 与旧条同序，两条同序的注入顺序不确定。
 *  ③ **`position` 从旧条运行时读、逐字段复制**，不硬编码 `depth` —— 源码 `:143` 是 `depth: 0`、
 *     真机是 4，硬编码必在某个用户环境判错。
 *
 * ── 写入策略：先删后建（而不是逐条 update）──
 *
 *  ① **条目数随名单变**：删一个 NPC 就少一条、加一个就多一条。逐条 update 只能改现有条目，
 *     处理不了"数量变了"。
 *  ② **逐条 update 要按名匹配**，而名字是从角色名派生的 —— 角色改名后旧名条目匹配不上，会残留孤儿。
 *  全删全建把这两件事一起消掉：结果只取决于"这一轮的名单"，与上一轮留下了什么无关（幂等）。
 *  代价是每次同步都重写 N 条（数量 ≤ 名单长度，几十条量级），且 uid 每轮都变。
 */
async function 同步明细条(
    host: Pick<Host, 'worldbook'>,
    wbName: string,
    卡们: Array<[string, any]>,
    上下文: 逐轮上下文,
    明细表: { 表头: string; 行们: string[] } | null,
    自动休眠卡们: Array<[string, any]> = [],
    冷档案内容们: string[] = [],
    预读全部?: any[],
) {
    // ── 明细的 order 基准：**固定 100000**，不再从"旧条"的 position 推（P14）──
    //
    //  ⚠ 旧写法是 `find(isLegacyBifangEntry)` 取"旧条 position"，那是**碰巧对**：
    //    加头/尾之前世界里只有"概要（无 role）+ 明细"，所以它恰好只命中概要。
    //    加了头/尾之后它们也是 constant，`find` 可能先命中头（order 100000）
    //    → 明细的基准被污染 → **明细排到尾巴后面**。
    //
    //  ⇒ P14 起明细的基准是**常量**（头占 100000，明细从 100001 起，尾在最后）。
    //    这样"明细的 order 基准"不再依赖任何一次 `find` 的结果 —— 结构保证，不是碰巧。
    //
    //  ⚠ position 的**其它字段**（type/role/depth）仍要从现有条目读：源码默认 depth 0，
    //    真机是 4，硬编码会在某个用户环境判错（P2b 的教训）。
    const 现有 = 预读全部 ?? await host.worldbook.entries(wbName);
    const 位置模板: Record<string, any> = 现有.find(e => 取条目角色(e) === '头')?.position
        ?? 现有.find(是概要条)?.position
        ?? { type: 'after_character_definition', role: 'system', depth: 0, order: 100000 };
    const 基准序 = 100000;

    // 先清掉上一轮的明细条（**按名字前缀清**，不依赖 extra 标记）
    //
    // ── 为什么是"先删后建"（P2b 打回后重写这段注释：旧版说的是"不依赖序号稳定性"，已不成立）──
    //
    //  ① **条目数随名单变**：删掉一个 NPC 就少一条，加一个就多一条。逐条 update 只能改现有条目，
    //     处理不了"数量变了"。
    //  ② **逐条 update 要按名匹配**，而名字是从角色名派生的 —— 角色改名（`曾用名` 迁移）后
    //     旧名条目匹配不上，会残留一条孤儿。
    //  全删全建把这两件事一起消掉：结果只取决于"这一轮的名单"，与上一轮留下了什么无关（幂等）。
    //  代价是 uid 每轮都变（世界书面板的选中态会丢）—— 已写进交付书的"没验"表。
    //
    // ── ⚠ P5（2026-11-25，真机缺陷）：谓词从 `extra` 改成**名字前缀** ──
    //
    //  旧写法 `取条目角色(entry) === '明细'` 有个致命盲区：
    //  **任何"名字对但没带 extra.bifangRole"的条目，永远删不掉** —— 它不被看见，
    //  于是每轮同步都新建一批，孤儿只增不减。
    //
    //  真机实证（需求位在 `漫威沙盒 2.4` 取的）：
    //
    //    【彼方】NPC明细·洛基  uid 708869  extra={bifang,bifangRole:'明细',bifangName:'洛基'}
    //    【彼方】NPC明细·洛基  uid 950237  extra=null        ← 无标记，旧版 dist 写的
    //    全仓：前缀 20 条 = 有 role 10 + 无 role 10
    //
    //  后果不只是"垃圾条目"：两条同名、同 keys 的 `selective` 条目**同时激活** ⇒ **明细双份注入**。
    //
    //  ⇒ **为什么前缀比 extra 可靠**：命名是 `明细条目名(角色名)` 这个**纯函数**的产物，
    //    前缀恒定；而 `extra` 是旁路标记，历史条目/别的 dist 可能没有。
    //    **判"这是不是我们的明细条"，该看它叫什么（稳定），不该看它记了什么（旁路）。**
    //
    //  ⚠ 前缀**从常量取**（`明细条名前缀`），不另抄一份 —— 抄一份就会漂。
    //
    //  ── ⚠ 这条谓词换来了"删得全"，代价是**已知风险**（需求位 #173 采纳复查建议）──
    //
    //  判据从 `extra` 变成了**名字**，所以：
    //    **玩家手建以这个前缀开头的条目，会被每次同步静默删除（无日志）。**
    //    概率极低（没人会手建这个名字），但**一旦发生是静默的**。
    //
    //  这是有意的取舍 —— 与"孤儿永远删不掉"是同一枚硬币的两面：
    //    · 孤儿留着 ⇒ **双份注入**（两条同名、同 keys 同时激活），后果更重；
    //    · 手建条目被删 ⇒ 静默少一条。
    //  ⇒ 本批选"宁可多删"。
    //
    //  ⚠ **将来若要缓解，不要靠放宽谓词**（那等于把孤儿放回来）。
    //    备选：给彼方条目加"锁定"语义。
    //
    //    ⚠ **别写"同步前检查 `extra.bifang === false` 表示玩家接管"** —— 那是被驳回的
    //      "形状 D（前缀 && extra.bifang）"的翻版：真机孤儿连 `extra` 都是 **null**
    //      （既不是 true 也不是 false），玩家手建的条目也不会有这个字段。
    //      **照它实现等于把孤儿放回来。**（复查位 P5 抓到，我原来这句就写在下面）
    // （下方先比对现有明细与本轮目标：完全一致则 0 写盘，同名非孤儿则单次原位更新，否则先按前缀 remove 再 create）

    // ⚠ 这里**没有**"同一批内去重"了（需求位 #96/#99 裁定）：
    //   名字是**角色名的纯函数** —— 只吃角色名，不看同批还有谁。
    //   撞车概率 8 位 = 3×10⁻⁷（50 人），真撞了就接受同名，不再加长。
    //   理由：任何"看同批状态"的兜底都会让名字随同批别人变化（判据 9'①③ 禁止），
    //   而且会让同一角色在不同聊天里名字不同（跨聊天改名，比撞车更难查）。
    const 明细们 = 明细表
        ? 卡们.map(([名, 卡], i) => ({
            name: 明细条目名(名),
            // P14：明细行改用**预渲染的管道行**（`渲染明细表` 里已按并集 + `—` 占位算好）。
            // 行数与 `卡们` 一一对应（同一份 `npcEntries` 算出来的），所以 `i` 能对上。
            content: 明细表.行们[i] ?? 渲染明细正文(名, 卡 ?? {}, 上下文),
            enabled: true,
            probability: 100,
            strategy: {
                type: 'selective' as const,
                // ⚠ P6（2026-11-25）：keys 用 `世界书关键词们`（全名 + 曾用名 + **拆出的各段**），
                //   不是 `别名们` —— 否则「玛丽亚·希尔」只有全名，正文写「希尔」匹配不上、明细永不激活。
                //   两者并行的理由见 `提及.ts` 里 `世界书关键词们` 的注释（`别名们` 被 `记录提及` 用着，已冻结）。
                keys: 世界书关键词们(名, 卡),
                keys_secondary: { logic: 'not_any' as const, keys: [] },
                scan_depth: 'same_as_global' as const,
            },
            // 明细占 100001…100000+N（头占 100000，尾在 100000+N+1）—— 判据 H1
            position: { ...位置模板, order: 基准序 + 1 + i },
            recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
            extra: { bifang: true, bifangRole: '明细', bifangName: 名 },
        }))
        : [];
    // 自动休眠角色的绿灯冷档案：排在明细尾条目（基准序 + 卡们.length + 1）之后，绝不夹进明细表头尾之间
    const 冷档案基准序 = 基准序 + 卡们.length + 2;
    const 冷档案们 = 自动休眠卡们.map(([名, 卡], i) => ({
        name: 明细条目名(名),
        content: 冷档案内容们[i] ?? 渲染冷档案正文(名, 卡 ?? {}, 上下文),
        enabled: true,
        probability: 100,
        strategy: {
            type: 'selective' as const,
            keys: 世界书关键词们(名, 卡),
            keys_secondary: { logic: 'not_any' as const, keys: [] },
            scan_depth: 'same_as_global' as const,
        },
        position: { ...位置模板, order: 冷档案基准序 + i },
        recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
        extra: { bifang: true, bifangRole: '明细', bifangName: 名, bifangCold: true },
    }));
    const 全部新建 = [...明细们, ...冷档案们];
    // ── 性能判脏 + 原位更新（避免每次点发送 / 无变化时删建整批明细、连刷两次世界书）──
    const 现明细 = 现有.filter((e: any) => String(e?.name ?? '').startsWith(明细条名前缀));
    const 目标按名 = new Map<string, (typeof 全部新建)[number]>();
    let 目标无重名 = true;
    for (const 项 of 全部新建) {
        if (目标按名.has(项.name)) {
            目标无重名 = false;
            break;
        }
        目标按名.set(项.name, 项);
    }
    const 现按名 = new Map<string, any>();
    let 现无重名 = true;
    for (const e of 现明细) {
        const 名 = String(e?.name ?? '');
        if (现按名.has(名)) {
            现无重名 = false;
            break;
        }
        现按名.set(名, e);
    }
    const 集合对齐 = 目标无重名 && 现无重名 && 现明细.length === 全部新建.length
        && 全部新建.every(项 => 现按名.has(项.name));
    if (集合对齐) {
        const 逐项等价 = (旧: any, 新: (typeof 全部新建)[number]) =>
            旧.content === 新.content
            && 旧.enabled !== false
            && 旧.strategy?.type === 'selective'
            && 字符串数组等价(旧.strategy?.keys, 新.strategy.keys)
            && Number(旧.position?.order) === 新.position.order
            && 防递归已齐(旧)
            && 扩展标记已齐(旧, {
                bifang: true,
                bifangRole: '明细',
                bifangName: 新.extra.bifangName,
                bifangCold: Boolean((新.extra as any).bifangCold),
            });
        if (全部新建.every(项 => 逐项等价(现按名.get(项.name), 项)))
            return;
        const 全部非孤儿 = 现明细.every(旧 => !('extra' in 旧) || (旧.extra?.bifang === true && 取条目角色(旧) === '明细'));
        if (全部非孤儿 && 全部新建.length > 0) {
            await host.worldbook.update(wbName, wb => wb.map((entry: any) => {
                const 名 = String(entry?.name ?? '');
                if (!名.startsWith(明细条名前缀))
                    return entry;
                const 新 = 目标按名.get(名);
                if (!新)
                    return entry;
                return {
                    ...entry,
                    name: 新.name,
                    content: 新.content,
                    enabled: true,
                    probability: 100,
                    strategy: {
                        ...(entry.strategy ?? {}),
                        type: 'selective' as const,
                        keys: 新.strategy.keys,
                        keys_secondary: entry.strategy?.keys_secondary ?? { logic: 'not_any' as const, keys: [] },
                        scan_depth: entry.strategy?.scan_depth ?? 'same_as_global' as const,
                    },
                    position: { ...(entry.position ?? 位置模板), order: 新.position.order },
                    recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
                    extra: { ...(entry.extra ?? {}), ...新.extra },
                };
            }));
            return;
        }
    }

    // 名单有增删、存在重名或存在 extra 缺失的旧孤儿：按名字前缀全删再重建（无旧明细时跳过空删）
    if (现明细.length > 0)
        await host.worldbook.remove(wbName, entry => String(entry?.name ?? '').startsWith(明细条名前缀));
    if (全部新建.length === 0)
        return;
    await host.worldbook.create(wbName, 全部新建);
}

/**
 * 「按当前设置把世界书同步一次」—— 四个触发器(启动/切聊天、删楼/swipe/收消息刷新、生成前命令、AI 更新后)共用的那一层。
 *
 * 它住在 worldbook-inject.ts 而不是入口 index.ts, 只为**可测**: index.ts 的 import 链会拉进
 * 悬浮球界面.vue, 而 node 里 esbuild 没有 .vue 的 loader —— 于是 index.ts 根本导入不了,
 * 任何"直接驱动这条链路"的断言都写不出来(不是没导出, 是模块加载失败)。
 * 这里没有副作用, 行为与原位置逐字相同。
 *
 * **总开关关掉 ≠ 什么都不做**: 它与「写入世界书: 关闭」是同一件事 —— 把两本里彼方的条目删掉。
 * 不这么做的话, 上一轮写进去的常驻条目会一直留在世界书里, 主 AI 继续读一份过期状态。
 * 所以四个触发器都必须**无条件**走这一趟, 谁都不要在外面加 `if (启用幕后)` 把清理挡住。
 */
/** 从最新可见 AI 回复里计算当前与主角同场的 NPC 名单，避免发消息前/手动编辑同步世界书时漏传同场名单而把同场 NPC 误写回【可能主动交汇】 */
function 计算当前同场名单(
    host: Partial<Pick<Host, 'chat'>> | null | undefined,
    data: 彼方数据,
    标签?: unknown,
): string[] {
    if (!host?.chat?.messages || !host?.chat?.lastMessageId)
        return [];
    try {
        const recent = 最近回复(host as Host, 1);
        if (recent.length === 0)
            return [];
        const 最新正文 = 正文过滤(标签)(String(recent[recent.length - 1]?.message ?? ''));
        if (!最新正文)
            return [];
        return Object.entries(data?.NPC ?? {})
            .filter(([名, 卡]) => 提及名字们(名, 卡).some(n => 名字出现(最新正文, n)))
            .map(([名]) => 名);
    }
    catch {
        return [];
    }
}

function maybeInjectNpcStates(host: Host): void {
    const settings = getSettings(host);
    // ── 这里**故意**用 `loadData` 而不是 `当前状态.从存储重读`（2026-11-20 C2）──
    //
    //  C2 把六条路收成一个入口，但**这一条不属于它们**：
    //  它要的是"盘上那份"去同步世界书，**不该顺手把界面也换掉** ——
    //  世界书同步是 fire-and-forget 的后台链路，跑一次就把用户正在看的界面改掉是错的。
    //
    //  > 统一的是"界面所见 == 落盘那份"这条不变量；**纯后台读盘不在它范围内。**
    const data = loadData(host);
    const 目标 = settings.启用幕后 ? settings.更新.世界书写入 : '关闭';
    const 同场名单 = 计算当前同场名单(host, data, settings.标签);
    // 同步失败要报到界面: 这条链路是 fire-and-forget, 吞掉异常等于"关掉了但没清干净"没人知道。
    syncNpcStatesWorldbook(host, data, 目标, { 生理监测: settings.更新.生理监测, 同场名单 }).catch(error => 报告世界书失败(host, error));
}

export { 世界书失败文案, 报告世界书失败, 计算当前同场名单, syncNpcStatesWorldbook, maybeInjectNpcStates };

