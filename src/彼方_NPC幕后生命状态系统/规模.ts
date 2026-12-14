// 彼方 · 注入规模：同源统计本轮追踪数 / 卡片字数 / 世界书条与字 / 估算 token
export interface 规模数据 {
    追踪: number;
    卡片字数: number;
    世界书条数: number;
    世界书字数: number;
    估算token: number;
}

/** 建议线：仅提醒，不阻止发送、不截断 */
export const 规模建议线 = { NPC: 20, 字数: 60000 };
const CJK字符 = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/;

/** token 粗估：CJK 1 字 = 1 token，其余 4 字符 = 1 token */
export function 估算token(文本: string): number {
    let cjk = 0;
    let 其他 = 0;
    for (const ch of String(文本 ?? '')) {
        if (CJK字符.test(ch)) cjk += 1;
        else 其他 += 1;
    }
    return Math.max(1, cjk + Math.ceil(其他 / 4));
}

export function 超建议线(规模: 规模数据 | null | undefined): boolean {
    return !!规模 && (规模.追踪 > 规模建议线.NPC || 规模.卡片字数 > 规模建议线.字数);
}

export function 计算规模(材料: { 追踪: number; 卡片: Record<string, unknown>; 世界书条数: number; 世界书字数: number; 请求体: string }): 规模数据 {
    return {
        追踪: 材料.追踪,
        卡片字数: JSON.stringify(材料.卡片 ?? {}).length,
        世界书条数: 材料.世界书条数,
        世界书字数: 材料.世界书字数,
        估算token: 估算token(材料.请求体),
    };
}
