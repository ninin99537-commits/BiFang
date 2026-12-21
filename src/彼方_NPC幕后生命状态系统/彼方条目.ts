// 彼方 · 世界书条目身份识别、命名常量与 ACU 屏蔽词净化。

const BIFANG_ENTRY_CONTENT_PREFIX = '[彼方 · 幕后NPC状态]';
const BIFANG_WORLDBOOK_ENTRY_NAME = '【彼方】NPC幕后生活';
const BIFANG_HEAD_ENTRY_NAME = '【彼方】角色信息明细·开始';
const BIFANG_TAIL_ENTRY_NAME = '【彼方】角色信息明细·结束';
const BIFANG_NAME_PREFIX = '【彼方】';
const BIFANG_ROLE_KEY = 'bifangRole';
const 明细开始标记 = '——角色信息明细开始——';
const 明细结束标记 = '——角色信息明细结束——';
const ACU_BLOCKED_KEYWORDS = ['规则', '思维链', 'cot', 'MVU', 'mvu', '变量', '状态', 'Status', 'Rule', 'rule', '检定', '判断', '叙事', '文风', 'InitVar', '格式'];

interface 世界书条目形状 {
    name?: string;
    comment?: string;
    key?: string | string[];
    enabled?: boolean;
    disable?: boolean;
    content?: string;
    strategy?: {
        type?: string;
        keys?: Array<string | RegExp>;
        keys_secondary?: { logic?: string; keys?: Array<string | RegExp> };
    };
    extra?: Record<string, unknown>;
}

type 条目角色 = '明细' | '概要' | '头' | '尾';

function 取条目角色(entry: 世界书条目形状 | null | undefined): 条目角色 | undefined {
    const 值 = entry?.extra?.[BIFANG_ROLE_KEY];
    return 值 === '明细' || 值 === '概要' || 值 === '头' || 值 === '尾' ? 值 : undefined;
}

/** 严格版：extra 标记 / 正文前缀 / 概要名 / 备注，用于删除、归一与身份认领 */
function isBifangEntry(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    if (entry.extra?.bifang === true)
        return true;
    const 正文 = String(entry.content || '').trim();
    return 正文.startsWith(BIFANG_ENTRY_CONTENT_PREFIX)
        || entry.name === BIFANG_WORLDBOOK_ENTRY_NAME
        || entry.comment === BIFANG_WORLDBOOK_ENTRY_NAME;
}

/** 含存量无 role 的彼方常驻条（向后兼容） */
function 是概要条(entry: 世界书条目形状 | null | undefined): boolean {
    if (!isBifangEntry(entry))
        return false;
    const 角色 = 取条目角色(entry);
    return 角色 === '概要' || 角色 === undefined;
}

/** 宽松版（仅用于收集侧排除，禁用于删除路径）：额外按前缀与头尾标记兜底 */
function 是彼方条目_宽松(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    if (isBifangEntry(entry) || 是明细头或尾(entry))
        return true;
    return String(entry.name ?? '').startsWith(BIFANG_NAME_PREFIX)
        || String(entry.comment ?? '').startsWith(BIFANG_NAME_PREFIX);
}

/** 因命名约定（【彼方】前缀）被收集侧排除的非插件用户条目 */
function 是命名约定排除(entry: 世界书条目形状 | null | undefined): boolean {
    return 是彼方条目_宽松(entry) && !isBifangEntry(entry) && !是明细头或尾(entry);
}

function 是明细头(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    return 取条目角色(entry) === '头'
        || entry.name === BIFANG_HEAD_ENTRY_NAME
        || String(entry.content ?? '').trimStart().startsWith(明细开始标记);
}

function 是明细尾(entry: 世界书条目形状 | null | undefined): boolean {
    if (!entry)
        return false;
    return 取条目角色(entry) === '尾'
        || entry.name === BIFANG_TAIL_ENTRY_NAME
        || String(entry.content ?? '').trimEnd().endsWith(明细结束标记);
}

function 是明细头或尾(entry: 世界书条目形状 | null | undefined): boolean {
    return 是明细头(entry) || 是明细尾(entry);
}

function isLegacyBifangEntry(entry: 世界书条目形状 | null | undefined): boolean {
    return isBifangEntry(entry) && 取条目角色(entry) === undefined;
}

function sanitizeBifangEntryName(currentName: unknown): string {
    const name = String(currentName || '').trim();
    const lower = name.toLowerCase();
    return ACU_BLOCKED_KEYWORDS.some(keyword => lower.includes(keyword.toLowerCase())) ? BIFANG_WORLDBOOK_ENTRY_NAME : name;
}

export { ACU_BLOCKED_KEYWORDS, BIFANG_ENTRY_CONTENT_PREFIX, BIFANG_HEAD_ENTRY_NAME, BIFANG_NAME_PREFIX, BIFANG_ROLE_KEY, BIFANG_TAIL_ENTRY_NAME, BIFANG_WORLDBOOK_ENTRY_NAME, isBifangEntry, isLegacyBifangEntry, sanitizeBifangEntryName, 取条目角色, 明细开始标记, 明细结束标记, 是彼方条目_宽松, 是命名约定排除, 是明细头, 是明细头或尾, 是明细尾, 是概要条 };
export type { 世界书条目形状, 条目角色 };
