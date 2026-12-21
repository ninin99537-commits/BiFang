// 彼方 · 名字提及记录与自动休眠/唤醒（纯函数，不依赖平台）
import { 名字出现 } from './聊天取料';
import { 休眠键, 是休眠, 是自动休眠, 是已故, 是恋爱对象 } from './卡字段';
import { 读取台账, 清理休眠台账 } from './事务台账';
import { 区间末, 日差, 读日期文本 } from './剧情日期';
import { 立场档键 } from './立场规则';

export const 提及键 = '最后提及楼层';
export const 提及日期键 = '最后提及日期';
export type 提及楼层 = { message_id: number; message?: string };

const 名字分隔符 = /[·・\-— \u3000]/;
const 单段最短 = 2;
const 关键词上限 = 8;
const 高亲密立场档 = new Set(['交好', '亲近']);
const 单字左边界 = '(?:^|[\\s，。！？、；;：:…—\\-“”"\'‘’（）()【】\\[\\]「」『』的之和与跟同向朝对给替帮把被叫喊问劝拦拉看盯见])';
const 单字右排除 = '(?![我你他她它咱您了着过得不人]|大家|自己)';

/** 从复合名/曾用名中提取单字拆段（如「让·基尔希斯坦」→「让」），仅用于内部提及与分流，绝不进世界书绿灯 keys */
export function 单字名段们(名: string, 卡: Record<string, any> | undefined): string[] {
    const 候选 = new Set<string>();
    for (const 全名 of 别名们(名, 卡)) {
        const 段们 = 全名.split(名字分隔符).map(s => s.trim()).filter(Boolean);
        if (段们.length < 2) continue;
        for (const 段 of 段们) {
            if ([...段].length === 1 && /\p{L}/u.test(段)) 候选.add(段);
        }
    }
    return [...候选];
}

/** 复合名中单字拆段的保守语境匹配（拉丁字母按非字母边界；汉字要求左侧名词语境边界且右侧非代词/助词） */
export function 单字名疑似出现(text: string, ch: string): boolean {
    const 字 = String(ch ?? '').trim();
    if (!字 || [...字].length !== 1 || !text || !text.includes(字)) return false;
    if (/^[A-Za-z]$/.test(字)) return 名字出现(text, 字);
    const escaped = 字.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`${单字左边界}${escaped}${单字右排除}`, 'u').test(text);
}

/** 按常用分隔符拆分曾用名/别名列表 */
export function 拆别名(raw: unknown): string[] {
    return String(raw ?? '').split(/[、,，；;/|]/).map(项 => 项.trim()).filter(Boolean);
}

/** 这张卡认哪些名字：键名本身 + 曾用名（多别名按顿号/逗号/斜杠拆分） */
export function 别名们(名: string, 卡: Record<string, any> | undefined): string[] {
    return [...new Set([String(名 ?? '').trim(), ...拆别名(卡?.['曾用名'])].filter(Boolean))];
}

/** 判断名字或其曾用名是否命中给定集合 */
export function 名字命中集合(集合: ReadonlySet<string>, 名: string, ...卡们: Array<Record<string, any> | null | undefined>): boolean {
    if (集合.has(名)) return true;
    return 卡们.some(卡 => 拆别名(卡?.['曾用名']).some(a => 集合.has(a)));
}

/** 先按权威名精确查旧卡，未命中再按新卡的「曾用名」回查旧卡（改名合并兼容） */
export function 查找旧卡(
    npcMap: Record<string, any> | null | undefined,
    名: string,
    新卡?: Record<string, any> | null,
): Record<string, any> | undefined {
    const 直接 = npcMap?.[名];
    if (直接 && typeof 直接 === 'object') return 直接;
    for (const alias of 拆别名(新卡?.['曾用名'])) {
        const 命中 = npcMap?.[alias];
        if (命中 && typeof 命中 === 'object') return 命中;
    }
    return undefined;
}

/** 在现有卡表中按精确名或卡面「曾用名」反向定位权威键名 */
export function 按名或曾用名定位(npcMap: Record<string, any> | null | undefined, 名: string): string | undefined {
    if (!npcMap || !名) return undefined;
    if (npcMap[名]) return 名;
    return Object.entries(npcMap).find(([, c]) => 拆别名(c?.['曾用名']).includes(名))?.[0];
}

/** 世界书明细条激活关键词：全名与曾用名在前，长度≥2 的名字拆段在后，去重截断到上限 */
export function 世界书关键词们(名: string, 卡: Record<string, any> | undefined): string[] {
    const 全名们 = 别名们(名, 卡);
    const 段们: string[] = [];
    for (const 全名 of 全名们) {
        for (const 段 of 全名.split(名字分隔符)) {
            const 净 = 段.trim();
            if (净.length >= 单段最短) 段们.push(净);
        }
    }
    return [...new Set([...全名们, ...段们])].slice(0, 关键词上限);
}

/** 提及/唤醒/同场识别用名字集合（与世界书关键词们同口径） */
export function 提及名字们(名: string, 卡: Record<string, any> | undefined): string[] {
    return 世界书关键词们(名, 卡);
}

/** 写入各卡的「最后提及楼层」与「最后提及日期」（不改入参，仅变更卡建新对象） */
export function 记录提及(
    NPC: Record<string, any>,
    回复们: readonly 提及楼层[],
    过滤: (文本: string) => string,
    剧情时间 = '',
): { NPC: Record<string, any>; 提及: string[] } {
    const 楼层们 = (回复们 ?? []).filter(楼 => Number.isFinite(楼?.message_id));
    if (楼层们.length === 0) return { NPC, 提及: [] };
    const 锚点 = Math.max(...楼层们.map(楼 => 楼.message_id));
    const 今天 = 读日期文本(区间末(剧情时间));
    const 文本们 = 楼层们.map(楼 => ({ 楼层: 楼.message_id, 文: 过滤(String(楼.message ?? '')) }));

    const 出: Record<string, any> = { ...NPC };
    const 提及: string[] = [];
    for (const [名, 卡] of Object.entries(NPC ?? {})) {
        const 名们 = 提及名字们(名, 卡);
        const 单字们 = 单字名段们(名, 卡);
        let 最近: number | null = null;
        for (const { 楼层, 文 } of 文本们) {
            if (名们.some(n => 名字出现(文, n)) || 单字们.some(ch => 单字名疑似出现(文, ch))) {
                最近 = 最近 === null ? 楼层 : Math.max(最近, 楼层);
            }
        }
        const 原值 = 卡?.[提及键];
        const 旧 = typeof 原值 === 'string' && !原值.trim() ? Number.NaN : Number(原值);
        const 旧合法 = 原值 !== undefined && 原值 !== null && Number.isFinite(旧) && 旧 >= 0;
        const 新值 = 最近 !== null ? (提及.push(名), 最近) : (旧合法 ? Math.min(旧, 锚点) : 锚点);
        const 旧日 = String(卡?.[提及日期键] ?? '').trim();
        const 新日 = 今天 && (最近 !== null || !旧日) ? 今天 : 旧日;
        if (!旧合法 || 新值 !== 旧 || (新日 && 新日 !== 旧日)) {
            出[名] = { ...卡, [提及键]: 新值, ...(新日 ? { [提及日期键]: 新日 } : {}) };
        }
    }
    return { NPC: 出, 提及 };
}

/** 正文提及自动唤醒：仅唤醒「自动休眠」NPC，手动休眠('是')与已故永不自动唤醒 */
export function 自动唤醒休眠NPC(NPC: Record<string, any>, 正文: string): { NPC: Record<string, any>; 唤醒: string[] } {
    if (!正文 || !NPC || typeof NPC !== 'object') return { NPC, 唤醒: [] };
    const 出: Record<string, any> = { ...NPC };
    const 唤醒: string[] = [];
    for (const [名, 卡] of Object.entries(NPC)) {
        if (!卡 || typeof 卡 !== 'object' || 是已故(卡) || !是自动休眠(卡)) continue;
        if (提及名字们(名, 卡).some(n => 名字出现(正文, n)) || 单字名段们(名, 卡).some(ch => 单字名疑似出现(正文, ch))) {
            const 新卡 = { ...卡 };
            delete 新卡[休眠键];
            出[名] = 新卡;
            唤醒.push(名);
        }
    }
    return { NPC: 出, 唤醒 };
}

export type 自动休眠选项 = { 剧情时间?: string; 阈值天数?: number; 跳过名?: ReadonlySet<string> };

/** 判定单张卡是否满足自动沉寂休眠条件（供自动休眠与仪表盘体检共用） */
export function 满足自动休眠条件(
    卡: Record<string, any> | null | undefined,
    锚点楼层: number,
    阈值楼层: number,
    选项?: 自动休眠选项,
): { 满足: boolean; 距今楼层: number; 有效楼层阈值: number } | null {
    if (!卡 || typeof 卡 !== 'object' || !Number.isFinite(锚点楼层) || !Number.isFinite(阈值楼层) || 阈值楼层 <= 0)
        return null;
    if (是已故(卡) || 是休眠(卡) || 是恋爱对象(卡)) return null;
    const 最后提及 = Number(卡[提及键]);
    if (!Number.isFinite(最后提及) || 最后提及 < 0) return null;
    const 距今楼层 = 锚点楼层 - 最后提及;
    const 倍数 = 高亲密立场档.has(String(卡[立场档键] ?? '').trim()) ? 2 : 1;
    const 有效楼层阈值 = 阈值楼层 * 倍数;
    if (距今楼层 < 有效楼层阈值) return { 满足: false, 距今楼层, 有效楼层阈值 };
    const 阈值天数 = Number.isFinite(选项?.阈值天数) && (选项?.阈值天数 ?? 0) > 0 ? Number(选项?.阈值天数) : 0;
    if (阈值天数 > 0) {
        const 今天 = 读日期文本(区间末(选项?.剧情时间 ?? ''));
        const 上次提及日 = 读日期文本(String(卡[提及日期键] ?? ''));
        if (!今天 || !上次提及日) return { 满足: false, 距今楼层, 有效楼层阈值 };
        const 间隔天 = 日差(今天, 上次提及日);
        if (间隔天 === null || 间隔天 < 阈值天数 * 倍数) return { 满足: false, 距今楼层, 有效楼层阈值 };
    }
    if (读取台账(卡['未完成事项']).some(项 => 项.状态 === '进行中') || String(卡['暗线账本'] ?? '').trim())
        return { 满足: false, 距今楼层, 有效楼层阈值 };
    return { 满足: true, 距今楼层, 有效楼层阈值 };
}

/** 自动沉寂休眠：豁免恋爱对象/进行中事项/有暗线账本/已休眠/跳过名，高亲密立场阈值翻倍，可选双阈值天数 */
export function 自动沉寂休眠NPC(
    NPC: Record<string, any>,
    锚点楼层: number,
    阈值楼层: number,
    选项?: 自动休眠选项,
): { NPC: Record<string, any>; 休眠: string[] } {
    if (!NPC || typeof NPC !== 'object' || !Number.isFinite(锚点楼层) || !Number.isFinite(阈值楼层) || 阈值楼层 <= 0)
        return { NPC, 休眠: [] };
    const 跳过名 = 选项?.跳过名;
    const 出: Record<string, any> = { ...NPC };
    const 休眠: string[] = [];
    for (const [名, 卡] of Object.entries(NPC)) {
        if (跳过名?.has(名)) continue;
        const 判定 = 满足自动休眠条件(卡, 锚点楼层, 阈值楼层, 选项);
        if (!判定?.满足) continue;
        const 新卡 = { ...卡, [休眠键]: '自动' };
        清理休眠台账(新卡);
        出[名] = 新卡;
        休眠.push(名);
    }
    return { NPC: 出, 休眠 };
}
