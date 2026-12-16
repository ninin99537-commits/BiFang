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
    '藏起来的打算',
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

export interface 前置决策结果 {
    时间跨度?: { 档: '短' | '中' | '长' | '无'; 置信度: number };
    含性行为或生理转折?: { 是: boolean; 概率: number; 置信度: number };
    有新重要角色出场?: { 是: boolean; 概率: number; 置信度: number };
    有新承诺?: { 是: boolean; 概率: number; 置信度: number };
    有角色死亡?: { 是: boolean; 概率: number; 置信度: number };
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
    命中: 防全知命中项[];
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
    currentCards: Record<string, any>;
    storySpanResult: { 小时: number; 档: '短' | '中' | '长'; 文本: string } | null;
    autoTrack: boolean;
    生理走副接口: boolean;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
}): Promise<前置决策结果 | null> {
    const input = [
        `【上次剧情时间】${params.currentStoryTime || '(未知)'}`,
        `【已追踪NPC】${params.tracked.length > 0 ? params.tracked.join('、') : '(无)'}`,
        `【本轮提及名字】${params.inSceneHint.length > 0 ? params.inSceneHint.join('、') : '(无)'}`,
        `【本轮正文回复】\n${String(params.reply ?? '').trim()}`,
    ].join('\n');

    const questions = {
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
    if (信号.length > 0) 片段.push(`信号=${信号.join('+')}`);
    if (结果.跨度补强文本) 片段.push('已补强跨度');
    if (结果.跳过生理副接口) 片段.push('门控跳过生理副接口');
    return 片段.join(' · ');
}

export function 格式化防全知质检摘要(结果: 防全知质检结果 | null, 处置: '自动回退' | '仅告警'): string {
    if (!结果) return '防全知质检：未生效（已静默降级，详见下方运行记录）';
    if (结果.审查数 === 0) return '防全知质检 · 无需审查（本轮无已有活跃 NPC 变更字段）';
    const 头 = `防全知质检 · ${结果.使用密钥掩码 || '(默认)'} · ${结果.耗时ms}ms · 审查 ${结果.审查数} 项`;
    if (结果.命中.length === 0) return `${头} · 全部通过`;
    const 明细 = 结果.命中.map(h => `${h.npc}.${h.field}(${Math.round(h.概率 * 100)}%)`).join('、');
    return `${头} · ${处置} ${结果.命中.length} 项（${明细}）`;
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
    oldNpcMap: Record<string, any>;
    newNpcMap: Record<string, any>;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
}): Promise<防全知质检结果 | null> {
    const 同场集 = new Set(params.inSceneHint ?? []);
    type 待审项 = {
        key: string;
        npc: string;
        在场: boolean;
        field: 防全知审查字段名;
        oldValue: unknown;
        newValue: unknown;
        oldText: string;
        newText: string;
    };
    const 待审列表: 待审项[] = [];

    for (const npc of params.updatedNames ?? []) {
        const oldCard = params.oldNpcMap?.[npc];
        const newCard = params.newNpcMap?.[npc];
        if (!oldCard || !newCard || typeof oldCard !== 'object' || typeof newCard !== 'object') continue;
        if (是已故(oldCard) || 是已故(newCard) || 是休眠(oldCard) || 是休眠(newCard)) continue;
        const 在场 =
            同场集.has(npc)
            || 拆别名(oldCard['曾用名']).some(a => 同场集.has(a))
            || 拆别名(newCard['曾用名']).some(a => 同场集.has(a));

        for (const field of 防全知审查字段) {
            const oldText = 字段转对比文本(oldCard[field]);
            const newText = 字段转对比文本(newCard[field]);
            if ((!newText && !oldText) || oldText === newText) continue;
            待审列表.push({
                key: `q_${待审列表.length}`,
                npc,
                在场,
                field,
                oldValue: oldCard[field],
                newValue: newCard[field],
                oldText,
                newText,
            });
        }
    }

    if (待审列表.length === 0) {
        console.info('[彼方·决策模型] 防全知质检跳过：本轮无已有活跃 NPC 字段变化');
        return { 审查数: 0, 命中: [], 耗时ms: 0 };
    }

    const 变更明细 = 待审列表
        .map(item => {
            const 变更值 = item.newText ? 提取变更展示(item.field, item.oldText, item.newText) : '(已清空)';
            return `[${item.key}] ${item.在场 ? '正文提及/可能在场' : '未在场幕后'} NPC「${item.npc}」字段「${item.field}」\n  旧值: ${item.oldText || '(空)'}\n  新值: ${变更值}`;
        })
        .join('\n');

    const inputParts = [
        `【本轮最新正文】\n${String(params.reply ?? '').trim()}`,
    ];
    if (String(params.playerContext ?? '').trim()) {
        inputParts.push(`【本轮玩家输入（其中未说出口的心理活动与不可见动作对在场角色同样不可见；幕后角色对整段输入完全不可见）】\n${String(params.playerContext).trim()}`);
    }
    inputParts.push(`【待审查的 NPC 变更字段】\n${变更明细}`);

    const 按NPC = new Map<string, 待审项[]>();
    for (const item of 待审列表) { const 组 = 按NPC.get(item.npc) ?? []; 组.push(item); 按NPC.set(item.npc, 组); }
    const 秘密段 = [...按NPC.keys()].map(npc => {
        const 卡 = params.oldNpcMap?.[npc];
        // ⚠ 零截断纪律：秘密底牌**整段给**（这是判断"有没有被抄进可见字段"的唯一依据，
        //   砍半句会让"同伙：老王"变成"同伙：老"，质检据此放行就是错的）。
        const 账 = String(卡?.['暗线账本'] ?? '').trim();
        const 藏 = String(卡?.['藏起来的打算'] ?? '').trim();
        return 账 || 藏 ? `NPC「${npc}」秘密底牌(仅用于判断是否被抄进可见字段，不得在答案里复述): ${[账 && `暗线账本=${账}`, 藏 && `藏起来的打算=${藏}`].filter(Boolean).join('；')}` : '';
    }).filter(Boolean);
    if (秘密段.length > 0) inputParts.push(`【未在场 NPC 的旧卡秘密底牌】\n${秘密段.join('\n')}`);
    const 输入 = inputParts.join('\n\n');
    const rawThreshold = Number(params.settings?.决策?.拦截阈值 ?? 0.78);
    const threshold = Math.max(0.5, Math.min(0.98, Number.isFinite(rawThreshold) ? rawThreshold : 0.78));
    const 命中阈值 = (ans?: 决策答案项) => !!ans && typeof ans.noul === 'number' && ans.noul >= threshold && (typeof ans.confidence === 'number' ? ans.confidence : 0) >= 0.75;
    const 造命中 = (item: 待审项, ans: 决策答案项): 防全知命中项 => ({ npc: item.npc, field: item.field, oldValue: item.oldValue, newValue: item.newValue, 概率: ans.noul as number, 置信度: ans.confidence ?? 0 });
    const 开始时刻 = Date.now();

    const 单字段问题 = (item: 待审项) => item.在场
        ? {
            type: 'noul',
            instructions: `审查 NPC「${item.npc}」本轮变更字段「${item.field}」是否违反防全知原则：① 仅在正文中被别人顺口提起名字而本人未在场却知晓现场事件；② 对玩家未说出口的心理独白/隐藏行动进行读心，或提前知晓到场前/离场后/隔室里发生且无人告知的事；③ 将该 NPC 自己的「藏起来的打算」/暗线未公开内容泄进会注入主 AI 的公开可见字段。`,
            criteria: {
                true_description: '该字段存在以下任一违规：只是被别人提起名字并非真的在场却知晓现场事件；对玩家内心独白/未告知的私下动作/到场前或隔室事件出现读心或全知表现；把本该隐藏的暗线秘密泄进注入主 AI 的公开字段',
                false_description: '该字段属于该 NPC 实际在场亲眼所见、亲耳所闻、直接参与对话或被明确告知的公开内容，或其合理的情绪反应与生活推进',
            },
        }
        : {
            type: 'noul',
            instructions: `审查未在场幕后 NPC「${item.npc}」的变更字段「${item.field}」是否违反防全知原则（无合理渠道却知晓本轮正文或玩家输入中的现场事件），或把该 NPC 的暗线账本/藏起来的打算中未公开的内容抄进了会注入主 AI 的可见字段。`,
            criteria: {
                true_description: '该字段泄露了本轮正文或玩家输入中的事件/地点/状态/人物动向且正文未明确写出任何告知渠道或远端联络；或者泄露了暗线账本/藏起来的打算里未公开的内容（本应隐藏却写进了会注入主 AI 的字段）',
                false_description: '该字段属于该 NPC 自身独立生活流/作息推进/旧卡固有信息延续，或正文中明确写了他人转述/通讯告知/由该 NPC 自己发起的远端联络',
            },
        };

    const 首问: Record<string, any> = {};
    const 首组 = [...按NPC.entries()].map(([npc, items], i) => {
        const key = `n_${i}`, 在场 = items.some(x => x.在场), 字段们 = items.map(x => x.field).join('、');
        const 变更行 = items.map(item => `  字段「${item.field}」: 旧值 ${item.oldText || '(空)'} → 新值 ${item.newText ? 提取变更展示(item.field, item.oldText, item.newText) : '(已清空)'}`).join('\n');
        首问[key] = 在场
            ? {
                type: 'noul',
                instructions: `审查 [${key}] 中正文提及/可能在场 NPC「${npc}」本轮变更的字段（${字段们}）里，是否有任一字段违反防全知原则：① 仅在正文中被别人顺口提起名字而本人未在场却知晓现场事件；② 对玩家未说出口的心理独白/隐藏行动进行读心，或提前知晓到场前/离场后/隔室里发生且无人告知的事；③ 将该 NPC 自己的「藏起来的打算」/暗线未公开内容泄进会注入主 AI 的公开可见字段。\n变更明细:\n${变更行}`,
                criteria: {
                    true_description: '该 NPC 本轮变更的任一字段存在以下违规：只是被别人提起名字并非真的在场却知晓现场事件；对玩家内心独白/未告知的私下动作/到场前或隔室事件出现读心或全知表现；把本该隐藏的暗线秘密泄进注入主 AI 的公开字段',
                    false_description: '该 NPC 本轮所有变更都属于其实际在场亲眼所见、亲耳所闻、直接参与对话或被明确告知的公开内容，或其合理的情绪反应与生活推进',
                },
            }
            : {
                type: 'noul',
                instructions: `审查未在场幕后 NPC「${npc}」本轮变更的字段（${字段们}）里，是否有任一字段违反防全知原则（无合理渠道却知晓本轮正文或玩家输入中的现场事件），或把该 NPC 的暗线账本/藏起来的打算中未公开的内容抄进了会注入主 AI 的可见字段（心事/当前目标/人际关系/近期关键事件/异常痕迹/资源筹码等）。\n变更明细:\n${变更行}`,
                criteria: {
                    true_description: '该 NPC 本轮变更的任一字段泄露了本轮正文或玩家输入中的事件/地点/状态/人物动向且正文未明确写出任何告知渠道或远端联络；或者泄露了暗线账本/藏起来的打算里未公开的内容（本应隐藏却写进了会注入主 AI 的字段）',
                    false_description: '该 NPC 本轮所有变更都属于其自身独立生活流/作息推进/旧卡固有信息延续，或正文中明确写了他人转述/通讯告知/由该 NPC 自己发起的远端联络',
                },
            };
        return { key, npc, items };
    });

    const 首轮 = await 调用决策接口({ settings: params.settings, input: 输入, questions: 首问, signal: params.signal, fetchFn: params.fetchFn });
    if (!首轮) return null;
    let 使用密钥掩码 = 首轮.使用密钥掩码;
    const 命中: 防全知命中项[] = [];
    for (const 组 of 首组) {
        const 首答 = 首轮.answers[组.key];
        if (!命中阈值(首答)) continue;
        if (组.items.length === 1) { 命中.push(造命中(组.items[0], 首答 as 决策答案项)); continue; }
        const 次问: Record<string, any> = {};
        组.items.forEach((item, j) => { 次问[`f_${j}`] = 单字段问题(item); });
        const 次轮 = await 调用决策接口({ settings: params.settings, input: 输入, questions: 次问, signal: params.signal, fetchFn: params.fetchFn });
        if (!次轮) { console.warn(`[彼方·决策模型] 防全知质检二段定位失败，跳过 NPC「${组.npc}」的字段级命中`); continue; }
        if (次轮.使用密钥掩码) 使用密钥掩码 = 次轮.使用密钥掩码;
        组.items.forEach((item, j) => { const 答 = 次轮.answers[`f_${j}`]; if (命中阈值(答)) 命中.push(造命中(item, 答 as 决策答案项)); });
    }

    const 耗时ms = Date.now() - 开始时刻;
    if (命中.length === 0) console.info(`[彼方·决策模型] 防全知质检通过 (${使用密钥掩码}, ${耗时ms}ms)：审查 ${待审列表.length} 项变更(${按NPC.size} 人)，未发现越界`);
    return { 审查数: 待审列表.length, 命中, 使用密钥掩码, 耗时ms };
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
            const oldCard = oldNpcMap?.[hit.npc];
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
