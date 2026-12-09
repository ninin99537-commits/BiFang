// 彼方 · 快照迁移：v2 及更早 → v3 的纯规划层（只算不写，IO 在 快照.ts）。

export interface 迁移项 {
    楼层: number;
    已处理楼层: number;
    数据: 迁移数据;
}

export interface 迁移数据 {
    名单: string[];
    NPC: Record<string, Record<string, any>>;
    统计: { 更新次数: number; 最后更新: number };
    剧情时间: string;
    版本?: number;
}

export interface 迁移规划 {
    清空层: number;
    项们: 迁移项[];
    丢弃: number;
}

/** 纯函数：旧结构 → 迁移规划（历史快照换算楼层 + 当前状态挂最后 AI 楼层 + 同层去重升序）。 */
export function 规划迁移(旧数据: Record<string, any>, AI楼层们: number[]): 迁移规划 {
    const 清空层 = typeof 旧数据?.清空层 === 'number' ? 旧数据.清空层 : 0;
    const 项们: 迁移项[] = [];
    let 丢弃 = 0;

    const 楼层自层数 = (层数: unknown): number | null => {
        const 下标 = (typeof 层数 === 'number' ? 层数 : 0) - 1;
        return 下标 >= 0 && 下标 < AI楼层们.length ? AI楼层们[下标] : null;
    };

    const 归一 = (源: Record<string, any>): 迁移数据 => {
        const 统计源 = 源?.统计;
        return {
            名单: Array.isArray(源?.名单) ? 源.名单 : [],
            NPC: (源?.NPC && typeof 源.NPC === 'object' ? 源.NPC : {}) as Record<string, Record<string, any>>,
            统计: {
                更新次数: typeof 统计源?.更新次数 === 'number' ? 统计源.更新次数 : 0,
                最后更新: typeof 统计源?.最后更新 === 'number' ? 统计源.最后更新 : 0,
            },
            剧情时间: typeof 源?.剧情时间 === 'string' ? 源.剧情时间 : '',
        };
    };

    for (const 旧 of (Array.isArray(旧数据?.快照) ? 旧数据.快照 : [])) {
        if (!旧 || typeof 旧 !== 'object') {
            丢弃 += 1;
            continue;
        }
        const 楼层 = 楼层自层数(旧.层数);
        if (楼层 === null) {
            丢弃 += 1;
            continue;
        }
        项们.push({ 楼层, 已处理楼层: 楼层, 数据: 归一(旧) });
    }

    const npc = 旧数据?.NPC;
    if (npc && typeof npc === 'object' && Object.keys(npc).length > 0 && AI楼层们.length > 0) {
        const 最后楼层 = AI楼层们[AI楼层们.length - 1];
        项们.push({ 楼层: 最后楼层, 已处理楼层: 最后楼层, 数据: 归一(旧数据) });
    }

    const 按楼层 = new Map<number, 迁移项>();
    for (const 项 of 项们)
        按楼层.set(项.楼层, 项);

    return {
        清空层,
        项们: [...按楼层.values()].sort((a, b) => a.楼层 - b.楼层),
        丢弃,
    };
}

/** 纯函数：返回超出上限的最老楼层号（升序）。 */
export function 超出上限的楼层(楼层们: number[], 上限: number): number[] {
    return 上限 <= 0 || 楼层们.length <= 上限 ? [] : 楼层们.slice(0, 楼层们.length - 上限);
}
