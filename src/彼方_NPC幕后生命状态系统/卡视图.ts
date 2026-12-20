// 彼方 · 卡视图：将入库卡投影为发给模型的视图（纯函数），以及显式副作用层「播种回写」。
import { 不发模型的键, 废弃键, 字段分组表, 是恋爱对象, 待归档键, 待归档攒批门槛, 核心变化时刻键 } from './卡字段';
import { 立场档键, 立场档名们, 立场待重判键, 渲染立场 } from './立场规则';
import { extractPregnancyWeek, PREGNANCY_KNOWN_CONFIRMED, PREGNANCY_KNOWN_SUSPECT } from './生理规则';
import { 读取台账 } from './事务台账';
import { 区间末, 开头日期, 日差, 读日期文本 } from './剧情日期';

export type 卡 = Record<string, any>;

export interface 卡视图选项 {
    剧情时间?: string;
    精简往事?: boolean;
    隐藏生理?: boolean;
    完全隐藏生理?: boolean;
    短跨度轻流转?: boolean;
}

export interface 播种选项 {
    本轮剧情时刻?: string;
    生理开?: boolean;
    确保周期长度?: (卡: 卡) => boolean;
}

const 生理副接口隐藏键 = ['周期长度', '受孕判定记录', '哺乳期开始日期', '受孕事件'] as const;

export function 是否触发归档(待归档值: unknown, 剧情时间 = ''): boolean {
    const 条们 = String(待归档值 ?? '').split(/[；;\n]/).map(s => s.trim()).filter(Boolean);
    if (条们.length === 0) return false;
    if (条们.length >= 待归档攒批门槛) return true;
    const 今天 = 读日期文本(区间末(剧情时间));
    if (!今天) return false;
    return 条们.some(条 => {
        const 头 = 开头日期(条);
        return !!(头 && (日差(今天, 头.日期) ?? 0) > 0);
    });
}

/** 角色当前核心状态（位置/当前在做/当前状态）实际停驻的剧情时刻；未记核心变化时刻的老卡回退「最后剧情时刻」 */
export function 状态基准时刻(卡: 卡 | null | undefined): string {
    if (!卡 || typeof 卡 !== 'object') return '';
    const 核心 = 区间末(String(卡[核心变化时刻键] ?? '').trim());
    return 核心 || String(卡['最后剧情时刻'] ?? '').trim();
}

export function 卡已跨天(卡: 卡 | null | undefined, 剧情时间 = ''): boolean {
    if (!卡 || typeof 卡 !== 'object') return false;
    const 今天 = 读日期文本(区间末(剧情时间));
    const 卡日 = 读日期文本(String(卡['最后剧情时刻'] ?? ''));
    return !!(今天 && 卡日 && (日差(今天, 卡日) ?? 0) > 0);
}

/** 纯函数：入库卡 → 发给模型的卡，不修改入参 */
export function 卡视图(卡: 卡, 选项: 卡视图选项 = {}): 卡 {
    const 出: 卡 = { ...卡 };
    if (出['未完成事项'] !== undefined)
        出['未完成事项'] = 读取台账(出['未完成事项']);
    for (const 键 of 不发模型的键())
        delete 出[键];
    for (const 键 of 废弃键)
        delete 出[键];
    if (!是恋爱对象(出)) {
        for (const 键 of 字段分组表['恋爱'] ?? [])
            delete 出[键];
    }

    const 状态时刻 = 状态基准时刻(卡);
    if (状态时刻) 出['最后剧情时刻'] = 状态时刻;

    const 视图时间 = 选项.剧情时间 ?? '';
    if (出[待归档键] !== undefined && !是否触发归档(出[待归档键], 视图时间))
        delete 出[待归档键];
    if (选项.精简往事 && 出[待归档键] === undefined)
        delete 出['往事'];

    if (!是恋爱对象(卡) && String(卡?.[立场待重判键] ?? '').trim() !== '是') {
        const 当前档 = String(卡?.[立场档键] ?? '').trim();
        if (当前档 && 立场档名们.includes(当前档)) {
            const 立场文 = 渲染立场(卡, 视图时间);
            if (立场文)
                出['对主角立场'] = 立场文;
        }
    }

    if (选项.完全隐藏生理) {
        for (const 键 of [...(字段分组表['生理'] ?? []), ...生理副接口隐藏键]) delete 出[键];
        delete 出['身体参考'];
    } else if (选项.隐藏生理) {
        const 孕期中 = String(卡?.['生理周期'] ?? '').includes('孕期');
        const 知晓 = String(卡?.['怀孕知晓'] ?? '').trim();
        const 留摘要 = !孕期中 || 知晓 === PREGNANCY_KNOWN_CONFIRMED;
        for (const 键 of [...(字段分组表['生理'] ?? []), ...生理副接口隐藏键]) {
            if (留摘要 && (键 === '生理周期' || 键 === '周期影响')) continue;
            delete 出[键];
        }
        if (孕期中 && 知晓 === PREGNANCY_KNOWN_CONFIRMED) {
            const 孕周 = extractPregnancyWeek(卡?.['生理周期']);
            出['身体参考'] = 孕周 !== null ? `已确认怀孕（约${孕周}周）` : '已确认怀孕';
        } else if (孕期中 && 知晓 === PREGNANCY_KNOWN_SUSPECT) 出['身体参考'] = '疑似怀孕';
    }

    if (选项.短跨度轻流转) {
        delete 出['言行习惯'];
        delete 出['出生日期'];
        if (Array.isArray(出['未完成事项'])) {
            const 进行中 = 出['未完成事项']
                .filter((t: any) => t?.状态 === '进行中')
                .map((t: any) => {
                    const 副本 = { ...t };
                    delete 副本['依据'];
                    return 副本;
                });
            if (进行中.length > 0) 出['未完成事项'] = 进行中;
            else delete 出['未完成事项'];
        }
    }

    return 出;
}

/** 显式副作用层：补齐「最后剧情时刻」与「周期长度」并写回原卡，返回被写回的键名列表 */
export function 播种回写(原卡: 卡, 选项: 播种选项 = {}): string[] {
    const 写回的: string[] = [];
    if (选项.本轮剧情时刻 && !String(原卡['最后剧情时刻'] ?? '').trim()) {
        原卡['最后剧情时刻'] = 选项.本轮剧情时刻;
        写回的.push('最后剧情时刻');
    }
    if (选项.生理开 && 选项.确保周期长度) {
        const 副本: 卡 = { ...原卡 };
        if (选项.确保周期长度(副本) && 副本['周期长度'] !== undefined) {
            原卡['周期长度'] = 副本['周期长度'];
            写回的.push('周期长度');
        }
    }
    return 写回的;
}
