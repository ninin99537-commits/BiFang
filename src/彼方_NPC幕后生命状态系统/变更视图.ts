// 彼方 · 变更视图（纯函数）：本轮 Diff 摘要 / 人物时间轴 / 此刻切片 / 主动交汇动态
import type { 彼方数据 } from './快照';
import { 主动交汇键, 交汇追踪键, 读取交汇追踪, 是休眠, 是已故, 是恋爱对象, type 交汇追踪阶段 } from './卡字段';
import { 拆列表条目 } from './卡合并';
import { 台账字段, 读取台账, 承诺紧迫度 } from './事务台账';
import { 立场档键 } from './立场规则';
import { 位置简写表 } from './位置简写';

export interface 变更字段项 {
    字段: string;
    旧值: string;
    新值: string;
    隐私: boolean;
}

export interface 变更人物摘要 {
    名: string;
    新增: boolean;
    变更项: 变更字段项[];
    可撤销: boolean;
}

export interface 本轮变更摘要结果 {
    人物: 变更人物摘要[];
    防全知备注: string[];
}

export interface 人物时间轴项 {
    id: string;
    时间: string;
    楼层?: number;
    来源: '快照' | '事件' | '往事';
    标签: string;
    内容: string;
}

export interface 此刻切片人物 {
    名: string;
    当前在做: string;
    当前状态: string;
    接下来想做: string;
    本轮有变化: boolean;
    主动交汇?: string;
    立场或好感?: string;
}

export interface 此刻切片分组 {
    地点: string;
    人物: 此刻切片人物[];
    有变化: boolean;
}

export interface 主动交汇动态项 {
    名: string;
    理由: string;
    紧迫: boolean;
    隐秘?: boolean;
    来源?: '交汇' | '约定';
    阶段?: 交汇追踪阶段;
    未回应轮次?: number;
}

const 对比字段表 = [
    '位置', '当前在做', '当前状态', '接下来想做', '心事', '当前目标',
    '知情', '人际关系', '衣物/随身物', '伤势/体力',
    '近期关键事件', '未完成事项', '对主角立场', '好感阶段', '情欲阶段',
    '名分', '休眠', '已故', '暗线账本', '异常痕迹', '资源/筹码',
] as const;

const 隐私字段集 = new Set<string>(['暗线账本', '知情']);
const 防改写字段集 = new Set<string>(['当前在做', '当前状态', '接下来想做', '当前目标']);

const 洗白文本 = (v: unknown): string =>
    String(v ?? '').trim().replace(/[\s，,。.、；;：:！!？?（）()「」『』“”"''—\-·]+/g, '');

/** 仅忽略空白与标点差异的精确比较（不做词袋模糊合并，绝不误吞反义/关键微改） */
export function 是实质文本变化(旧值: unknown, 新值: unknown): boolean {
    return 洗白文本(旧值) !== 洗白文本(新值);
}

function 孕期已确认(卡: Record<string, any> | null | undefined): boolean {
    const 知晓 = String(卡?.['怀孕知晓'] ?? '').trim();
    return 知晓 === '确认' || 知晓 === '已确认';
}

function 含孕期状态(卡: Record<string, any> | null | undefined): boolean {
    if (!卡) return false;
    return String(卡['生理周期'] ?? '').includes('孕期');
}

function 台账指纹(raw: unknown): string {
    return 读取台账(raw)
        .map(t => `${t.编号}|${t.状态}|${t.内容}|${t.结果 ?? ''}`)
        .join('\n');
}

function 台账简述(raw: unknown, 变动提示 = false): string {
    const 条目 = 读取台账(raw);
    if (条目.length === 0) return '';
    const 进行中 = 条目.filter(t => t.状态 === '进行中').length;
    return 变动提示
        ? `进行中 ${进行中} 条 / 新增或状态变动`
        : `进行中 ${进行中} 条（共 ${条目.length} 条）`;
}

function 读对比字段文本(卡: Record<string, any> | null | undefined, 字段: string): string {
    if (!卡 || typeof 卡 !== 'object') return '';
    if (字段 === '对主角立场') return String(卡[立场档键] ?? '').trim();
    if (字段 === '休眠') return 是休眠(卡) ? (String(卡['休眠'] ?? '').trim() === '自动' ? '自动休眠' : '休眠中') : '';
    if (字段 === '已故') return 是已故(卡) ? '已故' : '';
    if (字段 === '未完成事项') return 台账简述(卡[台账字段], false);
    return String(卡[字段] ?? '').trim();
}

function 判字段隐私(字段: string, 新卡: Record<string, any>): boolean {
    if (隐私字段集.has(字段)) return true;
    if (字段 === '生理周期' && 含孕期状态(新卡) && !孕期已确认(新卡)) return true;
    return false;
}

export function 提取防全知备注(备注们?: readonly string[] | null): string[] {
    if (!Array.isArray(备注们)) return [];
    return 备注们
        .map(line => String(line ?? '').trim())
        .filter(line => line.includes('[防全知质检]'));
}

export function 计算本轮变更摘要(
    data: 彼方数据 | null | undefined,
    prevSnapshotNpcMap: Record<string, Record<string, any>> | null | undefined,
    备注们?: readonly string[] | null,
): 本轮变更摘要结果 {
    const 防全知备注 = 提取防全知备注(备注们);
    const 当前NPC = data?.NPC ?? {};
    const 人物: 变更人物摘要[] = [];

    if (!prevSnapshotNpcMap || typeof prevSnapshotNpcMap !== 'object')
        return { 人物: [], 防全知备注 };

    for (const [名, 新卡] of Object.entries(当前NPC)) {
        if (!新卡 || typeof 新卡 !== 'object') continue;
        const 旧卡 = prevSnapshotNpcMap[名];
        if (!旧卡 || typeof 旧卡 !== 'object') {
            const 变更项: 变更字段项[] = [];
            for (const 字段 of 对比字段表) {
                const 新值 = 读对比字段文本(新卡, 字段);
                if (!新值) continue;
                变更项.push({ 字段, 旧值: '', 新值, 隐私: 判字段隐私(字段, 新卡) });
            }
            人物.push({ 名, 新增: true, 变更项, 可撤销: true });
            continue;
        }

        const 变更项: 变更字段项[] = [];
        for (const 字段 of 对比字段表) {
            if (字段 === '未完成事项') {
                if (台账指纹(旧卡[台账字段]) !== 台账指纹(新卡[台账字段])) {
                    变更项.push({
                        字段,
                        旧值: 台账简述(旧卡[台账字段], false) || '无',
                        新值: 台账简述(新卡[台账字段], true) || '已清空',
                        隐私: false,
                    });
                }
                continue;
            }
            if (字段 === '近期关键事件') {
                const 旧条 = 拆列表条目(旧卡['近期关键事件']);
                const 新条 = 拆列表条目(新卡['近期关键事件']);
                if (旧条.join('；') !== 新条.join('；')) {
                    const 新增条 = 新条.filter(t => !旧条.includes(t));
                    变更项.push({
                        字段,
                        旧值: 旧条.length > 0 ? `原 ${旧条.length} 条` : '无',
                        新值: 新增条.length > 0 ? `+ ${新增条.join('；')}` : (新条.join('；') || '已清空'),
                        隐私: false,
                    });
                }
                continue;
            }
            const 旧值 = 读对比字段文本(旧卡, 字段);
            const 新值 = 读对比字段文本(新卡, 字段);
            const 有变 = 防改写字段集.has(字段) ? 是实质文本变化(旧值, 新值) : 旧值 !== 新值;
            if (有变) {
                变更项.push({
                    字段,
                    旧值: 旧值 || '（空）',
                    新值: 新值 || '（空）',
                    隐私: 判字段隐私(字段, 新卡),
                });
            }
        }

        // 未确认孕期变动（生理周期）作为隐私项记录
        const 旧孕 = 含孕期状态(旧卡);
        const 新孕 = 含孕期状态(新卡);
        if (旧孕 !== 新孕 && 新孕) {
            变更项.push({
                字段: '生理周期',
                旧值: String(旧卡['生理周期'] ?? '').trim() || '（空）',
                新值: String(新卡['生理周期'] ?? '').trim() || '孕期',
                隐私: !孕期已确认(新卡),
            });
        }

        if (变更项.length > 0) {
            人物.push({ 名, 新增: false, 变更项, 可撤销: true });
        }
    }

    return { 人物, 防全知备注 };
}

function 拆日期事件(原文: string): { 日期: string; 正文: string } {
    const m = String(原文 ?? '').match(/^\s*(\d{3,6}-\d{2}-\d{2})\s+(.*)$/);
    return m ? { 日期: m[1], 正文: m[2].trim() } : { 日期: '', 正文: String(原文 ?? '').trim() };
}

function 拆往事条目(原文: string): { 对象: string; 日期: string; 正文: string } {
    const m = String(原文 ?? '').match(/^\s*([^：:]+?)\s*[：:]\s*(.*)$/);
    const 对象 = m ? m[1].trim() : '往事';
    const 描述 = m ? m[2].trim() : String(原文 ?? '').trim();
    const 事 = 拆日期事件(描述);
    return { 对象, 日期: 事.日期, 正文: 事.正文 };
}

export function 构建人物时间轴(
    npcName: string,
    currentData: 彼方数据 | null | undefined,
    snapshots: ReadonlyArray<{ 楼层: number; NPC: Record<string, Record<string, any>> }> = [],
): 人物时间轴项[] {
    const 名 = String(npcName ?? '').trim();
    if (!名) return [];

    const 排序快照 = [...snapshots].sort((a, b) => a.楼层 - b.楼层);
    const 快照节点: 人物时间轴项[] = [];
    let 上一卡: Record<string, any> | null = null;

    for (const snap of 排序快照) {
        const 卡 = snap?.NPC?.[名];
        if (!卡 || typeof 卡 !== 'object') continue;
        const 位置 = String(卡['位置'] ?? '').trim();
        const 在做 = String(卡['当前在做'] ?? '').trim();
        const 立场 = String(卡[立场档键] ?? '').trim();
        const 好感 = String(卡['好感阶段'] ?? '').trim();
        const 名分 = String(卡['名分'] ?? '').trim();

        if (!上一卡) {
            const 摘要段 = [
                位置 && `位于 ${位置}`,
                在做 && `在做：${在做}`,
                名分 && `名分：${名分}`,
                好感 && `好感：${好感}`,
                !好感 && 立场 && `立场：${立场}`,
            ].filter(Boolean);
            if (摘要段.length > 0) {
                快照节点.push({
                    id: `snap-${snap.楼层}`,
                    时间: `#${snap.楼层} 楼`,
                    楼层: snap.楼层,
                    来源: '快照',
                    标签: '初现',
                    内容: 摘要段.join(' · '),
                });
            }
            上一卡 = 卡;
            continue;
        }

        const 变动: string[] = [];
        let 有关系变化 = false;
        const 旧位置 = String(上一卡['位置'] ?? '').trim();
        const 旧在做 = String(上一卡['当前在做'] ?? '').trim();
        const 旧立场 = String(上一卡[立场档键] ?? '').trim();
        const 旧好感 = String(上一卡['好感阶段'] ?? '').trim();
        const 旧名分 = String(上一卡['名分'] ?? '').trim();

        if (位置 && 位置 !== 旧位置) 变动.push(`位置 → ${位置}`);
        if (在做 && 在做 !== 旧在做) 变动.push(`在做：${在做}`);
        if (立场 !== 旧立场 && 立场) { 变动.push(`立场 ${旧立场 || '无'} → ${立场}`); 有关系变化 = true; }
        if (好感 !== 旧好感 && 好感) { 变动.push(`好感 ${旧好感 || '无'} → ${好感}`); 有关系变化 = true; }
        if (名分 !== 旧名分 && 名分) { 变动.push(`名分 ${旧名分 || '未定'} → ${名分}`); 有关系变化 = true; }

        if (变动.length > 0) {
            快照节点.push({
                id: `snap-${snap.楼层}`,
                时间: `#${snap.楼层} 楼`,
                楼层: snap.楼层,
                来源: '快照',
                标签: 有关系变化 ? '关系迁移' : '状态迁移',
                内容: 变动.join(' · '),
            });
        }
        上一卡 = 卡;
    }

    const 卡 = currentData?.NPC?.[名];
    const 事件节点: 人物时间轴项[] = 拆列表条目(卡?.['近期关键事件'])
        .map((原文, idx) => {
            const { 日期, 正文 } = 拆日期事件(原文);
            return {
                id: `event-${idx}`,
                时间: 日期 || '近期',
                来源: '事件' as const,
                标签: '近期事件',
                内容: 正文,
            };
        })
        .filter(item => item.内容)
        .reverse();

    const 往事节点: 人物时间轴项[] = 拆列表条目(卡?.['往事'])
        .map((原文, idx) => {
            const { 对象, 日期, 正文 } = 拆往事条目(原文);
            return {
                id: `past-${idx}`,
                时间: 日期 || '往事',
                来源: '往事' as const,
                标签: 对象 || '往事',
                内容: 正文,
            };
        })
        .filter(item => item.内容);

    const 合并 = [...快照节点.reverse(), ...事件节点, ...往事节点];
    const 已见 = new Set<string>();
    return 合并.filter(item => {
        const key = `${item.来源}:${item.内容}`;
        if (已见.has(key)) return false;
        已见.add(key);
        return true;
    });
}

export function 提取主动交汇动态(data: 彼方数据 | null | undefined): 主动交汇动态项[] {
    const 结果: 主动交汇动态项[] = [];
    const 剧情时间 = String(data?.剧情时间 ?? '').trim();

    for (const [名, 卡] of Object.entries(data?.NPC ?? {})) {
        if (!卡 || typeof 卡 !== 'object' || 是休眠(卡) || 是已故(卡)) continue;
        const 交汇 = String(卡[主动交汇键] ?? '').trim();
        const 追踪 = 读取交汇追踪(卡[交汇追踪键]);
        if (交汇) {
            结果.push({
                名,
                理由: 交汇,
                紧迫: true,
                来源: '交汇',
                ...(追踪 ? { 阶段: 追踪.阶段, 未回应轮次: 追踪.未回应轮次 } : {}),
            });
        } else if (追踪 && 追踪.阶段 !== '已放弃') {
            结果.push({
                名,
                理由: 追踪.内容,
                紧迫: true,
                来源: '交汇',
                阶段: 追踪.阶段,
                未回应轮次: 追踪.未回应轮次,
            });
        }
        for (const 事务 of 读取台账(卡[台账字段])) {
            if (事务.状态 !== '进行中') continue;
            const 度 = 承诺紧迫度(事务, 剧情时间);
            if (度.剩余天数 === null || 度.剩余天数 < -1 || 度.剩余天数 > 1) continue;
            const 前缀 = 度.剩余天数 < 0
                ? `约定已过 ${-度.剩余天数} 天`
                : 度.剩余天数 === 0
                    ? '今日约定'
                    : '明日约定';
            结果.push({
                名,
                理由: `${前缀}：${事务.内容}`,
                紧迫: 度.剩余天数 <= 0,
                来源: '约定',
            });
        }
    }

    结果.sort((a, b) => Number(b.紧迫) - Number(a.紧迫));
    return 结果;
}

export function 构建此刻切片(
    data: 彼方数据 | null | undefined,
    主动交汇名单?: Record<string, string> | ReadonlyArray<{ 名: string; 理由: string }> | null,
    本轮变化名集?: ReadonlySet<string>,
): 此刻切片分组[] {
    const 活跃条目 = Object.entries(data?.NPC ?? {}).filter(
        ([, 卡]) => !!卡 && typeof 卡 === 'object' && !是休眠(卡) && !是已故(卡),
    );
    if (活跃条目.length === 0) return [];

    const 交汇映射 = new Map<string, string>();
    if (Array.isArray(主动交汇名单)) {
        for (const item of 主动交汇名单) {
            if (item?.名 && item?.理由 && !交汇映射.has(item.名)) 交汇映射.set(item.名, item.理由);
        }
    } else if (主动交汇名单 && typeof 主动交汇名单 === 'object') {
        for (const [名, 理由] of Object.entries(主动交汇名单)) {
            if (理由) 交汇映射.set(名, String(理由));
        }
    } else {
        for (const item of 提取主动交汇动态(data)) {
            if (!交汇映射.has(item.名)) 交汇映射.set(item.名, item.理由);
        }
    }

    const 简写 = 位置简写表(Object.fromEntries(活跃条目.map(([名, 卡]) => [名, 卡?.['位置']])));
    const 全局最后更新 = Number(data?.统计?.最后更新 ?? 0);
    const 分组映射 = new Map<string, 此刻切片人物[]>();

    for (const [名, 卡] of 活跃条目) {
        const 简地 = String(简写[名] ?? 卡['位置'] ?? '').trim();
        const 首段 = 简地 ? 简地.split(/[·\-—/]/)[0].replace(/\s*[（(][^）)]*[）)]\s*$/g, '').trim() : '';
        const 地点 = 首段 || '未知位置';
        const 本轮有变化 = 本轮变化名集 !== undefined
            ? 本轮变化名集.has(名)
            : (全局最后更新 > 0 && Number(卡['最后更新'] ?? 0) === 全局最后更新);
        const 主动交汇 = 交汇映射.get(名) || String(卡[主动交汇键] ?? '').trim() || undefined;
        const 立场或好感 = 是恋爱对象(卡)
            ? (String(卡['好感阶段'] ?? '').trim() || String(卡['名分'] ?? '').trim() || '恋爱对象')
            : (String(卡[立场档键] ?? '').trim() || undefined);

        const 人物: 此刻切片人物 = {
            名,
            当前在做: String(卡['当前在做'] ?? '').trim(),
            当前状态: String(卡['当前状态'] ?? '').trim(),
            接下来想做: String(卡['接下来想做'] ?? '').trim(),
            本轮有变化,
            ...(主动交汇 ? { 主动交汇 } : {}),
            ...(立场或好感 ? { 立场或好感 } : {}),
        };
        const 列表 = 分组映射.get(地点) ?? [];
        列表.push(人物);
        分组映射.set(地点, 列表);
    }

    const 分组们: 此刻切片分组[] = [];
    for (const [地点, 人物] of 分组映射.entries()) {
        人物.sort((a, b) => {
            const 权a = (a.主动交汇 ? 2 : 0) + (a.本轮有变化 ? 1 : 0);
            const 权b = (b.主动交汇 ? 2 : 0) + (b.本轮有变化 ? 1 : 0);
            return 权b - 权a;
        });
        const 有变化 = 人物.some(p => p.本轮有变化 || !!p.主动交汇);
        分组们.push({ 地点, 人物, 有变化 });
    }

    分组们.sort((a, b) => {
        const 交a = a.人物.some(p => !!p.主动交汇) ? 1 : 0;
        const 交b = b.人物.some(p => !!p.主动交汇) ? 1 : 0;
        if (交a !== 交b) return 交b - 交a;
        if (a.有变化 !== b.有变化) return Number(b.有变化) - Number(a.有变化);
        if (a.人物.length !== b.人物.length) return b.人物.length - a.人物.length;
        return a.地点.localeCompare(b.地点, 'zh-CN');
    });

    return 分组们;
}
