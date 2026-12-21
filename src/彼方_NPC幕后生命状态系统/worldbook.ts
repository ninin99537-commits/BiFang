// 世界书读取策略(读哪几本、排除谁、常驻名单合并)；条目内容求值在 共用/条目求值.ts
import { 是彼方条目_宽松, 是命名约定排除 } from './彼方条目';
import type { 世界书条目形状 } from './彼方条目';
import { 别名们, 世界书关键词们 } from './提及';
import type { Host } from './host';
import { 取EJS模板环境, 组装求值上下文, 收集表格名, 求值条目文本, 重置求值缓存, type 求值环境 } from '../共用/条目求值';
import { 命中排除, 条目标签, 排除说明, 是别的插件条目, 是某家的条目, 烟火世界动向锚 } from '../共用/世界书排除';

const 本家 = '彼方';

type 世界书宿主 = Pick<Host, 'vars' | 'worldbook' | 'persona' | 'macros' | 'ejs' | 'acu'>;
type 有正文条目 = 世界书条目形状 & { content: string };
type 带书名条目 = { 书名: string; entry: 有正文条目 };
type 世界书索引 = { 绿灯条目: 带书名条目[] };
type 主AI激活函数 = (name: string, text: string) => Promise<世界书条目形状[] | null | undefined>;

function 有正文(entry: 世界书条目形状 | null | undefined): entry is 有正文条目 {
    return Boolean(entry && entry.enabled !== false && entry.content);
}

function 取主AI激活(env: unknown): 主AI激活函数 | null {
    const 候选 = env ? (env as Record<string, unknown>).getWorldInfoActivatedData : undefined;
    return typeof 候选 === 'function' ? 候选 as 主AI激活函数 : null;
}

const 清理名单 = (list?: string[]) => (list || []).map(s => String(s).trim()).filter(Boolean);
const 内容指纹 = (entry: 世界书条目形状 | null | undefined) => String(entry?.content ?? '').trim();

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
        禁用缓存: true, // 不复用共用层 30 秒跨轮缓存
    };
}

/** 单轮懒缓存 ACU 表格与 EJS 环境，仍保持禁用跨轮缓存 */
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
                try {
                    const pending = Promise.resolve(基础环境.准备EJS模板环境()).catch((error) => {
                        if (缓存EJS环境Promise === pending) 缓存EJS环境Promise = null;
                        throw error;
                    });
                    缓存EJS环境Promise = pending;
                }
                catch (error) {
                    缓存EJS环境Promise = null;
                    return Promise.reject(error);
                }
            }
            return 缓存EJS环境Promise;
        },
    };
}

/** 判断条目是否为常驻(蓝灯)条目，兼容 getWorldbook 与酒馆原生两种形状 */
function 是常驻条目(entry: 世界书条目形状): boolean {
    const 原始 = entry as 世界书条目形状 & { constant?: boolean; vectorized?: boolean; key?: unknown[] };
    const strategyType = entry.strategy?.type;
    if (strategyType === 'constant') return true;
    if (strategyType === 'selective' || strategyType === 'vectorized' || 原始.vectorized === true) return false;
    if (typeof 原始.constant === 'boolean') return 原始.constant;
    if (Array.isArray(entry.strategy?.keys) && entry.strategy.keys.some(k => typeof k === 'string' ? k.trim().length > 0 : Boolean(k))) return false;
    if (Array.isArray(原始.key) && 原始.key.some(k => typeof k === 'string' ? k.trim().length > 0 : k instanceof RegExp)) return false;
    return true;
}

function 是绿灯有键(entry: 世界书条目形状): boolean {
    const strategyType = entry.strategy?.type;
    if (strategyType === 'constant' || strategyType === 'vectorized') return false;
    const keys = entry.strategy?.keys;
    return Array.isArray(keys) && keys.length > 0;
}

let 已提示过空世界书 = false;
let 已提示过放行锚不符 = new Set<string>();
let 已提示过命名约定 = new Set<string>();

function resetWorldbookCaches() {
    重置求值缓存();
    已提示过空世界书 = false;
    已提示过放行锚不符 = new Set<string>();
    已提示过命名约定 = new Set<string>();
}

function 记命名约定排除(entry: 世界书条目形状 | null | undefined, 本轮: string[]): void {
    if (!是命名约定排除(entry)) return;
    const 键 = 条目标签(entry);
    if (已提示过命名约定.has(键)) return;
    已提示过命名约定.add(键);
    本轮.push(键);
}

function 冲刷命名约定排除(本轮: string[]) {
    if (本轮.length === 0) return;
    const 举例 = 本轮.slice(0, 5).join('、');
    const 余 = 本轮.length > 5 ? ` 等 ${本轮.length} 条` : '';
    console.info(`[彼方] 本轮因命名约定排除 ${本轮.length} 条世界书条目: ${举例}${余} —— `
        + '它们的名字以 【彼方】 开头, 会被当成本插件自己的条目; 若这些是你手写的设定, 改名去掉这个前缀即可被读取');
}

const 放行条目正文锚: Record<string, string> = {
    烟火: 烟火世界动向锚,
};

function 报放行锚不符(家: string): void {
    if (已提示过放行锚不符.has(家)) return;
    已提示过放行锚不符.add(家);
    const 锚 = 放行条目正文锚[家];
    console.info(`[彼方] ${家}的常驻条目已放行, 但正文不以 "${锚}" 开头 —— `
        + `联动提示段不会生效。`
        + `怎么修: 检查${家}是否已升级到与本插件一致的版本(锚由它代码写入), `
        + `或重建${家}的常驻条目(删掉那一条让它下次推进时重写); `
        + `两边的锚必须一致, 当前期望 "${锚}"`);
}
function 解析正则字面量(raw: string): RegExp | null {
    const m = raw.match(/^\/([\s\S]+)\/([dgimsuvy]*)$/);
    if (!m) return null;
    try {
        return new RegExp(m[1], m[2].replace(/g/g, ''));
    } catch {
        return null;
    }
}
function 关键词命中(text: string, key: unknown) {
    if (key instanceof RegExp) {
        try { key.lastIndex = 0; return key.test(text); } catch { return false; }
    }
    const 词 = String(key ?? '').trim();
    if (!词) return false;
    const 正则 = 解析正则字面量(词);
    if (正则) {
        try { return 正则.test(text); } catch { return false; }
    }
    return text.toLowerCase().includes(词.toLowerCase());
}

/** 校验酒馆世界书原生次级键（and_any / and_all / not_any / not_all）；无次级键直接放行 */
function 次级键通过(entry: 世界书条目形状, scanText: string): boolean {
    const sec = entry?.strategy?.keys_secondary;
    const keys = Array.isArray(sec?.keys)
        ? sec.keys.filter(k => (k instanceof RegExp) || String(k ?? '').trim().length > 0)
        : [];
    if (keys.length === 0) return true;
    const logic = String(sec?.logic ?? 'and_any').trim().toLowerCase();
    if (logic === 'and_all') return keys.every(k => 关键词命中(scanText, k));
    if (logic === 'not_any') return !keys.some(k => 关键词命中(scanText, k));
    if (logic === 'not_all') return !keys.every(k => 关键词命中(scanText, k));
    return keys.some(k => 关键词命中(scanText, k));
}

/** 兜底激活: 蓝灯常驻 + 绿灯关键词匹配（含次级键，跳过向量化条目） */
async function 内置激活(host: 世界书宿主, name: string, scanText: string): Promise<世界书条目形状[]> {
    let entries: 世界书条目形状[];
    try { entries = (await host.worldbook.entries(name)) || []; } catch { return []; }
    return entries.filter((entry) => {
        if (!有正文(entry)) return false;
        const 类型 = entry.strategy?.type;
        if (类型 === 'vectorized') return false;
        if (类型 === 'constant') return true;
        const keys = Array.isArray(entry.strategy?.keys) ? entry.strategy.keys : [];
        return keys.some(key => 关键词命中(scanText, key)) && 次级键通过(entry, scanText);
    });
}

function 条目身份(书名: string, entry: 世界书条目形状): string {
    const 标签 = String(entry?.name || entry?.comment || entry?.key || '').trim();
    return `${书名}｜${标签}`;
}

/** 一次遍历绑定世界书，收集已过门槛的绿灯条目供路径二按 NPC 复用 */
async function 建世界书索引(host: 世界书宿主, excludeNames: string[] = [], names?: string[]): Promise<世界书索引> {
    const 书名们 = names ?? 收集世界书来源(host);
    const excludes = 清理名单(excludeNames);
    const isExcluded = (entry: 世界书条目形状) => 命中排除(entry, excludes);
    const 绿灯条目: 带书名条目[] = [];
    const seenWorldbook = new Set<string>();
    const seenContent = new Set<string>();
    const 命名约定排除: string[] = [];

    for (const 书名 of 书名们) {
        if (seenWorldbook.has(书名)) continue;
        seenWorldbook.add(书名);
        let entries: 世界书条目形状[];
        try { entries = (await host.worldbook.entries(书名)) || []; } catch { continue; }
        for (const entry of entries) {
            if (!有正文(entry)) continue;
            记命名约定排除(entry, 命名约定排除);
            // 路径二只服务 NPC 人设参考，不放行任何别的插件条目
            if (是彼方条目_宽松(entry) || 是别的插件条目(entry, 本家) || isExcluded(entry)) continue;
            if (!是绿灯有键(entry)) continue;
            const fingerprint = 内容指纹(entry);
            if (fingerprint && seenContent.has(fingerprint)) continue;
            if (fingerprint) seenContent.add(fingerprint);
            绿灯条目.push({ 书名, entry });
        }
    }
    冲刷命名约定排除(命名约定排除);
    return { 绿灯条目 };
}

function 收集世界书来源(host: 世界书宿主): string[] {
    const names: string[] = [];
    const 加入 = (name?: string | null) => {
        const 书名 = String(name ?? '').trim();
        if (书名 && !names.includes(书名)) names.push(书名);
    };
    const 成员 = host.worldbook.groupMemberNames();
    const 卡们 = 成员.length > 0 ? 成员.map((成员名: string) => host.worldbook.boundNamesOf(成员名)) : [];
    卡们.push(host.worldbook.boundNames());
    for (const 一本 of 卡们) {
        加入(一本.primary);
        (一本.additional ?? []).forEach(加入);
    }
    加入(host.worldbook.chatName());
    加入(host.persona.lorebook());
    return names;
}
function 命中常驻名单(entry: 世界书条目形状, alwaysNames: string[]): boolean {
    if (alwaysNames.length === 0 || !entry) return false;
    const candidates: string[] = [];
    for (const value of [entry.name, entry.comment, entry.key, entry.strategy?.keys]) {
        if (Array.isArray(value)) candidates.push(...value.map(String));
        else if (value !== undefined && value !== null) candidates.push(String(value));
    }
    return alwaysNames.some(item => item && candidates.some(text => text.trim() === item || text.includes(item)));
}

function 检查放行锚(entry: 有正文条目, 放行的家: readonly string[]): void {
    if (!是常驻条目(entry)) return;
    for (const 家 of 放行的家) {
        if (!是某家的条目(entry, 家)) continue;
        const 锚 = 放行条目正文锚[家];
        if (锚 && !String(entry.content ?? '').trimStart().startsWith(锚))
            报放行锚不符(家);
    }
}

async function getActiveWorldbookText(host: 世界书宿主, scanText: string, excludeNames: string[] = [], alwaysIncludeNames: string[] = []) {
    return (await 读取世界书段(host, scanText, excludeNames, alwaysIncludeNames)).文本;
}

/** 路径一：收集当前聊天激活与常驻的世界书条目并求值 */
async function 读取世界书段(host: 世界书宿主, scanText: string, excludeNames: string[] = [], alwaysIncludeNames: string[] = [], 共用环境?: 求值环境): Promise<{ 文本: string; 条数: number; 已发身份: Set<string> }> {
    const 环境 = 共用环境 ?? 彼方求值环境(host);
    const excludes = 清理名单(excludeNames);
    const isExcluded = (entry: 世界书条目形状) => 命中排除(entry, excludes);
    const alwaysNames = 清理名单(alwaysIncludeNames);
    const names = 收集世界书来源(host);
    if (names.length === 0) {
        console.info('[彼方] 本轮没有可读的世界书: 角色卡没绑定主/附加世界书, 也没有聊天世界书或 persona 世界书');
        return { 文本: '', 条数: 0, 已发身份: new Set<string>() };
    }
    const env = await 取EJS模板环境(环境);
    const 主AI激活 = 取主AI激活(env);
    if (!主AI激活) {
        console.warn('[彼方] 拿不到「提示词模板语法」插件的主 AI 激活逻辑(插件没装或版本过旧) —— '
            + '世界书改用内置激活(蓝灯常驻 + 关键词匹配); 把该插件更新到最新版即可恢复与主 AI 一致的激活规则');
    }
    const 放行的家 = ['烟火'] as const;
    const acceptsEntry = (entry: 世界书条目形状): entry is 有正文条目 => Boolean(entry && entry.disable !== true && entry.enabled !== false && entry.content && !是彼方条目_宽松(entry) && !是别的插件条目(entry, 本家, 放行的家) && !isExcluded(entry));

    const activatedAll: 带书名条目[] = [];
    const 排除挡掉: string[] = [];
    const 命名约定排除: string[] = [];
    for (const name of new Set(names)) {
        let activated: 世界书条目形状[];
        try {
            activated = 主AI激活 ? ((await 主AI激活(name, scanText)) || []) : await 内置激活(host, name, scanText);
        }
        catch { continue; }
        for (const entry of activated) {
            if (isExcluded(entry)) {
                排除挡掉.push(条目标签(entry));
                continue;
            }
            记命名约定排除(entry, 命名约定排除);
            if (acceptsEntry(entry)) {
                检查放行锚(entry, 放行的家);
                activatedAll.push({ entry, 书名: name });
            }
        }
    }
    if (alwaysNames.length > 0) {
        const alwaysEntries: 带书名条目[] = [];
        for (const name of new Set(names)) {
            let entries: 世界书条目形状[];
            try { entries = (await host.worldbook.entries(name)) || []; } catch { continue; }
            for (const entry of entries) {
                if (命中常驻名单(entry, alwaysNames) && acceptsEntry(entry))
                    alwaysEntries.push({ entry, 书名: name });
            }
        }
        if (alwaysEntries.length > 0) {
            const seenContent = new Set<string>();
            const prioritized = alwaysEntries.filter((item) => {
                const fp = 内容指纹(item.entry);
                if (fp && seenContent.has(fp)) return false;
                if (fp) seenContent.add(fp);
                return true;
            });
            const rest = activatedAll.filter(item => !seenContent.has(内容指纹(item.entry)));
            activatedAll.splice(0, activatedAll.length, ...prioritized, ...rest);
        }
    }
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
    const ctx = await 组装求值上下文(scanText, 收集表格名(activatedAll.map(a => a.entry.content)), 环境);
    const loggedMissingTables = new Set<string>();
    const lines: string[] = [];
    const 已发身份 = new Set<string>();
    for (const { entry, 书名 } of activatedAll) {
        const label = 条目标签(entry);
        for (const table of 收集表格名([entry.content])) {
            if (!ctx.sheets.some(s => s.name === table) && !loggedMissingTables.has(table)) {
                loggedMissingTables.add(table);
                console.warn(`[彼方] 世界书条目「${label}」引用了不存在的表: ${table}，请在世界书里改成正确的表名`);
            }
        }
        const text = await 求值条目文本(entry.content, ctx, entry.content.includes('<%') ? env : null, label);
        if (!text.trim()) continue;
        lines.push(text);
        已发身份.add(条目身份(书名, entry));
    }
    冲刷命名约定排除(命名约定排除);
    return { 文本: lines.join('\n\n'), 条数: lines.length, 已发身份 };
}

/** 通道 2 物理隔离专用：仅读取绑定世界书中的蓝灯常驻条目与常驻名单条目，绝不接收也不扫描本轮正文 */
async function 读取常驻世界书段(
    host: 世界书宿主,
    excludeNames: string[] = [],
    alwaysIncludeNames: string[] = [],
    共用环境?: 求值环境,
): Promise<{ 文本: string; 条数: number; 已发身份: Set<string> }> {
    const 环境 = 共用环境 ?? 彼方求值环境(host);
    const excludes = 清理名单(excludeNames);
    const isExcluded = (entry: 世界书条目形状) => 命中排除(entry, excludes);
    const alwaysNames = 清理名单(alwaysIncludeNames);
    const names = 收集世界书来源(host);
    if (names.length === 0) {
        return { 文本: '', 条数: 0, 已发身份: new Set<string>() };
    }
    const 放行的家 = ['烟火'] as const;
    const acceptsEntry = (entry: 世界书条目形状): entry is 有正文条目 => Boolean(
        entry
        && entry.disable !== true
        && entry.enabled !== false
        && entry.content
        && !是彼方条目_宽松(entry)
        && !是别的插件条目(entry, 本家, 放行的家)
        && !isExcluded(entry),
    );

    const alwaysEntries: 带书名条目[] = [];
    const constantEntries: 带书名条目[] = [];
    const 命名约定排除: string[] = [];
    for (const name of new Set(names)) {
        let entries: 世界书条目形状[];
        try { entries = (await host.worldbook.entries(name)) || []; } catch { continue; }
        for (const entry of entries) {
            if (isExcluded(entry)) continue;
            记命名约定排除(entry, 命名约定排除);
            if (!acceptsEntry(entry)) continue;
            const 命中常驻 = alwaysNames.length > 0 && 命中常驻名单(entry, alwaysNames);
            const 是蓝灯 = 是常驻条目(entry);
            if (!命中常驻 && !是蓝灯) continue;
            if (是蓝灯) 检查放行锚(entry, 放行的家);
            if (命中常驻) alwaysEntries.push({ entry, 书名: name });
            else constantEntries.push({ entry, 书名: name });
        }
    }

    const seenContent = new Set<string>();
    const selected: 带书名条目[] = [];
    for (const item of [...alwaysEntries, ...constantEntries]) {
        const fp = 内容指纹(item.entry);
        if (fp && seenContent.has(fp)) continue;
        if (fp) seenContent.add(fp);
        selected.push(item);
    }

    if (selected.length === 0) {
        冲刷命名约定排除(命名约定排除);
        return { 文本: '', 条数: 0, 已发身份: new Set<string>() };
    }

    const env = await 取EJS模板环境(环境);
    const ctx = await 组装求值上下文('', 收集表格名(selected.map(a => a.entry.content)), 环境);
    const loggedMissingTables = new Set<string>();
    const lines: string[] = [];
    const 已发身份 = new Set<string>();
    for (const { entry, 书名 } of selected) {
        const label = 条目标签(entry);
        for (const table of 收集表格名([entry.content])) {
            if (!ctx.sheets.some(s => s.name === table) && !loggedMissingTables.has(table)) {
                loggedMissingTables.add(table);
                console.warn(`[彼方] 世界书条目「${label}」引用了不存在的表: ${table}，请在世界书里改成正确的表名`);
            }
        }
        const text = await 求值条目文本(entry.content, ctx, entry.content.includes('<%') ? env : null, label);
        if (!text.trim()) continue;
        lines.push(text);
        已发身份.add(条目身份(书名, entry));
    }
    冲刷命名约定排除(命名约定排除);
    return { 文本: lines.join('\n\n'), 条数: lines.length, 已发身份 };
}

const 复合人名段正则 = /[^\s·・\-—\u3000，,、；;：:（）()【】[\]「」]+(?:[·・][^\s·・\-—\u3000，,、；;：:（）()【】[\]「」]+)+/g;
const 英文复合名正则 = /[A-Za-z]{2,}(?: [A-Za-z]{2,})+/g;
const 是复合人名 = (s: string) => /[·・]/.test(s) || /^[A-Za-z]{2,}(?: [A-Za-z]{2,})+$/.test(s);
const 拆人名段 = (s: string) => s.split(/[·・\-— \u3000]/).map(x => x.trim().toLowerCase()).filter(x => x.length >= 2);

/** 条目自身是否显式声明了另一个复合人名（含同一段但全名非本人），用于阻止 布莱克·豪厄尔 → 麦克斯·布莱克 串台 */
function 条目声明他名(entry: 世界书条目形状, 命中段们: string[], 精确复合别名: string[]): boolean {
    if (精确复合别名.length === 0 || 命中段们.length === 0) return false;
    const 候选 = new Set<string>();
    for (const key of entry.strategy?.keys ?? []) {
        if (typeof key !== 'string') continue;
        const k = key.trim();
        if (是复合人名(k)) 候选.add(k.toLowerCase());
    }
    const 条目名 = String(entry.name ?? '');
    for (const m of 条目名.match(复合人名段正则) ?? []) 候选.add(m.toLowerCase());
    for (const m of 条目名.match(英文复合名正则) ?? []) 候选.add(m.toLowerCase());
    if (候选.size === 0) return false;
    // 若条目声明的复合名里包含本人复合全名（如“托尼·斯塔克”或“托尼·斯塔克人设”），明确属于本人
    for (const 复合 of 候选) {
        if (精确复合别名.some(本人 => 复合.includes(本人))) return false;
    }
    return [...候选].some(复合 => {
        const 段集 = new Set(拆人名段(复合));
        return 命中段们.some(段 => 段集.has(段));
    });
}

function 条目命中NPC(entry: 世界书条目形状, 匹配词集: Set<string>, 精确别名: string[]): boolean {
    if (!entry || !是绿灯有键(entry)) return false;
    const 精确低 = 精确别名.map(s => s.toLowerCase());
    const 精确集 = new Set(精确低);
    const 精确复合 = 精确别名.filter(是复合人名).map(s => s.toLowerCase());
    const 段命中: string[] = [];
    for (const key of entry.strategy?.keys ?? []) {
        if (typeof key === 'string') {
            const trimmedKey = key.trim().toLowerCase();
            if (!trimmedKey) continue;
            if (精确集.has(trimmedKey)) return true;
            if (匹配词集.has(trimmedKey)) 段命中.push(trimmedKey);
        }
        else if (key instanceof RegExp) {
            for (const aliasName of 精确别名) {
                try { key.lastIndex = 0; if (key.test(aliasName)) return true; } catch { /* 跳过损坏正则 */ }
            }
        }
    }
    return 段命中.length > 0 && !条目声明他名(entry, 段命中, 精确复合);
}

/** 路径二：按 NPC 名字从预建索引收集专属绿灯条目，供人设参考注入（传入次级键文本时同步校验 keys_secondary） */
async function getPersonaTextForNpc(host: 世界书宿主, npcName: unknown, alias: unknown = '', _excludeNames: string[] = [], 已注入文本 = '', 已发身份: Set<string> = new Set(), 索引: 世界书索引 = { 绿灯条目: [] }, 共用环境?: 求值环境, 次级键文本?: string) {
    const 环境 = 共用环境 ?? 彼方求值环境(host);
    const name = String(npcName ?? '').trim();
    if (!name || 收集世界书来源(host).length === 0) return '';
    const trimmedAlias = String(alias ?? '').trim();
    const 选项 = trimmedAlias ? { 曾用名: trimmedAlias } : undefined;
    const 精确别名 = 别名们(name, 选项);
    const 匹配词集 = new Set(世界书关键词们(name, 选项).map(s => s.toLowerCase()));
    const 校验文本 = typeof 次级键文本 === 'string' && 次级键文本.trim() ? 次级键文本 : '';

    const matched: 带书名条目[] = [];
    for (const { 书名: wbName, entry } of 索引.绿灯条目) {
        if (!条目命中NPC(entry, 匹配词集, 精确别名)) continue;
        if (校验文本 && !次级键通过(entry, 校验文本)) continue;
        if (已发身份.has(条目身份(wbName, entry))) continue;
        matched.push({ entry, 书名: wbName });
    }
    if (matched.length === 0) return '';

    const env = await 取EJS模板环境(环境);
    const ctx = await 组装求值上下文('', 收集表格名(matched.map(m => m.entry.content)), 环境);
    const lines: string[] = [];
    for (const { entry, 书名 } of matched) {
        const label = entry.name || entry.comment || '(未命名条目)';
        const text = await 求值条目文本(entry.content, ctx, entry.content.includes('<%') ? env : null, label);
        if (!text.trim()) continue;
        if (已注入文本 && 已注入文本.includes(text.trim())) continue;
        lines.push(text);
        已发身份.add(条目身份(书名, entry));
    }
    return lines.join('\n\n');
}

export { getActiveWorldbookText, getPersonaTextForNpc, resetWorldbookCaches, 创建本轮求值环境, 读取世界书段, 读取常驻世界书段, 建世界书索引, 次级键通过, 关键词命中 };
export type { 世界书索引 };
