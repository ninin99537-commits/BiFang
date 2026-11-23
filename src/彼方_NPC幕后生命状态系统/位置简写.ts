/**
 * 人物列表里的位置: 去掉**所有人共有**的开头几段(按「·」切), 只是显示。
 *
 * 真机(2026-11-22, 5 人): 位置全以同一个「某某社区·」开头, 列表一截断就只剩
 * 「某某社区·北区…」「某某社区·中心…」, 真正有区别的部分被截掉了。
 *
 * - 至少两个人有位置才比较; 每个人至少留一段(不会把某人的位置删空);
 * - 有一个人不带这个开头, 就一段都不去;
 * - 完整位置仍在详情页与悬停提示里。
 */
export function 位置简写表(位置们: Record<string, unknown>): Record<string, string> {
    const 条目 = Object.entries(位置们).map(([名, 位置]) => [名, String(位置 ?? '').trim()] as const);
    const 段们 = 条目.filter(([, 位置]) => 位置).map(([, 位置]) => 位置.split('·').map(段 => 段.trim()));
    let 公共 = 0;
    if (段们.length >= 2) {
        const 最短 = Math.min(...段们.map(段 => 段.length));
        while (公共 < 最短 - 1 && 段们.every(段 => 段[公共] === 段们[0][公共]))
            公共++;
    }
    return Object.fromEntries(条目.map(([名, 位置]) => [
        名,
        公共 > 0 && 位置 ? 位置.split('·').map(段 => 段.trim()).slice(公共).join('·') : 位置,
    ]));
}
