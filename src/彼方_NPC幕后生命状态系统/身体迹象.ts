// 彼方 · 身体迹象（纯函数：按孕周/周期日算注入用的身体事实）
const 人类孕程 = 40;
const 孕期分档: [number, string][] = [
    [人类孕程 - 3, '临近预产期, 肚子沉, 睡不安稳'],
    [28, '肚子明显隆起, 行动变慢, 容易腰酸'],
    [16, '小腹开始隆起'],
    [13, '孕吐减轻, 胃口回来了'],
    [6, '恶心反胃, 嗜睡, 胸口胀痛'],
    [4, '月经推迟了'],
];
export function 孕期迹象(孕周: number, 孕程周数: number | null = null): string {
    const 等效 = (孕周 / (孕程周数 ?? 人类孕程)) * 人类孕程;
    return 孕期分档.find(([线]) => 等效 >= 线)?.[1] ?? '';
}
export function 周期迹象(日: number, 周期长度: number): string {
    if (日 >= 1 && 日 <= 2) return '经期第一二天, 腹痛乏力';
    if (日 >= 3 && 日 <= 5) return '经期中';
    return 周期长度 > 0 && 日 >= 周期长度 - 2 && 日 <= 周期长度 ? '经前几天, 容易烦躁、胸胀' : '';
}
export function 身体迹象(卡: Record<string, any>): string {
    const 周期 = String(卡?.['生理周期'] ?? '');
    const 孕 = 周期.match(/孕期\s*孕\s*(\d+)\s*周/);
    if (孕) {
        const n = Number(String(卡?.['孕程周数'] ?? '').trim());
        return 孕期迹象(+孕[1], Number.isFinite(n) && Math.floor(n) >= 1 ? Math.floor(n) : null);
    }
    if (周期.includes('哺乳期')) return '';
    const 日 = 周期.match(/Day\s*(\d+)\s*\/\s*(\d+)/i);
    return 日 ? 周期迹象(+日[1], +日[2]) : '';
}
