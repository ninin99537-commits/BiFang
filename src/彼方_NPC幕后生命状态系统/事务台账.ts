// 彼方 · 事务台账：只增不改的未完成事项账本（内容/依据/对方写下即冻结，后续仅可改状态与结果）。
import { 区间末, 日序, 读日期文本 } from './剧情日期';
import { 公历比农历, 剥离农历片段, 写农历日期, 农历日差, 农历转公历, 读农历日期, 读农历日期文本 } from './农历日期';

export type 事务状态 = '进行中' | '已完成' | '已作废';
export type 完成方式 = '正文' | '幕后';
export const 台账字段 = '未完成事项';
export type 幕后事务 = {
    编号: string;
    时间: string;
    内容: string;
    状态: 事务状态;
    结果?: string;
    完成方式?: 完成方式;
    依据?: string;
    对方?: string;
};
export type 台账诊断 = { 重复丢弃: number; 重复命中终态: number; 复活拦截: string[]; 相对锚: string[] };
export const 新建台账诊断 = (): 台账诊断 => ({ 重复丢弃: 0, 重复命中终态: 0, 复活拦截: [], 相对锚: [] });

export const 台账状态表: 事务状态[] = ['进行中', '已完成', '已作废'];
export const 台账上限 = 8;
export const 老化天数 = 7;
const 已办摘要条数 = 3;
const 编号正则 = /^T(\d+)$/;
const 简写公历正则 = /(?<!\d)(?:(1[0-2]|0?[1-9])\s*月\s*(3[01]|[12]\d|0?[1-9])\s*日|(1[0-2]|0?[1-9])\s*[-/.]\s*(3[01]|[12]\d|0?[1-9])(?!\s*(?:\d|公斤|千克|毫升|厘米|毫米|公里|小时|分钟|时辰|个月|天后|天内|周后|周内|年后|年内|斤|两|克|吨|升|尺|寸|丈|亩|%|％|倍|成|折|瓶|杯|碗|袋|箱|盒|件(?!事)|个(?!人))))(?!\d)/g;
const 绝对日期正则 = /\d{1,4}\s*[-/.年月]\s*\d{1,2}(\s*[-/.月]\s*\d{1,2}\s*日?)?/;
const 相对时间词表 = ['明天', '今晚', '明早', '后天', '改天', '过几天', '周末', '下周', '下次'];
const 近似阈值 = 0.6;
const 事实提醒 = '正文收束时必须照此兑现；其中的具体物品、人名、地点不得替换或泛化。';
const 已办事实提醒 = '以上已办事实中的具体物品、人名、地点不得替换或泛化。';
const 空意思表 = new Set(['无', '暂无', '没有', '空', '-', '—', 'none', 'n/a', '无未完成事项', '暂无未完成事项']);

/**
 * 依据归一：只压空白，**不按字符数砍**。
 *
 * ⚠ 零截断纪律（2026-12-16）：原来这里超 80 字就砍并补省略号 —— 「依据」是"正文原话一句话"，
 * 砍成半句等于把"为什么"改掉，面板与模型读到的不是同一句话。
 * 长度是提示词里的**写作目标**，不是代码硬上限。
 */
function 规范依据(值: unknown): string {
    return String(值 ?? '').replace(/\s+/g, ' ').trim();
}
export function 合法状态(value: unknown): 事务状态 | '' {
    const 文本 = String(value ?? '').trim();
    return 台账状态表.includes(文本 as 事务状态) ? 文本 as 事务状态 : '';
}
const 编号数字 = (编号: unknown): number | null => {
    const match = String(编号 ?? '').trim().match(编号正则);
    return match ? Number(match[1]) : null;
};
const 归一编号 = (value: unknown): string =>
    typeof value === 'number' && Number.isFinite(value) ? `T${value}` : String(value ?? '').trim().replace(/^t(?=\d)/i, 'T');
const 内容指纹 = (内容: unknown): string => String(内容 ?? '').replace(/[^\p{L}\p{N}]/gu, '');
const 提取绝对日期键 = (文本: unknown): string =>
    读农历日期文本(文本) || String(文本 ?? '').match(绝对日期正则)?.[0]?.replace(/\s/g, '') || '';
const 天差 = (目标序: number | null, 基准序: number | null): number | null =>
    目标序 !== null && 基准序 !== null ? Math.round((目标序 - 基准序) / 86400000) : null;
const 农历基准公历 = (农历: ReturnType<typeof 读农历日期>): string | null =>
    农历?.纪年类型 === '公历年' && 农历.年 !== undefined ? 农历转公历(农历.年, 农历.月, 农历.日, 农历.闰) : null;
const 是空意思 = (内容: unknown): boolean => {
    const 文本 = String(内容 ?? '').trim().replace(/[。、]+$/u, '').trim();
    return !文本 || 空意思表.has(文本.toLowerCase());
};

function 二字组(文本: string): Set<string> {
    const 集 = new Set<string>();
    const 字 = [...文本];
    for (let i = 0; i < 字.length - 1; i++) 集.add(字[i] + 字[i + 1]);
    return 集;
}

export function 近似重复(甲: unknown, 乙: unknown): boolean {
    const a = 内容指纹(甲);
    const b = 内容指纹(乙);
    if (!a || !b) return false;
    if (a === b) return true;
    const 日甲 = 提取绝对日期键(甲);
    const 日乙 = 提取绝对日期键(乙);
    if (日甲 && 日乙 && 日甲 !== 日乙) return false;
    const [短, 长] = a.length <= b.length ? [a, b] : [b, a];
    if ([...短].length >= 6 && 长.includes(短)) return true;
    const 集a = 二字组(a);
    const 集b = 二字组(b);
    if (集a.size === 0 || 集b.size === 0) return false;
    let 交 = 0;
    for (const x of 集a) if (集b.has(x)) 交++;
    return 交 / (集a.size + 集b.size - 交) >= 近似阈值;
}

export function 变动标记(种类: unknown): string {
    const 值 = String(种类 ?? '').trim();
    return !值 ? '' : (值 === '新增' ? '本轮新增' : `本轮${值}`);
}

function 简写公历日期(月: string, 日: string, 今天公历: string, 今公历序: number | null): string {
    const 年文 = String(今天公历 ?? '').split('-')[0];
    if (!年文) return '';
    const 组装 = (年: string) => `${年}-${月.padStart(2, '0')}-${日.padStart(2, '0')}`;
    const 今年份 = 组装(年文);
    const 今年序 = 日序(今年份);
    const 基准序 = 今公历序 ?? 日序(今天公历);
    if (基准序 !== null && 今年序 !== null && 今年序 < 基准序) {
        const 下年 = String(Number(年文) + 1).padStart(年文.length, '0');
        const 下年份 = 组装(下年);
        const 下年序 = 日序(下年份);
        // 取离今天更近的一次：10-19 在 10-22 应仍算 3 天前过期；
        // 12 月写的「1 月 5 日」则离下一年更近，推为下一年。
        if (下年序 !== null && 下年序 - 基准序 < 基准序 - 今年序) return 下年份;
    }
    return 今年份;
}

function 内容公历日期(内容: string, 今天公历: string, 今公历序: number | null): string {
    const 去农历 = 剥离农历片段(内容);
    const 全 = 读日期文本(去农历);
    if (全) return 全;
    for (const m of 去农历.matchAll(简写公历正则)) {
        const 月 = m[1] ?? m[3], 日 = m[2] ?? m[4];
        const 候选 = 简写公历日期(月, 日, 今天公历, 今公历序);
        if (候选 && 日序(候选) !== null) return 候选;
    }
    return '';
}

function 算约定与剩余(内容文本: string, 今天公历: string, 今公历序: number | null, 今天农历: ReturnType<typeof 读农历日期>): { 约定: string; 剩余天数: number | null } {
    const 内容农历 = 读农历日期(内容文本);
    if (内容农历) {
        if (今天农历) return { 约定: 写农历日期(内容农历), 剩余天数: 农历日差(内容农历, 今天农历) };
        if (今公历序 !== null) {
            const 换算 = 公历比农历(内容农历, 今天公历);
            return 换算 ? { 约定: 换算.约定公历, 剩余天数: 换算.剩余天数 } : { 约定: 写农历日期(内容农历), 剩余天数: null };
        }
        return { 约定: '', 剩余天数: null };
    }
    if (今公历序 !== null) {
        const 约定 = 内容公历日期(内容文本, 今天公历, 今公历序);
        return { 约定, 剩余天数: 天差(日序(约定), 今公历序) };
    }
    if (今天农历) {
        const 基准公历 = 农历基准公历(今天农历);
        if (基准公历) {
            const 基准序 = 日序(基准公历);
            const 约定 = 内容公历日期(内容文本, 基准公历, 基准序);
            return { 约定, 剩余天数: 天差(日序(约定), 基准序) };
        }
        const 简写 = 内容文本.match(简写公历正则);
        return { 约定: 读日期文本(内容文本) || (简写 ? 简写[0].trim() : ''), 剩余天数: null };
    }
    return { 约定: '', 剩余天数: null };
}

function 算已挂天数(时间文本: string, 今公历序: number | null, 今天农历: ReturnType<typeof 读农历日期>): number | null {
    const 写公历序 = 日序(读日期文本(剥离农历片段(时间文本)));
    if (今公历序 !== null && 写公历序 !== null) return 天差(今公历序, 写公历序);
    if (!今天农历) return null;
    const 写农历 = 读农历日期(时间文本);
    if (写农历) return 农历日差(今天农历, 写农历);
    const 基准公历 = 写公历序 !== null ? 农历基准公历(今天农历) : null;
    return 基准公历 ? 天差(日序(基准公历), 写公历序) : null;
}

export function 承诺紧迫度(事务: { 内容?: unknown; 时间?: unknown }, 剧情时间: string): { 约定: string; 剩余天数: number | null; 已挂天数: number | null } {
    const 末段 = 区间末(剧情时间);
    if (!末段) return { 约定: '', 剩余天数: null, 已挂天数: null };
    const 今天公历 = 读日期文本(剥离农历片段(末段));
    const 今公历序 = 日序(今天公历);
    const 今天农历 = 读农历日期(末段);
    if (今公历序 === null && !今天农历) return { 约定: '', 剩余天数: null, 已挂天数: null };
    return {
        ...算约定与剩余(String(事务?.内容 ?? ''), 今天公历, 今公历序, 今天农历),
        已挂天数: 算已挂天数(String(事务?.时间 ?? ''), 今公历序, 今天农历),
    };
}

export function 待核对事务(记录: unknown, 剧情时间: string): { 编号: string; 原因: string }[] {
    const 末段 = 区间末(剧情时间);
    if (!末段 || (日序(读日期文本(剥离农历片段(末段))) === null && 读农历日期(末段) === null)) return [];
    const 结果: { 编号: string; 原因: string }[] = [];
    for (const 事务 of 读取台账(记录)) {
        if (事务.状态 !== '进行中') continue;
        const 度 = 承诺紧迫度(事务, 剧情时间);
        if (度.剩余天数 !== null && 度.剩余天数 < 0)
            结果.push({ 编号: 事务.编号, 原因: `约定日期已过 ${-度.剩余天数} 天` });
    }
    return 结果;
}

export function 缺绝对锚(内容: unknown): boolean {
    const 文本 = String(内容 ?? '');
    return 相对时间词表.some(词 => 文本.includes(词)) && !绝对日期正则.test(文本) && !读农历日期(文本);
}

function 解析条目(raw: unknown): { 事务: 幕后事务; 显式状态: 事务状态 | '' } | null {
    if (typeof raw === 'string') {
        const 内容 = raw.trim();
        return !内容 || 是空意思(内容)
            ? null
            : { 事务: { 编号: '', 时间: 读日期文本(剥离农历片段(raw)), 内容, 状态: '进行中' }, 显式状态: '' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const 源 = raw as Record<string, unknown>;
    const 内容 = String(源['内容'] ?? '').trim();
    const 编号 = 归一编号(源['编号']);
    if (!内容 && !编号) return null;
    const 显式状态 = 合法状态(源['状态']);
    const 时间原文 = String(源['时间'] ?? '').trim();
    const 事务: 幕后事务 = {
        编号,
        时间: 时间原文 ? (读日期文本(剥离农历片段(时间原文)) || 时间原文) : '',
        内容,
        状态: 显式状态 || '进行中',
    };
    const 结果 = String(源['结果'] ?? '').trim();
    if (结果) 事务.结果 = 结果;
    const 方式 = String(源['完成方式'] ?? '').trim();
    if (方式 === '正文' || 方式 === '幕后') 事务.完成方式 = 方式;
    const 依据 = 规范依据(源['依据']);
    if (依据) 事务.依据 = 依据;
    const 对方 = String(源['对方'] ?? '').replace(/\s+/g, ' ').trim();
    if (对方) 事务.对方 = 对方;
    return { 事务, 显式状态 };
}

function 归一一条(raw: unknown): 幕后事务 | null {
    return 解析条目(raw)?.事务 ?? null;
}

function 下一个编号数(台账: 幕后事务[]): number {
    let 最大 = 0;
    for (const 事务 of 台账) 最大 = Math.max(最大, 编号数字(事务.编号) ?? 0);
    return 最大 + 1;
}

function 封顶(台账: 幕后事务[]): 幕后事务[] {
    if (台账.length <= 台账上限) return 台账;
    const 保留 = [...台账];
    for (let i = 0; i < 保留.length && 保留.length > 台账上限;) {
        if (保留[i].状态 === '进行中') i++;
        else 保留.splice(i, 1);
    }
    return 保留;
}

export function 读取台账(value: unknown): 幕后事务[] {
    const 台账: 幕后事务[] = [];
    const 已用编号 = new Set<number>();
    for (const 条目 of Array.isArray(value) ? value : [value]) {
        const 事务 = 归一一条(条目);
        if (!事务 || !事务.内容) continue;
        const 数字 = 编号数字(事务.编号);
        if (数字 !== null && !已用编号.has(数字)) {
            已用编号.add(数字);
            事务.编号 = `T${数字}`;
        } else {
            事务.编号 = '';
        }
        台账.push(事务);
    }
    for (const 事务 of 台账) if (!事务.编号) 事务.编号 = `T${下一个编号数(台账)}`;
    return 台账;
}

/** 规则 2/3 共用：仅收状态、结果与完成方式，冻结内容/时间/依据/对方 */
function 应用状态更新(目标: 幕后事务, 候选: 幕后事务, 显式状态: 事务状态 | '' = 合法状态(候选.状态)): boolean {
    const 新状态 = 合法状态(显式状态);
    const 有效结果状态 = 新状态 || 目标.状态;
    const 新结果 = 有效结果状态 !== '进行中' ? 候选.结果 : '';
    let 改了 = false;
    if (新状态 && 新状态 !== 目标.状态) {
        目标.状态 = 新状态;
        改了 = true;
        if (新状态 === '进行中' && 目标.结果 !== undefined) delete 目标.结果;
    }
    if (新结果 && 新结果 !== 目标.结果) {
        目标.结果 = 新结果;
        改了 = true;
    }
    if (新状态 === '已完成') {
        if (候选.完成方式 === '幕后' && 目标.完成方式 !== '幕后') { 目标.完成方式 = '幕后'; 改了 = true; }
        else if (候选.完成方式 === '正文' && 目标.完成方式 !== undefined) { delete 目标.完成方式; 改了 = true; }
    } else if (新状态 && 目标.完成方式 !== undefined) {
        delete 目标.完成方式;
        改了 = true;
    }
    return 改了;
}

function 构造新事务(结果: 幕后事务[], 候选: 幕后事务, 剧情时间: string): 幕后事务 {
    const 新事务: 幕后事务 = {
        编号: `T${下一个编号数(结果)}`,
        时间: 读日期文本(剥离农历片段(剧情时间)) || 读农历日期文本(剧情时间) || 候选.时间,
        内容: 候选.内容,
        状态: 候选.状态,
    };
    if (候选.状态 !== '进行中' && 候选.结果) 新事务.结果 = 候选.结果;
    if (候选.状态 === '已完成' && 候选.完成方式 === '幕后') 新事务.完成方式 = '幕后';
    if (候选.依据) 新事务.依据 = 候选.依据;
    if (候选.对方) 新事务.对方 = 候选.对方;
    return 新事务;
}

/** 合并本轮返回事务（纯函数）：规则 1 新增 / 2 编号命中 / 3 内容重复(仅收束方向) / 4 封顶 / 5-8 迁移与空值守卫 */
export function 合并台账(旧台账: 幕后事务[], 本轮: unknown, 剧情时间: string, 诊断?: 台账诊断, 休眠 = false): 幕后事务[] {
    const 库 = 读取台账(旧台账);
    const 结果 = [...库];
    let 收到记录 = false;
    for (const 条目 of Array.isArray(本轮) ? 本轮 : [本轮]) {
        const 解析 = 解析条目(条目);
        if (!解析) continue;
        const { 事务: 候选, 显式状态 } = 解析;
        const 命中 = 编号数字(候选.编号) === null ? undefined : 结果.find(事务 => 事务.编号 === 候选.编号);
        if (命中) {
            收到记录 = 应用状态更新(命中, 候选, 显式状态) || 收到记录;
            continue;
        }
        if (!候选.内容 || 是空意思(候选.内容)) continue;
        const 指纹 = 内容指纹(候选.内容);
        const 同内容 = 指纹
            ? (结果.find(事务 => 内容指纹(事务.内容) === 指纹)
                ?? 结果.find(事务 => 事务.状态 === '进行中' && 近似重复(事务.内容, 候选.内容)))
            : undefined;
        if (同内容) {
            if (诊断) {
                诊断.重复丢弃++;
                if (同内容.状态 !== '进行中') 诊断.重复命中终态++;
            }
            const 新状态 = 合法状态(候选.状态);
            if (!新状态 || 新状态 === '进行中' || 新状态 === 同内容.状态) {
                if (新状态 === '进行中' && 同内容.状态 !== '进行中' && 诊断) 诊断.复活拦截.push(同内容.编号);
                continue;
            }
            收到记录 = 应用状态更新(同内容, 候选) || 收到记录;
            continue;
        }
        收到记录 = true;
        if (诊断 && 缺绝对锚(候选.内容)) 诊断.相对锚.push(候选.内容);
        结果.push(构造新事务(结果, 候选, 剧情时间));
    }
    const 出 = 收到记录 ? 封顶(结果) : 库;
    return 休眠 ? 出.filter(t => t.状态 === '进行中') : 出;
}

export function 未回票编号(旧台账: 幕后事务[], 本轮: unknown): string[] {
    const 库 = 读取台账(旧台账);
    const 库编号 = new Set(库.map(事务 => 事务.编号));
    const 已表态 = new Set<string>();
    for (const 条目 of Array.isArray(本轮) ? 本轮 : [本轮]) {
        const 候选 = 归一一条(条目);
        if (候选 && 库编号.has(候选.编号)) 已表态.add(候选.编号);
    }
    return 库.filter(事务 => 事务.状态 === '进行中' && !已表态.has(事务.编号)).map(事务 => 事务.编号);
}

function 按时间倒序(a: 幕后事务, b: 幕后事务): number {
    const 甲 = 读日期文本(剥离农历片段(a.时间)) || a.时间;
    const 乙 = 读日期文本(剥离农历片段(b.时间)) || b.时间;
    if (甲 !== 乙) return !甲 ? 1 : !乙 ? -1 : (甲 < 乙 ? 1 : -1);
    return (编号数字(b.编号) ?? 0) - (编号数字(a.编号) ?? 0);
}

export function 渲染台账(记录: 幕后事务[], 未回票: readonly string[] = []): string {
    const 台账 = 读取台账(记录);
    const 未回票集 = new Set(未回票);
    const 进行中 = 台账.filter(事务 => 事务.状态 === '进行中').sort((a, b) => (编号数字(a.编号) ?? 0) - (编号数字(b.编号) ?? 0));
    const 取终态 = (条件: (事务: 幕后事务) => boolean) => 台账.filter(条件).sort(按时间倒序).slice(0, 已办摘要条数);
    const 正文已办 = 取终态(事务 => 事务.状态 === '已完成' && 事务.完成方式 !== '幕后');
    const 幕后已办 = 取终态(事务 => 事务.状态 === '已完成' && 事务.完成方式 === '幕后');
    const 行: string[] = 进行中.map(事务 => {
        const 括注 = [事务.时间 ? `${事务.时间} 起` : '', 未回票集.has(事务.编号) ? '近况待确认' : ''].filter(Boolean).join('；');
        return `${事务.编号} ${事务.状态}${括注 ? `（${括注}）` : ''}：${事务.内容}`;
    });
    const 摘要 = (列表: 幕后事务[], 缺省: string) =>
        列表.map(事务 => `${事务.编号} ${事务.结果 || `${缺省}：${事务.内容}`}${事务.时间 ? `（${事务.时间}）` : ''}`).join('；');
    if (正文已办.length > 0) 行.push(`已办：${摘要(正文已办, '已完成（未记结果）')}`);
    if (幕后已办.length > 0) 行.push(`场外已办（主角未目睹）：${摘要(幕后已办, '已完成（未记结果）')}`);
    if (行.length === 0) return '';
    行.push(进行中.length > 0 ? 事实提醒 : 已办事实提醒);
    return 行.join('\n');
}

export function 显示台账(value: unknown): 幕后事务[] {
    const 台账 = 读取台账(value);
    const 进行中 = 台账.filter(事务 => 事务.状态 === '进行中').sort((甲, 乙) => (编号数字(甲.编号) ?? 0) - (编号数字(乙.编号) ?? 0));
    const 已办 = 台账.filter(事务 => 事务.状态 !== '进行中').sort((甲, 乙) => (编号数字(乙.编号) ?? 0) - (编号数字(甲.编号) ?? 0));
    return [...进行中, ...已办];
}

export function 改一条事务(记录: unknown, 编号: string, 新状态: unknown, 结果: string): 幕后事务[] | null {
    const 状态 = 合法状态(新状态);
    if (!状态) return null;
    const 台账 = 读取台账(记录);
    const 目标 = String(编号 ?? '').trim();
    if (!目标 || !台账.some(事务 => 事务.编号 === 目标)) return null;
    return 台账.map(事务 => {
        if (事务.编号 !== 目标) return 事务;
        const 新事务: 幕后事务 = { 编号: 事务.编号, 时间: 事务.时间, 内容: 事务.内容, 状态 };
        if (事务.依据) 新事务.依据 = 事务.依据;
        if (事务.对方) 新事务.对方 = 事务.对方;
        if (状态 === '已完成' && 事务.完成方式) 新事务.完成方式 = 事务.完成方式;
        const 结果文本 = String(结果 ?? '').trim();
        if (状态 !== '进行中' && 结果文本) 新事务.结果 = 结果文本;
        return 新事务;
    });
}

export function 清理休眠台账(卡: Record<string, any>): void {
    if (卡[台账字段] === undefined) return;
    const 留 = 读取台账(卡[台账字段]).filter(t => t.状态 === '进行中');
    if (留.length > 0) 卡[台账字段] = 留; else delete 卡[台账字段];
}

export function 状态类(状态: unknown): 'ongoing' | 'done' | 'void' {
    const 合法 = 合法状态(状态);
    return 合法 === '进行中' ? 'ongoing' : 合法 === '已作废' ? 'void' : 'done';
}
