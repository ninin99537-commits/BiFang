// 彼方 · 近期轨迹：从最近楼层快照 diff 出 NPC 状态变化方向（纯函数，不碰宿主）。
import { CARD_FIELDS, 改名字段, 不进轨迹的键 } from './卡字段';
import { 迁移旧字段名 } from './卡合并';

export interface 轨迹快照 {
    楼层: number;
    NPC: Record<string, Record<string, any>>;
}

export interface 轨迹结果 {
    文本: string;
    用了快照数: number;
    跳过不连续: number;
    截掉清空层前: number;
    跳过形状不一致: number;
    写出条数: number;
    省略人数?: number;
}

const K层上限 = 6;
const NPC上限 = 6;
const 每NPC字段上限 = 3;
const 文本上限 = 1200;
const 运行时键 = new Set(不进轨迹的键());
const 优先序 = ['当前在做', '位置', '伤势/体力', '衣物/随身物', '当前状态'];

const 可比字段值 = (v: unknown): string | null => (typeof v === 'string' ? v.trim() : null);
const 规范值 = (v: string): string => v.replace(/\s+/g, ' ').trim();

function 公共前缀(值们: string[]): string {
    if (值们.length === 0)
        return '';
    let p = 值们[0];
    for (let k = 1; k < 值们.length && p.length > 0; k++) {
        const v = 值们[k];
        const n = Math.min(p.length, v.length);
        let i = 0;
        while (i < n && p[i] === v[i])
            i++;
        p = p.slice(0, i);
    }
    return p;
}

function 渲染序列(序列: string[]): string {
    const 压缩 = 序列.length > 4;
    const 真值 = 压缩 ? [序列[0], 序列[序列.length - 1]] : [...序列];
    const 连起来 = (段: string[]) => (压缩 ? `${段[0]}→…→${段[段.length - 1]}` : 段.join('→'));
    const 前 = 公共前缀(真值);
    const 段们 = 真值.map(v => v.slice(前.length));
    if (前.length < 10 || 段们.some(s => s.length === 0))
        return 连起来(真值);
    const 前短 = 前.length > 12 ? `…${前.slice(-12)}` : 前;
    return `（${前短}）${连起来(段们)}`;
}

export function 迁移快照NPC(NPC: Record<string, Record<string, any>> | undefined): Record<string, Record<string, any>> {
    const 结果: Record<string, Record<string, any>> = {};
    for (const [名, 卡] of Object.entries(NPC ?? {}))
        结果[名] = (迁移旧字段名(卡) ?? 卡) as Record<string, any>;
    return 结果;
}

export function 生成近期轨迹(快照们: 轨迹快照[], 清空层 = 0, 仅含名单?: ReadonlySet<string>): 轨迹结果 {
    const 空结果: 轨迹结果 = { 文本: '', 用了快照数: 0, 跳过不连续: 0, 截掉清空层前: 0, 跳过形状不一致: 0, 写出条数: 0 };
    const 输入 = Array.isArray(快照们) ? 快照们 : [];
    const 有效 = 输入.filter(s => s && typeof s.楼层 === 'number' && s.楼层 > 清空层);
    const 截掉清空层前 = 输入.length - 有效.length;
    if (有效.length < 2)
        return { ...空结果, 截掉清空层前 };

    const 用 = [...有效].sort((a, b) => a.楼层 - b.楼层).slice(-K层上限);
    const 变化表 = new Map<string, Map<string, string[]>>();
    let 跳过形状不一致 = 0;
    let 跳过不连续 = 0;
    const 迁过的 = 用.map(s => ({ 楼层: s.楼层, NPC: 迁移快照NPC(s.NPC) }));

    for (let i = 1; i < 迁过的.length; i++) {
        const 前 = 迁过的[i - 1];
        const 后 = 迁过的[i];
        if (后.楼层 <= 前.楼层) {
            跳过不连续++;
            continue;
        }
        for (const 名 of Object.keys(后.NPC)) {
            if (仅含名单 && !仅含名单.has(名))
                continue;
            const 前卡 = 前.NPC[名];
            const 后卡 = 后.NPC[名];
            if (!前卡 || !后卡)
                continue;
            for (const 字段 of CARD_FIELDS) {
                if (运行时键.has(字段))
                    continue;
                const 前值 = 可比字段值(前卡[字段]);
                const 后值 = 可比字段值(后卡[字段]);
                if (前值 === null || 后值 === null) {
                    if (前卡[字段] !== undefined && 后卡[字段] !== undefined)
                        跳过形状不一致++;
                    continue;
                }
                if (前值 === 后值)
                    continue;
                let 该人 = 变化表.get(名);
                if (!该人)
                    变化表.set(名, 该人 = new Map());
                let 序列 = 该人.get(字段);
                if (!序列)
                    该人.set(字段, 序列 = [规范值(前值)]);
                const 本条 = 规范值(后值);
                if (序列[序列.length - 1] !== 本条)
                    序列.push(本条);
            }
        }
    }

    if (变化表.size === 0)
        return { ...空结果, 用了快照数: 用.length, 跳过不连续, 截掉清空层前, 跳过形状不一致 };

    const 排序后 = [...变化表.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, NPC上限);
    const 组装行 = (每人字段数: number) => {
        const 行们: string[] = [];
        const 行条数: number[] = [];
        for (const [名, 字段们] of 排序后) {
            const 选中: string[] = [];
            for (const f of [...优先序, ...CARD_FIELDS]) {
                if (选中.length >= 每人字段数)
                    break;
                if (字段们.has(f) && !选中.includes(f))
                    选中.push(f);
            }
            if (选中.length === 0)
                continue;
            选中.sort((a, b) => CARD_FIELDS.indexOf(a) - CARD_FIELDS.indexOf(b));
            行们.push(`${名}：${选中.map(f => `${f} ${渲染序列(字段们.get(f)!)}`).join('；')}`);
            行条数.push(选中.length);
        }
        return { 行们, 行条数 };
    };

    const 头 = `近期轨迹（最近 ${用.length} 层的变化方向）:`;
    let 行们: string[] = [];
    let 行条数: number[] = [];
    let 文本 = '';
    let 写出条数 = 0;
    let 省略人数 = 0;
    for (const 每人字段数 of [每NPC字段上限, 2, 1]) {
        const 组装 = 组装行(每人字段数);
        if (组装.行们.length === 0)
            break;
        行们 = 组装.行们;
        行条数 = 组装.行条数;
        文本 = [头, ...行们].join('\n');
        写出条数 = 行条数.reduce((a, b) => a + b, 0);
        if (文本.length <= 文本上限 || 每人字段数 === 1)
            break;
    }

    if (行们.length === 0)
        return { ...空结果, 用了快照数: 用.length, 跳过不连续, 截掉清空层前, 跳过形状不一致 };

    if (文本.length > 文本上限) {
        const 总数 = 行们.length;
        const 后缀 = (n: number) => `（另有 ${n} 人轨迹略）`;
        let 保留 = 总数;
        while (保留 > 1 && [头, ...行们.slice(0, 保留), 后缀(总数 - 保留)].join('\n').length > 文本上限)
            保留--;
        省略人数 = 总数 - 保留;
        行们 = 行们.slice(0, 保留);
        写出条数 = 行条数.slice(0, 保留).reduce((a, b) => a + b, 0);
        文本 = [头, ...行们, 后缀(省略人数)].join('\n');
    }

    return { 文本, 用了快照数: 用.length, 跳过不连续, 截掉清空层前, 跳过形状不一致, 写出条数, 省略人数 };
}

export const 轨迹上限 = { K层: K层上限, NPC: NPC上限, 每NPC字段: 每NPC字段上限, 字符: 文本上限 };
export { 改名字段 };
