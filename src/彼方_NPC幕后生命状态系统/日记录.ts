// 彼方 · 日记录："YYYY-MM-DD|数值" 两段式当日累计（仅服务好感日涨等两段字段）。
// 受孕判定记录已扩为三段（日期|概率|次数），由生理规则专属解析；不要放宽这里的正则。
const 日记录模式 = /^(\d{3,6}-\d{2}-\d{2})\|([\d.]+)$/;

export function 读当日值(原值: unknown, 日期键: string): number | null {
    if (!日期键) return null;
    const m = String(原值 ?? '').match(日记录模式);
    if (!m || m[1] !== 日期键) return null;
    const 值 = Number(m[2]);
    return Number.isFinite(值) ? 值 : null;
}

export function 写当日值(日期键: string, 数值: string): string {
    return `${日期键}|${数值}`;
}
