// 彼方 · 地点层级解析、同地幕后分组与 NPC 间幕后横向互动落盘。
import { 休眠键, 是休眠, 是自动休眠, 是已故 } from './卡字段';
import { 回写人际近况, 拆关系条目 } from './卡合并';
import { 区间末, 读日期文本 } from './剧情日期';
import type { 彼方数据 } from './快照';

const 拆别名 = (raw: unknown): string[] =>
    String(raw ?? '')
        .split(/[、,，；;/|]/)
        .map(s => s.trim())
        .filter(Boolean);

/** 解析「场所 · 细处」地点层级；空串返回双空。 */
export function 解析地点层级(位置: unknown): { 场所: string; 细处: string } {
    const 原文 = String(位置 ?? '').trim();
    if (!原文) return { 场所: '', 细处: '' };

    // 不切分字母/数字内部的连字符（如 B-106 教室门牌），仅切分显式层级分隔符或非编号连字符
    const 主分隔段 = 原文.split(/(?:\s*[·・/—－｜|]\s*|\s+-\s+|(?<![A-Za-z0-9])-(?![A-Za-z0-9]))/).map(s => s.trim()).filter(Boolean);
    if (主分隔段.length >= 2) {
        return {
            场所: 主分隔段.slice(0, -1).join('·'),
            细处: 主分隔段[主分隔段.length - 1],
        };
    }

    const 括号匹配 = 原文.match(/^(.+?)\s*[（(]([^）)]+)[）)]$/);
    if (括号匹配) {
        const 场所 = 括号匹配[1].trim();
        const 细处 = 括号匹配[2].trim();
        if (场所 && 细处) return { 场所, 细处 };
    }

    const 空格段 = 原文.split(/\s+/).map(s => s.trim()).filter(Boolean);
    if (空格段.length >= 2) {
        return {
            场所: 空格段.slice(0, -1).join('·'),
            细处: 空格段[空格段.length - 1],
        };
    }

    return { 场所: 原文, 细处: '' };
}

function 是在场角色(名: string, 卡: Record<string, any> | null | undefined, 在场集: Set<string>): boolean {
    if (在场集.has(名)) return true;
    return 拆别名(卡?.['曾用名']).some(别名 => 在场集.has(别名));
}

/** 提取全部非休眠、非已故 NPC 的规范「场所」（过滤空值与长度 < 2，按出现顺序去重）。 */
export function 提取已知场所表(npcMap: Record<string, any> | null | undefined): string[] {
    if (!npcMap || typeof npcMap !== 'object') return [];
    const 见过 = new Set<string>();
    const 结果: string[] = [];
    for (const 卡 of Object.values(npcMap)) {
        if (!卡 || typeof 卡 !== 'object' || 是休眠(卡) || 是已故(卡)) continue;
        const { 场所 } = 解析地点层级(卡['位置']);
        if (!场所 || [...场所].length < 2 || 见过.has(场所)) continue;
        见过.add(场所);
        结果.push(场所);
    }
    return 结果;
}

/** 轻度场所归一：若单段场所名是某完整场所按「·」切分的末尾段（>=2字）且在当前涉及的完整场所中无多义冲突，则归入完整场所名。 */
export function 构造场所归一映射(场所列表: readonly string[]): Map<string, string> {
    const 映射 = new Map<string, string>();
    const 末尾归属 = new Map<string, Set<string>>();
    for (const 原 of 场所列表) {
        const 场所 = String(原 ?? '').trim();
        if (!场所 || [...场所].length < 2) continue;
        映射.set(场所, 场所);
        const 段们 = 场所.split('·').map(s => s.trim()).filter(Boolean);
        if (段们.length >= 2) {
            const 末段 = 段们[段们.length - 1];
            if ([...末段].length >= 2) {
                const 集合 = 末尾归属.get(末段) ?? new Set<string>();
                集合.add(场所);
                末尾归属.set(末段, 集合);
            }
        }
    }
    for (const [末段, 完整集] of 末尾归属.entries()) {
        if (完整集.size === 1 && 映射.has(末段)) {
            const [完整名] = 完整集;
            映射.set(末段, 完整名);
        }
    }
    return 映射;
}

/** 按「场所」汇总未休眠、非已故、未在场的幕后 NPC 分组（仅保留 >=2 人，支持轻度场所归一）。 */
export function 计算同地幕后分组(
    npcMap: Record<string, any> | null | undefined,
    inSceneHint: readonly string[],
): Array<{ 场所: string; 成员: string[] }> {
    if (!npcMap || typeof npcMap !== 'object') return [];
    const 在场集 = new Set((inSceneHint ?? []).map(s => String(s ?? '').trim()).filter(Boolean));
    const 归一映射 = 构造场所归一映射(提取已知场所表(npcMap));
    const 分组 = new Map<string, string[]>();

    for (const [名, 卡] of Object.entries(npcMap)) {
        if (!卡 || typeof 卡 !== 'object') continue;
        if (是休眠(卡) || 是已故(卡) || 是在场角色(名, 卡, 在场集)) continue;
        const { 场所 } = 解析地点层级(卡['位置']);
        if (!场所 || [...场所].length < 2) continue;
        const 规范场所 = 归一映射.get(场所) ?? 场所;
        const 成员 = 分组.get(规范场所) ?? [];
        成员.push(名);
        分组.set(规范场所, 成员);
    }

    return [...分组.entries()]
        .filter(([, 成员]) => 成员.length >= 2)
        .map(([场所, 成员]) => ({ 场所, 成员 }));
}

type 原始告知对象 = { 发起?: unknown; 接收?: unknown; 事?: unknown; 细节?: unknown };
type 原始后台互动项 = { 参与?: unknown; 事件?: unknown; 告知内容?: unknown };

function 关系里有(卡: Record<string, any> | null | undefined, 对方: string): boolean {
    return 拆关系条目(String(卡?.['人际关系'] ?? '')).some(条 => {
        const 冒号 = 条.search(/[：:]/);
        return 冒号 >= 0 && 条.slice(0, 冒号).trim() === 对方;
    });
}

/** 未出场、旧卡「人际关系」里已互相认识的 NPC 两两配对（最多 8 对），供跨地传信候选 */
export function 计算远程传信候选(
    npcMap: Record<string, any> | null | undefined,
    inSceneHint: readonly string[],
): Array<{ 甲: string; 乙: string }> {
    if (!npcMap || typeof npcMap !== 'object') return [];
    const 在场集 = new Set((inSceneHint ?? []).map(s => String(s ?? '').trim()).filter(Boolean));
    const 活跃 = Object.entries(npcMap)
        .filter(([名, 卡]) => 卡 && typeof 卡 === 'object' && !是休眠(卡) && !是已故(卡) && !是在场角色(名, 卡, 在场集))
        .map(([名]) => 名);
    const 对们: Array<{ 甲: string; 乙: string }> = [];
    for (let i = 0; i < 活跃.length; i++) {
        for (let j = i + 1; j < 活跃.length; j++) {
            if (对们.length >= 8) return 对们;
            const 甲 = 活跃[i], 乙 = 活跃[j];
            if (关系里有(npcMap[甲], 乙) || 关系里有(npcMap[乙], 甲)) 对们.push({ 甲, 乙 });
        }
    }
    return 对们;
}

/** 落盘顶层「后台互动」：双向回写人际关系 + 合规写入接收方知情；若涉及自动休眠 NPC 则同步唤醒。 */
export function 应用后台互动(
    newData: 彼方数据,
    rawInteractions: unknown,
    storyTimeText: string,
    inSceneHint: readonly string[],
    旧卡表?: Record<string, any>,
    本轮楼层?: number,
): { 落盘数: number; 摘要: string[]; 唤醒: string[] } {
    if (!Array.isArray(rawInteractions) || rawInteractions.length === 0) {
        return { 落盘数: 0, 摘要: [], 唤醒: [] };
    }
    const 在场集 = new Set((inSceneHint ?? []).map(s => String(s ?? '').trim()).filter(Boolean));
    const 归一映射 = 构造场所归一映射(提取已知场所表(newData.NPC));
    const 唤醒日 = 读日期文本(区间末(storyTimeText));
    let 落盘数 = 0;
    const 摘要: string[] = [];
    const 唤醒集 = new Set<string>();

    for (const rawItem of rawInteractions) {
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
        const item = rawItem as 原始后台互动项;
        const 事件 = String(item['事件'] ?? '').trim();
        if (!事件 || !Array.isArray(item['参与'])) continue;

        const 合法参与: string[] = [];
        const 参与集 = new Set<string>();
        for (const rawName of item['参与']) {
            const 名 = String(rawName ?? '').trim();
            if (!名 || 参与集.has(名)) continue;
            const 卡 = newData.NPC?.[名];
            if (!卡 || typeof 卡 !== 'object' || 是已故(卡) || 是在场角色(名, 卡, 在场集)) continue;
            if (是休眠(卡) && !是自动休眠(卡)) continue;
            参与集.add(名);
            合法参与.push(名);
        }
        if (合法参与.length < 2) continue;

        const 同地于 = (表: Record<string, any> | undefined): boolean => {
            if (!表) return false;
            const 场所们 = 合法参与.map(名 => {
                const 场所 = 解析地点层级(表[名]?.['位置']).场所;
                return 场所 ? (归一映射.get(场所) ?? 场所) : '';
            });
            return Boolean(场所们[0]) && [...场所们[0]].length >= 2 && 场所们.every(场所 => 场所 === 场所们[0]);
        };
        const 远程 = !同地于(newData.NPC) && !同地于(旧卡表);
        if (远程) {
            const 旧 = 旧卡表 ?? newData.NPC;
            const 有据 = 合法参与.every((甲, i) => 合法参与.slice(i + 1).every(乙 => 关系里有(旧[甲], 乙) || 关系里有(旧[乙], 甲)));
            if (!有据) { console.warn(`[彼方] 跨地后台互动缺少旧卡人际关系依据, 已忽略: ${合法参与.join('、')}`); continue; }
        }

        for (const 名 of 合法参与) {
            const 卡 = newData.NPC[名];
            if (!卡 || !是自动休眠(卡)) continue;
            delete 卡[休眠键];
            if (typeof 本轮楼层 === 'number' && Number.isFinite(本轮楼层)) 卡['最后提及楼层'] = 本轮楼层;
            if (唤醒日) 卡['最后提及日期'] = 唤醒日;
            唤醒集.add(名);
        }

        const 关系标签 = 远程 ? '跨地联络' : '同处幕后';
        for (let i = 0; i < 合法参与.length; i++) {
            for (let j = i + 1; j < 合法参与.length; j++) {
                const 甲 = 合法参与[i];
                const 乙 = 合法参与[j];
                for (const [本人, 对方] of [[甲, 乙], [乙, 甲]] as const) {
                    const 卡 = newData.NPC[本人];
                    const 原关系 = String(卡['人际关系'] ?? '').trim();
                    let 新关系 = 回写人际近况(原关系, 对方, 事件);
                    if (新关系 === 原关系) {
                        const 条们 = 拆关系条目(原关系);
                        const 已有对方 = 条们.some(条 => {
                            const 冒号 = 条.search(/[：:]/);
                            return 冒号 >= 0 && 条.slice(0, 冒号).trim() === 对方;
                        });
                        if (!已有对方 && 条们.length < 3) {
                            新关系 = 原关系 ? `${原关系}；${对方}：${关系标签}，${事件}` : `${对方}：${关系标签}，${事件}`;
                        }
                    }
                    if (新关系 !== 原关系) {
                        卡['人际关系'] = 新关系;
                    }
                }
            }
        }

        const 告知 = item['告知内容'];
        if (告知 && typeof 告知 === 'object' && !Array.isArray(告知)) {
            const 告知项 = 告知 as 原始告知对象;
            const 洗文 = (v: unknown) => String(v ?? '').trim().replace(/[；;\r\n]+/g, '、').replace(/[）)]/g, '』').replace(/[：:]/g, '·');
            const 发起 = 洗文(告知项['发起']);
            const 接收 = String(告知项['接收'] ?? '').trim();
            const 事 = 洗文(告知项['事']);
            const 细节 = 洗文(告知项['细节']);
            const 告知正文 = 细节 || 洗文(事件);
            if (发起 && 接收 && 事 && 告知正文 && 发起 !== 接收 && 参与集.has(String(告知项['发起'] ?? '').trim()) && 参与集.has(接收)) {
                const 接收卡 = newData.NPC[接收];
                const 新知情条 = `${事}：知道（听${发起}说：${告知正文}）`;
                const 旧条们 = 拆关系条目(接收卡['知情']);
                const 索引 = 旧条们.findIndex(条 => {
                    const 冒号 = 条.search(/[：:]/);
                    return 冒号 >= 0 && 条.slice(0, 冒号).trim() === 事;
                });
                if (索引 >= 0) {
                    旧条们[索引] = 新知情条;
                } else if (旧条们.length < 3) {
                    旧条们.push(新知情条);
                } else {
                    旧条们.shift();
                    旧条们.push(新知情条);
                }
                接收卡['知情'] = 旧条们.join('；');
            }
        }

        落盘数++;
        摘要.push(`${合法参与.join('、')}：${事件}`);
    }

    const 唤醒 = [...唤醒集];
    if (唤醒.length > 0) {
        console.info(`[彼方] 幕后横向互动涉及自动休眠角色，已自动唤醒: ${唤醒.join('、')}`);
    }
    if (落盘数 > 0) {
        console.info(`[彼方] 幕后横向互动落盘: ${落盘数} 条${storyTimeText ? `（${storyTimeText}）` : ''} — ${摘要.join('；')}`);
    }
    return { 落盘数, 摘要, 唤醒 };
}
