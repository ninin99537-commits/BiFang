// 彼方 · 状态快照: 状态怎么存进楼层、怎么读回来、旧版数据怎么迁移。
//
// 这一层是纯粹的数据存取——不碰 Vue, 不碰 pinia(界面要的那份响应式副本在 数据仓.ts),
// 于是它能脱离界面单独测一遍。平台访问全部走**调用方传进来的宿主**(约定见 host.ts 顶部):
// 本文件不再自己取宿主, 所以每个用例可以给一份假平台, 互不影响。
//
// 存储结构 (v3):
// - 聊天变量 `彼方` 只存轻量元数据: 哪些楼层有快照(索引) + 清空层
// - 状态本体(名单/NPC卡/统计/剧情时间)整体存在**楼层变量**里, 每次更新写入本次
//   分析的最后一条楼层。快照随楼层存亡——删除楼层/重roll(新swipe页没有快照)时状态
//   自动回退到更早楼层的快照, 因此不再需要任何自建的回滚/检测逻辑。
// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import { klona } from 'klona';
import { toastError } from './toast';
import type { Host } from './host';
import type { 幕后事务 } from './事务台账';
import { 清空日志 } from './日志落盘';
import { 迁移旧字段名 } from './卡合并';
import { 归一旧名分, 归一旧好感阶段 } from './恋爱规则';
import { 规划迁移, 超出上限的楼层 } from './快照迁移';
// 「哪个键不进快照」只在 卡字段.ts 里声明一次（2026-11-20 C10）
import { 不进快照的键 } from './卡字段';
// 楼层快照的索引/有效性/裁剪/清理已抽到共用层（2026-11-20 C1）。
// **认领（编号重排）留在本文件** —— 那是彼方特有的行为，见 `认领重排快照` 的注释。
import { 取最新有效 } from '../共用/楼层快照';
import type { 快照存储, 快照索引 } from '../共用/楼层快照';

/** 本层真正需要的平台能力: 只读/写变量表与楼层（可选广播事件，不影响假宿主单测）。 */
type 快照宿主 = Pick<Host, 'vars' | 'chat'> & { events?: Pick<Host['events'], 'emit'> };

const STORAGE_KEY = '彼方';
const DATA_VERSION = 3;
/** 楼层快照最多保留的份数: 写入新快照时把更早楼层的快照物理删除, 防止聊天文件随楼层无限膨胀 */
const SNAPSHOT_LIMIT = 10;

/** 聊天变量 `彼方` 里存的那点轻量元数据: 哪些楼层有快照(索引) + 清空层。状态本体不在这里。 */
interface 快照元数据 {
    版本: number;
    快照楼层: number[];
    清空层: number;
}

/**
 * 一份楼层快照的完整形状(整体写进楼层变量, 键名 `彼方`)。`楼层` 是写入时锚定的楼层号, 读取时用来判断编号是否对得上。
 *
 * ⚠ **`面板顺序` 是可选的**（P15，2026-11-26）：老快照里没有这个键。
 *   缺省时的行为由 `面板顺序.基准顺序` 兜底成"按名单内序" —— 与加这个字段之前完全一致。
 */
interface 快照载荷 {
    版本: number;
    楼层: number;
    处理到楼层: number;
    名单: string[];
    NPC: Record<string, Record<string, any>>;
    统计: { 更新次数: number; 最后更新: number };
    剧情时间: string;
    面板顺序?: string[];
}

function emptyMeta(): 快照元数据 {
    return { 版本: DATA_VERSION, 快照楼层: [], 清空层: 0 };
}
/** 写元数据; 返回是否写成功。`静默` 由调用方在"自己会统一提示"时打开(避免一次失败弹两条)。 */
function saveMeta(host: 快照宿主, meta: 快照元数据, 静默 = false) {
    try {
        // 整体赋值该键(避免 insertOrAssign 深合并残留旧字段), 其他聊天变量键不动
        host.vars.update(variables => {
            variables[STORAGE_KEY] = klona(meta);
            return variables;
        }, { type: 'chat' });
        return true;
    }
    catch (error) {
        console.error('[彼方] 保存元数据失败:', error);
        if (!静默)
            toastError(`彼方: 保存元数据失败 ${error instanceof Error ? error.message : String(error)}`, '彼方');
        return false;
    }
}
function loadMeta(host: 快照宿主): 快照元数据 {
    let raw: Record<string, any> | null = null;
    try {
        raw = host.vars.get({ type: 'chat' })?.[STORAGE_KEY] ?? null;
    }
    catch {
        return emptyMeta();
    }
    if (!raw || typeof raw !== 'object')
        return emptyMeta();
    if (Array.isArray(raw.快照楼层)) {
        return {
            版本: DATA_VERSION,
            快照楼层: raw.快照楼层.filter((floor: unknown) => typeof floor === 'number' && Number.isFinite(floor)),
            清空层: typeof raw.清空层 === 'number' ? raw.清空层 : 0,
        };
    }
    // v2 及更早的旧结构(状态本体存在聊天变量): 迁移为楼层快照(含旧「快照」数组,
    // 回滚能力完整保留; 全部写入成功才覆盖旧结构, 失败则保留待重试)
    return migrateLegacyData(host, raw);
}
/** 读取全部非隐藏的 AI 回复楼层(升序), 供旧数据迁移时把「第N条AI回复」换算为楼层号 */
function listAssistantFloors(host: 快照宿主) {
    try {
        const lastId = host.chat.lastMessageId();
        if (lastId < 0)
            return [];
        return host.chat.messages(`0-${lastId}`, { role: 'assistant' }).filter(message => !message.is_hidden);
    }
    catch {
        return [];
    }
}
/**
 * v2 及更早的旧结构(状态本体存在聊天变量)迁移为楼层快照:
 * - 旧「快照」数组(按AI楼层数记录的最近10份) → 换算成楼层号, 逐份写入对应楼层, 回滚能力完整保留;
 * - 旧当前状态(名单/NPC等) → 写入最后一条AI楼层(与最新历史快照同层时覆盖它, 它就是最新一次更新的结果);
 * - **全部写入成功后才用新元数据覆盖旧结构**; 任一步失败则保留旧结构, 下次访问时重试, 不丢数据。
 *
 * ── 2026-11-20 候选 4：**规划**搬到 `快照迁移.ts`，这里只剩 IO ──
 *
 *   原来这个函数 85 行，四件事混在一起：
 *     ① 纯规划：旧快照数组 → 楼层号（**最容易错**：换算 / 同层去重 / 排序）
 *     ② 纯规划：旧当前状态 → 挂最后一条 AI 楼层
 *     ③ IO：逐楼层写 payload
 *     ④ IO：备份 / 写元数据 / 删备份 / 清理超额
 *
 *   混着的时候你没法验 ①② —— 要验就得搭一套假的 `host.vars`，
 *   而那是为了验"IO 有没有调对"，不是为了验"楼层算得对不对"。
 *
 *   现在：`规划迁移(旧数据, AI楼层们)` 是**纯函数**（判据直接喂数据），
 *   本函数只负责"把规划结果写下去"。
 */
function migrateLegacyData(host: 快照宿主, raw: Record<string, any>): 快照元数据 {
    const meta = emptyMeta();
    // 兜底备份: 迁移前后无论发生什么(部分失败后被新快照覆盖等), 原始旧数据都有一份完整副本可找回
    try {
        host.vars.update(variables => {
            variables['彼方_旧版备份'] = klona(raw);
            return variables;
        }, { type: 'chat' });
    }
    catch {
        // 备份失败不阻塞迁移
    }
    try {
        const assistants = listAssistantFloors(host);
        const 规划 = 规划迁移(raw, assistants.map(楼层 => 楼层.message_id));
        meta.清空层 = 规划.清空层;

        if (规划.项们.length === 0) {
            // 没有可迁移的数据(空状态聊天), 直接以新结构接管(保留清空层)
            saveMeta(host, meta);
            return meta;
        }

        // 逐楼层写入（规划已经排好序，这里不用再 sort）
        for (const 项 of 规划.项们) {
            // 规划层不知道版本号与锚点信息（那些是本文件的职责），这里补上
            const 数据: 彼方数据 = {
                ...项.数据,
                版本: DATA_VERSION,
                清空层: 规划.清空层,
                锚点楼层: 项.楼层,
                处理到楼层: 项.已处理楼层,
            };
            const payload = buildSnapshotPayload(host, 数据, 项.楼层, 项.已处理楼层);
            if (!payload)
                throw Error(`楼层 #${项.楼层} 不存在, 迁移中止`);
            writeFloorVariables(host, payload);
            meta.快照楼层.push(项.楼层);
        }

        // 超出上限的从最老的开始删（先算清楚要删哪些，再执行 —— 判据可以验"算"这一半）
        for (const 楼层 of 超出上限的楼层(meta.快照楼层, SNAPSHOT_LIMIT)) {
            try {
                host.vars.del(STORAGE_KEY, { type: 'message', message_id: 楼层 });
            }
            catch {
                // 楼层可能已不存在, 忽略
            }
        }
        meta.快照楼层 = meta.快照楼层.slice(-SNAPSHOT_LIMIT);

        saveMeta(host, meta);
        // 迁移成功: 删除兜底备份键, 不在聊天变量里留永久残迹(失败路径才需要它)
        try {
            host.vars.del('彼方_旧版备份', { type: 'chat' });
        }
        catch {
            // 删除失败不影响迁移结果
        }
        console.info(`[彼方] 已把旧版聊天变量数据迁移为楼层快照: 楼层=[${meta.快照楼层.join(', ')}]${规划.丢弃 > 0 ? `, 丢弃 ${规划.丢弃} 条换算不出楼层的旧快照` : ''}`);
        return meta;
    }
    catch (error) {
        // 迁移失败: 不覆盖旧结构(聊天变量里的旧数据原样保留, 下次访问重试), 本次按空状态运行
        console.warn('[彼方] 旧版数据迁移失败, 已保留旧数据待下次重试:', error);
        return emptyMeta();
    }
}
/**
 * 彼方当前状态的形状(与旧版字段兼容, 供界面与更新流程使用); 快照本体存在楼层变量里。
 * 这是这个形状的唯一声明: emptyData() 产出它, 数据变更入口也按它合并草稿。
 * 末尾的索引签名给旧版/未来字段留位置(旧快照里可能带着已经不用的字段)。
 */
export interface 彼方数据 {
    版本: number;
    名单: string[];
    /**
     * **面板显示顺序**（P15，2026-11-26）—— **UI 专用，任何注入路径都不读它**。
     *
     * ── 它与 `名单` 是两件事，不许互相重建 ──
     *
     *  · `名单` = **AI 维护的追踪集合**（谁在场、谁被建档）；
     *  · `面板顺序` = **玩家维护的显示偏好**（谁放前面看得方便）。
     *
     *  一个容器装两件事，任何一方"顺手重建"另一方都会吃掉对方的改动 ——
     *  这正是 S7 要挡的（拖完跑一轮 `applyUpdate`，顺序不许被覆盖）。
     *
     * ── 缺省 = 没有这个字段（老数据）──
     *
     *  旧快照里没有它 ⇒ 读出来是 `undefined` ⇒ `面板顺序.基准顺序` 退回"按名单内序"
     *  ⇒ **与加这个字段之前完全一致**（S6）。所以不需要迁移代码。
     */
    面板顺序?: string[];
    /** 每张 NPC 状态卡: 字段名 → 值(多数是字符串)。
     *  例外: **「未完成事项」是事务台账数组**(幕后事务[], 见 事务台账.ts), 不是字符串——
     *  写下即冻结、只能改状态/结果; 旧快照里可能还是旧格式字符串, 由 读取台账 在合并时迁移。 */
    NPC: Record<string, { 未完成事项?: 幕后事务[]; [其它字段: string]: any }>;
    统计: { 更新次数: number; 最后更新: number };
    剧情时间: string;
    /** 清空层(来自聊天变量元数据): 清空后只分析比它更新的楼层, 防旧NPC复活 */
    清空层: number;
    /** 当前状态来自哪个楼层的快照(-1=无快照) */
    锚点楼层: number;
    /** 已分析到哪条楼层(增量判定: 手动重填时判断最新层是否已处理过) */
    处理到楼层: number;
    [其它字段: string]: any;
}
/** 彼方当前状态的数据形状(与旧版字段兼容, 供界面与更新流程使用); 快照本体存在楼层变量里 */
function emptyData(): 彼方数据 {
    return {
        版本: DATA_VERSION,
        名单: [],
        NPC: {},
        统计: { 更新次数: 0, 最后更新: 0 },
        剧情时间: '',
        /** 清空层(来自聊天变量元数据): 清空后只分析比它更新的楼层, 防旧NPC复活 */
        清空层: 0,
        /** 当前状态来自哪个楼层的快照(-1=无快照) */
        锚点楼层: -1,
        /** 已分析到哪条楼层(增量判定: 手动重填时判断最新层是否已处理过) */
        处理到楼层: 0,
    };
}
/**
 * 读取彼方当前状态: 从最新快照楼层往前找第一份**有效**快照。
 * - 楼层不存在(被删) → 快照随之消亡, 从索引清理, 继续往前;
 * - 楼层变量里没有快照(如重roll产生的新swipe页) → 继续往前;
 * - 楼层变量里没有快照(如重roll产生的新swipe页) → 继续往前;
 * 命中或扫尽后返回状态; 一个快照都没有时返回空状态(清空层仍生效)。
 */
/**
 * 把彼方的宿主接成内核的 `快照存储`。
 *
 * ── 为什么需要这层适配 ──
 *  内核不知道 `host.vars` / `host.chat` 长什么样（三家形状不同）。
 *  这里只做"翻译"，**不改任何语义**：
 *    · 读/写索引走 `vars`（与原来 `loadMeta`/`saveMeta` 同一套）
 *    · 读/写/删楼层走 `vars`（与原来 `writeFloorVariables` 同一套）
 *    · `楼层还在` 走 `chat.messages`（**与 `读楼层` 分开** —— 见内核文件头）
 */
function 建快照存储(host: 快照宿主): 快照存储 {
    return {
        读索引: () => {
            try {
                const raw = host.vars.get({ type: 'chat' })?.[STORAGE_KEY];
                if (!raw || typeof raw !== 'object' || !Array.isArray(raw.快照楼层))
                    return null;
                return { ...raw, 快照楼层: [...raw.快照楼层] } as 快照索引;
            }
            catch {
                return null;
            }
        },
        写索引: (索引) => {
            // 走原来的 saveMeta（它自己会 toast + 返回布尔）
            const 元数据: 快照元数据 = {
                版本: DATA_VERSION,
                快照楼层: [...索引.快照楼层],
                清空层: typeof (索引 as any).清空层 === 'number' ? (索引 as any).清空层 : 0,
            };
            return saveMeta(host, 元数据);
        },
        楼层还在: (楼层) => {
            try {
                return !!host.chat.messages(楼层)[0];
            }
            catch {
                return false;
            }
        },
        读楼层: (楼层) => {
            try {
                const raw = host.vars.get({ type: 'message', message_id: 楼层 })?.[STORAGE_KEY] ?? null;
                return raw && typeof raw === 'object' ? raw as 快照载荷 : null;
            }
            catch {
                return null;
            }
        },
        写楼层: (楼层, 载荷) => {
            host.vars.update(variables => {
                variables[STORAGE_KEY] = 载荷;
                return variables;
            }, { type: 'message', message_id: 楼层 });
        },
        删楼层: (楼层) => {
            try {
                host.vars.del(STORAGE_KEY, { type: 'message', message_id: 楼层 });
            }
            catch {
                // 楼层可能已不存在 —— 那不是错误
            }
        },
        末层: () => host.chat.lastMessageId(),
    };
}

/**
 * 读当前状态。
 *
 * ── 2026-11-20 C1：不变量 1/2/3/4 已搬到 `共用/楼层快照.ts` ──
 *
 *  那些护栏（未就绪一个字节不写 / 范围内读不到不清 / 超末层才判已删）在三家各写过一遍，
 *  现在只有一份实现。本函数只负责：
 *    ① 把内核结果翻成彼方的数据形状（`成彼方数据`）
 *    ② 处理**彼方特有**的「认领」（`认领重排快照`）
 *    ③ 按内核判出的 `已删楼层` 清索引（时机与原来一致）
 */
function loadData(host: 快照宿主): 彼方数据 {
    try {
        const meta = loadMeta(host);
        const floors = [...meta.快照楼层].sort((a, b) => a - b);
        const 存储 = 建快照存储(host);

        const 读结果 = 取最新有效(存储);

        // 未就绪 → 一个字节都不写，只按空状态展示
        if (读结果.未就绪) {
            console.warn('[彼方] 聊天尚未就绪（拿不到有效末层），本次只按空状态展示，'
                + '**不动快照索引** —— 等聊天就绪后的刷新会重新读到真实数据。'
                + `（索引里现有 ${floors.length} 层：${floors.join(', ')}）`);
            return { ...emptyData(), 清空层: meta.清空层 };
        }

        // 命中：把内核给的载荷翻成彼方数据
        if (读结果.载荷) {
            // 内核判出"这些层真的被删了" → 清索引（与原来同一时机、同一条件）
            if (读结果.已删楼层.length > 0) {
                meta.快照楼层 = meta.快照楼层.filter(楼层 => !读结果.已删楼层.includes(楼层));
                saveMeta(host, meta);
            }
            return { ...成彼方数据(读结果.载荷 as Record<string, any>, 读结果.楼层), 清空层: meta.清空层 };
        }

        // 没命中 → 走彼方特有的「认领」（删楼后编号重排）
        //
        // ⚠ **平台状态可疑时不许认领**：认领会改写那一楼的快照 + 重置索引，都是写盘。
        //    而"可疑"意味着平台此刻在抽风 —— 此刻写的任何东西都可能是错的。
        //    这与原来 `if (平台状态可疑) { warn; } else { 认领 }` 的判据一致。
        if (读结果.平台状态可疑) {
            console.warn('[彼方] 平台状态可疑（有楼层在范围内读不到），**本次不认领也不写盘**，下次再判。');
            return { ...emptyData(), 清空层: meta.清空层 };
        }

        // ⚠ **这一段是彼方独有的**，内核只把"编号对不上的候选"交出来，不替它决定。
        //    导演/烟火不调用认领，行为与现在完全一致（见内核文件头的裁定）。
        const 认领结果 = 认领重排快照(host, meta, 读结果, 存储);
        if (认领结果)
            return 认领结果;

        // 一份都没有 → 清掉内核判出的已删楼层，返回空状态
        if (读结果.已删楼层.length > 0) {
            meta.快照楼层 = meta.快照楼层.filter(楼层 => !读结果.已删楼层.includes(楼层));
            saveMeta(host, meta);
        }
        return { ...emptyData(), 清空层: meta.清空层 };
    }
    catch (error) {
        console.warn('[彼方] 读取状态失败, 使用空状态:', error);
        return emptyData();
    }
}

/** 把快照载荷翻成彼方数据（旧字段名在这里迁移，与写路径共用同一份映射） */
function 成彼方数据(snapshot: Record<string, any>, floorId: number): 彼方数据 {
    // 旧字段名迁移(批2·B1 的 V15): 存量卡与历史快照里的旧键必须在这里就搬走 ——
    // "读出来就要能看见", 不能等下一次更新(那期间玩家看自己的旧内容是一片空白)。
    // 与 卡合并.迁移旧字段名 是同一个函数: 读路径与写路径共用一份映射, 分开写两份一定会漂。
    const 原NPC = snapshot.NPC && typeof snapshot.NPC === 'object' ? snapshot.NPC : {};
    const 迁移后NPC: Record<string, any> = {};
    for (const [名, 卡] of Object.entries(原NPC)) {
        const 迁过 = (迁移旧字段名(卡 as Record<string, any>) ?? 卡) as Record<string, any>;
        // ── 2026-11-21（需求方 #679）：名分旧值归一（'未婚妻'/'未婚夫' → '订婚'）──
        //
        //  ⚠ **一份归一函数，三处调它**（需求方明确要求，不许写成三份）：
        //    ① 这里（读卡统一入口，存量卡与历史快照都过这里）
        //    ② `恋爱规则.解析开局`（AI 若还报旧值，当新值处理）
        //    ③ `恋爱规则.应用恋爱回合`（读卡上名分时归一）
        //
        //  为什么放在这个位置：它是"读出来就要能看见"的同一条链 ——
        //  旧字段名在这里搬走，旧枚举值也该在这里搬走。**两者是同一类问题。**
        if (迁过 && typeof 迁过 === 'object' && typeof 迁过['名分'] === 'string')
            迁过['名分'] = 归一旧名分(迁过['名分']);
        // ── 2026-11-21（需求方 #690）：**好感阶段**也做读卡归一 ──
        //
        //  ⚠⚠ **最容易踩的坑**：上面 `名分` 的旧值也含 '恋人'，而它**不许转**
        //      （那是关系身份，合法值）。而 `好感阶段` 的 '恋人' **必须转**成「倾心」。
        //
        //  两个字段同名不同命 —— **绝不能写成"整张卡所有 '恋人' 都替换"**。
        //  所以这里**按字段名分别归一**，各用各的映射表。
        if (迁过 && typeof 迁过 === 'object' && typeof 迁过['好感阶段'] === 'string')
            迁过['好感阶段'] = 归一旧好感阶段(迁过['好感阶段']);
        迁移后NPC[名] = 迁过;
    }
    return {
        ...emptyData(),
        名单: Array.isArray(snapshot.名单) ? [...snapshot.名单] : [],
        NPC: 迁移后NPC,
        统计: { 更新次数: 0, 最后更新: 0, ...(snapshot.统计 && typeof snapshot.统计 === 'object' ? snapshot.统计 : {}) },
        剧情时间: typeof snapshot.剧情时间 === 'string' ? snapshot.剧情时间 : '',
        // ── P15：面板显示顺序（UI 专用，P15 之前的快照里没有这个键）──
        //
        //  ⚠ **缺就不写这个键**（而不是写 `[]`）：`基准顺序` 对"没有"和"空数组"
        //    的处理相同（都退回名单内序），但"没有"能让 S6 用 `'面板顺序' in 数据`
        //    一次断言掉 —— 写 `[]` 会让那条判据失去分辨力。
        ...(Array.isArray(snapshot.面板顺序) ? { 面板顺序: snapshot.面板顺序.map(String) } : {}),
        清空层: 0, // 调用方用 meta.清空层 覆盖
        锚点楼层: floorId,
        处理到楼层: typeof snapshot.处理到楼层 === 'number' ? snapshot.处理到楼层 : 0,
    };
}

/**
 * **彼方特有的认领**：删楼后楼层号整体重排时，把最近那份快照"认"到它现在所在的楼层。
 *
 * ── 为什么留在这里而不是内核 ──
 *  导演/烟火**从来没有过这个行为**。放进内核并默认启用 = 替它们引入新行为，
 *  那才是真正的第二个漂移点（用户会在两个插件里看到状态莫名其妙"被认领"）。
 *  验收的裁定：**统一的对象是"代码"，不是"行为"。**
 *
 * ── 认领的两条路（与原来完全一致）──
 *  情形一：索引里的编号还在，但那一楼上的快照记的是旧编号（删的是中间/尾部）
 *  情形二（更常见）：索引里的编号整批都不存在了（删的是前段）→ 从最新楼层往下找第一份
 *                    "还躺在这条消息身上"的快照
 *
 * @returns 认领成功时返回数据；没有可认领的返回 null
 */
function 认领重排快照(
    host: 快照宿主,
    meta: 快照元数据,
    读结果: ReturnType<typeof 取最新有效>,
    存储: 快照存储,
): 彼方数据 | null {
    // 情形一：内核已经把它收集好了
    let 候选: { 楼层: number; 载荷: Record<string, any> } | null
        = [...读结果.编号对不上].sort((a, b) => b.楼层 - a.楼层)[0] ?? null;

    // 情形二：从最新楼层往下找第一份"躺在这条消息身上"的快照
    if (!候选) {
        const 最后 = (() => { try { return host.chat.lastMessageId(); } catch { return -1; } })();
        const 最多回溯 = 500; // 兜底上限: 再久以前的快照意义也不大, 不必扫穿整条聊天
        for (let id = 最后; id >= 0 && id > 最后 - 最多回溯; id--) {
            const 快照 = 存储.读楼层(id);
            if (快照 && typeof 快照 === 'object') {
                候选 = { 楼层: id, 载荷: 快照 };
                break;
            }
        }
    }

    if (!候选)
        return null;

    const { 楼层: floorId, 载荷: snapshot } = 候选;
    const 修正: Record<string, any> = { ...snapshot, 楼层: floorId, 处理到楼层: floorId };
    try {
        host.vars.insertOrAssign({ [STORAGE_KEY]: 修正 }, { type: 'message', message_id: floorId });
    }
    catch {
        // 写不回去也不影响本次读到的东西
    }
    meta.快照楼层 = [floorId];
    saveMeta(host, meta);
    const 位移 = 读结果.编号对不上
        .map(x => x.楼层 - Number(x.载荷.楼层 ?? 0))
        .filter(n => Number.isFinite(n));
    console.warn(`[彼方] 楼层号与快照对不上(楼层被删过, 编号重排): 已按 #${floorId} 上的快照认领(它记的原编号 ${snapshot.楼层}), `
        + `恢复 ${Array.isArray(修正.名单) ? 修正.名单.length : 0} 个 NPC。位移线索: ${位移.join(' / ') || '(无)'}`);
    return { ...成彼方数据(修正, floorId), 清空层: meta.清空层 };
}
/** 构造楼层快照数据(楼层不存在时返回 null) */
function buildSnapshotPayload(host: 快照宿主, data: 彼方数据, anchorFloor: number, processedFloor: number): 快照载荷 | null {
    let message = null;
    try {
        message = host.chat.messages(anchorFloor)[0] ?? null;
    }
    catch {
        message = null;
    }
    if (!message)
        return null;
    // 快照体积控制: 清理每张 NPC 卡的调试/运行时字段, 防止长聊天里快照无限膨胀
    //
    // ── 2026-11-20 C10：从 `卡字段.键角色` 派生，不再手写三行 delete ──
    //  原来这里写的是 `delete cleaned['最后更新'/'人设参考'/'恋爱事件']` 三行字面量，
    //  而同一个问题在 `轨迹.ts`（五个键）、`更新输入.ts`（一个键）、
    //  `模型请求.ts`（六个键）**各答了一遍**，口径互不一致。
    //  复查查出的「半持久化孤儿」就是这么来的：`未完成事项变动` 注释说"不该入库"，
    //  但它不在这三行里 → **每层都存**。
    //
    //  ⚠️ **「最后剧情时刻」必须保留**(批2·B2): 它是逐 NPC 跨度的唯一基准, 删了就永远算不出
    //    "这个 NPC 多久没被更新过"。它在 `卡字段` 里声明为 `持久化: true`，所以这里不会删它。
    const 要清的键 = 不进快照的键();
    const cleanedNpc: Record<string, Record<string, any>> = {};
    for (const [name, card] of Object.entries(data.NPC ?? {})) {
        if (!card || typeof card !== 'object')
            continue;
        const cleaned: Record<string, any> = { ...card };
        for (const 键 of 要清的键)
            delete cleaned[键];
        cleanedNpc[name] = cleaned;
    }
    return {
        版本: DATA_VERSION,
        楼层: anchorFloor,
        处理到楼层: processedFloor,
        名单: [...(data.名单 ?? [])],
        NPC: klona(cleanedNpc),
        统计: { 更新次数: data.统计?.更新次数 ?? 0, 最后更新: data.统计?.最后更新 ?? 0 },
        剧情时间: data.剧情时间 ?? '',
        // ── P15：面板显示顺序（UI 专用）──
        //
        //  ⚠ **只在有值时写这个键**，不用 `?? []`：
        //    写一个空数组会让"老数据没有这个字段"变成"老数据有一个空顺序" ——
        //    两者对 `基准顺序` 的结果相同，但对**快照的字节形状**不同，
        //    而"老快照与新快照长得一样"是 S6 最好验的形态（`'面板顺序' in 载荷` 为假）。
        //    玩家从没拖过 → 这个键在快照里根本不存在，与 P15 之前逐字节相同。
        ...(Array.isArray(data.面板顺序) && data.面板顺序.length > 0
            ? { 面板顺序: [...data.面板顺序] }
            : {}),
    };
}
/** 把快照整体写入楼层变量(当前swipe页): 整体赋值该键避免深合并残留, 同楼层其他键(其他脚本的变量)不动 */
function writeFloorVariables(host: 快照宿主, payload: 快照载荷) {
    host.vars.update(variables => {
        variables[STORAGE_KEY] = payload;
        return variables;
    }, { type: 'message', message_id: payload.楼层 });
}
/**
 * 锚点之后是否已有一份更靠后的快照(通常来自玩家手动保存)。
 *
 * 为什么要有这一条: 自动更新锚在「取料末层」, 手动保存锚在「最新层」, 两者可以差好几楼。
 * 读侧只取最大层号那份, 于是自动更新那轮的结果**写进去了却永远读不到**——静默丢弃。
 * 检测到冲突时自动更新不写入, 由调用方告诉玩家「这轮结果因手动修改未保存」。
 *
 * 手动保存不会误伤: 它锚的就是最新层, 后面不可能还有更靠后的快照。
 */
function 锚点之后有快照(meta: 快照元数据, anchorFloor: number): boolean {
    return meta.快照楼层.some(floor => floor > anchorFloor);
}

/** 锚点之后已有更新快照的楼层号(空数组 = 没有冲突)。调用方用它区分"写入失败"的两种原因。 */
function 锚点之后的快照楼层(host: 快照宿主, anchorFloor: number): number[] {
    return loadMeta(host).快照楼层.filter(floor => floor > anchorFloor);
}

/**
 * 把状态整体写成一份楼层快照, 存到 `anchorFloor` 楼层的楼层变量里(当前swipe页),
 * 并维护聊天变量里的快照楼层索引 + 物理清理超额的更早快照。
 *
 * @param data 要持久化的状态(名单/NPC/统计/剧情时间)
 * @param anchorFloor 快照锚定的楼层号(快照随该楼层存亡)
 * @param processedFloor 「已分析到哪条楼层」(增量判定用)
 * @param consumeClearLayer 成功写入后是否把「清空层」清零(自动更新成功后清零=清空层只在首次更新生效)
 * @param metaInput 调用方已持有的元数据; 不传则内部读取
 * @param 允许覆盖更新快照 自动更新路径传 false: 锚点之后已有更新快照时不写入(见 锚点之后有快照)。
 *   手动保存传 true——它锚的就是最新层, 不存在"后面还有更新的快照", 这条检测对它恒为假。
 *
 * ── ⚠ 已知限制：写盘**做不到原子**（2026-11-20 C2，验收裁定）──
 *
 *  **跨键那半**：快照本体在**楼层变量**、索引在**聊天变量** —— 两个不同的存储作用域。
 *  平台没有跨键事务，所以**任何顺序都原子不了**：
 *    · 先写楼层再写索引 → 中途失败 = 楼层有数据、索引指不到（孤儿快照）
 *    · 先写索引再写楼层 → 中途失败 = 索引指着一层没数据的楼层（空指针）
 *  但**后果被读侧消化了**：索引指不到会清理，数据还在能认领找回（见 `loadData` 的认领）。
 *
 *  **同键那半**：`writeFloorVariables` 是整体赋值，但平台不保证"要么全写要么全不写" ——
 *  极小概率下楼层变量里会残留**部分写入的中间态**。当前防线有两条：
 *    ① `当前状态.提交下一份` 失败时把界面回滚到上次落盘那份（界面不超前于存储）
 *    ② 读侧对坏 JSON 会回落（`成彼方数据` 用 `emptyData()` 打底再逐字段取）
 *  **已知残余**：那个中间态**读侧能识别、但不自动清理** —— 它会在下一次成功写入时被覆盖。
 *
 *  > 这三条与上面"聊天未就绪不清索引"是一族：**都是"平台给不了原子性，于是靠顺序 + 读侧兜底"**。
 *  > 记在这里而不是 CHANGELOG —— 那是历史，这是给下一个改这段代码的人看的。
 */
/** 增量孤儿清理水位（同一聊天首次写入全扫 0..anchor，后续仅扫上次水位到当前锚点的新增楼层） */
let 孤儿清理水位: { 聊天: string; 锚点: number } | null = null;

/** 清理被酒馆/MVU 继承到非索引楼层（尤其是奇数用户楼）上的彼方旧快照副本 */
function 清理孤儿快照楼层(host: 快照宿主, anchorFloor: number, retained: number[], 强制全扫 = false): void {
    const retainedSet = new Set(retained);
    let 聊天: string | null = null;
    try {
        聊天 = host.chat.currentChatId?.() ?? null;
    }
    catch {
        聊天 = null;
    }
    const 同聊续扫 = !强制全扫 && 聊天 !== null && 孤儿清理水位 !== null && 孤儿清理水位.聊天 === 聊天 && anchorFloor >= 孤儿清理水位.锚点;
    const 起始 = 同聊续扫 ? Math.max(0, 孤儿清理水位!.锚点) : 0;
    for (let fid = 起始; fid <= anchorFloor; fid++) {
        if (retainedSet.has(fid))
            continue;
        try {
            const fv = host.vars.get({ type: 'message', message_id: fid });
            if (fv && Object.prototype.hasOwnProperty.call(fv, STORAGE_KEY))
                host.vars.del(STORAGE_KEY, { type: 'message', message_id: fid });
        }
        catch {
            // 楼层不存在或读取失败时忽略
        }
    }
    if (聊天 !== null)
        孤儿清理水位 = { 聊天, 锚点: anchorFloor };
}

function writeStateSnapshot(host: 快照宿主, data: 彼方数据, anchorFloor: number, processedFloor: number, consumeClearLayer: boolean, metaInput: 快照元数据 | null = null, 允许覆盖更新快照 = true): boolean {
    const meta = metaInput ?? loadMeta(host);
    if (!允许覆盖更新快照 && 锚点之后有快照(meta, anchorFloor)) {
        // 不写入, 但要说清楚: 玩家以为更新成功了、其实这轮结果没进库。
        const 更新的楼层 = meta.快照楼层.filter(floor => floor > anchorFloor);
        const 说明 = `本轮结果因手动修改未保存: 楼层 #${更新的楼层.join('、#')} 上有更新的快照(通常来自手动保存), 本轮锚点 #${anchorFloor} 之后已有它, 写入会被读侧忽略。`;
        console.warn(`[彼方] ${说明}`);
        return false;
    }
    const payload = buildSnapshotPayload(host, data, anchorFloor, processedFloor);
    if (!payload) {
        console.warn(`[彼方] 楼层 #${anchorFloor} 不存在, 无法保存快照`);
        return false;
    }
    // 写入前读取最近一份已有快照的名单，用于真实前后对比日志（避免拿 data.名单 与 payload.名单 自比）
    let 更新前名单: string[] = [];
    for (let i = meta.快照楼层.length - 1; i >= 0; i--) {
        const fid = meta.快照楼层[i];
        if (fid > anchorFloor)
            continue;
        try {
            const prev = host.vars.get({ type: 'message', message_id: fid })?.[STORAGE_KEY];
            if (prev && typeof prev === 'object' && Array.isArray(prev.名单)) {
                更新前名单 = prev.名单.map(String);
                break;
            }
        }
        catch {
            // 读取旧快照失败时忽略，继续往前找
        }
    }
    try {
        writeFloorVariables(host, payload);
    }
    catch (error) {
        console.error(`[彼方] 写入楼层快照失败(楼层 #${anchorFloor}):`, error);
        return false;
    }
    // 维护索引(同层重填时去重替换)并物理清理超额快照
    meta.快照楼层 = meta.快照楼层.filter(floor => floor !== anchorFloor);
    meta.快照楼层.push(anchorFloor);
    meta.快照楼层.sort((a, b) => a - b);
    while (meta.快照楼层.length > SNAPSHOT_LIMIT) {
        const removed = meta.快照楼层.shift();
        try {
            host.vars.del(STORAGE_KEY, { type: 'message', message_id: removed });
        }
        catch {
            // 楼层可能已不存在, 忽略
        }
    }
    if (consumeClearLayer)
        meta.清空层 = 0;
    // ── 不变量 5：登记失败 = 这次快照**白写**（2026-11-20 C1 修）──
    //
    //  ── 原来错在哪 ──
    //  这里写的是 `saveMeta(host, meta);` —— **返回值被丢弃**，然后无条件 `return true`。
    //  而 `saveMeta` 内部是 `try { ... } catch { return false }`。
    //
    //  后果：楼层变量写成功了、但索引没登记成功 → 下次 `loadData` 从索引往前找**找不到它**
    //  → 回退到更早的快照。**用户以为更新成功了，其实这轮结果被丢弃。**
    //
    //  ── 为什么导演那份是对的 ──
    //  `剧情导演/快照.ts` 早就写成 `if (!saveMeta(meta)) return false;`，
    //  注释还写着「索引登记失败 = 这次快照白写」。**彼方这份一直缺。**
    if (!saveMeta(host, meta)) {
        console.error(`[彼方] 快照已写进楼层 #${anchorFloor}, 但索引没登记成功 —— 下次读回会跳过它`);
        return false;
    }
    // 索引落盘成功后，顺手清掉被继承到非索引/用户楼层的旧副本（避免聊天文件随楼层线性膨胀）
    清理孤儿快照楼层(host, anchorFloor, meta.快照楼层);
    console.info(`[彼方] 快照写入楼层 #${anchorFloor} (NPC=${Object.keys(payload.NPC).length}个: ${Object.keys(payload.NPC).join('、') || '(空)'}; 更新次数=${payload.统计?.更新次数}; 保留快照楼层=[${meta.快照楼层.join(',')}]${consumeClearLayer ? ', 清空层已生效清零' : ''})`);
    console.info(`[彼方] 本轮更新前名单: [${更新前名单.join('、') || '(空)'}] → 更新后名单: [${(payload.名单 ?? []).join('、') || '(空)'}]`);
    host.events?.emit?.('bifang:updated', { floor: anchorFloor });
    return true;
}
/**
 * 保存当前状态(界面手动编辑用): 以最新楼层为锚点写入快照, 不改变「已分析到哪」的进度。
 *
 * **返回值就是"落盘了没有"**: 调用方必须据此决定要不要提交给界面、要不要提示。
 * 提示不在这一层弹——同一句话在"保存"与"清空"两条路上的说法不同, 由调用方出。
 */
function saveData(host: 快照宿主, data: 彼方数据): boolean {
    try {
        const anchor = host.chat.lastMessageId();
        // 手动保存锚的就是最新层, 后面不可能有更新的快照 —— 冲突检测对它恒为假, 显式传 true 表明这一点
        return writeStateSnapshot(host, data, anchor, typeof data.处理到楼层 === 'number' ? data.处理到楼层 : 0, false, null, true);
    }
    catch (error) {
        console.error('[彼方] 保存NPC状态失败:', error);
        return false;
    }
}
/** 单独更新清空层(不动快照): 清空层自适应下移等场景使用 */
function updateClearLayer(host: 快照宿主, clearLayer: number) {
    const meta = loadMeta(host);
    meta.清空层 = clearLayer;
    saveMeta(host, meta);
}
/** 清空的结果: `成功=false` 时**什么都没改**(清空层仍是旧值, 快照一份没删) */
export interface 清空结果 {
    成功: boolean;
    /** 实际生效的清空层; 失败时是调用前的旧值 */
    清空层: number;
    /** 失败原因(成功时没有) */
    失败原因?: string;
}

/**
 * 清空全部彼方数据: 物理删除所有楼层的快照 + 重置元数据, 并记录当前楼层为「清空层」。
 *
 * 顺序是"先定截止点、再动手": 读不到当前楼层就**直接放弃**, 一份快照都不删。
 * 反过来(先删后定)会让清空层停在 0 —— 那等于下一轮把整条聊天重分析一遍, 而玩家以为自己清空了。
 */
function clearAllData(host: 快照宿主): 清空结果 {
    const meta = loadMeta(host);
    let 当前楼层: number;
    try {
        当前楼层 = host.chat.lastMessageId();
    }
    catch (error) {
        console.error('[彼方] 清空失败: 读不到当前楼层:', error);
        return { 成功: false, 清空层: meta.清空层, 失败原因: '读不到当前楼层' };
    }
    for (const floorId of meta.快照楼层) {
        try {
            host.vars.del(STORAGE_KEY, { type: 'message', message_id: floorId });
        }
        catch {
            // 楼层可能已不存在, 忽略
        }
    }
    清理孤儿快照楼层(host, 当前楼层, [], true);
    const fresh = emptyMeta();
    fresh.清空层 = 当前楼层;
    // 元数据写不进去 = 清空层没生效, 状态会在下一轮被当成"没清过"; 提示由调用方统一出
    if (!saveMeta(host, fresh, true))
        return { 成功: false, 清空层: meta.清空层, 失败原因: '清空层没能写入聊天变量' };
    // 日志也是彼方的数据: 清空数据却留着上一轮的请求/响应, 会让"清空后打开日志页"看到旧现场。
    // 放在这里而不是界面层: clearAllData 是"清空彼方数据"的唯一落点(用例也直接打它)。
    清空日志(host);
    return { 成功: true, 清空层: 当前楼层 };
}

/**
 * 读取**最近 K 份**快照的载荷(按楼层升序返回: 旧 → 新), 供批1.5 的「近期轨迹」做 diff。
 *
 * 与 `loadData` 的分工: `loadData` 只取**最新一份有效快照**(当前状态), 这里要的是**一串历史**。
 * 两者共用同一套"哪份算有效"的判断(楼层存在 + 快照键编号对得上), 但这里**不认领**编号错位的快照 ——
 * 认领是"把旧编号改成本楼"的一次性修复, 对 diff 来说, 一份编号错位的快照只会让相邻配对失真,
 * 直接跳过更安全(它会在下一轮被 `loadData` 修好)。
 *
 * **为什么必须在这里读**: 楼层快照的物理位置(`{type:'message', message_id}`)只有这个模块知道;
 * 让 `轨迹.ts` 自己遍历楼层变量, 等于把存储细节复制一份, 早晚漂。
 *
 * @param K 最多取几份(轨迹侧还有自己的上限, 这里只是"别把整条聊天读一遍")
 */
function 读取快照序列(host: 快照宿主, K: number): Array<{ 楼层: number, NPC: Record<string, Record<string, any>> }> {
    const 结果: Array<{ 楼层: number, NPC: Record<string, Record<string, any>> }> = [];
    try {
        const meta = loadMeta(host);
        const floors = [...meta.快照楼层].sort((a, b) => a - b);
        for (let i = floors.length - 1; i >= 0 && 结果.length < K; i--) {
            const floorId = floors[i];
            let message = null;
            try {
                message = host.chat.messages(floorId)[0] ?? null;
            }
            catch {
                message = null;
            }
            // 楼层被删了: 快照随之消亡, 跳过(不清理索引 —— 那是 loadData 的活, 读路径不该有副作用)
            if (!message)
                continue;
            let snapshot: Record<string, any> | null = null;
            try {
                snapshot = host.vars.get({ type: 'message', message_id: floorId })?.[STORAGE_KEY] ?? null;
            }
            catch {
                snapshot = null;
            }
            if (!snapshot || typeof snapshot !== 'object')
                continue;
            // 编号对不上 → 跳过(理由见函数注释: 认领是 loadData 的事)
            if (snapshot.楼层 !== floorId)
                continue;
            const npc = snapshot.NPC && typeof snapshot.NPC === 'object' ? snapshot.NPC : {};
            结果.push({ 楼层: floorId, NPC: npc as Record<string, Record<string, any>> });
        }
    }
    catch (error) {
        // 读快照序列失败不该让整轮更新崩掉: 轨迹是"锦上添花", 没有它照常更新
        console.warn('[彼方] 读取快照序列失败(本轮不生成近期轨迹):', error);
        return [];
    }
    // 上面是从新往旧扫的, 反转成"旧 → 新"(diff 需要这个方向)
    return 结果.reverse();
}

export { DATA_VERSION, SNAPSHOT_LIMIT, STORAGE_KEY, clearAllData, emptyData, loadData, saveData, updateClearLayer, writeStateSnapshot, 读取快照序列, 锚点之后的快照楼层 };
// 2026-11-21（需求方 #679）：导出它给判据用 —— 它是**读卡的统一入口**，
// 旧字段名迁移与旧名分归一都在这里。判据直接喂一份旧快照，验"读出来就是新值"。
export { 成彼方数据 };
export type { 快照宿主 };
