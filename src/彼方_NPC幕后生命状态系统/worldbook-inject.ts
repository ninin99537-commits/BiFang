import type { Host } from './host';
import { buildInjectionPrompt, 提取场所痕迹条目, 渲染冷档案正文, 渲染明细正文, 渲染明细表, 渲染明细头, 渲染明细尾, type 逐轮上下文 } from './prompts';
import { ACU_BLOCKED_KEYWORDS, BIFANG_HEAD_ENTRY_NAME, BIFANG_ROLE_KEY, BIFANG_TAIL_ENTRY_NAME, BIFANG_WORLDBOOK_ENTRY_NAME, isBifangEntry, sanitizeBifangEntryName, 取条目角色, 是概要条, 是明细头, 是明细头或尾, 是明细尾 } from './彼方条目';
import { 世界书关键词们, 提及名字们, 单字名段们, 单字名疑似出现 } from './提及';
import { 名字出现, 最近回复, 正文过滤 } from './聊天取料';
import { useMainPromptStore, type 主提示词统计 } from './日志仓';
import { loadData, type 彼方数据 } from './快照';
import { getSettings, type 世界书写入目标 } from './settings';
import { 是休眠, 是自动休眠, 是已故 } from './卡字段';
import { 串行写世界书 } from '../共用/世界书锁';

type 常驻角色 = '概要' | '头' | '尾';

const 明细条名前缀 = '【彼方】NPC明细·';
const 场所痕迹条名前缀 = '【彼方】场所痕迹·';
const 防递归默认 = { prevent_incoming: true, prevent_outgoing: true, delay_until: null } as const;
const 次级键默认 = { logic: 'not_any' as const, keys: [] as string[] };
const 是明细条名 = (e: any): boolean => String(e?.name ?? '').startsWith(明细条名前缀);
const 是场所痕迹条名 = (e: any): boolean => String(e?.name ?? '').startsWith(场所痕迹条名前缀);
const 是绿灯子条 = (e: any): boolean => 是明细条名(e) || 是场所痕迹条名(e);
const 是彼方全部条目 = (e: any): boolean => isBifangEntry(e) || 是明细头或尾(e) || 是绿灯子条(e);
const 符合常驻角色 = (e: any, 角色: 常驻角色): boolean =>
    角色 === '概要' ? 是概要条(e) : 角色 === '头' ? 是明细头(e) : 是明细尾(e);

function 构造条目(name: string, content: string, strategyType: 'constant' | 'selective', position: Record<string, any>, extra: Record<string, any>, keys: string[] = []) {
    return {
        name,
        content,
        enabled: true,
        probability: 100,
        strategy: { type: strategyType, keys, keys_secondary: { ...次级键默认, keys: [] as string[] }, scan_depth: 'same_as_global' as const },
        position,
        recursion: { ...防递归默认 },
        extra,
    };
}

function 按名唯一索引<T>(列表: T[], 取名: (item: T) => string): Map<string, T> | null {
    const 映射 = new Map<string, T>();
    for (const 项 of 列表) {
        const 名 = 取名(项);
        if (映射.has(名))
            return null;
        映射.set(名, 项);
    }
    return 映射;
}

async function 目标世界书(host: Pick<Host, 'worldbook'>, 目标: 世界书写入目标): Promise<string | null> {
    if (目标 === '角色卡主世界书')
        return host.worldbook.boundNames().primary;
    if (目标 !== '聊天世界书')
        return null;
    try {
        return await host.worldbook.getOrCreateChat();
    }
    catch (error) {
        throw Error(`取聊天世界书失败: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
}

function 已有世界书(host: Pick<Host, 'worldbook'>): string[] {
    return [host.worldbook.boundNames().primary, host.worldbook.chatName()]
        .filter((v, i, a): v is string => Boolean(v) && a.indexOf(v) === i);
}

const 世界书失败文案 = (error: unknown): string =>
    `写入世界书失败：${error instanceof Error ? error.message : String(error)}`;

function 报告世界书失败(host: Pick<Host, 'toast'>, error: unknown): void {
    console.error('[彼方] 同步世界书条目失败:', error);
    host.toast.warn(世界书失败文案(error), '彼方');
}

const 字符串数组等价 = (a: unknown, b: unknown): boolean =>
    Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

const 防递归已齐 = (entry: any): boolean =>
    entry?.recursion?.prevent_incoming === true
    && entry?.recursion?.prevent_outgoing === true
    && (entry?.recursion?.delay_until ?? null) === null;

/** 宿主省略 `extra` 键时按无法观测不判脏；显式返回 `extra`（含 null 孤儿）时严格比对 */
function 扩展标记已齐(entry: any, 期望: Record<string, any>): boolean {
    if (!entry || typeof entry !== 'object')
        return false;
    if (!('extra' in entry))
        return true;
    const 实 = entry.extra;
    return !!实 && typeof 实 === 'object'
        && Object.entries(期望).every(([k, v]) => typeof v === 'boolean' ? Boolean(实[k]) === v : 实[k] === v);
}

interface 渲染缓存项 {
    指纹: string;
    content: string;
    明细表: { 表头: string; 行们: string[] } | null;
    头内容: string;
    尾内容: string;
    冷档案内容们: string[];
    统计: 主提示词统计;
}

let 最近渲染缓存: 渲染缓存项 | null = null;

function 计算渲染指纹(目标: 世界书写入目标, 上下文: 逐轮上下文, npcEntries: Array<[string, any]>, 自动休眠条目: Array<[string, any]>, 已故条目: Array<[string, any]>): string {
    try {
        const { 自动休眠: _忽略, 已故条目: _忽略已故, ...上下文其余 } = 上下文 as Record<string, unknown>;
        return JSON.stringify(
            { 目标, 生理监测: Boolean(上下文.生理监测), 上下文: 上下文其余, 活跃: npcEntries, 自动休眠: 自动休眠条目, 已故: 已故条目 },
            (_k, v) => v instanceof Set ? Array.from(v).sort() : v instanceof Map ? Array.from(v.entries()) : v,
        );
    }
    catch {
        return '';
    }
}

function 获取渲染结果(目标: 世界书写入目标, 本轮上下文: 逐轮上下文, npcEntries: Array<[string, any]>, 自动休眠条目: Array<[string, any]>, 已故条目: Array<[string, any]>): 渲染缓存项 {
    const 渲染指纹 = 计算渲染指纹(目标, 本轮上下文, npcEntries, 自动休眠条目, 已故条目);
    if (渲染指纹 && 最近渲染缓存?.指纹 === 渲染指纹)
        return 最近渲染缓存;
    const content = buildInjectionPrompt(npcEntries, 本轮上下文);
    const 明细表 = npcEntries.length > 0 ? 渲染明细表(npcEntries, 本轮上下文) : null;
    const 头内容 = 明细表 ? 渲染明细头(明细表.表头) : '';
    const 尾内容 = 明细表 ? 渲染明细尾() : '';
    const 冷档案内容们 = 自动休眠条目.map(([名, 卡]) => 渲染冷档案正文(名, 卡 ?? {}, 本轮上下文));
    const 概要字数 = content.length;
    const 明细条数 = (明细表 ? 明细表.行们.length : 0) + 冷档案内容们.length;
    const 明细字数 = (明细表 ? 明细表.行们.reduce((总, 行) => 总 + 行.length, 0) : 0)
        + 冷档案内容们.reduce((总, 文) => 总 + 文.length, 0);
    const 头尾字数 = 明细表 ? 头内容.length + 尾内容.length : 0;
    const 结果: 渲染缓存项 = {
        指纹: 渲染指纹,
        content,
        明细表,
        头内容,
        尾内容,
        冷档案内容们,
        统计: { 概要字数, 明细条数, 明细字数, 头尾字数, 总字数: 概要字数 + 明细字数 + 头尾字数 },
    };
    if (渲染指纹)
        最近渲染缓存 = 结果;
    return 结果;
}

async function syncNpcStatesWorldbook(host: Pick<Host, 'worldbook'> & { persona?: Pick<Host['persona'], 'name'> }, data: 彼方数据, 目标: 世界书写入目标, 上下文: 逐轮上下文 = {}) {
    const 全部条目 = Object.entries(data.NPC ?? {});
    const npcEntries = 全部条目.filter(([, 卡]) => !是休眠(卡) && !是已故(卡));
    const 自动休眠条目 = 全部条目.filter(([, 卡]) => !是已故(卡) && 是自动休眠(卡));
    const 已故条目 = 全部条目.filter(([, 卡]) => 是已故(卡));
    if (目标 === '关闭' || (npcEntries.length === 0 && 自动休眠条目.length === 0 && 已故条目.length === 0)) {
        for (const name of 已有世界书(host)) {
            await 串行写世界书(name, async () => {
                if (目标 === '关闭' || (await host.worldbook.entries(name)).some(是彼方全部条目))
                    await host.worldbook.remove(name, 是彼方全部条目);
            });
        }
        const mainPromptStore = useMainPromptStore();
        if (mainPromptStore.prompt !== '' || mainPromptStore.stats?.总字数) {
            mainPromptStore.record('', { 概要字数: 0, 明细条数: 0, 明细字数: 0, 头尾字数: 0, 总字数: 0 });
        }
        return;
    }
    const wbName = await 目标世界书(host, 目标);
    if (!wbName) {
        const 群聊 = host.worldbook.groupMemberNames().length > 0;
        throw Error(目标 === '角色卡主世界书'
            ? (群聊
                ? '群聊里没有「当前角色卡」，写不进角色卡主世界书；请把「写入世界书」改成「聊天世界书」'
                : '当前角色卡没有绑定主世界书；请先在角色卡上绑定一本世界书')
            : '没能取到当前聊天的世界书；请先在聊天上绑定一本世界书');
    }
    // 切换写入目标（如聊天世界书 ↔ 角色卡主世界书）时，清理另一本里的旧彼方条目
    for (const name of 已有世界书(host)) {
        if (name === wbName) continue;
        await 串行写世界书(name, async () => {
            if ((await host.worldbook.entries(name)).some(是彼方全部条目))
                await host.worldbook.remove(name, 是彼方全部条目);
        });
    }
    return await 串行写世界书(wbName, async () => {
        const 本轮上下文: 逐轮上下文 = {
            ...上下文,
            剧情时间: 上下文.剧情时间 ?? String(data?.剧情时间 ?? ''),
            主角名: 上下文.主角名 ?? host.persona?.name?.() ?? '',
            ...(自动休眠条目.length > 0 ? { 自动休眠: 自动休眠条目 } : {}),
            ...(已故条目.length > 0 ? { 已故条目 } : {}),
        };
        const { content, 明细表, 头内容, 尾内容, 冷档案内容们, 统计 } = 获取渲染结果(目标, 本轮上下文, npcEntries, 自动休眠条目, 已故条目);
        const mainPromptStore = useMainPromptStore();
        const 旧统计 = mainPromptStore.stats;
        if (mainPromptStore.prompt !== content
            || 旧统计?.概要字数 !== 统计.概要字数 || 旧统计?.明细条数 !== 统计.明细条数
            || 旧统计?.明细字数 !== 统计.明细字数 || 旧统计?.头尾字数 !== 统计.头尾字数 || 旧统计?.总字数 !== 统计.总字数)
            mainPromptStore.record(content, 统计);

        const 本轮条目: Array<{ 名: string; 角色: 常驻角色; 内容: string; 序号: number }> = [
            { 名: BIFANG_WORLDBOOK_ENTRY_NAME, 角色: '概要', 内容: content, 序号: 99999 },
            ...(明细表
                ? [
                    { 名: BIFANG_HEAD_ENTRY_NAME, 角色: '头' as const, 内容: 头内容, 序号: 100000 },
                    { 名: BIFANG_TAIL_ENTRY_NAME, 角色: '尾' as const, 内容: 尾内容, 序号: 100000 + npcEntries.length + 1 },
                ]
                : []),
        ];

        const 全部 = await host.worldbook.entries(wbName);
        const 现有 = 全部.filter(e => isBifangEntry(e) || 是明细头或尾(e));
        const 按角色 = (角色: 常驻角色) => 现有.filter(e => 符合常驻角色(e, 角色));
        const 已有角色 = new Set<常驻角色>(本轮条目.map(项 => 项.角色).filter(角色 => 按角色(角色).length > 0));
        const 位置模板: Record<string, any> = 现有[0]?.position ?? {};

        let 改动了条目列表 = false;
        // 按角色各自归一为 1 条
        for (const { 角色 } of 本轮条目) {
            const 同类 = 按角色(角色);
            if (同类.length <= 1)
                continue;
            const 留下 = 同类.find(e => 符合常驻角色(e, 角色) && 取条目角色(e) === 角色) ?? 同类[0];
            console.warn(`[彼方] 世界书「${wbName}」里有 ${同类.length} 条彼方「${角色}」条目，已归一为 1 条（保留「${留下?.name}」，删除其余）: ${同类.map(e => e.name).join('、')}`);
            const 留下uid = 留下?.uid;
            await host.worldbook.remove(wbName, (e: any) => {
                if (!isBifangEntry(e) && !是明细头或尾(e)) return false;
                return 符合常驻角色(e, 角色) && (留下uid !== undefined ? e.uid !== 留下uid : e !== 留下);
            });
            改动了条目列表 = true;
        }

        const 是常驻彼方条目 = (entry: any) => (isBifangEntry(entry) || 是明细头或尾(entry)) && 取条目角色(entry) !== '明细';
        const 解析常驻 = (entry: any) => {
            const 角色 = 取条目角色(entry) ?? (是明细头(entry) ? '头' : 是明细尾(entry) ? '尾' : undefined);
            return { 角色, 目标: 本轮条目.find(项 => 项.角色 === (角色 ?? '概要')) };
        };

        const 需更新常驻 = 现有.some((entry: any) => {
            if (!是常驻彼方条目(entry))
                return false;
            const { 目标: 目标项 } = 解析常驻(entry);
            return !!目标项 && (
                entry.strategy?.type !== 'constant'
                || entry.enabled === false
                || entry.disable === true
                || entry.name !== sanitizeBifangEntryName(目标项.名)
                || entry.content !== 目标项.内容
                || Number(entry.position?.order) !== 目标项.序号
                || !防递归已齐(entry)
                || !扩展标记已齐(entry, { bifang: true, [BIFANG_ROLE_KEY]: 目标项.角色 })
            );
        });
        if (需更新常驻) {
            await host.worldbook.update(wbName, wb => wb.map((entry: any) => {
                if ((!isBifangEntry(entry) && !是明细头或尾(entry)) || 取条目角色(entry) === '明细')
                    return entry;
                const { 角色, 目标: 目标项 } = 解析常驻(entry);
                if (!目标项)
                    return entry;
                if ('extra' in entry && 角色 !== 目标项.角色)
                    console.info(`[彼方] 世界书条目「${entry.name}」的角色标记由 ${角色 ?? '（无）'} 修正为「${目标项.角色}」`);
                return {
                    ...entry,
                    name: sanitizeBifangEntryName(目标项.名),
                    content: 目标项.内容,
                    enabled: true,
                    disable: false,
                    strategy: {
                        ...(entry.strategy ?? {}),
                        type: 'constant' as const,
                        keys: entry.strategy?.keys ?? [],
                        keys_secondary: entry.strategy?.keys_secondary ?? { ...次级键默认, keys: [] },
                        scan_depth: entry.strategy?.scan_depth ?? ('same_as_global' as const),
                    },
                    position: { ...(entry.position ?? {}), order: 目标项.序号 },
                    extra: { ...(entry.extra ?? {}), bifang: true, [BIFANG_ROLE_KEY]: 目标项.角色 },
                    recursion: { ...防递归默认 },
                };
            }));
            改动了条目列表 = true;
        }

        const 建 = 本轮条目
            .filter(项 => !已有角色.has(项.角色))
            .map(项 => 构造条目(
                项.名,
                项.内容,
                'constant',
                { type: 'after_character_definition' as const, role: 'system' as const, depth: Number(位置模板?.depth ?? 0), order: 项.序号 },
                { bifang: true, [BIFANG_ROLE_KEY]: 项.角色 },
            ));
        if (建.length > 0) {
            改动了条目列表 = true;
            await host.worldbook.create(wbName, 建);
            // 创建后回读，防御 extra 丢失
            const 回读 = (await host.worldbook.entries(wbName)).filter((e: any) => 建.some(项 => e?.name === 项.name));
            const 缺extra = 回读.filter((e: any) => e && typeof e === 'object' && 'extra' in e && (e?.extra?.bifang !== true || !取条目角色(e)));
            if (缺extra.length > 0) {
                console.warn(`[彼方] 世界书「${wbName}」刚建的 ${回读.length} 条里有 ${缺extra.length} 条丢了 extra.bifang 标记（${缺extra.map((e: any) => e?.name).join('、')}）—— 已补写。这通常不是本插件的问题（create 本身会保留 extra），值得查一下是不是别的工具/导入流程改写了条目`);
                const 补写名 = new Set(缺extra.map((e: any) => e?.name));
                await host.worldbook.update(wbName, wb => wb.map((entry: any) => {
                    const 项 = 补写名.has(entry?.name) ? 建.find(x => x.name === entry.name) : undefined;
                    return 项 ? { ...entry, extra: { ...(entry.extra ?? {}), ...项.extra } } : entry;
                }));
            }
        }

        const 有场所痕迹 = 提取场所痕迹条目(npcEntries).length > 0;
        if (!明细表) {
            if (全部.some(是明细头或尾)) {
                await host.worldbook.remove(wbName, 是明细头或尾);
                改动了条目列表 = true;
            }
            if (自动休眠条目.length === 0 && !有场所痕迹 && 全部.some(是绿灯子条)) {
                await host.worldbook.remove(wbName, 是绿灯子条);
                改动了条目列表 = true;
            }
        }
        if (明细表 || 自动休眠条目.length > 0 || 有场所痕迹)
            await 同步明细条(host, wbName, npcEntries, 本轮上下文, 明细表, 自动休眠条目, 冷档案内容们, 改动了条目列表 ? undefined : 全部);
    });
}

/** 明细条条目名（角色名纯函数，含屏蔽词时先剥词再拼固定 8 位短哈希） */
function 明细条目名(名: string): string {
    const 候选 = `${明细条名前缀}${名}`;
    if (sanitizeBifangEntryName(候选) === 候选)
        return 候选;
    const 净化后 = 剥屏蔽词(名);
    return 净化后 ? `${明细条名前缀}${净化后}-${短哈希(名)}` : `${明细条名前缀}${短哈希(名)}`;
}

function 剥屏蔽词(名: string): string {
    let 剩下 = String(名 ?? '');
    for (const 词 of ACU_BLOCKED_KEYWORDS)
        剩下 = 剩下.replace(new RegExp(词.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '');
    return 剩下.replace(/[\s\-_·]+/g, '').trim();
}

function 短哈希(文本: string): string {
    let h = 5381;
    for (let i = 0; i < 文本.length; i++)
        h = ((h << 5) + h + 文本.charCodeAt(i)) >>> 0;
    return h.toString(16).padStart(8, '0');
}

/** 场所痕迹绿灯条条目名（纯函数，含屏蔽词时剥词加短哈希） */
function 场所痕迹条目名(场所: string): string {
    const 候选 = `${场所痕迹条名前缀}${场所}`;
    if (sanitizeBifangEntryName(候选) === 候选)
        return 候选;
    const 净化后 = 剥屏蔽词(场所);
    return 净化后 ? `${场所痕迹条名前缀}${净化后}-${短哈希(场所)}` : `${场所痕迹条名前缀}${短哈希(场所)}`;
}

async function 同步明细条(
    host: Pick<Host, 'worldbook'>, wbName: string, 卡们: Array<[string, any]>, 上下文: 逐轮上下文,
    明细表: { 表头: string; 行们: string[] } | null, 自动休眠卡们: Array<[string, any]> = [], 冷档案内容们: string[] = [], 预读全部?: any[],
) {
    const 现有 = 预读全部 ?? await host.worldbook.entries(wbName);
    const 位置模板: Record<string, any> = 现有.find(e => 取条目角色(e) === '头')?.position
        ?? 现有.find(是概要条)?.position
        ?? { type: 'after_character_definition', role: 'system', depth: 0, order: 100000 };
    const 基准序 = 100000;
    const 建绿灯 = (名: string, 卡: any, content: string, order: number, 冷档案: boolean) => 构造条目(
        明细条目名(名),
        content,
        'selective',
        { ...位置模板, order },
        冷档案 ? { bifang: true, bifangRole: '明细', bifangName: 名, bifangCold: true } : { bifang: true, bifangRole: '明细', bifangName: 名 },
        世界书关键词们(名, 卡),
    );

    const 明细们 = 明细表 ? 卡们.map(([名, 卡], i) => 建绿灯(名, 卡, 明细表.行们[i] ?? 渲染明细正文(名, 卡 ?? {}, 上下文), 基准序 + 1 + i, false)) : [];
    const 冷档案基准序 = 基准序 + 卡们.length + 2;
    const 冷档案们 = 自动休眠卡们.map(([名, 卡], i) => 建绿灯(名, 卡, 冷档案内容们[i] ?? 渲染冷档案正文(名, 卡 ?? {}, 上下文), 冷档案基准序 + i, true));
    const 场所痕迹列表 = 提取场所痕迹条目(卡们);
    const 痕迹基准序 = 冷档案基准序 + 冷档案们.length + 1;
    const 场所痕迹们 = 场所痕迹列表.map((项, i) => 构造条目(
        场所痕迹条目名(项.场所),
        项.正文,
        'selective',
        { type: 'at_depth' as const, role: 'system' as const, depth: 1, order: 痕迹基准序 + i },
        { bifang: true, bifangRole: '明细', bifangName: 项.场所, bifangTracePlace: true },
        项.关键词,
    ));
    const 全部新建 = [...明细们, ...冷档案们, ...场所痕迹们];

    const 现明细 = 现有.filter(是绿灯子条);
    const 目标按名 = 按名唯一索引(全部新建, 项 => 项.name);
    const 现按名 = 按名唯一索引(现明细, e => String(e?.name ?? ''));
    const 全部非孤儿 = 现明细.every(旧 => !('extra' in 旧) || (旧.extra?.bifang === true && 取条目角色(旧) === '明细'));
    if (目标按名 && 现按名 && 全部非孤儿) {
        const 逐项等价 = (旧: any, 新: (typeof 全部新建)[number]) =>
            旧.content === 新.content && 旧.enabled !== false && 旧.strategy?.type === 'selective'
            && 字符串数组等价(旧.strategy?.keys, 新.strategy.keys) && Number(旧.position?.order) === 新.position.order
            && (!新.extra.bifangTracePlace || (旧.position?.type === 新.position.type && 旧.position?.role === 新.position.role && Number(旧.position?.depth) === 新.position.depth))
            && 防递归已齐(旧)
            && 扩展标记已齐(旧, { bifang: true, bifangRole: '明细', bifangName: 新.extra.bifangName, bifangCold: Boolean(新.extra.bifangCold), bifangTracePlace: Boolean(新.extra.bifangTracePlace) });
        // 按名 diff：同名改内容、多出来的删掉、新来的补建，其余条目原样不动
        const 待更新 = new Map<string, (typeof 全部新建)[number]>();
        const 待删除名 = new Set<string>();
        for (const 旧 of 现明细) {
            const 名 = String(旧?.name ?? '');
            const 新 = 目标按名.get(名);
            if (!新)
                待删除名.add(名);
            else if (!逐项等价(旧, 新))
                待更新.set(名, 新);
        }
        const 待新增 = 全部新建.filter(项 => !现按名.has(项.name));
        if (待删除名.size > 0)
            await host.worldbook.remove(wbName, (entry: any) => 待删除名.has(String(entry?.name ?? '')));
        if (待更新.size > 0) {
            await host.worldbook.update(wbName, wb => wb.map((entry: any) => {
                const 新 = 待更新.get(String(entry?.name ?? ''));
                if (!新)
                    return entry;
                const 新扩展: Record<string, any> = { ...(entry.extra ?? {}), ...新.extra };
                if (!新.extra.bifangCold) delete 新扩展.bifangCold;
                if (!新.extra.bifangTracePlace) delete 新扩展.bifangTracePlace;
                return {
                    ...entry,
                    name: 新.name,
                    content: 新.content,
                    enabled: true,
                    probability: 100,
                    strategy: {
                        ...(entry.strategy ?? {}),
                        type: 'selective' as const,
                        keys: 新.strategy.keys,
                        keys_secondary: entry.strategy?.keys_secondary ?? { ...次级键默认, keys: [] },
                        scan_depth: entry.strategy?.scan_depth ?? 'same_as_global' as const,
                    },
                    position: 新.extra.bifangTracePlace ? { ...新.position } : { ...(entry.position ?? 位置模板), order: 新.position.order },
                    recursion: { ...防递归默认 },
                    extra: 新扩展,
                };
            }));
        }
        if (待新增.length > 0)
            await host.worldbook.create(wbName, 待新增);
        return;
    }

    if (现明细.length > 0)
        await host.worldbook.remove(wbName, 是绿灯子条);
    if (全部新建.length > 0)
        await host.worldbook.create(wbName, 全部新建);
}

function 计算当前同场名单(host: Partial<Pick<Host, 'chat'>> | null | undefined, data: 彼方数据, 标签?: unknown): string[] {
    if (!host?.chat?.messages || !host?.chat?.lastMessageId)
        return [];
    try {
        const recent = 最近回复(host as Host, 1);
        const 最新正文 = recent.length > 0 ? 正文过滤(标签)(String(recent[recent.length - 1]?.message ?? '')) : '';
        if (!最新正文)
            return [];
        return Object.entries(data?.NPC ?? {})
            .filter(([名, 卡]) => 提及名字们(名, 卡).some(n => 名字出现(最新正文, n)) || 单字名段们(名, 卡).some(ch => 单字名疑似出现(最新正文, ch)))
            .map(([名]) => 名);
    }
    catch {
        return [];
    }
}

function maybeInjectNpcStates(host: Host): void {
    const settings = getSettings(host);
    const data = loadData(host);
    const 目标 = settings.启用幕后 ? settings.更新.世界书写入 : '关闭';
    const 同场名单 = 计算当前同场名单(host, data, settings.标签);
    syncNpcStatesWorldbook(host, data, 目标, { 生理监测: settings.更新.生理监测, 同场名单 }).catch(error => 报告世界书失败(host, error));
}

export { 世界书失败文案, 报告世界书失败, 计算当前同场名单, syncNpcStatesWorldbook, maybeInjectNpcStates };
