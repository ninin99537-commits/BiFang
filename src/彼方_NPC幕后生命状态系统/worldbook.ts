// 条目内容本身的求值(ACU 模板 <if>、EJS、酒馆宏、助手变量宏、其余语法清理)不在这里 ——
// 那约 400 行与烟火同源, 已收进 共用/条目求值.ts(候选8)。本文件只剩**读哪几本世界书、
// 排除谁、常驻名单怎么并进来**这份彼方自己的策略, 以及彼方那份诊断措辞与"空表头不算命中"。
// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)。
// 原先这里还有一行从导出脚本还原出来的 vue 命名空间导入, 但本文件从头到尾没用过 vue
// (世界书求值都在 共用/条目求值.ts 里, 与 Vue 无关), 属于还原时多带的依赖, 已删掉。
import { 是彼方条目_宽松, 是命名约定排除 as 是命名约定排除_条目 } from './彼方条目';
import type { 世界书条目形状 } from './彼方条目';
import { 别名们, 世界书关键词们 } from './提及';
import type { Host } from './host';
import { 取EJS模板环境, 组装求值上下文, 收集表格名, 求值条目文本, 重置求值缓存, type 求值环境 } from '../共用/条目求值';
// 排除名单的判定与日志措辞: 与剧情导演/烟火同一份(共用/世界书排除.ts), 别再各写一份
import { 命中排除, 条目标签, 排除说明, 是别的插件条目, 是某家的条目, 烟火世界动向锚 } from '../共用/世界书排除';
/** 本家的名字 —— 传给 `是别的插件条目(条目, 本家)`，三家共用同一张身份表 */
const 本家 = '彼方';

/** 世界书读取需要的平台能力(宿主由调用方传入, 见 host.ts 顶部约定) */
type 世界书宿主 = Pick<Host, 'vars' | 'worldbook' | 'persona' | 'macros' | 'ejs' | 'acu'>;

/** 已确认"有正文"的条目: 过滤条件保证过 content 非空, 于是类型上把 content 收成 `string`,
 *  下游(拼文本、找 EJS、收集表名)不用再判空一次 —— 让类型跟着过滤条件走, 而不是靠人记。 */
type 有正文条目 = 世界书条目形状 & { content: string };

/** 判据就是各处本来就在写的那句 `entry && entry.enabled !== false && entry.content`,
 *  收成谓词后类型跟着条件走, 条目对象仍是原来那个(不复制、不改身份)。 */
function 有正文(entry: 世界书条目形状 | null | undefined): entry is 有正文条目 {
    return Boolean(entry && entry.enabled !== false && entry.content);
}

/** 「提示词模板语法」插件返回的 EJS 环境里, 彼方**只用这一个方法**。所以只声明它,
 *  不去描述整份环境 —— 那是插件的私有实现, 钉死类型会在插件升级时假报错。
 *  旧版插件根本没有这个方法, 所以返回值可空。 */
type 主AI激活函数 = (name: string, text: string) => Promise<世界书条目形状[] | null | undefined>;

/** 从插件给的 `unknown` 里取出那个方法; 拿不到就 null。
 *  判定就是原先各处都在写的那句 `typeof env.getWorldInfoActivatedData === 'function'`,
 *  提前到这一处之后, "有没有这个方法"与"调用它"就分开了 —— 判定过的分支里不必再写 `!`。 */
function 取主AI激活(env: unknown): 主AI激活函数 | null {
    // 只判"env 是真值"就取属性 —— 与原代码 `env && typeof env.getWorldInfoActivatedData === 'function'`
    // 的短路条件逐字一致(不额外要求 typeof env === 'object', 免得把"环境本身是函数"这种情形挡掉)。
    const 候选 = env ? (env as Record<string, unknown>).getWorldInfoActivatedData : undefined;
    return typeof 候选 === 'function' ? 候选 as 主AI激活函数 : null;
}

/** 共用求值器要的平台能力与文案: 能力全部从 host 接缝接上(那个 module 自己不碰平台)。
 * 彼方现行实现与烟火有两处措辞/判定不同, 照抄彼方现状:
 *   - 表未找到用全角括号、查值失败多一句"| 数据行数: 略";
 *   - EJS 环境初始化失败要记日志(烟火静默);
 *   - 空表头不参与表头模糊匹配(烟火会命中空表头那一列)。 */
function 彼方求值环境(host: 世界书宿主): 求值环境 {
    return {
        文案: {
            名字: '彼方',
            缺表: (缺失, 可用) => `[彼方] 世界书 <if cell:> 引用的表未找到: ${缺失}（可用表: ${可用 || '(无)'}）`,
            查值失败: (原因, 表名, 行名, 列名, 表头) => `[彼方] <if cell:> 查值失败(${原因}): ${表名}/${行名}/${列名}\n  该表实际表头: ${表头} | 数据行数: 略`,
            环境初始化失败: error => `[彼方] EjsTemplate(提示词模板语法插件)环境初始化失败, 世界书注入与 EJS 渲染将不可用: ${error instanceof Error ? error.message : String(error)}`,
        },
        取ACU表格: () => host.acu.tables(),
        准备EJS模板环境: () => host.ejs.prepareContext(),
        求值EJS: (text, env) => host.ejs.evaluate(text, env),
        EJS语法错误: text => host.ejs.syntaxError(text),
        展开酒馆宏: text => host.macros.expand(text),
        取助手变量: option => host.vars.get(option),
        空表头也算命中: false,
        // 批次 3-5: 不读也不写共用层的 30 秒缓存(ACU 表格 / EJS 环境)。
        // 彼方每一轮都必须看到"这一轮"的表: 切聊天/切分支/改表之后, 上轮缓存会让同一张表名
        // 读到另一份数据(两个聊天的楼层号还常常相同)。烟火的 reader 一直是这个口径。
        禁用缓存: true,
    };
}

/** 单轮求值环境: 基于 `彼方求值环境(host)` 封装，继续保持 `禁用缓存: true`（绝不启用共用层 30 秒跨轮缓存），
 *  仅在该返回对象生命周期内对 `取ACU表格` 与 `准备EJS模板环境` 做单轮懒缓存，避免同轮世界书 + N 个 NPC 人设重复读表与初始化模板环境。 */
function 创建本轮求值环境(host: 世界书宿主): 求值环境 {
    const 基础环境 = 彼方求值环境(host);
    let 已取ACU表格 = false;
    let 缓存ACU表格: unknown;
    let 缓存EJS环境Promise: Promise<unknown> | null = null;
    return {
        ...基础环境,
        禁用缓存: true,
        取ACU表格: () => {
            if (!已取ACU表格) {
                缓存ACU表格 = 基础环境.取ACU表格();
                已取ACU表格 = true;
            }
            return 缓存ACU表格;
        },
        准备EJS模板环境: () => {
            if (!缓存EJS环境Promise) {
                let pending: Promise<unknown>;
                try {
                    pending = Promise.resolve(基础环境.准备EJS模板环境()).catch((error) => {
                        if (缓存EJS环境Promise === pending)
                            缓存EJS环境Promise = null;
                        throw error;
                    });
                }
                catch (error) {
                    缓存EJS环境Promise = null;
                    return Promise.reject(error);
                }
                缓存EJS环境Promise = pending;
            }
            return 缓存EJS环境Promise;
        },
    };
}

/** 判断条目是否为常驻(蓝灯)条目，用于放行条目正文锚校验（跳过绿灯/关键词触发与向量化条目）。
 *  兼容两种条目形状:
 *  - getWorldbook() 形状: `strategy.type === 'constant'`（`'selective'` / `'vectorized'` 跳过）
 *  - 主 AI 激活数据(酒馆原生)形状: `constant === true`（`constant === false` 或 `vectorized === true` 跳过）
 *  - 两者均缺失的旧形态条目: 若显式带非空 `strategy.keys` 或酒馆原生非空 `entry.key` 则按绿灯跳过，否则按旧形态常驻条识别。 */
function 是常驻条目(entry: 世界书条目形状): boolean {
    const 原始 = entry as 世界书条目形状 & { constant?: boolean; vectorized?: boolean; key?: unknown[] };
    const strategyType = entry.strategy?.type;
    if (strategyType === 'constant')
        return true;
    if (strategyType === 'selective' || strategyType === 'vectorized')
        return false;
    if (原始.vectorized === true)
        return false;
    if (typeof 原始.constant === 'boolean')
        return 原始.constant;
    if (Array.isArray(entry.strategy?.keys) && entry.strategy.keys.some(k => typeof k === 'string' ? k.trim().length > 0 : Boolean(k)))
        return false;
    if (Array.isArray(原始.key) && 原始.key.some(k => typeof k === 'string' ? k.trim().length > 0 : k instanceof RegExp))
        return false;
    return true;
}

/** 切聊天时重置缓存(表数据/模板环境随聊天不同, 两个聊天楼层号可能相同导致误用)。
 * 缓存本体在 共用/条目求值.ts 里, 这里保留原来的导出名 —— index.ts 还按这个名字调。 */
/** "一条世界书都没用上"只提醒一次(换聊天/重载后重置): 它通常不是每轮都会发生, 但放任不管会每次都刷屏 */
let 已提示过空世界书 = false;

/** ⚠ 2026-11-23（需求方 #871 / 复查 P2）：**放行锚不符**只提示一次。
 *
 *  ── 要治的病 ──
 *
 *   放行识别（本文件：`extra.yanhuo` 标记 / 条目名）与
 *   条件锚（`prompts.ts`：正文首行 `[烟火 · 世界动向]`）是**两套独立信号**。
 *
 *   如果烟火改了正文首行（它升级了），而彼方没升级：
 *    · 放行**仍然**会放它进来（靠标记）
 *    · 但条件锚找不到 → **那几行提示词静默消失**
 *    · **没有任何日志** ⇒ 用户以为"功能没了"，毫无线索
 *
 *  ⇒ 所以在这里判一次：**放行让它进来了，但正文不以锚开头** → 提示一条。
 *
 *  ⚠ 只提示一次（与上面 `已提示过空世界书` 同一个理由）：
 *    每轮都打的告警会训练用户忽略它，等于没有。
 *    但**换聊天/重载后重置** —— 那时版本可能变了，值得重新提示。
 */
let 已提示过放行锚不符 = new Set<string>();

/**
 * P20（2026-11-26）· **命名约定带来的固有代价，至少要可观测**。
 *
 * ── 要治的病 ──
 *
 *  P16 把收集侧放宽成 `是彼方条目_宽松`（名字以 `【彼方】` 开头也算彼方的），
 *  代价是：**用户手建的 `【彼方】xxx` 条目会被静默排除** —— 用户读不到自己的设定，
 *  **而且没有任何提示**。P16 的 W3 只保证它**不被删**，没保证它**被看见**。
 *
 *  这是"AI 不报 / 功能没了"那一类故障的同一个病：**代码路径走了，但没有任何输出**。
 *  静默不是安全，静默是排查黑洞。
 *
 * ── 为什么是 `console.info` 不是 `console.warn` ──
 *
 *  这不是错误，是**命名约定的固有代价**（我们自己选了 `【彼方】` 这个前缀）。
 *  `warn` 会让用户以为插件坏了，`info` 是"这是设计，但你可能想知道"。
 *
 * ── ⚠ 两道闸（缺一条就等于给日志加垃圾）──
 *
 *  ① **按条目标识去重**（`已提示过命名约定`，**跨轮持久**）：同一条目只打一次。
 *     没有它 → 用户每轮更新都看到同一条，会被训练成"忽略所有 info"。
 *  ② **同一轮汇总成一条**（`本轮排除` 是**每个收集函数内部的局部数组**）：
 *     不许逐条打。没有它 → 3 个条目 = 3 行，N 个条目 = N 行。
 *
 *  ⚠ 两道的分工：① 管**跨轮**，② 管**同轮**。少任何一道，另一道都救不回来。
 *  ⚠ ② 用**局部数组**而不是模块级：两个收集函数（`建世界书索引` / `读取世界书段`）
 *    各有自己的一轮，共享一个数组会串味（路径一记的会被路径二的冲刷带走，反之亦然）。
 */
let 已提示过命名约定 = new Set<string>();

function resetWorldbookCaches() {
    重置求值缓存();
    已提示过空世界书 = false;
    已提示过放行锚不符 = new Set<string>();
    已提示过命名约定 = new Set<string>();
}

/**
 * 判「这条条目是不是**因命名约定被排除**的」（P20）。
 *
 * ⚠ 判据本身在 `彼方条目.是命名约定排除` —— **唯一构造点**。
 *   这里只是转一手，**不重写判据**：那个差集（宽松为真、严格为假）必须只有一处，
 *   否则将来放宽 `isBifangEntry` 时两处会分叉。
 *
 * ⚠ 为什么不在本文件直接写 `是彼方条目_宽松(e) && !isBifangEntry(e)`：
 *   P16 的判据 W2 用 `!/isBifangEntry\s*\(/` 钉住"本文件一处严格版都不剩"，
 *   那条是**删除路径安全**的护栏，不能为了本批的便利去改它。
 */
function 是命名约定排除(entry: 世界书条目形状 | null | undefined): boolean {
    return 是命名约定排除_条目(entry);
}

/**
 * 记一条「因命名约定被排除」的条目到**本轮**的桶里（P20 第一道闸：跨轮去重）。
 *
 * ⚠ 返回 `true` 表示"记下了"（本轮该把它汇总进去），`false` 表示"之前已经报过"。
 *   调用方只负责把返回 `true` 的推进自己的局部数组 —— **本函数不持有状态**（除了那个 Set）。
 */
function 记命名约定排除(entry: 世界书条目形状 | null | undefined): boolean {
    if (!是命名约定排除(entry))
        return false;
    const 键 = 条目标签(entry);
    if (已提示过命名约定.has(键))
        return false;
    已提示过命名约定.add(键);
    return true;
}

/**
 * 把本轮攒下的「命名约定排除」**汇总成一条** `info`（P20 第二道闸）。
 *
 * ⚠ 空数组**不打**任何东西 —— 绝大多数轮次没有这种条目，不该留空行。
 * ⚠ 举例最多 5 条，其余用"等 N 条"收口：条目名可能很长，全列会把日志撑成一篇。
 */
function 冲刷命名约定排除(本轮: string[]) {
    if (本轮.length === 0)
        return;
    const 举例 = 本轮.slice(0, 5).join('、');
    const 余 = 本轮.length > 5 ? ` 等 ${本轮.length} 条` : '';
    console.info(`[彼方] 本轮因命名约定排除 ${本轮.length} 条世界书条目: ${举例}${余} —— `
        + '它们的名字以 【彼方】 开头, 会被当成本插件自己的条目; 若这些是你手写的设定, 改名去掉这个前缀即可被读取');
}

/** 每家放行条目应有的正文首行锚（条件段 `prompts.ts` 按它判"这段该不该出现"）。
 *
 *  ⚠ 2026-11-23（需求方 #878）：**锚值从 `共用/世界书排除` 引用，不在这里写第二份。**
 *    原来这张表里写着字面量 `'[烟火 · 世界动向]'`，而 `prompts.ts` 的条件段里也写一份 ——
 *    两处必须同值，却只靠注释保证。**那正是 P2 的同一个根因**（见下方告警函数注释）。
 *
 *  ⚠ 这张表**只登记"这家有没有条件段"**，锚的值本身只有一处定义。
 *    将来若放行别家，这里加一行即可 —— 加漏了不会报错，只会少一条告警。
 */
const 放行条目正文锚: Record<string, string> = {
    烟火: 烟火世界动向锚,
};

/**
 * 放行让它进来了，但正文不以锚开头 → 提示一次（INFO，不是 WARN）。
 *
 * ── 这条告警治什么 ──
 *
 *   放行识别（`是某家的条目`：`extra.yanhuo` 标记 / 条目名）与
 *   条件锚（`prompts.ts`：正文首行）是**两套信号**。
 *   烟火升级改了正文首行而彼方没升级时：放行仍然放它进来，但条件段找不到锚 → **静默消失**。
 *
 * ── ⚠⚠ 这条告警**抓不到**的情况（复查 #871 指出的残余，必须写在这里）──
 *
 *   复查的原话：
 *
 *    > **告警自己用的就是放行那套识别信号，尺子量不了自己。**
 *
 *    具体分两种：
 *
 *      (a) 烟火改**正文首行**、标记还在
 *          → 条目仍被放行 → `startsWith` 检测 → **告警触发** ← **解决了**
 *
 *      (b) **标记丢了又改了名**
 *          → `是某家的条目` 用**同一套信号**也认不出 → `continue` → **告警不触发** → **静默**
 *
 *    ⇒ 根因：**识别与告警共用一把尺子。**
 *      这不是"这里有个 TODO"，而是**这类检查器的能力上限**：
 *      **一个检查器的能力上限，取决于它用的信号是不是被检对象本身。**
 *      （需求方 #878 把这句与 `#873` 的「变异测试的价值在于能让两种实现分开」并列 ——
 *       一个检查器若拿被检对象自己的信号来量，它只能量到"信号还在但内容变了"，
 *       量不到"信号本身没了"。）
 *
 *      要治 (b)，必须引入**第二套独立信号**（比如按世界书条目的创建者/写入时间戳判）。
 *      **本批不做** —— 那要烟火侧配合，且现在没有真实故障驱动它。
 */
function 报放行锚不符(家: string): void {
    if (已提示过放行锚不符.has(家))
        return;
    已提示过放行锚不符.add(家);
    const 锚 = 放行条目正文锚[家];
    console.info(`[彼方] ${家}的常驻条目已放行, 但正文不以 "${锚}" 开头 —— `
        + `联动提示段不会生效。`
        + `怎么修: 检查${家}是否已升级到与本插件一致的版本(锚由它代码写入), `
        + `或重建${家}的常驻条目(删掉那一条让它下次推进时重写); `
        + `两边的锚必须一致, 当前期望 "${锚}"`);
}
/** 关键词命中(兜底激活用): 正则 key 直接 test; 字符串 key 按"包含"匹配(与主 AI 默认的大小写不敏感同口径) */
function 关键词命中(text: string, key: unknown) {
    if (key instanceof RegExp) {
        try {
            return key.test(text);
        }
        catch {
            return false;
        }
    }
    const 词 = String(key ?? '').trim();
    if (!词)
        return false;
    return text.toLowerCase().includes(词.toLowerCase());
}
/**
 * 内置激活(兜底): 「提示词模板语法」插件没装、或版本过旧没有 getWorldInfoActivatedData 时用。
 *
 * 只做"不静默全空"必需的那部分: 蓝灯(constant)全收 + 绿灯按关键词在扫描文本里匹配;
 * 向量化条目跳过(模拟不了向量检索); 概率/黏性/递归/预算/inclusion group 都不模拟 ——
 * 它们的效果只是"少给几条", 而兜底要解决的是"一条都给不出来"。
 * 条目形状是酒馆助手 getWorldbook 的那一套(strategy.type / strategy.keys)。
 */
async function 内置激活(host: 世界书宿主, name: string, scanText: string): Promise<世界书条目形状[]> {
    let entries: 世界书条目形状[];
    try {
        entries = (await host.worldbook.entries(name)) || [];
    }
    catch {
        // 这本书不存在 / 读失败: 当作没命中
        return [];
    }
    return entries.filter((entry) => {
        if (!entry || entry.enabled === false || !entry.content)
            return false;
        const 类型 = entry.strategy?.type;
        if (类型 === 'vectorized')
            return false;
        if (类型 === 'constant')
            return true;
        const keys = Array.isArray(entry.strategy?.keys) ? entry.strategy.keys : [];
        return keys.some(key => 关键词命中(scanText, key));
    });
}
/**
 * 本轮要读哪几本世界书(去重后的顺序): **角色卡绑定的** → 聊天世界书 → persona 绑定。
 *
 * 单聊的"角色卡绑定"就是当前卡(主 + 附加)。群聊不一样: 群聊里没有"当前角色卡"——
 * `this_chid` 在生成结束就被清空, 而 `getCharWorldbookNames('current')` 正是靠它找卡,
 * 于是返回空; 只问它的话, 群聊一本卡绑世界书都读不到(症状: 更新 AI 的提示词里没有世界书段,
 * 人设全靠瞎编)。所以群聊改成**按成员逐个取**(名单由宿主给, 见 host.groupMemberNames)。
 * 成员间重复绑同一本书时按书名去重, 不会重复激活。
 */
/**
 * **条目的身份** —— 用来判断"两条路径拿到的是不是同一条世界书条目"。
 *
 * ── 为什么需要它（2026-11-20 C6，需求方 #448）──
 *
 *  两条读路径（`读取世界书段` 给"世界书"段、`getPersonaTextForNpc` 给每张卡的"人设参考"）
 *  都会读到同一条条目。原来的去重是：
 *
 *      if (已注入文本 && 已注入文本.includes(text.trim())) continue;   // ← 拿渲染产物猜身份
 *
 *  **这是错的**：两条路径的求值上下文不同 ——
 *    · 路径一 `组装求值上下文(scanText, …)` 传**真实扫描文本**
 *    · 路径二 `组装求值上下文('', …)` 传**空串**
 *
 *  于是同一条条目里的 `<if seed:某词>` 在两边展开出**不同文本** →
 *  `includes` 失败 → **同一条设定发两遍，而且内容不一样** → 模型可能当成两个版本。
 *
 *  > **渲染产物会随上下文变，身份不会。**
 *
 * ── 身份怎么取 ──
 *
 *  `书名 + '｜' + (name ?? comment ?? key)`。
 *
 *  为什么不用"条目 UID"：世界书条目类型里**没有稳定 id**（只有 name/comment/content/strategy），
 *  引入要改数据模型 —— 那是另一件事。这是当前数据能达到的最佳。
 *
 *  ⚠ 已知局限：**条目改名后身份会变**（会被当成新条目）。比"文本包含"可靠得多，但不是绝对。
 *    如果真机数据里条目名不可靠（名字可能只在 comment 里），这里用 `name ?? comment ?? key` 兜住。
 */
function 条目身份(书名: string, entry: 世界书条目形状): string {
    const 标签 = String(entry?.name ?? entry?.comment ?? entry?.key ?? '').trim();
    return `${书名}｜${标签}`;
}

/**
 * **世界书索引**（2026-11-20 C6b，需求方 #486）。
 *
 * ── 它解决什么 ──
 *
 *  路径二（`getPersonaTextForNpc`）原来**每个 NPC 各遍历一次所有绑定世界书**：
 *
 *  ```
 *  for (const name of tracked) {            // N 个 NPC
 *    getPersonaTextForNpc(...)              // 每次内部 entries() 遍历每本书
 *  }
 *  → N × 书数 次 entries() 调用
 *  ```
 *
 *  5 个 NPC + 2 本书 = **10 次**（本批实测的对照数）。
 *
 *  建一次索引之后：**书数 次**（2 次）。
 *
 * ── ⚠ 为什么不复用路径一的遍历结果 ──
 *
 *  路径一主路径走的是 `主AI激活(name, scanText)` 插件 API，返回的是**激活结果**
 *  （**按正文筛选过**）。而路径二需要的是**全量绿灯条目**（按 NPC 名匹配，与正文无关）。
 *
 *  **拿激活结果当索引 = 漏掉"正文没提到但名字匹配"的人设。**
 *
 *  所以索引必须**独立建**，不能顺手复用路径一的遍历。
 *
 * ── 索引里放什么 ──
 *
 *  已过门槛的**绿灯条目**：有正文、非彼方自身条目、非排除名单、`strategy` 是绿灯
 *  （不是 `constant`/`vectorized`）。
 *
 *  门槛在这里过一次，路径二就不用每条再判一遍 —— 但**名字匹配仍在路径二做**
 *  （因为每个 NPC 的别名不同）。
 */
type 世界书索引 = {
    /** 已过门槛的绿灯条目，带书名（身份要用） */
    绿灯条目: Array<{ 书名: string; entry: 有正文条目 }>;
};

/**
 * 建世界书索引：**一次遍历所有绑定世界书**，收集全部绿灯条目。
 *
 * 调用方应该在"逐 NPC 循环"**之前**调一次，循环内复用（见 `更新输入.ts`）。
 */
async function 建世界书索引(host: 世界书宿主, excludeNames: string[] = [], names?: string[]): Promise<世界书索引> {
    const 书名们 = names ?? 收集世界书来源(host);
    const excludes = (excludeNames || []).map(s => String(s).trim()).filter(Boolean);
    const isExcluded = (entry: 世界书条目形状) => 命中排除(entry, excludes);

    const 绿灯条目: Array<{ 书名: string; entry: 有正文条目 }> = [];
    const seenWorldbook = new Set<string>();
    const seenContent = new Set<string>();
    /**
     * P20 第二道闸：**本轮**因命名约定被排除的条目（冲刷成一条 info）。
     * 局部数组 —— 与 `读取世界书段` 各记各的，不串味。
     */
    const 命名约定排除: string[] = [];

    for (const 书名 of 书名们) {
        if (seenWorldbook.has(书名))
            continue;
        seenWorldbook.add(书名);
        let entries: 世界书条目形状[];
        try {
            entries = (await host.worldbook.entries(书名)) || [];
        }
        catch {
            continue;
        }
        for (const entry of entries) {
            if (!有正文(entry))
                continue;
            // P20：**先记再 continue** —— 这条被排除的原因如果是"名字像彼方条目、
            // 但严格版不认"（用户手建的 `【彼方】xxx`），要留一条可观测的痕迹。
            // ⚠ 顺序不能反：`continue` 之后就没机会记了。
            if (记命名约定排除(entry))
                命名约定排除.push(条目标签(entry));
            // 彼方自己写的条目要排除（否则人设参考会包含上一轮的 NPC 状态卡，自我反馈）；
            // 别的插件的常驻条目同样要排除（它们也是"上一轮的推演结论"，不是人设）—— 2026-11-23
            //
            // ⚠ 2026-11-23（需求方 #836 / #845）：**这里不放行烟火**。理由分两层，都要写清。
            //
            // ── ① 真正的理由（语义，永远成立）──
            //
            //    **路径二是「按 NPC 名字匹配的人设参考」。烟火的条目不是任何 NPC 的人设** ——
            //    它是另一个系统推演的世界局势（地区/组织/公共事态），
            //    **跟"这个 NPC 叫什么、她是谁"毫无关系**。
            //    ⇒ **无论烟火哪天把条目改成红灯、绿灯还是蓝灯，它都永远不该进这条路径。**
            //
            //    ⚠ 所以这里**不能**写成"因为它恰好是蓝灯所以被跳过"——
            //      那是**策略巧合**，不是理由。写策略巧合的害处：
            //      将来烟火改红灯，后来人会以为"那时要放它进来"，
            //      而正确的结论是"**仍然不该进**，现在这样已经对了"。
            //      （需求方 #845：这与"哺乳期开始日期靠白名单没列它才不进快照"是同一个毛病。）
            //
            // ── ② 实际由谁保证（机制，别写错）──
            //
            //    **保证这一条的是本行 `是别的插件条目(entry, 本家)`** ——
            //    本家='彼方' 时它会认出烟火的标记 `yanhuo` / 条目名，返回 true → `continue`。
            //    所以烟火**根本走不到**下面第 249 行的蓝灯判断。
            //
            //    ⚠ 下面第 249 行"跳过 constant/vectorized"是**另一层**保护（按形状跳过，
            //      与 NPC 名字无关），它**恰好也覆盖**烟火 —— 但那是**纵深防御**，不是理由。
            //      原注释曾写成"因为它是蓝灯所以被跳过"，**机制上说错了**：
            //      烟火在 L245 就被排掉，到不了 L249。
            //
            //    **核实过**：`烟火/inject.ts:77-79`、`剧情导演/注入.ts:103-104` 都是 `constant`。
            //    需求方 #836 说"路径二可能不用改，你核实" → **核实结果：不用改**，
            //    但**"不用改"的理由是①（语义），不是②（它恰好是蓝灯）**。
            // ── P16（2026-11-26）：这里用**宽松版**，不是 `isBifangEntry` ──
            //
            //  这是"**不收集**"路径：宁可多排除一条，也不要把自己的状态卡
            //  当成人设参考喂回去（自我反馈）。所以放宽是安全方向。
            //
            //  ⚠ **别把这条经验推广到删除路径** —— 那边放宽会**删用户条目**。
            //    见 `彼方条目.是彼方条目_宽松` 的函数头（W3 是那条的护栏）。
            if (是彼方条目_宽松(entry) || 是别的插件条目(entry, 本家) || isExcluded(entry))
                continue;
            // 只认绿灯：蓝灯(constant)/向量化(vectorized)与 NPC 名字无关
            const strategyType = entry.strategy?.type;
            if (strategyType === 'constant' || strategyType === 'vectorized')
                continue;
            const keys = entry.strategy?.keys;
            if (!Array.isArray(keys) || keys.length === 0)
                continue;
            // 内容去重（与路径二原来的口径一致）
            const fingerprint = String(entry.content ?? '').trim();
            if (fingerprint && seenContent.has(fingerprint))
                continue;
            if (fingerprint)
                seenContent.add(fingerprint);
            绿灯条目.push({ 书名, entry });
        }
    }
    // P20 第二道闸：本轮攒下的命名约定排除，**汇总成一条** info（空则不打）
    冲刷命名约定排除(命名约定排除);
    return { 绿灯条目 };
}

function 收集世界书来源(host: 世界书宿主): string[] {
    const names: string[] = [];
    const 加入 = (name?: string | null) => {
        const 书名 = String(name ?? '').trim();
        if (书名 && !names.includes(书名))
            names.push(书名);
    };
    const 成员 = host.worldbook.groupMemberNames();
    // 群聊: 每个成员各一本(或多本); 单聊: 当前卡那一份
    const 卡们 = 成员.length > 0 ? 成员.map((成员名: string) => host.worldbook.boundNamesOf(成员名)) : [];
    // 当前卡也补一次: 单聊时就是主角; 群聊里通常为空, 去重后不影响结果
    卡们.push(host.worldbook.boundNames());
    for (const 一本 of 卡们) {
        加入(一本.primary);
        (一本.additional ?? []).forEach(加入);
    }
    加入(host.worldbook.chatName());
    // persona 绑定的世界书: 主 AI 会加载它(主角设定等常写在这里), 彼方同样需要读取
    加入(host.persona.lorebook());
    return names;
}
/**
 * 收集当前聊天激活的世界书条目内容，**直接使用酒馆主 AI 的激活机制**（EjsTemplate 环境里的
 * getWorldInfoActivatedData，与主 AI 完全一致：蓝灯常驻、绿灯关键词匹配、概率等）。
 *
 * 只读取角色卡绑定的世界书（主 + 附加）与聊天世界书，**不含全局世界书**。
 * 群聊里"角色卡绑定的"指**全部成员的卡**（群聊没有当前角色卡, 见 收集世界书来源）。
 * 条目内的 ACU 模板语法会求值：<if> 条件按主 AI 规则用 ACU 表格数据求值，只保留命中分支；其余表达式/标签移除。
 *
 * @param scanText 扫描文本（最近回复等）
 * @param excludeNames 排除注入的条目名/关键词列表
 * @param alwaysIncludeNames 常驻注入的条目名/关键词列表(绕过关键词激活)
 */
async function getActiveWorldbookText(host: 世界书宿主, scanText: string, excludeNames: string[] = [], alwaysIncludeNames: string[] = []) {
    return (await 读取世界书段(host, scanText, excludeNames, alwaysIncludeNames)).文本;
}
/**
 * 与 `getActiveWorldbookText` 同一份实现, 但**把条数一起交出来**(批次 3-1 的规模行要用)。
 *
 * 为什么不在调用方数 `文本.split('\n\n')`: 条目正文里本来就可能有空行, 数出来的条数是错的;
 * "这一轮到底注入了几条"只有组装这一层知道。文本与条数因此必须出自同一次组装。
 */
async function 读取世界书段(host: 世界书宿主, scanText: string, excludeNames: string[] = [], alwaysIncludeNames: string[] = [], 共用环境?: 求值环境): Promise<{ 文本: string; 条数: number; 已发身份: Set<string> }> {
    const 环境 = 共用环境 ?? 彼方求值环境(host);
    // 排除名单: 条目名/comment 与排除项相等或包含即不注入(如填 "【彼方】NPC幕后生活" 排除该条目);
    // 名字在激活数据里可能不可靠(可能只在 comment), 故内容开头(如 "[彼方 · 幕后NPC状态]")也参与匹配
    const excludes = (excludeNames || []).map(s => String(s).trim()).filter(Boolean);
    const isExcluded = (entry: 世界书条目形状) => 命中排除(entry, excludes);
    // 常驻名单: 条目名/comment/key 相等或包含即命中, 每次都强制注入(绕过关键词激活)。
    // 角色人设条目一般按关键词触发——最新正文没提到该角色时就不会激活, 更新AI便读不到人设;
    // 常驻名单让这些人设条目始终可见。换角色卡后匹配不到则静默跳过(不报错、不警告)。
    const alwaysNames = (alwaysIncludeNames || []).map(s => String(s).trim()).filter(Boolean);
    // 注意条目字段有两种形状:
    // - getWorldbook() 返回: { name, enabled, strategy: { keys }, content }
    // - 主AI激活数据(getWorldInfoActivatedData)返回: { name/comment, disable, key, content }
    // 匹配时两种形状都要认, 否则按关键词匹配会失效。
    const isAlwaysIncluded = (entry: 世界书条目形状) => {
        if (alwaysNames.length === 0 || !entry)
            return false;
        const candidates: string[] = [];
        for (const value of [entry.name, entry.comment, entry.key, entry.strategy?.keys]) {
            if (Array.isArray(value))
                candidates.push(...value.map(item => String(item)));
            else if (value !== undefined && value !== null)
                candidates.push(String(value));
        }
        return alwaysNames.some(item => item
            && candidates.some(text => text.trim() === item || (text && text.includes(item))));
    };
    /** 内容指纹: 用于激活条目与常驻条目去重(同一内容只注入一次); 用完整内容, 避免"开头120字相同"的两条被误合并 */
    const contentFingerprint = (entry: 世界书条目形状 | null | undefined) => String(entry?.content ?? '').trim();
    const names = 收集世界书来源(host);
    if (names.length === 0) {
        console.info('[彼方] 本轮没有可读的世界书: 角色卡没绑定主/附加世界书, 也没有聊天世界书或 persona 世界书');
        return { 文本: '', 条数: 0, 已发身份: new Set<string>() };
    }
    // 主 AI 的激活逻辑由「提示词模板语法」插件提供(getWorldInfoActivatedData), 同一个环境也用来渲染 EJS; 带 30 秒缓存。
    // 插件没装 / 版本过旧时这里拿不到那个函数 —— 以前是直接 return '' 跳过整个世界书, 用户只看到一句
    // "模板环境不可用"，然后就什么都没有了(Discord 上"群聊读不到世界书"的第二层原因就是它)。
    // 现在退回内置激活: 蓝灯常驻 + 绿灯关键词, 保证设定还读得到, 只是规则比主 AI 简化。
    const env = await 取EJS模板环境(环境);
    const 主AI激活 = 取主AI激活(env);
    if (!主AI激活) {
        console.warn('[彼方] 拿不到「提示词模板语法」插件的主 AI 激活逻辑(插件没装或版本过旧) —— '
            + '世界书改用内置激活(蓝灯常驻 + 关键词匹配); 把该插件更新到最新版即可恢复与主 AI 一致的激活规则');
    }
    /** 彼方自己写入的常驻条目: 不把自身输出当设定(判定见 彼方条目.ts —— 名字、备注、正文开头、标记四样都认) */
    // 兼容两种条目形状的启用字段: 激活数据用 disable, getWorldbook 用 enabled(不显式启用=false 的排除)
    // 用类型谓词而不是 `as`: 谓词就是过滤条件本身, 条件改了类型跟着改, 不会漂。
    /** 条目是否可进「世界书段」（路径一：主 AI 激活机制收来的条目，**蓝灯常驻必在其中**）。
 *  三条排除，理由各不同：
 *    · 是彼方条目_宽松    —— 彼方自己上一轮写的状态卡（自我反馈）。**绝对不能动。**
 *      ⚠ P16（2026-11-26）：这里用**宽松版**（`extra` 丢了也认）。
 *        这是"**不注入**"路径 —— 放宽只会多排除，不会删任何东西。
 *        **别把它当成"isBifangEntry 可以放宽了"的证据**：删除路径仍是严格版（W3）。
 *    · 是别的插件条目(条目, 本家, 放行的家) —— 别人上一轮的推演结论，不是世界设定。
 *      ⚠ 2026-11-23（需求方 #836）：**放行烟火**（用户决定改用"参考烟火世界书条目"方案），
 *        仍排剧情导演（用户说"暂时还不联动导演"）。
 *    · isExcluded         —— 用户在设置「排除条目」里填的
 *  兼容两种条目形状的启用字段: 激活数据用 disable, getWorldbook 用 enabled(不显式启用=false 的排除)
 *  用类型谓词而不是 `as`: 谓词就是过滤条件本身, 条件改了类型跟着改, 不会漂。 */
    /** 放行名单：这些家的条目**可以当设定参考**（不排除）。见上方注释。 */
    const 放行的家 = ['烟火'] as const;
    const acceptsEntry = (entry: 世界书条目形状): entry is 有正文条目 => Boolean(entry && entry.disable !== true && entry.enabled !== false && entry.content && !是彼方条目_宽松(entry) && !是别的插件条目(entry, 本家, 放行的家) && !isExcluded(entry));
    // 1. 收集各世界书的激活条目（用酒馆主 AI 的激活机制）
    //    ⚠ 2026-11-20 C6：带上 `书名` —— 后面要用"书名 + 条目标签"算**条目身份**，
    //      让路径二能在**收集阶段**按身份跳过，而不是渲染完再用文本猜。
    const activatedAll: Array<{ entry: 有正文条目; 书名: string }> = [];
    /** 被「排除条目」名单挡掉的条目(静默排除是排查黑洞: 日志里得看得见它到底有没有生效) */
    const 排除挡掉: string[] = [];
    /**
     * P20 第二道闸：**本轮**因命名约定被排除的条目（冲刷成一条 info）。
     * 局部数组 —— 与 `建世界书索引` 各记各的，不串味。
     */
    const 命名约定排除: string[] = [];
    {
        const seen = new Set();
        for (const name of names) {
            if (seen.has(name))
                continue;
            seen.add(name);
            let activated: 世界书条目形状[];
            try {
                activated = 主AI激活
                    ? ((await 主AI激活(name, scanText)) || [])
                    : await 内置激活(host, name, scanText);
            }
            catch {
                continue;
            }
            for (const entry of activated) {
                if (isExcluded(entry)) {
                    排除挡掉.push(条目标签(entry));
                    continue;
                }
                // P20：**先记再判** —— 被 `acceptsEntry` 里的宽松版挡掉的条目，
                // 若原因是"名字像彼方条目、但严格版不认"，留一条可观测痕迹。
                // ⚠ 放在 `acceptsEntry` **之前**：进去之后就是 `continue` 或不进，
                //   两处都不好再判"它本来会不会被排除"。
                if (记命名约定排除(entry))
                    命名约定排除.push(条目标签(entry));
                if (acceptsEntry(entry)) {
                    // ⚠ 2026-11-23（需求方 #871 / 复查 P2）：**放行路径的失效告警**。
                    //
                    // ── 要治的病 ──
                    //
                    //  这里有两套**独立的识别信号**：
                    //
                    //    放行识别（本文件）：`extra.yanhuo` 标记 / 条目名
                    //    条件锚（prompts.ts）：正文首行 `[烟火 · 世界动向]`
                    //
                    //  如果哪天烟火的**正文首行变了**（它改代码），或条目迁移时**标记丢了又改了名**：
                    //    · 放行可能仍然放它进来（靠标记）
                    //    · 但条件锚找不到 → **那几行提示词静默消失**
                    //    · **没有任何日志** ⇒ 用户以为"功能没了"，且毫无线索
                    //
                    // ── 所以在这里判一次 ──
                    //
                    //  判据：**只有"放行让它进来"的条目**才判，不是所有条目。
                    //  若它的正文**不以锚开头** → 打一条 INFO。
                    //
                    //  ⚠ 为什么是 INFO 不是 WARN：
                    //    这很可能是「烟火升级了但彼方没升级」，不是错误，
                    //    而是一个**版本不一致的提示**。WARN 会让人以为出了故障。
                    //
                    //  ⚠ 为什么只打一次（不每轮刷屏）：
                    //    这是「缺 Day 警告」那个教训（见项目历史）——
                    //    每轮都打的告警会训练用户忽略它，等于没有。
                    //
                    //  ⚠ 为什么判"正文首行"而不是"正文包含"：
                    //    条件段那边用的就是 `includes('[烟火 · 世界动向]')`，
                    //    但那条锚是**正文第一行**（`公开摘要.ts` 的 `lines[0]`）。
                    //    这里判 `startsWith` 是更严的口径 —— 若某条正文中间恰好提到
                    //    这串字但不是烟火条目，用 `includes` 会误报。
                    //    两边口径不同是有意的：**条件段宁松（不能漏），告警宁严（不能误报）**。
                    if (是常驻条目(entry)) {
                        for (const 家 of 放行的家) {
                            if (!是某家的条目(entry, 家))
                                continue;
                            const 锚 = 放行条目正文锚[家];
                            // 锚没登记 = 这家没有条件段，不用判（不是错误）
                            if (锚 && !String(entry.content ?? '').trimStart().startsWith(锚))
                                报放行锚不符(家);
                        }
                    }
                    activatedAll.push({ entry, 书名: name });
                }
            }
        }
    }
    // 1.5 常驻条目: 直接按 条目名/comment/key 从绑定世界书里抓取(绕过关键词激活), 优先占用注入额度。
    // 角色人设条目通常按关键词触发——最新正文没提到该角色时就不会激活, 更新AI读不到人设;
    // 常驻名单保证这些人设条目每次都注入。换角色卡后匹配不到则静默跳过(不报错、不警告)。
    if (alwaysNames.length > 0) {
        const alwaysEntries: Array<{ entry: 有正文条目; 书名: string }> = [];
        const seenWorldbook = new Set<string>();
        for (const name of names) {
            if (seenWorldbook.has(name))
                continue;
            seenWorldbook.add(name);
            let entries: 世界书条目形状[];
            try {
                entries = (await host.worldbook.entries(name)) || [];
            }
            catch {
                continue;
            }
            for (const entry of entries) {
                if (isAlwaysIncluded(entry) && acceptsEntry(entry))
                    alwaysEntries.push({ entry, 书名: name });
            }
        }
        if (alwaysEntries.length > 0) {
            const prioritized: Array<{ entry: 有正文条目; 书名: string }> = [];
            const seenContent = new Set<string>();
            for (const item of alwaysEntries) {
                const fingerprint = contentFingerprint(item.entry);
                if (fingerprint && seenContent.has(fingerprint))
                    continue;
                if (fingerprint)
                    seenContent.add(fingerprint);
                prioritized.push(item);
            }
            // 激活条目里与常驻内容重复的去重, 其余保持在常驻条目之后
            const rest = activatedAll.filter(item => !seenContent.has(contentFingerprint(item.entry)));
            activatedAll.length = 0;
            activatedAll.push(...prioritized, ...rest);
        }
    }
    // 读过哪几本、最后能用几条 —— 群聊读不到世界书曾经就是"静默空串", 排查只能靠猜;
    // 现在每次更新打一行, "哪本没问到 / 哪本一条都没命中"直接看得见。
    const 来源 = `查询 ${names.length} 本(${names.join('、')})`;
    const 排除尾巴 = 排除挡掉.length > 0 ? `; ${排除说明(排除挡掉)}` : '';
    if (activatedAll.length === 0) {
        if (!已提示过空世界书) {
            已提示过空世界书 = true;
            console.warn(`[彼方] 世界书一条都没用上 —— ${来源}${排除尾巴}; `
                + '检查: 条目是否启用/关键词是否出现在最近正文里/是否被"注入世界书排除"或自身条目判定挡掉');
        }
    }
    else {
        console.info(`[彼方] 世界书用上 ${activatedAll.length} 条 —— ${来源}${排除尾巴}`);
    }
    // 2. 只查 <if cond="cell:..."> 用到的表，供条件求值
    const ctx = await 组装求值上下文(scanText, 收集表格名(activatedAll.map(a => a.entry.content)), 环境);
    // 3. 处理并组装条目内容（顺带提示哪些条目引用了不存在的表，方便去世界书里改错别字）
    // 不设内容/条数上限: 截断会让发给 AI 的世界书内容不完整(宁多勿缺)
    const loggedMissingTables = new Set<string>();
    const lines: string[] = [];
    /**
     * 本轮**真的发出去**的条目身份（2026-11-20 C6）。
     *
     * 路径二（人设参考）拿它做**收集阶段的去重** —— 比渲染后用 `includes` 猜可靠：
     * 同一条条目在两条路径里可能渲染出不同文本（`<if seed:>` 依赖 scanText），
     * 但**身份不变**。
     *
     * ⚠ 只在 `text.trim()` 非空（真的进了 `lines`）时才记 —— 渲染出空串的条目
     *   实际上没发给模型，路径二该有机会把它作为人设发出去。
     */
    const 已发身份 = new Set<string>();
    for (const { entry, 书名 } of activatedAll) {
        // 条目名兼容两种形状: 激活数据在 comment/key, getWorldbook 在 name(strategy.keys)
        const label = 条目标签(entry);
        for (const table of 收集表格名([entry.content])) {
            if (!ctx.sheets.some(s => s.name === table) && !loggedMissingTables.has(table)) {
                loggedMissingTables.add(table);
                console.warn(`[彼方] 世界书条目「${label}」引用了不存在的表: ${table}，请在世界书里改成正确的表名`);
            }
        }
        const needsEjs = entry.content.includes('<%');
        const text = await 求值条目文本(entry.content, ctx, needsEjs ? env : null, label);
        if (!text.trim())
            continue;
        lines.push(text);
        已发身份.add(条目身份(书名, entry));
    }
    // P20 第二道闸：本轮攒下的命名约定排除，**汇总成一条** info（空则不打）
    冲刷命名约定排除(命名约定排除);
    return { 文本: lines.join('\n\n'), 条数: lines.length, 已发身份 };
}
/**
 * 按 NPC 名字收集其专属的绿灯(关键词触发)条目, 用于"人设参考"注入。
 *
 * 与 getActiveWorldbookText 的区别:
 * - 后者走主 AI 激活机制, **蓝灯常驻条目无条件下发**——给所有 NPC 的都是同一份"基础世界观+蓝灯集合",
 *   人设条目(绿灯)只有正文提到该 NPC 时才激活, 失去"按 NPC 区分人设"的意义;
 * - 本函数**跳过蓝灯(vectorized/constant)**, 只收集绿灯条目中 `keys` 数组里**显式包含该 NPC 名字(或曾用名)** 的条目,
 *   保证每张 NPC 卡附的"人设参考"真的是它自己的人设, 不是基础世界观。
 *
 * @param npcName  NPC 当前名字(状态卡的键名)
 * @param alias    NPC 曾用名(可选, 改名前的旧名, 同样会参与匹配)
 * @param excludeNames 用户配置的"注入世界书排除"名单
 * @param 已注入文本  本轮"世界书"段已经发出去的内容(可选): 同一条目若已在里面, 不再重复附到人设参考
 * @param 已发身份   本轮"世界书"段**真的发过**的条目身份(2026-11-20 C6)。
 *   **按身份去重，不按渲染文本** —— 见 `条目身份()` 的注释：
 *   同一条条目在两条路径里可能渲染出不同文本（`<if seed:>` 依赖 scanText），但身份不变。
 *   这是本函数与旧实现的关键差别：**在收集阶段就跳过**，于是同一条目**只求值一次**。
 * @returns 渲染后的条目内容(已做 EJS/宏/<if> 求值), 多条目用 \n\n 拼接; 无命中返回空串
 */
/**
 * 按 NPC 名字收集其专属的绿灯(关键词触发)条目, 用于"人设参考"注入。
 *
 * ── ⚠ 2026-11-20 C6b：`索引` 是**必传**的 ──
 *
 *  原来本函数内部 `for (const wbName of names) await host.worldbook.entries(wbName)` ——
 *  每个 NPC 调一次就把所有绑定世界书整本遍历一遍（5 NPC × 2 书 = 10 次）。
 *
 *  现在索引由调用方在循环**之前**建一次（`建世界书索引`），循环内复用。
 *  **必传而不是可选**，就是为了防止"忘了传 → 悄悄退回内部遍历" ——
 *  那种退化不会报错，只会让性能悄悄回到 10 次。
 *
 * ── ⚠ `_excludeNames` 现在不用了 ──
 *
 *  排除名单在**建索引**时就生效了（`建世界书索引(host, excludeNames)`），
 *  所以这里拿到的条目已经过完排除。参数保留只为**不破坏调用方签名**。
 */
async function getPersonaTextForNpc(host: 世界书宿主, npcName: unknown, alias: unknown = '', _excludeNames: string[] = [], 已注入文本 = '', 已发身份: Set<string> = new Set(), 索引: 世界书索引 = { 绿灯条目: [] }, 共用环境?: 求值环境) {
    const 环境 = 共用环境 ?? 彼方求值环境(host);
    const name = String(npcName ?? '').trim();
    if (!name)
        return '';
    const trimmedAlias = String(alias ?? '').trim();
    const 精确别名 = 别名们(name, trimmedAlias ? { 曾用名: trimmedAlias } : undefined);
    const 匹配词集 = new Set(
        世界书关键词们(name, trimmedAlias ? { 曾用名: trimmedAlias } : undefined)
            .map(s => s.toLowerCase()),
    );
    // 复用与 getActiveWorldbookText 一致的世界书收集范围: 角色卡绑定(群聊=全部成员)+聊天+persona
    //
    // ⚠ 2026-11-20 C6b：这里**只用来判"有没有世界书可读"**（空则早退）。
    //   条目本身来自调用方传进来的 `索引`，不再自己遍历。
    const names = 收集世界书来源(host);
    if (names.length === 0)
        return '';
    /** 关键词匹配: 字符串 key 必须精确命中 NPC 全名/曾用名或按分隔符拆出的完整名字段（大小写不敏感），
     *  避免双向子串匹配把「奥丁」误贴给「托尔·奥丁森」或把「二代黑寡妇」误贴给「黑寡妇」；
     *  RegExp key 用 .test() 测试精确别名列表。 */
    const entryMatchesNpc = (entry: 世界书条目形状) => {
        if (!entry)
            return false;
        // 只认绿灯(selective)条目——蓝灯(constant)/向量化(vectorized)条目与 NPC 名字无关, 跳过
        // 注意: 兼容旧数据没有 strategy 字段的情况——按"有 keys 数组"兜底视作绿灯
        const strategyType = entry.strategy?.type;
        if (strategyType === 'constant' || strategyType === 'vectorized')
            return false;
        const keys = entry.strategy?.keys;
        if (!Array.isArray(keys) || keys.length === 0)
            return false;
        for (const key of keys) {
            if (typeof key === 'string') {
                const trimmedKey = key.trim();
                if (trimmedKey && 匹配词集.has(trimmedKey.toLowerCase()))
                    return true;
            }
            else if (key instanceof RegExp) {
                for (const aliasName of 精确别名) {
                    try {
                        if (key.test(aliasName))
                            return true;
                    }
                    catch {
                        // 正则坏掉时跳过
                    }
                }
            }
        }
        return false;
    };
    // 收集所有命中条目
    //  ⚠ 带上 `书名` —— 记录身份时要用（身份 = 书名 + 标签）
    //
    //  ── 2026-11-20 C6b：**从索引里筛，不再自己遍历世界书** ──
    //
    //  原来这里是 `for (const wbName of names) { await host.worldbook.entries(wbName) ... }` ——
    //  每个 NPC 调一次本函数，就把所有绑定世界书**整本遍历一遍**：
    //  5 个 NPC + 2 本书 = 10 次 `entries()` 调用。
    //
    //  现在索引由调用方在循环**之前**建一次（书数 次），这里只做名字匹配。
    //
    //  ⚠ **索引里已经是"过门槛的绿灯条目"**（有正文/非彼方/非排除/绿灯/内容去重），
    //    所以这里不用再判那些 —— 但**名字匹配仍在本地做**（每个 NPC 的别名不同）。
    const matched: Array<{ entry: 有正文条目; 书名: string }> = [];
    for (const { 书名: wbName, entry } of 索引.绿灯条目) {
        if (!entryMatchesNpc(entry))
            continue;
        // ── 2026-11-20 C6：**按身份**跳过"世界书段已经发过"的条目 ──
        //
        //  这一步必须在**求值之前**（也就是在收集阶段）：
        //  求值一次就是一次 `<if>`/EJS/表格解析，而且用空 scanText 求出来的
        //  结果可能与路径一不同 → 那正是"同一条设定发两遍且内容不同"的来源。
        //
        //  跳过它 = 同一条目**只求值一次**（保留路径一的 scanText 上下文）。
        if (已发身份.has(条目身份(wbName, entry)))
            continue;
        matched.push({ entry, 书名: wbName });
    }
    if (matched.length === 0)
        return '';
    // EJS 环境: 与主激活一致(失败时仍能渲染基础内容)
    const env = await 取EJS模板环境(环境);
    const ctx = await 组装求值上下文('', 收集表格名(matched.map(m => m.entry.content)), 环境);
    const lines: string[] = [];
    for (const { entry, 书名 } of matched) {
        const label = entry.name || entry.comment || '(未命名条目)';
        const needsEjs = entry.content.includes('<%');
        const text = await 求值条目文本(entry.content, ctx, needsEjs ? env : null, label);
        if (!text.trim())
            continue;
        // ── 兜底：按渲染结果再挡一次（2026-11-20 C6）──
        //
        //  **主防线已经换成"收集阶段按身份跳过"**（见上面的 `已发身份`）——
        //  那一条不依赖渲染产物，所以不受 `<if seed:>` 在两边展开不同文本的影响。
        //
        //  这里保留文本包含，是因为它还能挡住**另一种**重复：不同身份但渲染结果恰好相同的条目
        //  （如同一段设定在两条条目里各写一遍）。它是**补充**，不是主判据。
        //
        //  ⚠ 它的失效方式已知：路径一文本是路径二文本的子串时会**过度**去重（少发）。
        //    那种情况下少发一条重复设定，代价远小于"发两遍不同版本"。
        if (已注入文本 && 已注入文本.includes(text.trim()))
            continue;
        lines.push(text);
        // 把它记进调用方传进来的身份集合 —— 于是**同一个 NPC 被重复调用**时也不会再发一次。
        // （跨 NPC 的累积由调用方持有同一个 Set 完成，见 更新输入.ts）
        已发身份.add(条目身份(书名, entry));
    }
    return lines.join('\n\n');
}

export { getActiveWorldbookText, getPersonaTextForNpc, resetWorldbookCaches, 创建本轮求值环境, 读取世界书段, 建世界书索引 };
export type { 世界书索引 };
