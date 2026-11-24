import type { Host } from './host';
// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import { buildInjectionPrompt, 渲染明细正文 } from './prompts';
import type { 逐轮上下文 } from './prompts';
import { ACU_BLOCKED_KEYWORDS, BIFANG_WORLDBOOK_ENTRY_NAME, isBifangEntry, isLegacyBifangEntry, sanitizeBifangEntryName, 取条目角色 } from './彼方条目';
import { 世界书关键词们 } from './提及';
import { useMainPromptStore } from './日志仓';
import type { 彼方数据 } from './快照';
import type { 世界书写入目标 } from './settings';
import { getSettings } from './settings';
import { loadData } from './快照';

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
            throw Error(`取聊天世界书失败: ${error instanceof Error ? error.message : String(error)}`);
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
async function syncNpcStatesWorldbook(host: Pick<Host, 'worldbook'>, data: 彼方数据, 目标: 世界书写入目标, 上下文: 逐轮上下文 = {}) {
    if (目标 === '关闭') {
        for (const name of 已有世界书(host))
            await host.worldbook.remove(name, isBifangEntry);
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
    const npcEntries = Object.entries(data.NPC ?? {});
    if (npcEntries.length === 0) {
        // 空名单 = 一条都不该留（旧条 + N 条明细一起清）。`isBifangEntry` 覆盖两者。
        await host.worldbook.remove(wbName, isBifangEntry);
        return;
    }
    // 剧情时间从 data 取（它是卡外的事实），逐轮上下文里那一份只作覆盖用
    const content = buildInjectionPrompt(npcEntries, {
        ...上下文,
        剧情时间: 上下文.剧情时间 ?? String(data?.剧情时间 ?? ''),
    });
    // 日志页「彼方写入世界书的内容」记录: 与写入条目的内容完全一致(同一个渲染函数),
    // 主AI 以及任何读取该世界书的环节读到的就是这一段
    useMainPromptStore().record(content);
    // ⚠ 这里必须用 **只认旧条** 的判据（P2b §1 的 isLegacyBifangEntry）：
    //   `isBifangEntry` 现在会命中 N 条新明细，若拿它 map，**每轮都会把明细的 content
    //   覆盖成同一份旧表** —— 实测见 P2b 交付书，2 条明细全被抹掉。
    //
    // ── 判据 12（P2a #127）：常驻条**必须恰好 1 条** ──
    //
    //  原来这里只 `find(isLegacyBifangEntry)` 就够，因为那时只有一种彼方条目。
    //  现在世界书里可能有三种：旧单条（无角色标记）/ 明细（bifangRole='明细'）/
    //  **被人打了标记的常驻条**（bifangRole='概要' 之类）。
    //
    //  若常驻条被打过标记 → `find(isLegacyBifangEntry)` 找不到 → 走 create **再建一条**
    //  → **两条 constant 概要同时注入**（双份内容、双份 token，且不报错）。
    //  **这比"冻结"更糟**：冻结至少只注入一份旧内容。
    //
    //  ⇒ 找常驻条时**按 constant 形状 + 名字**找（不只看角色标记），
    //    命中多条时归一（留第一条、删其余），并在日志里说出来。
    const 全部彼方条目 = (await host.worldbook.entries(wbName)).filter(isBifangEntry);
    const 常驻候选 = 全部彼方条目.filter(e => e.strategy?.type === 'constant');
    // 保留优先级：**没有角色标记的**（正常形态）> 有标记的（被手改过）。
    // 不能用"数组第一条"—— 顺序不代表优先级。
    const 留下 = 常驻候选.find(e => 取条目角色(e) === undefined) ?? 常驻候选[0];
    if (常驻候选.length > 1) {
        // 多条 constant = 一定是历史残留（正常路径永远只维护一条）
        console.warn(`[彼方] 世界书「${wbName}」里有 ${常驻候选.length} 条彼方常驻条目，已归一为 1 条（保留「${留下?.name}」，删除其余）: ${常驻候选.map(e => e.name).join('、')}`);
        const 留下uid = 留下?.uid;
        await host.worldbook.remove(wbName, (e: any) => isBifangEntry(e)
            && e.strategy?.type === 'constant'
            // 按 **uid** 排除保留的那条 —— 不能比对象引用（`remove` 的谓词拿到的不一定是同一个对象）
            && !(留下uid !== undefined && e.uid === 留下uid));
    }
    const existing = 留下;
    if (existing) {
        // ⚠ 若这条常驻条**带着角色标记**（被手改过 / 早期版本写的），
        //   `isLegacyBifangEntry` 不认它 → 下面的 update 会把它跳过 → **永久冻结**。
        //   所以这里先把标记**摘掉**（需求位 #127 判据 11：不得静默）。
        if (取条目角色(existing) !== undefined) {
            console.warn(`[彼方] 常驻条目「${existing.name}」带着角色标记（${取条目角色(existing)}）——那是明细/概要才该有的标记，会导致它永远不被刷新。已摘除标记。`);
        }
        // 保留其它字段, 只刷新内容; 确保防递归开启; 名字若命中 ACU 屏蔽词则改回安全名
        //
        // 判据：**形状**（彼方条目 + constant），不是 uid、也不是 isLegacyBifangEntry。
        //   · 不能用 isLegacyBifangEntry —— 它认不出"带角色标记的常驻条"（那正是要修的场景）
        //   · 不能用 uid —— updater 拿到的对象不一定带 uid（我第一版这么写，判据 10 直接红）
        //   · 用形状是精确的：**明细条是 selective**，永远不会被这个条件命中
        await host.worldbook.update(wbName, wb => wb.map((entry: any) => (
            isBifangEntry(entry) && entry.strategy?.type === 'constant'
                ? {
                    ...entry,
                    name: sanitizeBifangEntryName(entry.name || BIFANG_WORLDBOOK_ENTRY_NAME),
                    content,
                    // ⚠ 摘掉角色标记：常驻条**永远不该有**它（有了就不再被刷）
                    extra: (() => {
                        const 新extra = { ...(entry.extra ?? {}) };
                        delete 新extra.bifangRole;
                        新extra.bifang = true;
                        return 新extra;
                    })(),
                    recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
                }
                : entry)));
    }
    else {
        // 条目被删除/改名后找不到, 重新创建
        await host.worldbook.create(wbName, [
            {
                name: BIFANG_WORLDBOOK_ENTRY_NAME,
                content,
                enabled: true,
                probability: 100,
                strategy: {
                    type: 'constant',
                    keys: [],
                    keys_secondary: { logic: 'not_any', keys: [] },
                    scan_depth: 'same_as_global',
                },
                position: { type: 'after_character_definition', role: 'system', depth: 0, order: 100 },
                recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
                extra: { bifang: true },
            },
        ]);
    }
    // ── P2b §3: N 条明细（每人一条绿灯）──
    //
    //   ⚠ **旧条照旧保留**（本批有意双付）。理由见任务单文首：先抽掉旧条会让主 AI
    //     在"概要还没做"的窗口里只剩绿灯，而绿灯只在那人被正文提到时才激活 —— 功能会倒退。
    await 同步明细条(host, wbName, npcEntries, 上下文);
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
) {
    const 旧条 = (await host.worldbook.entries(wbName)).find(isLegacyBifangEntry);
    // 旧条的 position 是"运行时真相"（源码默认 depth 0，真机是 4）。取不到就退回源码默认。
    const 位置 = 旧条?.position ?? { type: 'after_character_definition', role: 'system', depth: 0, order: 100 };
    const 基准序 = Number(位置.order ?? 100);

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
    await host.worldbook.remove(wbName, entry => String(entry?.name ?? '').startsWith(明细条名前缀));

    // ⚠ 这里**没有**"同一批内去重"了（需求位 #96/#99 裁定）：
    //   名字是**角色名的纯函数** —— 只吃角色名，不看同批还有谁。
    //   撞车概率 8 位 = 3×10⁻⁷（50 人），真撞了就接受同名，不再加长。
    //   理由：任何"看同批状态"的兜底都会让名字随同批别人变化（判据 9'①③ 禁止），
    //   而且会让同一角色在不同聊天里名字不同（跨聊天改名，比撞车更难查）。
    const 明细们 = 卡们.map(([名, 卡], i) => ({
        name: 明细条目名(名),
        content: 渲染明细正文(名, 卡 ?? {}, 上下文),
        enabled: true,
        probability: 100,
        strategy: {
            type: 'selective' as const,
            // ⚠ P6（2026-11-25）：keys 用 `世界书关键词们`（全名 + 曾用名 + **拆出的各段**），
            //   不是 `别名们` —— 否则「玛丽亚·希尔」只有全名，正文写「希尔」匹配不上、明细永不激活。
            //   两者并行的理由见 `提及.ts` 里 `世界书关键词们` 的注释（`别名们` 被 `记录提及` 用着，已冻结）。
            keys: 世界书关键词们(名, 卡),
            keys_secondary: { logic: 'not_any' as const, keys: [] },
            // ⚠ **跟随 ST 全局扫描深度**（用户 2026-11-25 当面裁定：「扫描深度不要了吧？直接跟随全局就好」）
            //
            //  原来写死 `2`（= 只看最近 2 条消息）。改成 `same_as_global` 之后由酒馆的
            //  世界书全局设置决定 —— 用户在世界书面板里调一处，所有条目一起变。
            //
            //  ⚠ **这一改治不了"长聊天丢明细"**（需求位 #166 真机实测）：
            //    那件事的真因是**世界书预算裁剪** —— selective 的明细先被裁、constant 的概要后掉。
            //     末1层 / 20万预算 → 120,642 字，7 条明细，概要 ✅
            //     末1层 / 3.2万预算 →  24,982 字，0 条明细，概要也没了
            //     全聊39层 / 100万   →  27,001 字，0 条明细，概要 ✅（预算按聊天规模算，100 万也没用）
            //    所以别把这条改动说成"修复了丢明细"，那是另一件事，且是 ST 的行为不是我们的逻辑。
            scan_depth: 'same_as_global' as const,
        },
        position: { ...位置, order: 基准序 + 1 + i },
        recursion: { prevent_incoming: true, prevent_outgoing: true, delay_until: null },
        extra: { bifang: true, bifangRole: '明细', bifangName: 名 },
    }));
    if (明细们.length === 0)
        return;
    await host.worldbook.create(wbName, 明细们);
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
    // 同步失败要报到界面: 这条链路是 fire-and-forget, 吞掉异常等于"关掉了但没清干净"没人知道。
    syncNpcStatesWorldbook(host, data, 目标, { 生理监测: settings.更新.生理监测 }).catch(error => 报告世界书失败(host, error));
}

export { 世界书失败文案, 报告世界书失败, syncNpcStatesWorldbook, maybeInjectNpcStates };

