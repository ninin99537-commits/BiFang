// 彼方 · 立场规则：「对主角的社会距离」单轴结算器（纯函数，不依赖酒馆平台）。
// 仅面向非恋爱 NPC；卡上存数值，注入只给档名；时间衰减用差分法且地板为「路人」（负端仅由事件驱动）。
import { 日期键自时间戳, 日序自时间戳, 日差序 } from './剧情日期';
import { fmtStoryTime, parseStoryTime, parseStoryTimeRange } from './剧情时间';
import { 写当日值, 读当日值 } from './日记录';

/** 档表只写下界（连续零缝隙，上界派生为下一档下界 - 0.1） */
const 立场档表: { 名: string; 下界: number }[] = [
    { 名: '对立', 下界: 0 }, { 名: '提防', 下界: 17 }, { 名: '路人', 下界: 34 },
    { 名: '相熟', 下界: 51 }, { 名: '交好', 下界: 68 }, { 名: '亲近', 下界: 84 },
];
const 立场档名们 = 立场档表.map(档 => 档.名);
const 负端档名们 = ['提防', '对立'];
const 初始立场值 = 50;
const 衰减地板 = 立场档表.find(档 => 档.名 === '路人')!.下界;

const 立场分值表: Record<string, number> = { 微: 2, 小: 4, 中: 6, 大: 9 };
const 立场涨方向们 = new Set(['拉近', '涨', '亲近', '正向']);
const 立场落方向们 = new Set(['疏远', '落', '降温', '负向']);
const 立场涨事件类型 = ['并肩对敌', '替他担责', '长期守信', '倾诉私事', '施恩相助', '投契结交', '日常照拂', '重托信任'];
const 立场落事件类型 = ['出卖背叛', '界限侵犯', '见死不救', '长期冷落', '刁难损辱', '决裂拒交', '暗中算计'];
const 立场出口类型 = '其它';
const 立场开局类型 = '开局';
const 立场校准类型 = '校准';
const 立场长跨度校准阈值天 = 30;

const 立场单轮上限 = 10;
const 立场每日上限 = 16;
const 立场衰减起算天数 = 15;
const 立场日降 = 1;

const 立场值键 = '立场值';
const 立场档键 = '立场档';
const 立场基准日期键 = '立场基准日期';
const 立场上次互动日期键 = '立场上次互动日期';
const 立场日涨键 = '立场日涨';
const 立场待重判键 = '立场待重判';
const 立场依据键 = '立场依据';

/** 档名 → 该档中点（floor((下界 + 上界) / 2)）；未知档名返回 null */
function 档中点(档名: unknown): number | null {
    const 序 = 立场档表.findIndex(档 => 档.名 === String(档名 ?? '').trim());
    if (序 < 0) return null;
    const 上界 = 序 + 1 < 立场档表.length ? 立场档表[序 + 1].下界 - 0.1 : 100;
    return Math.floor((立场档表[序].下界 + 上界) / 2);
}

const 取数值 = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const 格式数值 = (value: number): string => String(Math.round(value * 10) / 10);
const 夹值 = (value: number): number => Math.max(0, Math.min(100, value));

/** 按值落档（无滞回，逆序查下界，NaN 落首档「对立」） */
function 落档(值: number): string {
    if (!Number.isFinite(值)) return 立场档表[0].名;
    for (let i = 立场档表.length - 1; i >= 0; i--) {
        if (值 >= 立场档表[i].下界) return 立场档表[i].名;
    }
    return 立场档表[0].名;
}

/** 推算档名（非对称滞回：升档即时、降档保留 -2 防抖） */
function 推算档(值: number, 当前档?: string): string {
    const 当前 = 立场档表.find(档 => 档.名 === String(当前档 ?? '').trim());
    if (!Number.isFinite(值)) return 当前?.名 ?? 立场档表[0].名;
    const 数值 = 夹值(值);
    if (!当前) return 落档(数值);
    const 序号 = 立场档表.indexOf(当前);
    const 上界 = 序号 + 1 < 立场档表.length ? 立场档表[序号 + 1].下界 - 0.1 : 100;
    return 数值 <= 上界 && 数值 >= 当前.下界 - 2 ? 当前.名 : 落档(数值);
}

const 是负端档 = (档: unknown): boolean => 负端档名们.includes(String(档 ?? '').trim());

/** 取强度分值（必须用 Object.hasOwn 防原型链命中） */
function 取强度(强度: unknown): number | null {
    const 键 = String(强度 ?? '').trim();
    return Object.hasOwn(立场分值表, 键) ? 立场分值表[键] : null;
}

function 取方向(方向: unknown): 1 | -1 | null {
    const 键 = String(方向 ?? '').trim();
    if (!键) return null;
    if (立场涨方向们.has(键)) return 1;
    if (立场落方向们.has(键)) return -1;
    return null;
}

/** 优先认新契约「方向 + 强度」，未写方向时向下兼容旧四字闭集「类型 + 强度」 */
function 折算立场事件(事件: any): { 方向: 1 | -1; 分值: number } | null {
    const 基础 = 取强度(事件?.['强度']);
    if (基础 === null) return null;
    const 原始方向 = String(事件?.['方向'] ?? '').trim();
    if (原始方向) {
        const 方向 = 取方向(原始方向);
        return 方向 === null ? null : { 方向, 分值: 基础 };
    }
    const 类型 = String(事件?.['类型'] ?? '').trim();
    if (!类型 || 类型 === 立场出口类型) return null;
    if (立场涨事件类型.includes(类型)) return { 方向: 1, 分值: 基础 };
    if (立场落事件类型.includes(类型)) return { 方向: -1, 分值: 基础 };
    return null;
}

export type 立场诊断 = { 其它计数: number; 表外类型: string[]; 缺依据: number; 非法丢弃?: number };
export function 新建立场诊断(): 立场诊断 { return { 其它计数: 0, 表外类型: [], 缺依据: 0 }; }
export type 立场结算 = { 补丁: Record<string, any>; 清空: string[] };

/** 取今日还能涨多少；剧情时间无法解析时返回 null（调用方不做每日上限） */
function 今日还能涨(卡: Record<string, any> | null | undefined, 剧情时间: string): number | null {
    const 日期键 = 日期键自时间戳(parseStoryTimeRange(String(剧情时间 ?? '').trim()).endTs);
    if (!日期键) return null;
    const 已涨 = 读当日值(卡?.[立场日涨键], 日期键);
    return 已涨 === null ? 立场每日上限 : Math.max(0, 立场每日上限 - 已涨);
}

/** 应用单个 NPC 的立场回合（纯函数）：①事件与开局 → ②每日上限 → ③差分衰减 → ④夹地板并推算档名 */
export function 应用立场回合(
    卡: Record<string, any> | null | undefined,
    事件列表: unknown,
    剧情时间: string,
    诊断: 立场诊断 = 新建立场诊断(),
    本轮同场 = false,
    npc名 = '',
): 立场结算 {
    const 补丁: Record<string, any> = {};
    const 清空: string[] = [];
    const 事件数组 = Array.isArray(事件列表) ? 事件列表 : (事件列表 && typeof 事件列表 === 'object' ? [事件列表] : []);
    const 有旧值 = String(卡?.[立场值键] ?? '').trim() !== '';
    const 旧值 = 有旧值 ? 夹值(取数值(卡?.[立场值键])) : 初始立场值;
    const 旧档 = String(卡?.[立场档键] ?? '').trim();

    const range = parseStoryTimeRange(String(剧情时间 ?? '').trim());
    const 本轮日期ts = 日序自时间戳(range.endTs);
    const 基准raw = String(卡?.[立场基准日期键] ?? '').trim() || String(卡?.['最后剧情时刻'] ?? '').trim();
    const 基准ts = 日序自时间戳(基准raw ? parseStoryTime(基准raw) : null);

    let 涨分 = 0, 落分 = 0, 有事件 = false;
    let 开局档名: string | null = null;
    let 开局依据 = '', 最近事件依据 = '';
    for (const 事件 of 事件数组) {
        if (!事件 || typeof 事件 !== 'object' || Array.isArray(事件)) continue;
        const 类型 = String(事件['类型'] ?? '').trim();
        const 原始方向 = String(事件['方向'] ?? '').trim();
        const 依据 = String(事件['依据'] ?? '').trim();
        if (!类型 && !原始方向) continue;
        if (类型 === 立场开局类型 || 类型 === 立场校准类型) {
            if (!依据) {
                诊断.缺依据++;
                console.warn(`[彼方] 立场「${类型}」缺「依据」，已丢弃（起点也必须可追溯）：${String(事件['档'] ?? 事件['档名'] ?? '')}`);
                continue;
            }
            if (开局档名 === null) {
                const 档 = String(事件['档'] ?? 事件['档名'] ?? '').trim();
                if (!档) {
                    诊断.非法丢弃 = (诊断.非法丢弃 ?? 0) + 1;
                    console.warn(`[彼方] 立场「${类型}」没给档名，已丢弃（应为 对立/提防/路人/相熟/交好/亲近 之一）`);
                } else if (档中点(档) === null) {
                    诊断.表外类型.push(档);
                    console.warn(`[彼方] 立场「${类型}」档名不在闭集里，已丢弃（不猜中间值）：${档}`);
                } else {
                    开局档名 = 档;
                    开局依据 = 依据;
                }
            } else {
                console.warn(`[彼方] 本轮报了多条立场「开局/校准」，只采用第一条（${开局档名}），其余忽略`);
            }
            continue;
        }
        if (类型 === 立场出口类型 && !原始方向) {
            if (!依据) continue;
            诊断.其它计数++;
            console.info(`[彼方] 立场事件报「其它」（不计分，类型表可能漏了东西）：${依据}`);
            continue;
        }
        const 折算 = 折算立场事件(事件);
        if (!折算) {
            const 表外 = 原始方向 ? 取方向(原始方向) === null : (!立场涨事件类型.includes(类型) && !立场落事件类型.includes(类型));
            if (表外) {
                诊断.表外类型.push(原始方向 || 类型);
                console.warn(`[彼方] 立场事件${原始方向 ? '方向无法识别，已丢弃（应为 拉近/疏远）' : '类型不在闭集里，已丢弃（不找最近的硬套）'}：${原始方向 || 类型}`);
            } else {
                诊断.非法丢弃 = (诊断.非法丢弃 ?? 0) + 1;
                console.warn(`[彼方] 立场事件强度不合法，已丢弃：${原始方向 || 类型}·${String(事件['强度'] ?? '')}`);
            }
            continue;
        }
        if (!依据) {
            诊断.缺依据++;
            console.warn(`[彼方] 立场事件缺「依据」，已丢弃（立场值的变化必须可追溯到正文）：${原始方向 || 类型}·${String(事件['强度'] ?? '')}`);
            continue;
        }
        有事件 = true;
        最近事件依据 = 依据;
        if (折算.方向 > 0) 涨分 += 折算.分值;
        else 落分 += 折算.分值;
    }

    // 沉默规则：卡上无值且本轮无事件/开局 → 不写任何字段
    if (!有旧值 && !有事件 && 开局档名 === null) return { 补丁, 清空 };

    const 跨天数 = (本轮日期ts !== null && 基准ts !== null) ? Math.max(0, Math.round((本轮日期ts - 基准ts) / 86400000)) : 0;
    const 允许长跨重判 = 跨天数 >= 立场长跨度校准阈值天;

    let 起点值: number | null = null;
    if (开局档名 !== null) {
        const 中点 = 档中点(开局档名);
        if (中点 === null) console.warn(`[彼方] 立场「开局」档名换算失败，已忽略：${开局档名}`);
        else if ((有旧值 || 旧档) && String(卡?.[立场待重判键] ?? '').trim() !== '是' && !允许长跨重判) console.warn(`[彼方] ${npc名} 卡上已有立场值/档（${旧档 || 格式数值(旧值)}），本轮报的「开局」已忽略（开局只接受一次）`);
        else {
            起点值 = 中点;
            console.info(`[彼方] ${npc名} 立场「${允许长跨重判 && (有旧值 || 旧档) ? '长跨度校准' : '开局'}」→ ${开局档名}（${格式数值(中点)}），起点由模型判定`);
        }
    }

    if (涨分 > 立场单轮上限) {
        console.warn(`[彼方] 立场单轮涨幅 ${涨分} 超上限，已夹到 ${立场单轮上限}`);
        涨分 = 立场单轮上限;
    }

    const 本轮日期键 = 日期键自时间戳(range.endTs);
    if (本轮日期键 && 涨分 > 0) {
        const 当日已涨 = 读当日值(卡?.[立场日涨键], 本轮日期键) ?? 0;
        const 还能涨 = Math.max(0, 立场每日上限 - 当日已涨);
        if (涨分 > 还能涨) {
            console.warn(`[彼方] 立场当日涨幅 ${当日已涨}+${涨分} 超每日上限 ${立场每日上限}，已夹到 ${还能涨}`);
            涨分 = 还能涨;
        }
        补丁[立场日涨键] = 写当日值(本轮日期键, 格式数值(当日已涨 + 涨分));
    }

    const 事件后值 = 夹值((起点值 ?? 旧值) + 涨分 - 落分);
    let 衰减扣 = 0;
    if (本轮日期ts !== null && 基准ts !== null && !有事件 && 起点值 === null && !本轮同场) {
        const 上次raw = String(卡?.[立场上次互动日期键] ?? '').trim();
        const 原上次序 = 日序自时间戳(上次raw ? parseStoryTime(上次raw) : null);
        const 提及序 = 日序自时间戳(parseStoryTime(String(卡?.['最后提及日期'] ?? '').trim()));
        const 上次序 = 原上次序 !== null && 提及序 !== null ? Math.max(原上次序, 提及序) : 原上次序;
        if (上次序 !== null) {
            const 本轮闲置 = Math.max(0, (日差序(本轮日期ts, 上次序) ?? 0) - 立场衰减起算天数);
            const 上轮闲置 = Math.max(0, (日差序(基准ts, 上次序) ?? 0) - 立场衰减起算天数);
            衰减扣 = Math.min(6, Math.max(0, 本轮闲置 - 上轮闲置) * 立场日降);
        }
    }

    const 降后 = 事件后值 - 衰减扣;
    const 新值夹 = 夹值(衰减扣 > 0 && 降后 < 衰减地板 ? Math.min(事件后值, 衰减地板) : 降后);
    补丁[立场值键] = 格式数值(新值夹);
    补丁[立场档键] = 起点值 !== null ? 落档(新值夹) : 推算档(新值夹, 旧档);
    if (本轮日期ts !== null && range.endTs !== null && (基准ts === null || 本轮日期ts >= 基准ts))
        补丁[立场基准日期键] = fmtStoryTime(range.endTs);
    if (本轮日期键 && (有事件 || 起点值 !== null || 本轮同场 || !String(卡?.[立场上次互动日期键] ?? '').trim()))
        补丁[立场上次互动日期键] = 本轮日期键;
    const 依据文本 = 最近事件依据 || (起点值 !== null ? 开局依据 : '');
    // ⚠ 零截断纪律：依据**原样落隐藏键**（面板 title 会整句显示，砍半句等于把"为什么"改掉）。
    if (依据文本) 补丁[立场依据键] = 依据文本;
    if (!有事件 && 起点值 === null && 旧值 === 衰减地板 && 新值夹 === 衰减地板 && 补丁[立场档键] === '路人' && String(卡?.['往事'] ?? '').trim() && !String(卡?.[立场待重判键] ?? '').trim() && !String(卡?.['休眠'] ?? '').trim())
        补丁[立场待重判键] = '是';
    return { 补丁, 清空 };
}

/** 注入文本：只给档名，超闲置起算天数时附带未来往天数 */
export function 渲染立场(卡: Record<string, any> | null | undefined, 剧情时间: string): string {
    const 档 = String(卡?.[立场档键] ?? '').trim();
    if (!档) return '';
    const 上次raw = String(卡?.[立场上次互动日期键] ?? '').trim();
    if (!上次raw) return 档;
    const 原上次序 = 日序自时间戳(parseStoryTime(上次raw));
    const 提及序 = 日序自时间戳(parseStoryTime(String(卡?.['最后提及日期'] ?? '').trim()));
    const 上次序 = 原上次序 !== null && 提及序 !== null ? Math.max(原上次序, 提及序) : 原上次序;
    const 本轮ts = 日序自时间戳(parseStoryTimeRange(String(剧情时间 ?? '').trim()).endTs);
    if (本轮ts === null || 上次序 === null) return 档;
    const 闲置天 = Math.round((本轮ts - 上次序) / 86400000);
    return 闲置天 > 立场衰减起算天数 ? `${档}（已 ${闲置天} 天没来往）` : 档;
}

/** 面板用：档名与注入侧同源，数值仅进 title；恋爱对象或无档时返回 null */
export function 渲染立场_面板(
    卡: Record<string, any> | null | undefined,
    剧情时间: string,
    是恋爱对象: boolean,
): { 文本: string; title: string } | null {
    if (是恋爱对象) return null;
    const 文本 = 渲染立场(卡, 剧情时间);
    if (!文本) return null;
    const 值 = String(卡?.[立场值键] ?? '').trim();
    const 依据 = String(卡?.[立场依据键] ?? '').trim();
    const 依据尾巴 = 依据 ? `；最近依据：${依据}` : '';
    return { 文本, title: (值 ? `对主角立场：${文本}（数值 ${值} / 100，机械量；档名才是可用的那个）` : `对主角立场：${文本}`) + 依据尾巴 };
}

export {
    立场档表, 立场档名们, 负端档名们, 初始立场值, 衰减地板, 立场分值表,
    立场涨事件类型, 立场落事件类型, 立场出口类型, 立场开局类型, 档中点,
    立场单轮上限, 立场每日上限, 立场衰减起算天数, 立场日降,
    立场值键, 立场档键, 立场基准日期键, 立场上次互动日期键, 立场日涨键, 立场待重判键, 立场依据键,
    取数值 as 立场取数值, 格式数值 as 立场格式数值, 落档 as 立场落档, 推算档 as 立场推算档,
    是负端档 as 立场是负端档, 取强度 as 立场取强度, 取方向 as 立场取方向,
    折算立场事件, 今日还能涨 as 立场今日还能涨,
};
