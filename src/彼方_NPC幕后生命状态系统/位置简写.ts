/** 人物列表位置简写：去掉所有人共有的「·」前缀段（至少 2 人有位置且每人至少留 1 段） */
export function 位置简写表(位置们: Record<string, unknown>): Record<string, string> {
    const 条目 = Object.entries(位置们).map(([名, 位置]) => [名, String(位置 ?? '').trim()] as const);
    const 段们 = 条目.filter(([, 位置]) => 位置).map(([, 位置]) => 位置.split('·').map(段 => 段.trim()));
    let 公共 = 0;
    if (段们.length >= 2) {
        const 最短 = Math.min(...段们.map(段 => 段.length));
        while (公共 < 最短 - 1 && 段们.every(段 => 段[公共] === 段们[0][公共])) 公共++;
    }
    return Object.fromEntries(条目.map(([名, 位置]) => [
        名,
        公共 > 0 && 位置 ? 位置.split('·').map(段 => 段.trim()).slice(公共).join('·') : 位置,
    ]));
}
