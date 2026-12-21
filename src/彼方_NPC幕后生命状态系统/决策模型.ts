// 彼方 · 可选 Gemini Decisions API 决策模型层（多 Key 轮询与冷却故障切换 + 前置语义路由 + 后置防全知质检）
import { klona } from 'klona';
import { 是休眠, 是已故, 生理已检键 } from './卡字段';
import { PHYSIO_FIELDS } from './生理规则';
import { 调用决策接口, type 决策答案项 } from '../共用/决策接口';

export {
    重置决策密钥状态,
    是否Google决策域,
    解析决策密钥池,
    掩码密钥,
    规范化决策地址,
    调用决策接口,
    测试决策接口,
} from '../共用/决策接口';
export type {
    决策答案项,
    决策调用选项,
    决策调用结果,
    决策测试明细,
    决策测试结果,
} from '../共用/决策接口';

export const 防全知审查字段 = [
    '当前在做',
    '当前状态',
    '位置',
    '接下来想做',
    '当前目标',
    '心事',
    '知情',
    '近期关键事件',
    '主动交汇',
    '未完成事项',
    '人际关系',
    '往事',
    '衣物/随身物',
    '伤势/体力',
    '暗线账本', '异常痕迹', '资源/筹码',
] as const;

export type 防全知审查字段名 = (typeof 防全知审查字段)[number];

export type 在场判定值 = '在场' | '仅提及' | '远端联络' | '未出场';

export interface 前置决策结果 {
    时间跨度?: { 档: '短' | '中' | '长' | '无'; 置信度: number };
    含性行为或生理转折?: { 是: boolean; 概率: number; 置信度: number };
    有新重要角色出场?: { 是: boolean; 概率: number; 置信度: number };
    有新承诺?: { 是: boolean; 概率: number; 置信度: number };
    有角色死亡?: { 是: boolean; 概率: number; 置信度: number };
    /** 本轮名字命中者经语义复核后的真实在场情况（仅收录高置信度判定） */
    在场判定?: Record<string, 在场判定值>;
    /** 休眠角色中被正文间接牵动、应恢复追踪的名单 */
    语义唤醒?: string[];
    /** 仅组织命中的保密关联复核结果：可接触=false 表示高置信度判定接触不到，应剔除 */
    保密接触判定?: Array<{ 名: string; 标题: string; 可接触: boolean }>;
    跳过生理副接口: boolean;
    跳过生理副接口原因?: string;
    跨度补强文本?: string;
    使用密钥掩码?: string;
    耗时ms: number;
}

export interface 防全知命中项 {
    npc: string;
    field: string;
    oldValue: unknown;
    newValue: unknown;
    概率: number;
    置信度: number;
}

export interface 防全知质检结果 {
    审查数: number;
    高冲击复核数?: number;
    命中: 防全知命中项[];
    高冲击命中?: Array<{ 键: string; npc: string; 类型: string; 概率: number; 置信度: number }>;
    使用密钥掩码?: string;
    耗时ms: number;
}

function 存在未初始化生理角色(currentCards: Record<string, any> | null | undefined): boolean {
    for (const card of Object.values(currentCards ?? {})) {
        if (!card || typeof card !== 'object' || 是已故(card) || 是休眠(card)) continue;
        const 有生理 = PHYSIO_FIELDS.some(f => card[f] !== undefined && card[f] !== null && String(card[f] ?? '').trim() !== '');
        const 已判 = String(card[生理已检键] ?? '').trim();
        if (!有生理 && 已判 !== '是' && 已判 !== '不适用') return true;
    }
    return false;
}

export async function 执行前置决策路由(params: {
    settings: any;
    reply: string;
    currentStoryTime?: string;
    tracked: string[];
    inSceneHint: string[];
    /** 需优先排入在场判定名额的候选（如复合名中的单字拆段命中） */
    优先在场候选?: string[];
    currentCards: Record<string, any>;
    storySpanResult: { 小时: number; 档: '短' | '中' | '长'; 文本: string } | null;
    autoTrack: boolean;
    生理走副接口: boolean;
    /** 尚处于自动休眠、可被语义牵动唤醒的候选（由调用方挑好并带旧状态线索） */
    休眠候选?: Array<{ 名: string; 线索?: string }>;
    /** 烟火保密联动里「仅组织命中」的模糊关联候选 */
    保密候选?: Array<{ 名: string; 标题: string; 组织?: string; 身份?: string }>;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
}): Promise<前置决策结果 | null> {
    // 单次请求题数预算 15：基础 5 题 + 在场判定 ≤5 + 休眠唤醒 ≤4 + 保密接触复核 ≤4
    const 剩余题额 = Math.max(0, 15 - 5);
    const 优先候选 = (params.优先在场候选 ?? []).map(x => String(x ?? '').trim()).filter(Boolean);
    const 常规候选 = (params.inSceneHint ?? []).map(x => String(x ?? '').trim()).filter(Boolean);
    const 在场候选 = [...new Set([...优先候选, ...常规候选])].slice(0, Math.min(5, 剩余题额));
    const 休眠候选 = (params.休眠候选 ?? [])
        .filter(x => x && String(x.名 ?? '').trim())
        .slice(0, Math.min(4, Math.max(0, 剩余题额 - 在场候选.length)));
    const 保密候选 = (params.保密候选 ?? [])
        .filter(x => x && String(x.名 ?? '').trim() && String(x.标题 ?? '').trim())
        .slice(0, Math.min(4, Math.max(0, 剩余题额 - 在场候选.length - 休眠候选.length)));
    const inputLines = [
        `【上次剧情时间】${params.currentStoryTime || '(未知)'}`,
        `【已追踪NPC】${params.tracked.length > 0 ? params.tracked.join('、') : '(无)'}`,
        `【本轮提及名字】${params.inSceneHint.length > 0 ? params.inSceneHint.join('、') : '(无)'}`,
        `【本轮正文回复】\n${String(params.reply ?? '').trim()}`,
    ];
    if (休眠候选.length > 0) {
        inputLines.push(`【休眠角色候选（可能被正文间接牵动）】\n${休眠候选.map((x, i) => `#${i}｜${x.名}${x.线索 ? `｜${x.线索}` : ''}`).join('\n')}`);
    }
    if (保密候选.length > 0) {
        inputLines.push(`【烟火保密联动·仅组织命中候选（需复核是否有接触可能）】\n${保密候选.map((x, i) => `#${i}｜${x.标题}｜关联人物：${x.名}${x.组织 ? `｜涉事组织：${x.组织}` : ''}${x.身份 ? `｜身份线索：${x.身份}` : ''}`).join('\n')}`);
    }
    const input = inputLines.join('\n');

    const questions: Record<string, any> = {
        time_span: {
            type: 'choice',
            instructions: '判断【本轮正文回复】隐含或明示的剧情时间推进跨度（相比上次剧情时间或本轮开头）。',
            criteria: {
                none: '几乎没有时间推进，或无法判断任何时间流逝',
                short: '几分钟到约 2 小时以内（同一场景或相邻短时段）',
                medium: '约 2 小时到 3 天以内（跨时段、睡了一觉、次日或隔天）',
                long: '3 天以上（数日、数周、数月或更长时间跳跃）',
            },
        },
        physio_event: {
            type: 'noul',
            instructions: '判断【本轮正文回复】是否明确描写了性行为/亲密体液接触，或女性生理转折（如验孕/怀疑怀孕/确认怀孕/流产/分娩/断奶/初潮/停经/更换持续避孕措施）。',
            criteria: {
                true_description: '正文明确写了性行为、亲密性接触，或明确出现怀孕/验孕/分娩/流产/哺乳断奶/避孕变化等生理转折',
                false_description: '正文仅为普通对话、日常、战斗或非性亲密互动，无上述性行为或生理转折',
            },
        },
        new_major_npc: {
            type: 'noul',
            instructions: '判断【本轮正文回复】中是否出现不在【已追踪NPC】名单内、且带有明确姓名并实际出场互动的新重要角色（排除一次性路人/店员）。',
            criteria: {
                true_description: '有不在已追踪名单中的具名角色实际出场、对话或行动，且具备持续剧情作用',
                false_description: '没有新的具名重要角色出场，或只出现了已追踪角色与一次性功能路人',
            },
        },
        new_promise: {
            type: 'noul',
            instructions: '判断【本轮正文回复】中是否产生了新的明确约定、承诺、委托或待办事项。',
            criteria: {
                true_description: '角色之间定下了新的具体约定、承诺、委托或明确计划要办的事',
                false_description: '没有产生新的明确约定或待办承诺',
            },
        },
        character_death: {
            type: 'noul',
            instructions: '判断【本轮正文回复】中是否明确确认有已命名角色死亡（仅昏迷、重伤或失联不算）。',
            criteria: {
                true_description: '正文明确确认某具名角色已经死亡',
                false_description: '无人确认死亡，或仅为受伤、昏迷、失联或口头威胁',
            },
        },
    };
    在场候选.forEach((名, i) => {
        questions[`present_${i}`] = {
            type: 'choice',
            instructions: `判断【本轮提及名字】中的「${名}」在本轮正文里的实际存在形式。`,
            criteria: {
                in_scene: '本人真正在当前场景中出场、互动或可被现场看见',
                mentioned_only: '仅在对话、回忆或转述中被提起名字，本人并未到场',
                remote_contact: '通过电话、传信、术法等远端联络知晓通话内容，但本人不在现场',
                not_present: '正文中并未出现或提及该角色（仅出现同字普通词汇、误匹配或无关字眼）',
            },
        };
    });
    休眠候选.forEach(({ 名, 线索 }, i) => {
        questions[`wake_${i}`] = {
            type: 'noul',
            instructions: `判断【本轮正文回复】是否通过代称、组织、地点事件或明确牵连，间接牵动了处于休眠的 NPC「${名}」${线索 ? `（休眠前状态：${线索}）` : ''}，需要恢复对其的追踪。`,
            criteria: {
                true_description: `正文通过代称、组织、地点事件、他人转述或明确牵连，实质牵动了休眠 NPC「${名}」的处境/关系/计划，应恢复追踪`,
                false_description: `正文与该休眠 NPC「${名}」无实质牵连，或只是泛泛提及不相干的同名/同类事物`,
            },
        };
    });
    保密候选.forEach(({ 名, 标题, 组织 }, i) => {
        questions[`org_access_${i}`] = {
            type: 'noul',
            instructions: `判断关联人物「${名}」按其身份、层级与处境，是否真有可能接触到保密事件「${标题}」${组织 ? `（涉事组织：${组织}）` : ''}的保密动向。只是同属一个组织或语料里出现组织名，不等于能接触该机密。`,
            criteria: {
                true_description: `按其身份/层级/岗位，有现实渠道或理由接触到保密事件「${标题}」的动向`,
                false_description: `仅同组织、同地域或泛泛关联，按身份/层级判断几乎不可能接触到该保密事件的具体动向`,
            },
        };
    });

    const res = await 调用决策接口({
        settings: params.settings,
        input,
        questions,
        signal: params.signal,
        fetchFn: params.fetchFn,
    });
    if (!res) return null;

    const aSpan = res.answers['time_span'];
    const aPhysio = res.answers['physio_event'];
    const aNewNpc = res.answers['new_major_npc'];
    const aPromise = res.answers['new_promise'];
    const aDeath = res.answers['character_death'];

    const 跨度映射: Record<string, '短' | '中' | '长' | '无'> = {
        short: '短', medium: '中', long: '长', none: '无',
        短: '短', 中: '中', 长: '长', 无: '无',
    };
    const rawTier = String(aSpan?.choice ?? '').trim();
    const spanTier: '短' | '中' | '长' | '无' = 跨度映射[rawTier] ?? '无';
    const spanConf = typeof aSpan?.confidence === 'number' ? aSpan.confidence : 0;

    const toNoul = (ans?: 决策答案项) => {
        if (!ans || typeof ans.noul !== 'number') return undefined;
        const conf = typeof ans.confidence === 'number' ? ans.confidence : 0;
        return { 是: ans.noul >= 0.75 && conf >= 0.7, 概率: ans.noul, 置信度: conf };
    };

    const 含性行为或生理转折 = toNoul(aPhysio);
    const 有新重要角色出场 = toNoul(aNewNpc);
    const 有新承诺 = toNoul(aPromise);
    const 有角色死亡 = toNoul(aDeath);

    const 在场判定: Record<string, 在场判定值> = {};
    在场候选.forEach((名, i) => {
        const ans = res.answers[`present_${i}`];
        if (!ans || typeof ans !== 'object' || typeof ans.choice !== 'string') return;
        const conf = typeof ans.confidence === 'number' ? ans.confidence : 0;
        if (!(conf >= 0.75)) return;
        const choice = ans.choice.trim();
        const 判定: 在场判定值 | '' = choice === 'in_scene' ? '在场'
            : choice === 'mentioned_only' ? '仅提及'
                : choice === 'remote_contact' ? '远端联络'
                    : choice === 'not_present' ? '未出场' : '';
        if (判定) 在场判定[名] = 判定;
    });

    const 语义唤醒: string[] = [];
    休眠候选.forEach(({ 名 }, i) => {
        const ans = res.answers[`wake_${i}`];
        if (!ans || typeof ans !== 'object' || typeof ans.noul !== 'number' || !Number.isFinite(ans.noul)) return;
        const conf = typeof ans.confidence === 'number' ? ans.confidence : 0;
        if (ans.noul >= 0.8 && conf >= 0.75) 语义唤醒.push(名);
    });

    const 保密接触判定: Array<{ 名: string; 标题: string; 可接触: boolean }> = [];
    保密候选.forEach(({ 名, 标题 }, i) => {
        const ans = res.answers[`org_access_${i}`];
        if (!ans || typeof ans !== 'object' || typeof ans.noul !== 'number' || !Number.isFinite(ans.noul)) return;
        const conf = typeof ans.confidence === 'number' ? ans.confidence : 0;
        if (conf < 0.7) return;
        if (ans.noul <= 0.35) 保密接触判定.push({ 名, 标题, 可接触: false });
        else if (ans.noul >= 0.65) 保密接触判定.push({ 名, 标题, 可接触: true });
    });

    let 跨度补强文本: string | undefined;
    if (
        (params.storySpanResult === null && spanConf >= 0.75 && spanTier !== '无')
        || (params.storySpanResult?.档 === '短' && spanConf >= 0.75 && (spanTier === '中' || spanTier === '长'))
    ) {
        跨度补强文本 = `语义判定约 ${spanTier}跨度（正文隐含时间推进，按 Step5 对应${spanTier}档核对）`;
    }

    let 跳过生理副接口 = false;
    let 跳过生理副接口原因: string | undefined;
    if (params.生理走副接口 && params.settings?.决策?.生理门控) {
        if (!存在未初始化生理角色(params.currentCards)) {
            const physioLow = 含性行为或生理转折 !== undefined && 含性行为或生理转折.概率 < 0.25 && 含性行为或生理转折.置信度 >= 0.75;
            const newNpcLow = !params.autoTrack || (有新重要角色出场 !== undefined && 有新重要角色出场.概率 < 0.25 && 有新重要角色出场.置信度 >= 0.75);
            if (physioLow && newNpcLow) {
                跳过生理副接口 = true;
                跳过生理副接口原因 = `全员已初始化且正文无性行为/生理转折(概率=${含性行为或生理转折.概率.toFixed(2)}, 置信度=${含性行为或生理转折.置信度.toFixed(2)})`;
            }
        }
    }

    const 结果: 前置决策结果 = {
        时间跨度: aSpan ? { 档: spanTier, 置信度: spanConf } : undefined,
        含性行为或生理转折,
        有新重要角色出场,
        有新承诺,
        有角色死亡,
        ...(Object.keys(在场判定).length > 0 ? { 在场判定 } : {}),
        ...(语义唤醒.length > 0 ? { 语义唤醒 } : {}),
        ...(保密接触判定.length > 0 ? { 保密接触判定 } : {}),
        跳过生理副接口,
        跳过生理副接口原因,
        跨度补强文本,
        使用密钥掩码: res.使用密钥掩码,
        耗时ms: res.耗时ms,
    };
    console.info(`[彼方·决策模型] ${格式化前置路由摘要(结果)}`);
    return 结果;
}

export function 格式化前置路由摘要(结果: 前置决策结果 | null): string {
    if (!结果) return '前置路由：未生效（已静默降级，详见下方运行记录）';
    const 片段: string[] = [
        '前置路由',
        结果.使用密钥掩码 || '(默认)',
        `${结果.耗时ms}ms`,
        结果.时间跨度 ? `跨度=${结果.时间跨度.档}(${Math.round(结果.时间跨度.置信度 * 100)}%)` : '跨度=未返回',
    ];
    const 信号: string[] = [];
    if (结果.含性行为或生理转折?.是) 信号.push('性/生理');
    if (结果.有新重要角色出场?.是) 信号.push('新角色');
    if (结果.有新承诺?.是) 信号.push('新承诺');
    if (结果.有角色死亡?.是) 信号.push('角色死亡');
    const 在场值 = Object.values(结果.在场判定 ?? {});
    if (在场值.length > 0) {
        const 仅提及数 = 在场值.filter(v => v === '仅提及').length;
        const 远端数 = 在场值.filter(v => v === '远端联络').length;
        const 在场数 = 在场值.filter(v => v === '在场').length;
        const 未出场数 = 在场值.filter(v => v === '未出场').length;
        片段.push(`在场判定=${在场数}在场${仅提及数 > 0 ? `/${仅提及数}仅提及` : ''}${远端数 > 0 ? `/${远端数}远端` : ''}${未出场数 > 0 ? `/${未出场数}排除` : ''}`);
    }
    if (结果.语义唤醒?.length) 片段.push(`语义唤醒=${结果.语义唤醒.join('、')}`);
    const 保密剔除 = (结果.保密接触判定 ?? []).filter(x => !x.可接触).length;
    if (保密剔除 > 0) 片段.push(`保密接触剔除=${保密剔除}`);
    if (信号.length > 0) 片段.push(`信号=${信号.join('+')}`);
    if (结果.跨度补强文本) 片段.push('已补强跨度');
    if (结果.跳过生理副接口) 片段.push('门控跳过生理副接口');
    return 片段.join(' · ');
}

export function 格式化防全知质检摘要(结果: 防全知质检结果 | null, 处置: '自动回退' | '仅告警'): string {
    if (!结果) return '防全知质检：未生效（已静默降级，详见下方运行记录）';
    const 高冲击 = 结果.高冲击命中 ?? [];
    const 高冲击复核数 = 结果.高冲击复核数 ?? 0;
    if (结果.审查数 === 0 && 高冲击.length === 0 && 高冲击复核数 === 0) return '防全知质检 · 无需审查（本轮无已有活跃 NPC 变更字段）';
    if (结果.审查数 === 0 && 高冲击.length === 0 && 高冲击复核数 > 0) {
        return `防全知质检 · ${结果.使用密钥掩码 || '(默认)'} · ${结果.耗时ms}ms · 高冲击复核 ${高冲击复核数} 项 · 全部通过`;
    }
    const 头 = `防全知质检 · ${结果.使用密钥掩码 || '(默认)'} · ${结果.耗时ms}ms · 审查 ${结果.审查数} 项`;
    if (结果.命中.length === 0 && 高冲击.length === 0) return `${头} · 全部通过`;
    const 明细 = 结果.命中.map(h => `${h.npc}.${h.field}(${Math.round(h.概率 * 100)}%)`).join('、');
    const 高明细 = 高冲击.length > 0 ? `；高冲击复核命中 ${高冲击.length} 项（${高冲击.map(h => `${h.npc}.${h.类型}`).join('、')}）` : '';
    return 结果.命中.length > 0
        ? `${头} · ${处置} ${结果.命中.length} 项（${明细}）${高明细}`
        : `${头} · 无防全知命中${高明细}`;
}

function 字段转对比文本(val: unknown): string {
    if (val === undefined || val === null) return '';
    if (typeof val === 'string') return val.trim();
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);
    try {
        return JSON.stringify(val);
    } catch {
        return String(val);
    }
}

function 拆别名(raw: unknown): string[] {
    return String(raw ?? '').split(/[、,，；;/|]/).map(s => s.trim()).filter(Boolean);
}

function 提取变更展示(field: string, oldText: string, newText: string): string {
    if (field === '近期关键事件' && oldText && newText.startsWith(oldText)) {
        const appended = newText.slice(oldText.length).replace(/^[\s;；\n]+/, '').trim();
        if (appended) return `新追加：${appended}`;
    }
    return newText;
}

export async function 执行后置防全知质检(params: {
    settings: any;
    reply: string;
    playerContext?: string;
    updatedNames: readonly string[];
    inSceneHint: readonly string[];
    /** 经在场三分类判定为「仅远端联络」的 NPC */
    远端联系人?: readonly string[];
    /** 需复核正文是否提供实质依据的高冲击跃迁（立场大跳/恋爱定性/新标已故） */
    高冲击候选?: Array<{ 键: string; npc: string; 类型: string }>;
    oldNpcMap: Record<string, any>;
    newNpcMap: Record<string, any>;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
}): Promise<防全知质检结果 | null> {
    const 同场集 = new Set(params.inSceneHint ?? []);
    const 远端集 = new Set(params.远端联系人 ?? []);
    const 高冲击候选 = params.高冲击候选 ?? [];
    type 待审项 = {
        key: string;
        npc: string;
        在场: boolean;
        远端: boolean;
        field: 防全知审查字段名;
        oldValue: unknown;
        newValue: unknown;
        oldText: string;
        newText: string;
    };
    const 待审列表: 待审项[] = [];

    const 查找旧卡 = (npc: string, newCard?: Record<string, any>) => {
        const 直接 = params.oldNpcMap?.[npc];
        if (直接 && typeof 直接 === 'object') return 直接;
        for (const alias of 拆别名(newCard?.['曾用名'])) {
            const 命中 = params.oldNpcMap?.[alias];
            if (命中 && typeof 命中 === 'object') return 命中;
        }
        return undefined;
    };

    for (const npc of params.updatedNames ?? []) {
        const newCard = params.newNpcMap?.[npc];
        const oldCard = 查找旧卡(npc, newCard);
        if (!oldCard || !newCard || typeof oldCard !== 'object' || typeof newCard !== 'object') continue;
        if (是已故(oldCard) || 是已故(newCard) || 是休眠(oldCard) || 是休眠(newCard)) continue;
        const 远端 =
            远端集.has(npc)
            || 拆别名(oldCard['曾用名']).some(a => 远端集.has(a))
            || 拆别名(newCard['曾用名']).some(a => 远端集.has(a));
        const 在场 = !远端 && (
            同场集.has(npc)
            || 拆别名(oldCard['曾用名']).some(a => 同场集.has(a))
            || 拆别名(newCard['曾用名']).some(a => 同场集.has(a)));

        for (const field of 防全知审查字段) {
            const oldText = 字段转对比文本(oldCard[field]);
            const newText = 字段转对比文本(newCard[field]);
            if ((!newText && !oldText) || oldText === newText) continue;
            待审列表.push({
                key: `q_${待审列表.length}`,
                npc,
                在场,
                远端,
                field,
                oldValue: oldCard[field],
                newValue: newCard[field],
                oldText,
                newText,
            });
        }
    }

    if (待审列表.length === 0 && 高冲击候选.length === 0) {
        console.info('[彼方·决策模型] 防全知质检跳过：本轮无已有活跃 NPC 字段变化');
        return { 审查数: 0, 命中: [], 耗时ms: 0 };
    }

    const 变更明细 = 待审列表
        .map(item => {
            const 变更值 = item.newText ? 提取变更展示(item.field, item.oldText, item.newText) : '(已清空)';
            return `[${item.key}] ${item.在场 ? '正文提及/可能在场' : item.远端 ? '仅远端联络（只能知晓通话内容，不可见现场画面）' : '未在场幕后'} NPC「${item.npc}」字段「${item.field}」\n  旧值: ${item.oldText || '(空)'}\n  新值: ${变更值}`;
        })
        .join('\n');

    const inputParts = [
        `【本轮最新正文】\n${String(params.reply ?? '').trim()}`,
    ];
    if (String(params.playerContext ?? '').trim()) {
        inputParts.push(`【本轮玩家输入（其中未说出口的心理活动与不可见动作对在场角色同样不可见；幕后角色对整段输入完全不可见）】\n${String(params.playerContext).trim()}`);
    }
    inputParts.push(`【待审查的 NPC 变更字段】\n${变更明细}`);
    if (高冲击候选.length > 0) {
        inputParts.push(`【高冲击跃迁待复核】\n${高冲击候选.map((x, i) => `guard_${i}｜NPC「${x.npc}」｜${x.类型}`).join('\n')}`);
    }

    const 按NPC = new Map<string, 待审项[]>();
    for (const item of 待审列表) { const 组 = 按NPC.get(item.npc) ?? []; 组.push(item); 按NPC.set(item.npc, 组); }
    const 秘密段 = [...按NPC.keys()].map(npc => {
        const 新卡 = params.newNpcMap?.[npc];
        const 旧卡 = 查找旧卡(npc, 新卡);
        // ⚠ 零截断纪律：秘密底牌**整段给**（这是判断"有没有被抄进可见字段"的唯一依据，
        //   砍半句会让"同伙：老王"变成"同伙：老"，质检据此放行就是错的）。
        const 旧账 = String(旧卡?.['暗线账本'] ?? '').trim();
        const 新账 = String(新卡?.['暗线账本'] ?? '').trim();
        const 账 = 旧账 && 新账 && 旧账 !== 新账 ? `${旧账} | 本轮更新=${新账}` : (新账 || 旧账);
        return 账 ? `NPC「${npc}」秘密底牌(仅用于判断是否被抄进可见字段，不得在答案里复述): 暗线账本=${账}` : '';
    }).filter(Boolean);
    if (秘密段.length > 0) inputParts.push(`【未在场 NPC 的旧卡秘密底牌】\n${秘密段.join('\n')}`);
    const 输入 = inputParts.join('\n\n');
    const rawThreshold = Number(params.settings?.决策?.拦截阈值 ?? 0.78);
    const threshold = Math.max(0.5, Math.min(0.98, Number.isFinite(rawThreshold) ? rawThreshold : 0.78));
    const 命中阈值 = (ans?: 决策答案项) => !!ans && typeof ans.noul === 'number' && ans.noul >= threshold && (typeof ans.confidence === 'number' ? ans.confidence : 0) >= 0.75;
    const 造命中 = (item: 待审项, ans: 决策答案项): 防全知命中项 => ({ npc: item.npc, field: item.field, oldValue: item.oldValue, newValue: item.newValue, 概率: ans.noul as number, 置信度: ans.confidence ?? 0 });
    const 开始时刻 = Date.now();

    const 单字段问题 = (item: 待审项) => {
        if (item.field === '暗线账本') {
            const 渠道说明 = item.在场
                ? '正文亲历或明确被告知的内容'
                : item.远端
                    ? '远端通话或传信明确提及的内容'
                    : '自身独立推进、旧卡延续或他人转述的内容';
            return {
                type: 'noul',
                instructions: `审查 NPC「${item.npc}」本轮变更字段「暗线账本」是否违反防全知原则：暗线账本本身不会注入主 AI，不因其中包含私下盘算或秘密计划而判违规；仅审查它是否知晓了本不该得知的正文现场细节、玩家未说出口的心理独白或无合理渠道获知的信息。`,
                criteria: {
                    true_description: '暗线账本中出现了该 NPC 无合理渠道获知的现场事件、隔室细节、玩家心理独白或隐藏行动',
                    false_description: `暗线账本属于该 NPC 自己的私下盘算与计划，其提及的外部信息均有合理渠道（${渠道说明}）`,
                },
            };
        }
        if (item.在场) {
            return {
                type: 'noul',
                instructions: `审查 NPC「${item.npc}」本轮变更字段「${item.field}」是否违反防全知原则：① 仅在正文中被别人顺口提起名字而本人未在场却知晓现场事件；② 对玩家未说出口的心理独白/隐藏行动进行读心，或提前知晓到场前/离场后/隔室里发生且无人告知的事；③ 将该 NPC 自己的「暗线账本」未公开内容泄进会注入主 AI 的公开可见字段。`,
                criteria: {
                    true_description: '该字段存在以下任一违规：只是被别人提起名字并非真的在场却知晓现场事件；对玩家内心独白/未告知的私下动作/到场前或隔室事件出现读心或全知表现；把本该隐藏的暗线秘密泄进注入主 AI 的公开字段',
                    false_description: '该字段属于该 NPC 实际在场亲眼所见、亲耳所闻、直接参与对话或被明确告知的公开内容，或其合理的情绪反应与生活推进',
                },
            };
        }
        if (item.远端) {
            return {
                type: 'noul',
                instructions: `审查仅远端联络 NPC「${item.npc}」的变更字段「${item.field}」是否违反防全知原则：她仅能通过通话/书信/传讯得知明确说出的内容，不可知晓未传达的现场画面、在场者未出口的心思或私下动作；同时检查是否把「暗线账本」未公开秘密泄进会注入主 AI 的公开可见字段。`,
                criteria: {
                    true_description: '该字段知晓了电话/传信中未提及的现场画面、他人未说出口的心思或私下动作；或者把暗线账本中未公开内容泄进了会注入主 AI 的可见字段',
                    false_description: '该字段仅使用了通话/传信明确传达的信息、该 NPC 自身生活流推进、或旧卡固有设定延续',
                },
            };
        }
        return {
            type: 'noul',
            instructions: `审查未在场幕后 NPC「${item.npc}」的变更字段「${item.field}」是否违反防全知原则（无合理渠道却知晓本轮正文或玩家输入中的现场事件），或把该 NPC 的暗线账本中未公开的内容抄进了会注入主 AI 的可见字段。`,
            criteria: {
                true_description: '该字段泄露了本轮正文或玩家输入中的事件/地点/状态/人物动向且正文未明确写出任何告知渠道或远端联络；或者泄露了暗线账本里未公开的内容（本应隐藏却写进了会注入主 AI 的字段）',
                false_description: '该字段属于该 NPC 自身独立生活流/作息推进/旧卡固有信息延续，或正文中明确写了他人转述/通讯告知/由该 NPC 自己发起的远端联络',
            },
        };
    };

    const 造组题 = (npc: string, items: 待审项[], key: string) => {
        const 在场 = items.some(x => x.在场), 远端 = !在场 && items.some(x => x.远端), 字段们 = items.map(x => x.field).join('、');
        const 变更行 = items.map(item => `  字段「${item.field}」: 旧值 ${item.oldText || '(空)'} → 新值 ${item.newText ? 提取变更展示(item.field, item.oldText, item.newText) : '(已清空)'}`).join('\n');
        if (在场) {
            return {
                type: 'noul',
                instructions: `审查 [${key}] 中正文提及/可能在场 NPC「${npc}」本轮变更的字段（${字段们}）里，是否有任一字段违反防全知原则：① 仅在正文中被别人顺口提起名字而本人未在场却知晓现场事件；② 对玩家未说出口的心理独白/隐藏行动进行读心，或提前知晓到场前/离场后/隔室里发生且无人告知的事；③ 将该 NPC 自己的「暗线账本」未公开内容泄进会注入主 AI 的公开可见字段。\n变更明细:\n${变更行}`,
                criteria: {
                    true_description: '该 NPC 本轮变更的任一字段存在以下违规：只是被别人提起名字并非真的在场却知晓现场事件；对玩家内心独白/未告知的私下动作/到场前或隔室事件出现读心或全知表现；把本该隐藏的暗线秘密泄进注入主 AI 的公开字段',
                    false_description: '该 NPC 本轮所有变更都属于其实际在场亲眼所见、亲耳所闻、直接参与对话或被明确告知的公开内容，或其合理的情绪反应与生活推进',
                },
            };
        }
        if (远端) {
            return {
                type: 'noul',
                instructions: `审查 [${key}] 中仅远端联络 NPC「${npc}」本轮变更的字段（${字段们}）里，是否有任一字段知晓了通话/传信未提及的现场画面/私下动作/玩家心思，或把「暗线账本」未公开内容抄进了会注入主 AI 的可见字段。\n变更明细:\n${变更行}`,
                criteria: {
                    true_description: '该 NPC 本轮任一可见字段知晓了通话/传信未提及的现场画面、私下动作或玩家未出口的心思；或把暗线账本未公开内容泄进了可见字段',
                    false_description: '该 NPC 本轮变更均基于通话/传信明确告知内容、自身生活推进或旧卡延续',
                },
            };
        }
        return {
            type: 'noul',
            instructions: `审查未在场幕后 NPC「${npc}」本轮变更的字段（${字段们}）里，是否有任一字段违反防全知原则（无合理渠道却知晓本轮正文或玩家输入中的现场事件），或把该 NPC 的暗线账本中未公开的内容抄进了会注入主 AI 的可见字段（心事/当前目标/人际关系/近期关键事件/异常痕迹/资源筹码等）。\n变更明细:\n${变更行}`,
            criteria: {
                true_description: '该 NPC 本轮变更的任一字段泄露了本轮正文或玩家输入中的事件/地点/状态/人物动向且正文未明确写出任何告知渠道或远端联络；或者泄露了暗线账本里未公开的内容（本应隐藏却写进了会注入主 AI 的字段）',
                false_description: '该 NPC 本轮所有变更都属于其自身独立生活流/作息推进/旧卡固有信息延续，或正文中明确写了他人转述/通讯告知/由该 NPC 自己发起的远端联络',
            },
        };
    };
    const 造高冲击题 = (x: { 键: string; npc: string; 类型: string }) => ({
        type: 'noul',
        instructions: `复核【本轮最新正文】是否为 NPC「${x.npc}」本轮发生的「${x.类型}」提供了实质依据（正文明确写出触发事件、互动或确认，而非仅凭推测、旧档惯性或作者强行推进）。`,
        criteria: {
            true_description: `正文没有为「${x.类型}」提供实质依据：正文未明确写出触发事件/关键互动/确认，或该变化仅由模型自行推测、强行推进`,
            false_description: `正文明确写出了支撑「${x.类型}」的触发事件、关键互动或确认`,
        },
    });

    const 组条目 = [...按NPC.entries()].map(([npc, items]) => ({ npc, items }));
    let 使用密钥掩码: string | undefined;
    const 命中: 防全知命中项[] = [];
    const 高冲击命中: NonNullable<防全知质检结果['高冲击命中']> = [];
    const 待定位: Array<{ npc: string; items: 待审项[] }> = [];
    const 待办组 = [...组条目];
    const 待办高冲击 = 高冲击候选.map((x, i) => ({ x, i }));
    let 已发请求 = 0;
    let 已审项数 = 0;
    // 首段按 15 题上限分批；guard 题与 NPC 组题一起排队分块，不静默丢弃
    while (待办高冲击.length > 0 || 待办组.length > 0) {
        const 题集: Record<string, any> = {};
        const 本批guard = 待办高冲击.splice(0, 15);
        本批guard.forEach(({ x, i }) => { 题集[`guard_${i}`] = 造高冲击题(x); });
        const 容量 = Math.max(0, 15 - Object.keys(题集).length);
        const 本批 = 待办组.splice(0, 容量);
        const 本批组 = 本批.map((组, i) => ({ ...组, key: `n_${i}` }));
        本批组.forEach((组, i) => { 题集[`n_${i}`] = 造组题(组.npc, 组.items, `n_${i}`); });
        const 轮 = await 调用决策接口({ settings: params.settings, input: 输入, questions: 题集, signal: params.signal, fetchFn: params.fetchFn });
        if (!轮) {
            if (已发请求 === 0) return null;
            console.warn('[彼方·决策模型] 防全知质检分批请求失败，跳过剩余批次');
            break;
        }
        已发请求++;
        if (轮.使用密钥掩码) 使用密钥掩码 = 轮.使用密钥掩码;
        本批guard.forEach(({ x, i }) => {
            const 答 = 轮.answers[`guard_${i}`];
            if (!命中阈值(答)) return;
            高冲击命中.push({ 键: x.键, npc: x.npc, 类型: x.类型, 概率: 答!.noul as number, 置信度: 答!.confidence ?? 0 });
        });
        本批组.forEach(组 => {
            已审项数 += 组.items.length;
            const 答题 = 轮.answers[组.key];
            if (!命中阈值(答题)) return;
            if (组.items.length === 1) { 命中.push(造命中(组.items[0], 答题 as 决策答案项)); return; }
            待定位.push({ npc: 组.npc, items: 组.items });
        });
    }
    // 二段定位：单 NPC 逐字段问题也按 15 题上限分块
    for (const 组 of 待定位) {
        for (let 起 = 0; 起 < 组.items.length; 起 += 15) {
            const 块 = 组.items.slice(起, 起 + 15);
            const 次问: Record<string, any> = {};
            块.forEach((item, j) => { 次问[`f_${j}`] = 单字段问题(item); });
            const 次轮 = await 调用决策接口({ settings: params.settings, input: 输入, questions: 次问, signal: params.signal, fetchFn: params.fetchFn });
            if (!次轮) { console.warn(`[彼方·决策模型] 防全知质检二段定位失败，跳过 NPC「${组.npc}」的字段级命中`); continue; }
            if (次轮.使用密钥掩码) 使用密钥掩码 = 次轮.使用密钥掩码;
            块.forEach((item, j) => { const 答 = 次轮.answers[`f_${j}`]; if (命中阈值(答)) 命中.push(造命中(item, 答 as 决策答案项)); });
        }
    }

    const 耗时ms = Date.now() - 开始时刻;
    if (已审项数 > 0 && 命中.length === 0) console.info(`[彼方·决策模型] 防全知质检通过 (${使用密钥掩码}, ${耗时ms}ms)：审查 ${已审项数} 项变更(${按NPC.size} 人)，未发现越界`);
    if (高冲击候选.length > 0 && 高冲击命中.length === 0) console.info(`[彼方·决策模型] 高冲击复核通过 (${使用密钥掩码}, ${耗时ms}ms)：复核 ${高冲击候选.length} 项`);
    return {
        审查数: 已审项数,
        ...(高冲击候选.length > 0 ? { 高冲击复核数: 高冲击候选.length } : {}),
        命中,
        ...(高冲击命中.length > 0 ? { 高冲击命中 } : {}),
        使用密钥掩码,
        耗时ms,
    };
}

export function 应用防全知质检结果(params: {
    质检结果: 防全知质检结果 | null;
    处置: '自动回退' | '仅告警';
    oldNpcMap: Record<string, any>;
    newNpcMap: Record<string, any>;
}): { 回退项: 防全知命中项[]; 告警项: 防全知命中项[]; 备注: string[] } {
    const { 质检结果, 处置, oldNpcMap, newNpcMap } = params;
    if (!质检结果 || 质检结果.命中.length === 0) {
        return { 回退项: [], 告警项: [], 备注: [] };
    }

    const 回退项: 防全知命中项[] = [];
    const 告警项: 防全知命中项[] = [];
    const 摘要串 = 质检结果.命中
        .map(h => `${h.npc}.${h.field}(${Math.round(h.概率 * 100)}%)`)
        .join('、');

    if (处置 === '自动回退') {
        for (const hit of 质检结果.命中) {
            const newCard = newNpcMap?.[hit.npc];
            if (!newCard || typeof newCard !== 'object') continue;
            let oldCard = oldNpcMap?.[hit.npc];
            if (!oldCard || typeof oldCard !== 'object') {
                for (const alias of 拆别名(newCard['曾用名'])) {
                    if (oldNpcMap?.[alias] && typeof oldNpcMap[alias] === 'object') { oldCard = oldNpcMap[alias]; break; }
                }
            }
            const oldVal = oldCard && typeof oldCard === 'object' ? oldCard[hit.field] : undefined;
            if (oldVal !== undefined && oldVal !== null && String(oldVal).trim() !== '') {
                newCard[hit.field] = klona(oldVal);
            } else {
                delete newCard[hit.field];
            }
            回退项.push(hit);
        }
        const msg = `[防全知质检] 自动回退 ${回退项.length} 项越界字段：${摘要串}`;
        console.warn(`[彼方·决策模型] ${msg}`);
        return { 回退项, 告警项, 备注: [msg] };
    }

    告警项.push(...质检结果.命中);
    const msg = `[防全知质检] 检测到 ${告警项.length} 项疑似越界字段（仅告警未回退）：${摘要串}`;
    console.warn(`[彼方·决策模型] ${msg}`);
    return { 回退项, 告警项, 备注: [msg] };
}
