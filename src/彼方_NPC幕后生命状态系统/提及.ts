// 彼方 · 名字提及记录（纯函数，不依赖平台）
//
// ── 它解决什么 ──
//
//  之后要按活跃度给 NPC 分档（远档不必每轮返回、注入表里只占一行），
//  而分档要一个前置数据：**谁最后一次在第几层出现过**。以前没有任何地方存它 ——
//  `更新输入.ts` 每轮按名字算过一次 `inSceneHint`，只当提示发给模型，算完就丢。
//
// ── 怎么记 ──
//
//  每次自动/手动更新落盘前，对本轮分析的那几条 AI 回复（过滤后的正文）做名字匹配，
//  命中就把该 NPC 卡上的隐藏键「最后提及楼层」写成命中的最大楼层号。
//  名字匹配复用 `聊天取料.名字出现`（单字名要求两侧不是字母），并认「曾用名」。
//
// ── 已知的偏差（有意接受）──
//
//  「被提到」≠「出场」（规则 5 把这两件事分开）：回忆、谈论也会命中，所以会**多算**。
//  用在分档上，多算 = 错升一档 = 多花一点开销；少算 = 错降一档 = 状态停住不更新。
//  多算是安全方向，所以不让模型判断（那样更准，但又回到"靠模型"）。
//
// ── 楼层回退 ──
//
//  这个键跟着卡进楼层快照：删楼 / 重 roll 回到旧快照，它也一起回到旧值。
//  楼层被删、编号前移后，旧值可能比本轮锚点还大 —— 没命中时把它夹到锚点以内。
//
// ── 没记录过的卡：从本轮起算（2026-11-22 分档批）──
//
//  卡上没有这个键（存量卡、手动建档还没出场）或值不合法时，写成本轮锚点 = "从现在开始计时"。
//  不这样做的话，升级前就久未出场的 NPC 永远拿不到这个键，也就永远不会被分到远档。
//  代价是：它的值在第一次真正被提到之前，表示的是"开始记录的楼层"，不是"被提到的楼层"。
//  对分档无害 —— 起算后要再过「远档楼层数」层没被提到才会降档。

import { 名字出现 } from './聊天取料';

/** 卡上的隐藏键名（角色见 卡字段.ts 的 角色例外：持久化、不进轨迹、不发模型） */
export const 提及键 = '最后提及楼层';

/** 只用到楼层号和正文 */
export type 提及楼层 = { message_id: number; message?: string };

/** 这张卡认哪些名字：键名本身 + 曾用名（可能写了多个） */
export function 别名们(名: string, 卡: Record<string, any> | undefined): string[] {
    const 曾用 = String(卡?.['曾用名'] ?? '')
        .split(/[、,，；;/|]/)
        .map(项 => 项.trim())
        .filter(Boolean);
    return [...new Set([String(名 ?? '').trim(), ...曾用].filter(Boolean))];
}

/**
 * 给每张卡写上「最后提及楼层」。**不改入参**：只有值变了的卡才换成新对象。
 *
 * @param NPC    名字 → 卡（通常是 applyUpdate 之后、落盘之前的 newData.NPC）
 * @param 回复们 本轮分析的那几条 AI 回复
 * @param 过滤   正文过滤器（与 更新输入.ts 用同一个，思维链/隐藏标签里的名字不算）
 * @returns 新的 NPC 表，以及本轮被提到的名字（按 NPC 键名）
 */
export function 记录提及(
    NPC: Record<string, any>,
    回复们: readonly 提及楼层[],
    过滤: (文本: string) => string,
): { NPC: Record<string, any>; 提及: string[] } {
    const 楼层们 = (回复们 ?? []).filter(楼 => Number.isFinite(楼?.message_id));
    if (楼层们.length === 0)
        return { NPC, 提及: [] };
    const 锚点 = Math.max(...楼层们.map(楼 => 楼.message_id));
    const 文本们 = 楼层们.map(楼 => ({ 楼层: 楼.message_id, 文: 过滤(String(楼.message ?? '')) }));

    const 出: Record<string, any> = { ...NPC };
    const 提及: string[] = [];
    for (const [名, 卡] of Object.entries(NPC ?? {})) {
        const 名们 = 别名们(名, 卡);
        let 最近: number | null = null;
        for (const { 楼层, 文 } of 文本们) {
            if (名们.some(n => 名字出现(文, n)))
                最近 = 最近 === null ? 楼层 : Math.max(最近, 楼层);
        }
        const 旧 = Number(卡?.[提及键]);
        const 旧合法 = 卡?.[提及键] !== undefined && 卡?.[提及键] !== null && Number.isFinite(旧) && 旧 >= 0;
        let 新值: number;
        if (最近 !== null) {
            新值 = 最近;
            提及.push(名);
        }
        else if (旧合法) {
            新值 = Math.min(旧, 锚点);
        }
        else {
            新值 = 锚点; // 没记录过 / 值不合法：从本轮起算（见文件头）
        }
        if (!旧合法 || 新值 !== 旧)
            出[名] = { ...卡, [提及键]: 新值 };
    }
    return { NPC: 出, 提及 };
}
