// 彼方 · 「知情」条目格式校验与面板拆解（纯函数）
export const 知情状态 = ['知道', '察觉', '不知道'] as const;
export const 知情来源类 = ['亲历', '听X说', '推测', '传闻'] as const;
const 来源开头 = /^(亲历|推测|传闻|听[^，,：:（）()]{1,12}说)(?=\s*(?:[：:，,]|$))/;
const 条目正则 = /^(.+?)[：:]\s*(不知道|知道|察觉)\s*([\s\S]*)$/;
const 括号正则 = /^[（(]([\s\S]*)[）)]$/;

export type 知情解析 = { 事: string; 状态: string; 来源: string | null; 合格: boolean; 原因?: string };
/** 面板展示用：拆成 事 / 状态 / 括注，不判合格 */
export function 知情展示(条: unknown): { 事: string; 状态: string; 括注: string } {
    const 文 = String(条 ?? '').trim();
    const m = 文.match(条目正则);
    if (!m) return { 事: 文, 状态: '', 括注: '' };
    const 余 = m[3].trim();
    const 括 = 余.match(括号正则);
    return { 事: m[1].trim(), 状态: m[2], 括注: 括 ? 括[1].trim() : 余 };
}
/** 落库校验：解析一条「事：状态（来源：细节）」 */
export function 解析知情条目(条: string): 知情解析 {
    const 文 = String(条 ?? '').trim();
    const m = 文.match(条目正则);
    if (!m) return { 事: 文, 状态: '', 来源: null, 合格: false, 原因: '不是「事：知道/察觉/不知道（来源）」的格式' };
    const [, 事, 状态, 余] = m;
    const 余文 = 余.trim();
    let 括号内: string | null = null;
    if (余文) {
        const 括 = 余文.match(括号正则);
        if (!括) return { 事, 状态, 来源: null, 合格: false, 原因: '状态后面只能跟一对括号' };
        括号内 = 括[1].trim();
    }
    const 来源 = 括号内 ? (括号内.match(来源开头)?.[1] ?? null) : null;
    if (状态 === '不知道' || 来源) return { 事, 状态, 来源, 合格: true };
    return { 事, 状态, 来源: null, 合格: false, 原因: `「${状态}」必须写来源（亲历/听某人说/推测/传闻）` };
}
