// 彼方 · 恋爱规则: 好感/情欲两轴 / 阶段滞回 / 名分 / 标签词表(纯函数, 不依赖酒馆平台)。
// 核心原则: AI 只报事实(恋爱事件: 轴/类型/强度/依据), 数值、阶段、地板、上限一律由代码产生。

import { 日期键自时间戳, 日序自时间戳, 日差序 } from './剧情日期';
import { fmtStoryTime, parseStoryTime, parseStoryTimeRange } from './剧情时间';
import { 写当日值, 读当日值 } from './日记录';
import { 是恋爱对象 } from './卡字段';

const 阶段滞回 = 2;
/** 好感阶段表(0–100): 第 6 档叫「倾心」(名分另用「恋人」) */
const 好感阶段表 = [
    { 名: '陌生', 下界: 0, 上界: 15 }, { 名: '认识', 下界: 16, 上界: 30 },
    { 名: '熟悉', 下界: 31, 上界: 50 }, { 名: '朋友', 下界: 51, 上界: 70 },
    { 名: '暧昧', 下界: 71, 上界: 85 }, { 名: '倾心', 下界: 86, 上界: 95 },
    { 名: '挚爱', 下界: 96, 上界: 100 },
];
/** 情欲阶段表(0–100) */
const 情欲阶段表 = [
    { 名: '无感', 下界: 0, 上界: 20 }, { 名: '有性趣', 下界: 21, 上界: 45 },
    { 名: '想要', 下界: 46, 上界: 75 }, { 名: '饥渴', 下界: 76, 上界: 100 },
];
/** 情感倾向 → (敏感度, 粘性): 敏感度乘事件涨落, 粘性只乘情欲回落 */
const 情感倾向表: Record<string, { 敏感度: number; 粘性: number }> = {
    内敛: { 敏感度: 0.7, 粘性: 0.9 }, 常规: { 敏感度: 1.0, 粘性: 1.0 },
    外放: { 敏感度: 1.4, 粘性: 1.0 }, 慢热: { 敏感度: 0.6, 粘性: 0.6 },
    病娇: { 敏感度: 1.6, 粘性: 0.2 },
};

const 去空白 = (v: unknown) => String(v ?? '').trim();
const 夹百 = (v: number) => Math.max(0, Math.min(100, v));
const 查自有 = <T>(表: Record<string, T>, 键: unknown): T | null => {
    const k = 去空白(键);
    return Object.hasOwn(表, k) ? 表[k] : null;
};

/** 按名取情感倾向系数(防原型链污染, 非法退回「常规」) */
function 取情感倾向(名: unknown): { 敏感度: number; 粘性: number } {
    return 查自有(情感倾向表, 名) ?? 情感倾向表.常规;
}
function 是合法情感倾向(名: unknown): boolean {
    return Object.hasOwn(情感倾向表, 去空白(名));
}
/** 强度 → 基础值(情欲涨方向; 好感涨落同乘敏感度) */
const 强度表: { 好感: Record<string, number>; 情欲: Record<string, number> } = {
    好感: { 微: 0.5, 小: 1.5, 中: 3, 大: 6 },
    情欲: { 微: 1, 小: 3, 中: 6, 大: 12 },
};
/** 情欲落事件表(基础值已带负号): 满足回落, 变化量 = 表值 × 粘性(**不乘敏感度**, 见 §3.3 v4) */
const 情欲落事件表: Record<string, Record<string, number>> = {
    性行为: { 微: -15, 小: -22, 中: -28, 大: -35 },
    自慰: { 微: -5, 小: -8, 中: -12, 大: -18 },
    冷静收场: { 微: -5, 小: -10, 中: -15, 大: -20 },
};
/** 好感事件的涨/落类型(方向由类型决定) */
const 好感涨事件类型 = ['陪伴同行', '交心', '礼物帮助', '肢体亲近', '共患难'];
const 好感落事件类型 = ['冷落爽约', '言语伤人', '失信欺骗', '越界'];
/** 情感倾向可被一次性转折改写的事件类型与强度 */
const 情感倾向可改事件 = ['越界', '失信欺骗'];
const 情感倾向可改强度 = '大';
const 情欲涨事件类型 = ['调情挑逗', '肢体亲密', '情欲未遂'];
const 事件类型别名表: Record<string, string> = { 独自解决: '自慰', 决裂: '分手' };
const 名分事件表: Record<string, string> = {
    确认关系: '恋人', 婚约: '订婚', 结婚: '夫妻', 无恋爱的性关系: '炮友', 分手: '无', 离婚: '无',
};
const 名分旧值归一表: Record<string, string> = {
    未婚妻: '订婚',
    未婚夫: '订婚',
};
const 好感阶段旧值归一表: Record<string, string> = {
    恋人: '倾心',
};
const 归一旧值 = (表: Record<string, string>, 值: unknown) => 查自有(表, 值) ?? 去空白(值);
function 归一旧名分(名分: unknown): string { return 归一旧值(名分旧值归一表, 名分); }
function 归一旧好感阶段(阶段: unknown): string { return 归一旧值(好感阶段旧值归一表, 阶段); }

const 名分词表 = ['无', '恋人', '订婚', '夫妻', '炮友'];
const 标签词表 = ['青梅竹马', '主仆', '单恋', '冷战', '心结', '猜忌', '占有欲', '依赖', '口是心非', '敌意', '恐惧', '厌恶'];
const 标签上限 = 5;
const 单轮上限 = { 好感: 8, 情欲: 20 };
const 好感每日上限 = 12;
const 长跨度关系校准阈值天 = 30;
const 好感日涨字段 = '好感日涨';
const 冷落起算天数 = 7;
const 冷落日降 = 0.5;
const 冷落最低档 = '朋友';
const 上次互动字段 = '上次互动日期';
const 时间回落速率 = 2;
const 情欲地板表: Record<string, number> = { 陌生: 0, 认识: 0, 熟悉: 10, 朋友: 15, 暧昧: 30, 倾心: 45, 挚爱: 60 };
const 开局好感值表: Record<string, number> = { 陌生: 0, 认识: 16, 熟悉: 31, 朋友: 51, 暧昧: 71, 倾心: 86, 挚爱: 96 };
const 开局情欲值表: Record<string, number> = { 无感: 0, 有性趣: 21, 想要: 46, 饥渴: 76 };

const 取数值 = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const 格式数值 = (value: number) => (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '');
const 舍入1位 = (value: number) => Math.round(value * 10) / 10;
const 舍入2位 = (value: number) => Math.round(value * 100) / 100;

function 落档阶段(表: { 名: string; 下界: number; 上界: number }[], 值: number): string {
    if (!Number.isFinite(值)) return 表[0].名;
    for (let i = 表.length - 1; i >= 0; i--) if (值 >= 表[i].下界) return 表[i].名;
    return 表[0].名;
}

/** 纯读今天还能涨多少点(与写入侧同口径取 range.endTs; 无法解析返回 null) */
function 今日还能涨(卡: Record<string, any> | null | undefined, 剧情时间: string): number | null {
    const 日期键 = 日期键自时间戳(parseStoryTimeRange(去空白(剧情时间)).endTs);
    if (!日期键) return null;
    const 已涨 = 读当日值(卡?.[好感日涨字段], 日期键);
    return 已涨 === null ? 好感每日上限 : Math.max(0, 好感每日上限 - 已涨);
}

/** 推算一条轴的阶段(±2 滞回, 可跳档; 非有限数保留旧阶段或落首档) */
function 推算阶段(轴: string, 值: number, 当前阶段?: string): string {
    const 表 = 轴 === '情欲' ? 情欲阶段表 : 好感阶段表;
    const 当前档 = 表.find(档 => 档.名 === (当前阶段 ?? '').trim());
    if (!Number.isFinite(值)) return 当前档?.名 ?? 表[0].名;
    const 数值 = 夹百(值);
    if (!当前档) return 落档阶段(表, 数值);
    if (数值 < 当前档.上界 + 阶段滞回 && 数值 > 当前档.下界 - 阶段滞回) return 当前档.名;
    return 落档阶段(表, 数值);
}

function 是合法别名(名: unknown): boolean {
    return Object.hasOwn(事件类型别名表, 去空白(名));
}
function 规范事件类型(类型: string): string {
    return 查自有(事件类型别名表, 类型) ?? 去空白(类型);
}
function 取强度(轴: string, 强度: unknown): number | null {
    return 查自有(轴 === '情欲' ? 强度表.情欲 : 强度表.好感, 强度);
}
function 取情欲落基础(类型: unknown, 强度: unknown): number | null {
    const 档 = 查自有(情欲落事件表, 类型);
    return 档 ? 查自有(档, 强度) : null;
}

const 恋爱轴 = ['好感', '情欲'] as const;
const 能改情感倾向的轴 = '好感' satisfies (typeof 恋爱轴)[number];
function 是合法轴(轴: unknown): boolean {
    return (恋爱轴 as readonly string[]).includes(去空白(轴));
}

/** 折算一条数值事件 → { 轴, 变化量 } | null (好感涨/落与情欲涨 × 敏感度; 情欲落 × 粘性) */
function 折算事件(事件: any, 情感倾向名: string): { 轴: string; 变化量: number } | null {
    const 轴 = 去空白(事件?.['轴']);
    const 类型 = 规范事件类型(String(事件?.['类型'] ?? ''));
    const 强度 = 去空白(事件?.['强度']);
    if (!是合法轴(轴)) return null;
    const 系数 = 取情感倾向(情感倾向名);
    if (轴 === '好感') {
        const 基础 = 取强度(轴, 强度);
        if (基础 === null) return null;
        if (好感涨事件类型.includes(类型)) return { 轴, 变化量: 舍入2位(基础 * 系数.敏感度) };
        if (好感落事件类型.includes(类型)) return { 轴, 变化量: 舍入2位(-基础 * 系数.敏感度) };
        return null;
    }
    const 落基础 = 取情欲落基础(类型, 强度);
    if (落基础 !== null) return { 轴, 变化量: 舍入2位(落基础 * 系数.粘性) };
    if (情欲涨事件类型.includes(类型)) {
        const 基础 = 取强度(轴, 强度);
        return 基础 === null ? null : { 轴, 变化量: 舍入2位(基础 * 系数.敏感度) };
    }
    return null;
}

/** 四道闸(轴=好感 / 类型∈可改事件 / 强度=大 / 值∈情感倾向表)提取情感倾向改写 */
function 提取情感倾向改写(事件: any): string | null {
    if (去空白(事件?.['轴']) !== 能改情感倾向的轴) return null;
    const 类型 = 规范事件类型(String(事件?.['类型'] ?? ''));
    if (!情感倾向可改事件.includes(类型) || 去空白(事件?.['强度']) !== 情感倾向可改强度) return null;
    const 新倾向 = 去空白(事件?.['值']);
    return 新倾向 && 是合法情感倾向(新倾向) ? 新倾向 : null;
}

function 应用名分事件(卡: any, 事件: any): string {
    return 查自有(名分事件表, 规范事件类型(String(事件?.['类型'] ?? ''))) ?? 去空白(卡?.['名分']);
}
function 校验标签(原始: string): string {
    const 词 = String(原始 ?? '').split(/[,，、;；]/).map(s => s.trim()).filter(s => s && 标签词表.includes(s));
    return [...new Set(词)].slice(0, 标签上限).join(',');
}

type 开局结果 = { 好感值?: number; 情欲值?: number; 名分?: string; 依据: string; 是校准?: boolean };
function 解析开局或校准(事件列表: any[], 匹配轴们: readonly string[]): 开局结果 | null {
    const 元素 = (事件列表 ?? []).find(e => 匹配轴们.includes(去空白(e?.['轴'])));
    const 依据 = 去空白(元素?.['依据']);
    if (!元素 || !依据) return null;
    const 好感值 = 查自有(开局好感值表, 元素?.['好感']) ?? undefined;
    const 情欲值 = 查自有(开局情欲值表, 元素?.['情欲']) ?? undefined;
    const 名分原始 = 归一旧名分(元素?.['名分']);
    const 名分 = 名分词表.includes(名分原始) ? 名分原始 : undefined;
    if (好感值 === undefined && 情欲值 === undefined && 名分 === undefined) return null;
    return { 好感值, 情欲值, 名分, 依据, 是校准: 去空白(元素?.['轴']) === '校准' };
}

type 轴桶 = { 涨: number; 落: number; 有事件: boolean; 有坏事件: boolean; 类型: string[] };
const 造轴桶 = (): 轴桶 => ({ 涨: 0, 落: 0, 有事件: false, 有坏事件: false, 类型: [] });

/** 恋爱回合结算(纯函数): 分桶折算 → 夹涨桶 → 日上限/冷落/时间回落 → 地板截断 → 重算阶段 → 写入近期关键事件 */
function 应用恋爱回合(卡: Record<string, any>, 事件列表: any, storyTimeText: string, npc名 = '', 本轮同场 = false): Record<string, any> {
    const 补丁: Record<string, any> = {};
    const 倾向名 = 是合法情感倾向(卡?.['情感倾向']) ? 去空白(卡['情感倾向']) : '常规';
    if (!去空白(卡?.['情感倾向'])) 补丁['情感倾向'] = '常规';
    const 名分未落 = !去空白(卡?.['名分']);
    const 事件数组 = Array.isArray(事件列表) ? 事件列表 : [];
    const range = parseStoryTimeRange(storyTimeText);
    const 本轮日期ts = 日序自时间戳(range.endTs);
    const 基准raw = 本轮日期ts !== null ? (去空白(卡?.['恋爱基准日期']) || 去空白(卡?.['最后剧情时刻'])) : '';
    const 基准ts = 基准raw ? 日序自时间戳(parseStoryTime(基准raw)) : null;
    const 跨天数 = (本轮日期ts !== null && 基准ts !== null) ? Math.max(0, Math.round((本轮日期ts - 基准ts) / 86400000)) : 0;
    const 允许长跨校准 = 跨天数 >= 长跨度关系校准阈值天;

    const 未开局 = 去空白(卡?.['恋爱开局']) !== '是';
    const 开局 = 未开局 ? 解析开局或校准(事件数组, ['开局', '校准']) : null;
    const 长跨校准 = !未开局 && 允许长跨校准 ? 解析开局或校准(事件数组, ['校准', '开局']) : null;
    if (!未开局 && !允许长跨校准 && 事件数组.some(e => 去空白(e?.['轴']) === '校准')) {
        console.warn(`[彼方] ${npc名} 本轮跨度不足 ${长跨度关系校准阈值天} 天（${跨天数} 天），忽略恋爱「校准」事件`);
    }

    const 解轴初值 = (轴: '好感' | '情欲', 字段: string, 开局值?: number, 校准值?: number) => {
        const 缺省 = 去空白(卡?.[字段]) === '';
        const 卡值 = 取数值(卡?.[字段]);
        if (开局值 !== undefined) {
            const 抬 = 缺省 || 卡值 < 开局值;
            return { 缺省, 抬, 校: false, 旧值: 抬 ? 开局值 : 卡值 };
        }
        if (校准值 !== undefined) {
            const 表 = 轴 === '情欲' ? 情欲阶段表 : 好感阶段表;
            const 需改 = 缺省 || 落档阶段(表, 卡值) !== 落档阶段(表, 校准值);
            return { 缺省, 抬: false, 校: 需改, 旧值: 需改 ? 校准值 : 卡值 };
        }
        return { 缺省, 抬: false, 校: false, 旧值: 卡值 };
    };
    const 好感初 = 解轴初值('好感', '好感值', 开局?.好感值, 长跨校准?.好感值);
    const 情欲初 = 解轴初值('情欲', '情欲值', 开局?.情欲值, 长跨校准?.情欲值);
    const 开局定名分 = 开局?.名分 !== undefined && (名分未落 || 去空白(卡['名分']) === '无');
    const 校准定名分 = 长跨校准?.名分 !== undefined && 长跨校准.名分 !== 归一旧名分(卡?.['名分']);
    let 名分 = 开局定名分 ? 开局!.名分! : 校准定名分 ? 长跨校准!.名分! : 名分未落 ? '无' : 归一旧名分(卡['名分']);

    const 开局生效行: string[] = [];
    if (开局) {
        补丁['恋爱开局'] = '是';
        if (好感初.抬) 开局生效行.push(`好感开局 ${格式数值(开局.好感值!)}(${开局.依据})`);
        if (情欲初.抬) 开局生效行.push(`情欲开局 ${格式数值(开局.情欲值!)}(${开局.依据})`);
        if (开局定名分) 开局生效行.push(`名分开局 ${开局.名分}(${开局.依据})`);
    }
    if (长跨校准) {
        if (好感初.校) 开局生效行.push(`好感校准 ${格式数值(长跨校准.好感值!)}(${长跨校准.依据})`);
        if (情欲初.校) 开局生效行.push(`情欲校准 ${格式数值(长跨校准.情欲值!)}(${长跨校准.依据})`);
        if (校准定名分) 开局生效行.push(`名分校准 ${长跨校准.名分}(${长跨校准.依据})`);
    }

    const 桶: Record<'好感' | '情欲', 轴桶> = { 好感: 造轴桶(), 情欲: 造轴桶() };
    let 名分变化: { 名分: string; 类型: string; 依据: string } | null = null;
    let 倾向改写: { 倾向: string; 类型: string; 依据: string } | null = null;
    let 坏事件计数 = 0;
    const 坏事件描述: string[] = [];

    for (const 事件 of 事件数组) {
        if (!事件 || typeof 事件 !== 'object' || Array.isArray(事件)) continue;
        const 轴 = 去空白(事件['轴']);
        if (轴 === '开局' || 轴 === '校准') continue;
        const 依据 = 去空白(事件['依据']);
        const 规范类 = 规范事件类型(String(事件['类型'] ?? ''));
        if (轴 === '名分') {
            const 新名分 = 应用名分事件({ 名分 }, 事件);
            if (新名分 && 新名分 !== 名分) {
                if (!依据) {
                    console.warn(`[彼方] 恋爱名分事件缺「依据」, 已拒绝该事件(名分不变): ${规范类}`);
                    continue;
                }
                名分 = 新名分;
                名分变化 = { 名分: 新名分, 类型: 规范类, 依据 };
            }
            continue;
        }
        // 情感倾向改写：不影响本轮折算，以第一条**有依据的**为准（缺依据 warn 且不占位）。
        const 新倾向 = 提取情感倾向改写(事件);
        if (新倾向 && !倾向改写) {
            if (!依据) console.warn(`[彼方] 情感倾向改写缺「依据」, 已拒绝: ${规范类}`);
            else if (新倾向 !== 倾向名) 倾向改写 = { 倾向: 新倾向, 类型: 规范类, 依据 };
        }
        const 折算 = 折算事件(事件, 倾向名);
        if (!折算) continue;
        const 目标 = 桶[折算.轴 as '好感' | '情欲'];
        if (!Number.isFinite(折算.变化量)) {
            坏事件计数++;
            if (目标) 目标.有坏事件 = true;
            if (坏事件描述.length < 3) 坏事件描述.push(`${轴}·${规范类}·${去空白(事件['强度'])}`);
            continue;
        }
        if (!依据) console.warn(`[彼方] 恋爱数值事件缺「依据」(仍按事件折算): ${轴}·${规范类}`);
        if (目标) {
            目标.有事件 = true;
            if (折算.变化量 > 0) 目标.涨 += 折算.变化量;
            else 目标.落 += 折算.变化量;
            if (!目标.类型.includes(规范类)) 目标.类型.push(规范类);
        }
    }
    if (坏事件计数 > 0) {
        const 还有 = 坏事件计数 > 坏事件描述.length ? `（另有 ${坏事件计数 - 坏事件描述.length} 条）` : '';
        console.warn(`[彼方] ${npc名} 本轮 ${坏事件计数} 条恋爱事件的数值算不出可信结果，已整条丢弃（不写好感/情欲的值与阶段）：${坏事件描述.join(' / ')}${还有}`);
    }

    for (const 轴 of 恋爱轴) if (桶[轴].涨 > 0) 桶[轴].涨 = Math.min(桶[轴].涨, 单轮上限[轴]);

    const 有互动 = 桶.好感.有事件 || 桶.情欲.有事件 || 名分变化 !== null || 倾向改写 !== null || 开局 !== null || 长跨校准 !== null || 本轮同场;

    // 好感每日上限（bifang-批3-注释与日涨归属 / 日涨归属日）：跨午夜按**结束日**归属
    // （好感事件没有时间戳；日涨偏严、冷落起算偏松，不许"顺手改成开始日"）。
    const 本轮日期键 = 日期键自时间戳(range.endTs);
    if (本轮日期键) {
        const 当日已涨 = 读当日值(卡?.[好感日涨字段], 本轮日期键) ?? 0;
        if (桶.好感.涨 > 0) {
            桶.好感.涨 = Math.max(0, Math.min(桶.好感.涨, 好感每日上限 - 当日已涨));
            补丁[好感日涨字段] = 写当日值(本轮日期键, 格式数值(当日已涨 + 桶.好感.涨));
        }
        if (有互动 || !去空白(卡?.[上次互动字段])) 补丁[上次互动字段] = 本轮日期键;
    }

    // 情欲落桶拆成两份: 事件回落不受地板限制, 时间回落被地板截断
    let 情欲时间回落 = 0;
    let 冷落降 = 0;
    if (本轮日期ts !== null && 基准ts !== null && !有互动) {
        const 上次raw = 去空白(卡?.[上次互动字段]);
        const 上次ts = 上次raw ? parseStoryTime(上次raw) : null;
        if (上次ts !== null) {
            const 本轮闲置 = Math.max(0, (日差序(本轮日期ts, 日序自时间戳(上次ts)) ?? 0) - 冷落起算天数);
            const 上轮闲置 = Math.max(0, (日差序(基准ts, 日序自时间戳(上次ts)) ?? 0) - 冷落起算天数);
            冷落降 = Math.max(0, 本轮闲置 - 上轮闲置) * 冷落日降;
        }
    }
    const 本轮重定情欲基准 = 情欲初.抬 || 情欲初.校;
    if (本轮日期ts !== null && 基准ts !== null && range.endTs !== null) {
        if (!本轮重定情欲基准) {
            const 跨天数 = Math.max(0, Math.round((本轮日期ts - 基准ts) / 86400000));
            const 回落 = 跨天数 * 时间回落速率 * 取情感倾向(倾向名).粘性;
            if (回落 !== 0) {
                情欲时间回落 = 回落;
                const 成因 = `时间回落${跨天数}天`;
                if (!桶.情欲.类型.includes(成因)) 桶.情欲.类型.push(成因);
            }
        }
        if (本轮日期ts >= 基准ts) 补丁['恋爱基准日期'] = fmtStoryTime(range.endTs);
    }
    else if (本轮日期ts !== null && 基准ts === null && range.endTs !== null) {
        补丁['恋爱基准日期'] = fmtStoryTime(range.endTs);
    }

    const 旧好感阶段 = 去空白(卡?.['好感阶段']);
    const 事件后好感 = 夹百(夹百(好感初.旧值 + 桶.好感.涨) + 桶.好感.落);
    const 冷落下限 = 好感阶段表.find(档 => 档.名 === 冷落最低档)?.下界 ?? 0;
    const 降后 = 事件后好感 - 冷落降;
    const 新好感 = 冷落降 > 0 && 降后 < 冷落下限 ? Math.min(事件后好感, 冷落下限) : 降后;
    if (新好感 < 事件后好感 && !桶.好感.类型.includes('久未相见')) 桶.好感.类型.push('久未相见');
    const 新好感阶段 = (好感初.抬 || 好感初.校) ? 落档阶段(好感阶段表, 舍入1位(新好感)) : 推算阶段('好感', 舍入1位(新好感), 旧好感阶段 || undefined);

    const 事件后情欲 = Math.max(0, 夹百(情欲初.旧值 + 桶.情欲.涨) + 桶.情欲.落);
    const 地板 = 情欲地板表[新好感阶段] ?? 0;
    const 实际时间回落 = Math.min(情欲时间回落, Math.max(0, 事件后情欲 - 地板));
    const 新情欲 = 夹百(事件后情欲 - 实际时间回落);
    const 新情欲阶段 = (情欲初.抬 || 情欲初.校) ? 落档阶段(情欲阶段表, 舍入1位(新情欲)) : 推算阶段('情欲', 舍入1位(新情欲), 去空白(卡?.['情欲阶段']) || undefined);

    const 落轴 = (轴: '好感' | '情欲', 缺省: boolean, 设定值: number | undefined, 新值: number, 新阶段: string) => {
        const 有值 = 去空白(卡?.[`${轴}值`]) !== '' || (缺省 && 设定值 !== undefined) || 桶[轴].有事件;
        if (有值 && !(桶[轴].有坏事件 && !桶[轴].有事件)) {
            补丁[`${轴}值`] = 格式数值(新值);
            补丁[`${轴}阶段`] = 新阶段;
        }
    };
    落轴('好感', 好感初.缺省, 开局?.好感值 ?? 长跨校准?.好感值, 新好感, 新好感阶段);
    落轴('情欲', 情欲初.缺省, 开局?.情欲值 ?? 长跨校准?.情欲值, 新情欲, 新情欲阶段);
    if (名分变化 !== null || 开局?.名分 !== undefined || 校准定名分) 补丁['名分'] = 名分;
    if (倾向改写) 补丁['情感倾向'] = 倾向改写.倾向;

    const 动向: string[] = [...开局生效行];
    const 记轴动向 = (轴: '好感' | '情欲', 新值: number, 旧值: number) => {
        const 净 = 舍入1位(新值) - 舍入1位(旧值);
        const 阶段变 = 补丁[`${轴}阶段`] !== undefined && 补丁[`${轴}阶段`] !== 去空白(卡?.[`${轴}阶段`]);
        if (净 !== 0 && 桶[轴].类型.length > 0 && (阶段变 || Math.abs(净) >= 15))
            动向.push(`${轴}${净 > 0 ? '+' : '−'}${格式数值(Math.abs(净))}(${桶[轴].类型.join('·')})`);
    };
    记轴动向('好感', 新好感, 好感初.旧值);
    记轴动向('情欲', 新情欲, 情欲初.旧值);
    if (名分变化) 动向.push(`名分→${名分变化.名分}(${名分变化.依据})`);
    if (倾向改写) 动向.push(`情感倾向→${倾向改写.倾向}(${倾向改写.依据})`);
    if (动向.length > 0) {
        let 行 = 动向.join(' / ');
        if (本轮日期ts !== null) {
            const d = new Date(本轮日期ts);
            const pad = (n: number) => String(n).padStart(2, '0');
            行 += ` · ${String(d.getUTCFullYear()).padStart(4, '0')}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
        }
        补丁['近期关键事件'] = 行;
    }
    return 补丁;
}

const 历史恋爱字段 = ['好感值', '情欲值', '好感阶段', '情欲阶段', '名分', '恋爱标签', '恋爱态度'] as const;
export function 有恋爱历史(卡: Record<string, any> | null | undefined): boolean {
    return 历史恋爱字段.some(键 => String(卡?.[键] ?? '').trim() !== '');
}
export type 标记决策 =
    | { 动作: '取消'; 补丁: Record<string, string> }
    | { 动作: '直接恢复'; 补丁: Record<string, string> }
    | { 动作: '弹窗问起点' };
export function 决定标记动作(卡: Record<string, any> | null | undefined): 标记决策 {
    if (是恋爱对象(卡)) return { 动作: '取消', 补丁: { 恋爱对象: '' } };
    if (有恋爱历史(卡)) return { 动作: '直接恢复', 补丁: { 恋爱对象: '是' } };
    return { 动作: '弹窗问起点' };
}
export interface 开局草稿 { 方式: 'AI' | '手动'; 好感: string; 情欲: string; 名分: string; 倾向: string; }
export function 默认开局草稿(): 开局草稿 {
    return { 方式: 'AI', 好感: '陌生', 情欲: '无感', 名分: '无', 倾向: '' };
}
export interface 开局决策结果 { 补丁: Record<string, string>; 文案: string; }
export function 开局补丁(草稿: 开局草稿): 开局决策结果 {
    const 补丁: Record<string, string> = { 恋爱对象: '是' };
    if (草稿.倾向) 补丁['情感倾向'] = 草稿.倾向;
    if (草稿.方式 === '手动') {
        const 好感 = 开局好感值表[草稿.好感] ?? 0;
        const 情欲 = 开局情欲值表[草稿.情欲] ?? 0;
        Object.assign(补丁, {
            好感值: String(好感), 好感阶段: 推算阶段('好感', 好感),
            情欲值: String(情欲), 情欲阶段: 推算阶段('情欲', 情欲),
            名分: 草稿.名分, 恋爱开局: '是',
        });
    }
    const 文案 = 草稿.方式 === '手动'
        ? `已把 {名字} 标记为恋爱对象, 起点: ${草稿.好感} / ${草稿.名分}`
        : `已把 {名字} 标记为恋爱对象, 下一轮更新由 AI 判断关系起点`;
    return { 补丁, 文案 };
}

export {
    历史恋爱字段, 阶段滞回, 好感阶段表, 情欲阶段表, 情感倾向表, 取情感倾向, 是合法情感倾向,
    恋爱轴, 能改情感倾向的轴, 是合法轴, 取强度, 取情欲落基础, 是合法别名,
    情感倾向可改事件, 情感倾向可改强度, 强度表, 情欲落事件表,
    好感涨事件类型, 好感落事件类型, 情欲涨事件类型, 事件类型别名表,
    名分事件表, 名分词表, 归一旧名分, 归一旧好感阶段, 标签词表, 标签上限,
    单轮上限, 好感每日上限, 好感日涨字段, 今日还能涨, 长跨度关系校准阈值天,
    冷落起算天数, 冷落最低档, 冷落日降, 上次互动字段, 时间回落速率,
    情欲地板表, 开局好感值表, 开局情欲值表, 推算阶段, 折算事件, 应用名分事件, 校验标签, 应用恋爱回合,
};
