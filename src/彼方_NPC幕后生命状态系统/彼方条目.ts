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
/** 新形态的角色取值。旧单条没有这个键（迁移时靠它区分） */
type 条目角色 = '明细' | '概要';

/** 取条目的角色标记; 不是新形态（旧条 / 别家条目 / 形状不对）一律 undefined */
function 取条目角色(entry: 世界书条目形状 | null | undefined): 条目角色 | undefined {
    const 值 = entry?.extra?.[BIFANG_ROLE_KEY];
    return 值 === '明细' || 值 === '概要' ? 值 : undefined;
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
 */
function isLegacyBifangEntry(entry: 世界书条目形状 | null | undefined): boolean {
    return isBifangEntry(entry) && 取条目角色(entry) === undefined;
}
/** 若条目名命中 ACU 屏蔽词(如旧名"…幕后NPC状态"含"状态"), 改回安全条目名, 否则保留用户自定义名 */
function sanitizeBifangEntryName(currentName: unknown): string {
    const name = String(currentName || '').trim();
    return ACU_BLOCKED_KEYWORDS.some(keyword => name.includes(keyword)) ? BIFANG_WORLDBOOK_ENTRY_NAME : name;
}

export { ACU_BLOCKED_KEYWORDS, BIFANG_ENTRY_CONTENT_PREFIX, BIFANG_ROLE_KEY, BIFANG_WORLDBOOK_ENTRY_NAME, isBifangEntry, isLegacyBifangEntry, sanitizeBifangEntryName, 取条目角色 };
export type { 世界书条目形状, 条目角色 };
