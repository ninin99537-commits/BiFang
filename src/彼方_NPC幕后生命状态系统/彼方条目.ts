// 彼方写进角色卡主世界书的那一条常驻条目: 叫什么名、怎么认出它、名字撞上别的脚本屏蔽词时改叫什么。
//
// 这三件事以前散在三个地方, 而且三份判定不一致:
// - worldbook.ts 里两份一模一样的(读世界书时"把自己排除", 免得把上一轮状态卡当设定);
// - worldbook-inject.ts 一份(注入时寻找/更新/删除自己那条), 少了"备注命中"与"内容开头"两样信号。
// 后果: 条目名被改到 comment 上(酒馆插件/用户改名都可能), 或只剩 extra 标记时, 读取那侧认得出来,
// 注入那侧认不出来 → 找不到既有条目 → 又建一条重复的。
//
// 现在四样信号合成一处判定: 正文开头 / 名字 / 备注 / 标记, 命中任意一样就算我们自己写的。
//
// ── 2026-11-20 候选 3：`BIFANG_ENTRY_CONTENT_PREFIX` 迁到这里 ──
//
//   原来它在 `prompts.ts`（提示词引擎），而本文件 `import` 它 ——
//   于是**"这条世界书条目是不是彼方写的"这个身份判定，依赖了整个提示词模块**。
//
//   那是不对的方向：身份判定只需要**一个字符串常量**，
//   而 `prompts.ts` 拖着 `事务台账` / `生活状态` / `身体迹象` 三个模块。
//   任何想用 `isBifangEntry()` 的地方（比如一个只想读世界书的工具）都得把整条提示词链拖进来。
//
//   现在反过来：**前缀定义在这里**（它本来就是"条目"的属性，不是"提示词"的属性），
//   `prompts.ts` 从本文件 import —— 提示词引擎依赖条目模块是合理的
//   （它要拼出条目正文），反过来不合理。

/**
 * 写进世界书那一条的**正文开头**。
 *
 * 它有两个用途，都在本文件里：
 *   ① `isBifangEntry()` 靠它认"这条是不是我们写的"（最强特征 —— 名字和备注都会被改，正文开头不会）
 *   ② `prompts.ts` 的注入引擎把它放在注入正文第一行
 *
 * ⚠ **改这个字符串会让所有存量条目"认不出来"** —— `isBifangEntry()` 的正文判定会失效，
 *   只剩名字/备注/标记三条兜底。所以它不是一个随便改的文案。
 */
const BIFANG_ENTRY_CONTENT_PREFIX = '[彼方 · 幕后NPC状态]';

/**
 * 世界书条目在彼方眼里只有**这几个字段**是可信的, 而且字段名随来源不同(酒馆给两套形状):
 * - `getWorldbook()` 那一套: `name` / `enabled` / `strategy.{type,keys}` / `content`;
 * - 主 AI 激活数据(`getWorldInfoActivatedData`)那一套: `name|comment` / `disable` / `key` / `content`。
 * 两套都只读到这些键, 其余(uid/position/probability/recursion…)彼方从不使用, 所以这里不列。
 *
 * 为什么不用 `Record<string, unknown>`: 那样每个字段读出来都是 `unknown`, 下游就得写一堆断言;
 * 而这里字段的**名字**是确定的(只有两种来源), 不确定的只是"这一条带了哪几个"。所以写成可选字段,
 * 让 `entry.name` 直接得到 `string | undefined` —— 调用方一眼看出"可能没这个字段", 这正是要表达的意思。
 */
interface 世界书条目形状 {
    name?: string;
    /** 酒馆原生条目的"备注"; 改过名的条目会把名字放在这里 */
    comment?: string;
    /** 激活数据里的关键词: 单个或数组 */
    key?: string | string[];
    enabled?: boolean;
    /** 激活数据用 disable 表示"未启用"(与 getWorldbook 的 enabled 相反) */
    disable?: boolean;
    content?: string;
    strategy?: { type?: string; keys?: Array<string | RegExp> };
    extra?: Record<string, unknown>;
}

/** 彼方写入角色卡主世界书的常驻条目名（用于识别、更新与排除）。
 * 注意: 数据库脚本(ACU)剧情推进会屏蔽名字含"状态/规则/变量/检定/叙事"等关键词的条目,
 * 因此条目名必须避开这些词, 否则剧情推进读不到。 */
const BIFANG_WORLDBOOK_ENTRY_NAME = '【彼方】NPC幕后生活';
/**
 * 明细区**头条目**的名字（P14，2026-11-26）。
 *
 * ⚠ **三条硬约束**（每条都能被违反，且违反后都是静默坏）：
 *  ① **不能以 `明细条名前缀`（`【彼方】NPC明细·`）开头** —— 那条前缀是
 *     `同步明细条` 的清理谓词，用它开头的条目**每轮都会被删掉**（P5 的教训）。
 *  ② **不能等于 `BIFANG_WORLDBOOK_ENTRY_NAME`** —— 否则与概要同名，
 *     `sanitizeBifangEntryName` 之后两条撞在一起，世界书面板里无从分辨。
 *  ③ **不能含 `ACU_BLOCKED_KEYWORDS`**（状态/规则/变量/…）—— 命中会被
 *     `sanitizeBifangEntryName` 改名成概要名，同样是撞名。
 *
 *  `角色信息明细·开始` / `·结束` 三条都满足：不以明细前缀开头、不等于概要名、
 *  「明细/开始/结束」都不在屏蔽词表里。判据 H13。
 */
const BIFANG_HEAD_ENTRY_NAME = '【彼方】角色信息明细·开始';
/** 明细区**尾条目**的名字。约束同 `BIFANG_HEAD_ENTRY_NAME`。 */
const BIFANG_TAIL_ENTRY_NAME = '【彼方】角色信息明细·结束';

/**
 * 明细区的**开始标记**（写在头条目正文第一行）—— P21（2026-11-26）从 `prompts.ts` 挪来。
 *
 * ── 为什么挪到本文件 ──
 *
 *  P21 要让 `是明细头` / `是明细尾` 能靠**正文标记**认出"丢了 extra 的孤儿条目"。
 *  而那两个标记原来只在 `prompts.ts:1164-1166` 定义，依赖方向是
 *  `prompts.ts → 彼方条目.ts`（单向，`prompts.ts:4` 就 import 了本文件的前缀常量）。
 *
 *  ⇒ 若在本文件里直接用那两个标记，就得 `彼方条目.ts → prompts.ts` —— **形成循环依赖**，
 *    而且会把整份提示词模块拖进任何只想要一个谓词的地方。
 *
 *  ⇒ 把标记挪到本文件（挨着 `BIFANG_HEAD_ENTRY_NAME`），`prompts.ts` 反过来 import。
 *    依赖方向仍是单向，**单一构造点仍只有一处**（只是换了家）。
 *
 * ── ⚠ 为什么不在这里再写一份字面量 ──
 *
 *  两份字面量分叉时**不会报错** —— 那是 P16 W1 的病（"看起来改了什么其实什么都没改"）。
 *  判据 Z0 钉住：**挪完之后基线必须逐字节相同**（若变了，说明我挪错了或改了字）。
 */
const 明细开始标记 = '——角色信息明细开始——';
/** 明细区的**结束标记**（写在尾条目正文最后一行）。挪家理由同 `明细开始标记`。 */
const 明细结束标记 = '——角色信息明细结束——';
/** 数据库脚本(ACU)剧情推进的"条目屏蔽"关键词：命中则条目不进剧情推进上下文 */
const ACU_BLOCKED_KEYWORDS = ['规则', '思维链', 'cot', 'MVU', 'mvu', '变量', '状态', 'Status', 'Rule', 'rule', '检定', '判断', '叙事', '文风', 'InitVar', '格式'];

/**
 * 条目在"拆条目"方案里的角色（P2b，2026-11-25）。
 *
 * ── 为什么需要它 ──
 *
 *  拆成 N+1 条之后, "这是不是彼方写的"（`isBifangEntry`）与"这是不是**那条旧的单条目**"
 *  变成两个问题。前者用 `extra.bifang` 就够；后者**不能**用 `!extra.bifang` ——
 *  实测（见 P2b §1 报告）：`worldbook-inject.ts:145` 的 create 分支**会给旧条写 extra.bifang**,
 *  所以"没有 extra"只能认出"升级前建的旧条", 认不出 create 建的那批与用户改过名的那批。
 *
 *  ⇒ 改用**显式角色标记**：新形态（明细 / 概要）各自写上自己的角色；旧条**没有**这个键。
 *     于是 `isLegacyBifangEntry` = 「是彼方条目 且 没有角色标记」, 对三种旧条形态都成立,
 *     而 P2a 的概要只要标了角色就永远不会被当成旧条删掉。
 */
const BIFANG_ROLE_KEY = 'bifangRole';
/**
 * 新形态的角色取值。旧单条没有这个键（迁移时靠它区分）。
 *
 * ── P14（2026-11-26）扩到四值 ──
 *
 *  拆成「概要 + 头 + 明细 + 尾」之后，`'头'`/`'尾'` 必须**显式认** ——
 *  否则 `取条目角色` 对它们返回 `undefined`，于是：
 *    · `isLegacyBifangEntry` 把它们当成"P2b 之前的旧单条"（语义错）；
 *    · `:304` 取 order 基准时可能取到头/尾 → 明细排到尾巴后面。
 *  （这就是"条目种类是横切关注点"那条：任何按种类筛选的地方都会误命中新种类。）
 */
type 条目角色 = '明细' | '概要' | '头' | '尾';

/** 取条目的角色标记; 不是新形态（旧条 / 别家条目 / 形状不对）一律 undefined */
function 取条目角色(entry: 世界书条目形状 | null | undefined): 条目角色 | undefined {
    const 值 = entry?.extra?.[BIFANG_ROLE_KEY];
    return 值 === '明细' || 值 === '概要' || 值 === '头' || 值 === '尾' ? 值 : undefined;
}

/**
 * **这条是不是「概要」**（P14 新增；`:304` 取 order 基准要用它）。
 *
 * ── 为什么需要它，而不是继续用 `isLegacyBifangEntry` ──
 *
 *  加头/尾之前，世界书里只有"概要（无 role）+ N 条明细（role='明细'）"，
 *  所以 `find(isLegacyBifangEntry)` **恰好**只命中概要 —— **碰巧对**。
 *  加了头/尾之后它们也是 constant，`find` 可能先命中头（order 100000）
 *  → 明细的 order 基准被污染 → 明细排到尾巴后面。
 *
 *  ⇒ 把"碰巧对"换成"问对问题"：这里问的不是"是不是旧条"，而是"**是不是概要**"。
 *
 * ── ⚠ `role === undefined` 也算概要（向后兼容）──
 *
 *  用户现有的那条概要**没有 role**（P2a 建的）。若这里要求"必须有 role"，
 *  存量卡会被当成"旧条"→ order 基准错 → 首轮就把明细排错位置。
 *  所以**无 role 的彼方常驻条也认作概要**，并在同步时把 `role='概要'` 补写上去
 *  （一次性迁移，下一轮开始存量就带 role 了）。判据 H15。
 *
 *  ⚠ 但这意味着"玩家手建的、恰好被 `isBifangEntry` 认成彼方的 constant 条目"
 *    也会被当成概要改写。**这是有意的取舍**（保持与 P2b 以来一致的行为），
 *    不新增"玩家接管"语义 —— 理由见 `worldbook-inject.ts` 里那段
 *    「别写『检查 extra.bifang === false 表示玩家接管』」的说明（形状 D 的翻版）。
 */
function 是概要条(entry: 世界书条目形状 | null | undefined): boolean {
    if (!isBifangEntry(entry))
        return false;
    const 角色 = 取条目角色(entry);
    return 角色 === '概要' || 角色 === undefined;
}

/** 这条世界书条目是不是彼方自己写的。
 * 名字与备注都会因用户/插件操作而变, 正文开头是最强特征, 所以四样一起看。
 *
 * ⚠ 这四样是 **OR** 关系, 所以顺序不影响结果。`extra.bifang` 放在第一位只是为了让
 *   "新形态最可靠的信号"先被读到（拆条目之后, 明细条没有正文前缀, 只剩它能认）。
 *   不要把它读成"优先级"—— `||` 没有优先级。 */
function isBifangEntry(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    if (entry.extra?.bifang === true)
        return true;
    const 正文 = String(entry.content || '').trim();
    return 正文.startsWith(BIFANG_ENTRY_CONTENT_PREFIX)
        || entry.name === BIFANG_WORLDBOOK_ENTRY_NAME
        || entry.comment === BIFANG_WORLDBOOK_ENTRY_NAME;
}

/** 彼方所有条目的名字前缀（概要 / 头 / 明细 / 尾 四类**都以它开头**）。 */
const BIFANG_NAME_PREFIX = '【彼方】';

/**
 * **宽松版**：`extra` 丢了也认得出（P16，2026-11-26）。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ⚠⚠ **它只能用在"不收集 / 不注入"这一类路径上，绝不能用在"删数据"上。**
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ── 为什么需要它（真机提问引出的）──
 *
 *  `isBifangEntry` 的四条判据里，**明细 / 头 / 尾 只有 `extra.bifang` 一条腿**：
 *
 *  | 条目 | 正文首行 | 命中 `isBifangEntry` 的哪条 |
 *  |---|---|---|
 *  | 概要 | `[彼方 · 幕后NPC状态]…` | ① extra + ② 正文前缀 + ③ 名字 |
 *  | **明细** | `【幕后明细·名】…` | **只有 ①** |
 *  | **头** | `——角色信息明细开始——` | **只有 ①** |
 *  | **尾** | 读法 + `——角色信息明细结束——` | **只有 ①** |
 *
 *  ⇒ `extra` 一丢（快照克隆 / 导出再导入 / 第三方工具重写），这三种就变成
 *    "普通世界书条目"：
 *    ① 被 `worldbook.ts:466` 的 `acceptsEntry` **收进更新提示词**（垃圾）；
 *    ② `worldbook.ts:345` 的**自我反馈防护同时失效**（主 AI 读到自己算出来的明细再复述）。
 *
 * ── 为什么**不**直接放宽 `isBifangEntry` 本身 ──
 *
 *  它同时被**删除 / 归一 / 认身份**用（`worldbook-inject.ts:87 / :107 / :176 / :206 / :235`）。
 *  改成 `startsWith('【彼方】')` 会让**用户手建的 `【彼方】…` 条目被
 *  `remove(isBifangEntry)` 删掉** —— 那是**删数据**，比"多收集一条"严重一个量级。
 *
 *  ⇒ **两个谓词，用途分开**：宽松的只往"少收集"方向用。
 *
 * ── 为什么不用"给正文加前缀" ──
 *
 *  明细 × N 条 × 每轮一行 = 白花 token。名字判据**零成本**。
 *
 * ── 为什么是 `startsWith('【彼方】')` 而不是 `includes('彼方')` ──
 *
 *  后者会把「我的彼方笔记」「关于彼方的设定」这类用户条目也认成彼方的。
 *  前缀是**我们起名的约定**（四类条目全以它开头），`includes` 只是"提到过这个词"。
 *  判据 W4 钉住这一条。
 *
 * @see 用途白名单：`worldbook.ts` 的两处（`:345` 绿灯收集 / `:466` acceptsEntry）。
 *      **删除 / 归一 / `worldbook-inject.ts:304` 取概要 一律继续用严格版。**
 */
function 是彼方条目_宽松(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    if (isBifangEntry(entry) || 是明细头或尾(entry))
        return true;
    const 名 = String(entry.name ?? '');
    const 备注 = String(entry.comment ?? '');
    return 名.startsWith(BIFANG_NAME_PREFIX) || 备注.startsWith(BIFANG_NAME_PREFIX);
}

/**
 * **「因命名约定被排除」的判据**（P20，2026-11-26）。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 它回答的问题
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  P16 放宽了收集侧之后，**用户手建的 `【彼方】xxx` 条目会被静默排除** ——
 *  用户读不到自己写的设定，**而且没有任何提示**（W3 只保证它不被删，没保证它被看见）。
 *
 *  ⇒ 这个谓词圈出**恰好那个差集**：`是彼方条目_宽松` 为真、而 `isBifangEntry` 为假。
 *    只有落在这个差集里的条目，才是"命名约定造成的排除"。
 *
 *     · 真彼方条目（严格版也认）→ **不是**（那不是代价，那是本意）
 *     · 别家条目 / 普通条目   → **不是**（它们被排除跟命名约定无关）
 *     · 用户手建 `【彼方】我的条目` → **是**（这就是要报的那一条）
 *
 * ── ⚠ 为什么放在这里，而不是 `worldbook.ts` ──
 *
 *  ① **两个谓词都在本文件** —— 差集判据挨着它比较的两边，改任一边时**看得见**这里。
 *  ② **`worldbook.ts` 里不能出现 `isBifangEntry(` 调用** —— P16 的判据 W2 用
 *     `!/isBifangEntry\s*\(/` 钉住"这个文件一处严格版都不剩"。若在这里破例，
 *     那条判据会红，而它是**删除路径安全**的护栏，不能为了本批的便利去改它。
 *  ⇒ 于是本函数是**唯一构造点**：`worldbook.ts` 只调它，不碰严格版。
 */
function 是命名约定排除(entry: 世界书条目形状 | null | undefined): boolean {
    return 是彼方条目_宽松(entry) && !isBifangEntry(entry) && !是明细头或尾(entry);
}

/**
 * **这条是不是明细区的「头」条目**（P21，2026-11-26）。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 要治的病（真机故障）
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  真机上世界书里的 头/尾 条目**重复了**（漫威沙盒 4+4、另一个聊天 14+14 = 28 条），
 *  而且 **`extra` 全是 `null`**（28 条里只有最后 1 对有 `extra`）。
 *
 *  链条：
 *    ① `isBifangEntry` 四条腿全不中（正文不以 `[彼方 · 幕后NPC状态]` 开头、
 *       名字也不等于概要名、`extra` 是 null）⇒ **认不出**；
 *    ② `worldbook-inject.ts` 的 `现有 = entries().filter(isBifangEntry)` **看不见它们**；
 *    ③ `已有角色` 从 `现有` 派生 ⇒ 每轮都判定"没有头/尾" ⇒ **每轮又建一对**；
 *    ④ 它们是 `constant` ⇒ **每轮全量注入** ⇒ 用户的提示词里那段读法重复 4 / 14 次。
 *
 *  ⚠ **孤儿的历史来源待定**：已实测 `create` 不丢 `extra`
 *    （需求位 2026-11-26 在临时世界书验过），所以"某次 create 后被宿主丢了"**不成立**；
 *    更可能是某个更早的构建 / 别的写入路径建的，**建的时候就没写 extra**。
 *
 * ── 三条腿（OR），⚠ **绝不用"名字以 `【彼方】` 开头"** ──
 *
 *  | 腿 | 判据 | 为什么需要它 |
 *  |---|---|---|
 *  | ① **角色标记** | `取条目角色(entry) === '头'` | 正常形态（`extra` 在） |
 *  | ② **精确名字** | `entry.name === BIFANG_HEAD_ENTRY_NAME` | `extra` 丢了但名字没被改过 |
 *  | ③ **正文标记** | 正文 `trimStart()` 后以 `——角色信息明细开始——` 开头 | 名字也被改过（用户重命名） |
 *
 *  ⚠⚠ **为什么不能只用"名字以 `【彼方】` 开头"**：
 *    那会把**用户手建的 `【彼方】我的条目`** 当成垃圾删掉 —— 那是**删数据**，
 *    比"多留一条"严重一个量级。P16 的 W3 就是拦这条的护栏，判据 Z5 钉住它。
 *
 *  ⚠ 用 `trimStart()` 而不是 `trim()`：尾条目正文是"读法 + 结束标记"，
 *    头条目正文**第一行就是标记**，但前面可能有空行 —— 所以判"开头"要容忍前导空白。
 */
function 是明细头(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    // ① 角色标记（最可靠：正常形态）
    if (取条目角色(entry) === '头')
        return true;
    // ② 精确名字（extra 丢了但名字没改）
    if (entry.name === BIFANG_HEAD_ENTRY_NAME)
        return true;
    // ③ 正文开头标记（名字也被改过）
    return String(entry.content ?? '').trimStart().startsWith(明细开始标记);
}

/**
 * **这条是不是明细区的「尾」条目**（P21）。三条腿的形状与理由见 `是明细头`。
 *
 * ⚠ 尾的正文是「读法 + `——角色信息明细结束——`」，标记在**末尾**不是开头 ——
 *   所以判 `trimEnd().endsWith(...)`，与头**方向相反**。
 */
function 是明细尾(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    if (取条目角色(entry) === '尾')
        return true;
    if (entry.name === BIFANG_TAIL_ENTRY_NAME)
        return true;
    return String(entry.content ?? '').trimEnd().endsWith(明细结束标记);
}

/** 这条是不是明细区的头/尾之一（清理与去重都用它，不各写一份） */
function 是明细头或尾(entry: 世界书条目形状 | null | undefined): boolean {
    return 是明细头(entry) || 是明细尾(entry);
}

/**
 * **只认"旧的那条单条目"**（P2b §1 要求"本批不用，但必须先有"）。
 *
 * 用途只有一个：P2a 迁移时删旧条。**绝不能**用 `isBifangEntry` 去删 ——
 * 拆完之后它会把 N 条明细一起命中, 一次删光。
 *
 * ── 为什么不按任务单的字面写法（`正文前缀 && 没有 extra.bifang`）──
 *
 *  实测三种真实存在过的旧条形态：
 *
 *  | 旧条形态 | `isBifangEntry` | 字面判据 | 本函数 |
 *  |---|---|---|---|
 *  | create 建的（带 extra.bifang） | true | **false** ✗ | true |
 *  | 升级前建的（无 extra） | true | true | true |
 *  | 用户改过名的（带 extra.bifang） | true | **false** ✗ | true |
 *  | 新明细条 | true | false | **false** ✓ |
 *
 *  字面判据在 3 种旧条里漏掉 2 种 → 迁移时那两种会**永久留在世界书里**,
 *  而 `find(isBifangEntry)` 每次只更新第一条, 于是旧内容一直注入、无法清理。
 *  ⇒ 改成"是彼方条目 且 没有角色标记"。
 *
 * ── ⚠ P14：加了头/尾之后，这个谓词的语义**必须收窄** ──
 *
 *  它本来指"P2b 之前的旧单条"。头/尾也是 `constant` + `isBifangEntry`，
 *  若 `取条目角色` 不认它们，它们会**掉进这一类** —— 那是语义错。
 *  P14 已让 `取条目角色` 认 `'头'`/`'尾'`，所以它们**不再**被这里命中。
 *
 *  ⇒ **判据 H12**：这个谓词的每个调用点都要核一遍"这里吃不吃得到头/尾"。
 *    目前生产代码只有 1 处（`worldbook-inject.ts:304`），且 P14 已把它
 *    改成 `是概要条`（不再用这个谓词）—— 见那份交付书的逐处表。
 */
function isLegacyBifangEntry(entry: 世界书条目形状 | null | undefined): boolean {
    return isBifangEntry(entry) && 取条目角色(entry) === undefined;
}
/** 若条目名命中 ACU 屏蔽词(如旧名"…幕后NPC状态"含"状态"), 改回安全条目名, 否则保留用户自定义名 */
function sanitizeBifangEntryName(currentName: unknown): string {
    const name = String(currentName || '').trim();
    return ACU_BLOCKED_KEYWORDS.some(keyword => name.includes(keyword)) ? BIFANG_WORLDBOOK_ENTRY_NAME : name;
}

export { ACU_BLOCKED_KEYWORDS, BIFANG_ENTRY_CONTENT_PREFIX, BIFANG_HEAD_ENTRY_NAME, BIFANG_NAME_PREFIX, BIFANG_ROLE_KEY, BIFANG_TAIL_ENTRY_NAME, BIFANG_WORLDBOOK_ENTRY_NAME, isBifangEntry, isLegacyBifangEntry, sanitizeBifangEntryName, 取条目角色, 明细开始标记, 明细结束标记, 是彼方条目_宽松, 是命名约定排除, 是明细头, 是明细头或尾, 是明细尾, 是概要条 };
export type { 世界书条目形状, 条目角色 };
