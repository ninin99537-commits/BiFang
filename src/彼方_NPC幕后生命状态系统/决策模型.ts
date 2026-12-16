// 彼方 · 可选 Gemini Decisions API 决策模型层（多 Key 轮询与冷却故障切换 + 前置语义路由 + 后置防全知质检）
import { klona } from 'klona';
import { 是休眠, 是已故, 生理已检键 } from './卡字段';
import { PHYSIO_FIELDS } from './生理规则';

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

export interface 决策答案项 {
    type?: 'noul' | 'choice' | string;
    noul?: number;
    choice?: string;
    probabilities?: Record<string, number>;
    confidence?: number;
}

export interface 决策调用选项 {
    settings: any;
    input: string;
    questions: Record<string, any>;
    signal?: AbortSignal;
    timeoutMs?: number;
    fetchFn?: typeof fetch;
    nowFn?: () => number;
}

export interface 决策调用结果 {
    answers: Record<string, 决策答案项>;
    usage?: { total_input_tokens?: number; total_output_tokens?: number };
    使用密钥序号: number;
    使用密钥掩码: string;
    输入token?: number;
    耗时ms: number;
}

export interface 决策测试明细 {
    序号: number;
    掩码: string;
    ok: boolean;
    耗时ms: number;
    概率?: number;
    置信度?: number;
    错误?: string;
}

export interface 决策测试结果 {
    ok: boolean;
    总数: number;
    可用数: number;
    平均耗时ms: number;
    明细: 决策测试明细[];
}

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

let roundRobinIndex = 0;
const keyCooldowns = new Map<string, { until: number; reason: string }>();

export function 重置决策密钥状态(): void {
    roundRobinIndex = 0;
    keyCooldowns.clear();
}

export function 是否Google决策域(url: string): boolean {
    return /generativelanguage\.googleapis\.com/i.test(String(url ?? ''));
}

export function 解析决策密钥池(raw: unknown): string[] {
    const text = String(raw ?? '');
    if (!text.trim()) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const line of text.split(/\r?\n/)) {
        const trimmedLine = line.trim();
        if (!trimmedLine || trimmedLine.startsWith('#')) continue;
        for (const seg of trimmedLine.split(/[,，;；]/)) {
            const key = seg.trim();
            if (!key || key.startsWith('#') || seen.has(key)) continue;
            seen.add(key);
            result.push(key);
        }
    }
    return result;
}

export function 掩码密钥(key: string, index?: number): string {
    const k = String(key ?? '').trim();
    const prefix = typeof index === 'number' && Number.isFinite(index) ? `Key#${index + 1}` : 'Key';
    if (!k) return `${prefix}(无)`;
    if (k.length <= 4) return `${prefix}(****)`;
    if (k.length <= 10) return `${prefix}(${k.slice(0, 2)}****${k.slice(-2)})`;
    return `${prefix}(${k.slice(0, 4)}…${k.slice(-4)})`;
}

export function 规范化决策地址(url: string): string {
    const trimmed = String(url ?? '').trim();
    if (!trimmed) return '';
    if (trimmed.endsWith('#')) return trimmed.slice(0, -1).trim();
    const clean = trimmed.replace(/\/+$/, '');
    if (/\/decisions$/i.test(clean)) return clean;
    if (/\/v1(?:beta)?$/i.test(clean)) return `${clean}/decisions`;
    return `${clean}/v1beta/decisions`;
}

/**
 * 报错预览：脱敏后给前 240 字，**并标明总字数**。
 *
 * ⚠ 零截断纪律：预览必须带字数标注 —— 不带就是"看起来完整其实被砍过"的假象。
 *   整份错误体另有落点（控制台 warn / 日志页），预览只负责"一眼看出错在哪"。
 */
function 脱敏错误文本(text: string, keys: readonly string[]): string {
    let out = String(text ?? '').trim();
    for (const k of keys) {
        if (k && out.includes(k)) out = out.split(k).join('***');
    }
    return out.length > 240 ? `${out.slice(0, 240)}…（预览，共 ${out.length} 字）` : out;
}

function 解析限流冷却毫秒(res: Response, bodyText: string): number {
    const retryAfter = res.headers?.get?.('Retry-After') ?? res.headers?.get?.('retry-after');
    if (retryAfter) {
        const sec = Number(retryAfter.trim());
        if (Number.isFinite(sec) && sec > 0) return Math.max(1000, Math.ceil(sec * 1000));
    }
    const bodySecMatch =
        bodyText.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i)
        ?? bodyText.match(/retry.?after["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/i)
        ?? bodyText.match(/try again in\s+(\d+(?:\.\d+)?)\s*s/i);
    if (bodySecMatch) {
        const sec = Number(bodySecMatch[1]);
        if (Number.isFinite(sec) && sec > 0) return Math.max(1000, Math.ceil(sec * 1000));
    }
    if (/daily|\bRPD\b|per\s*day/i.test(bodyText)) return 600_000;
    return 60_000;
}

function 钳制超时毫秒(settings: any, overrideMs?: number): number {
    if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
        return Math.max(500, Math.min(120_000, Math.round(overrideMs)));
    }
    const sec = Number(settings?.决策?.超时秒数 ?? 15);
    const clampedSec = Math.max(3, Math.min(60, Number.isFinite(sec) ? Math.round(sec) : 15));
    return clampedSec * 1000;
}

function 发起带超时请求(
    fetchFn: typeof fetch,
    url: string,
    init: RequestInit,
    timeoutMs: number,
    outerSignal?: AbortSignal,
): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const onOuterAbort = () => controller.abort(outerSignal?.reason ?? new Error('aborted'));
    if (outerSignal) {
        if (outerSignal.aborted) {
            onOuterAbort();
        } else {
            outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        }
    }
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error(`timeout(${timeoutMs}ms)`));
    }, timeoutMs);
    return fetchFn(url, { ...init, signal: controller.signal })
        .catch(err => {
            if (timedOut) throw new Error(`请求超时(${Math.round(timeoutMs / 1000)}s)`);
            throw err;
        })
        .finally(() => {
            clearTimeout(timer);
            outerSignal?.removeEventListener('abort', onOuterAbort);
        });
}

export async function 调用决策接口(opts: 决策调用选项): Promise<决策调用结果 | null> {
    if (opts.signal?.aborted) return null;
    const endpoint = 规范化决策地址(String(opts.settings?.决策?.地址 ?? ''));
    const model = String(opts.settings?.决策?.模型 ?? '').trim();
    if (!endpoint || !model) return null;

    const fetchFn = opts.fetchFn ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
        console.warn('[彼方·决策模型] 当前环境缺少 fetch，本轮降级跳过');
        return null;
    }

    const now = (opts.nowFn ?? Date.now)();
    const keys = 解析决策密钥池(opts.settings?.决策?.密钥);
    const timeoutMs = 钳制超时毫秒(opts.settings, opts.timeoutMs);
    const body = JSON.stringify({ model, input: opts.input, questions: opts.questions });

    type 候选项 = { key: string; index: number };
    const candidates: 候选项[] = [];

    if (keys.length === 0) {
        if (是否Google决策域(endpoint)) {
            console.warn('[彼方·决策模型] Google Decisions API 未配置密钥，本轮降级跳过');
            return null;
        }
        candidates.push({ key: '', index: -1 });
    } else {
        const n = keys.length;
        const start = ((roundRobinIndex % n) + n) % n;
        let minUntil = Infinity;
        for (let offset = 0; offset < n; offset++) {
            const idx = (start + offset) % n;
            const key = keys[idx];
            const cd = keyCooldowns.get(key);
            if (cd && cd.until > now) {
                if (cd.until < minUntil) minUntil = cd.until;
                continue;
            }
            if (cd && cd.until <= now) keyCooldowns.delete(key);
            candidates.push({ key, index: idx });
        }
        roundRobinIndex = (start + 1) % n;
        if (candidates.length === 0) {
            const waitSec = Math.max(1, Math.ceil((minUntil - now) / 1000));
            console.warn(`[彼方·决策模型] 全部 ${n} 个密钥均处于冷却中，最早约 ${waitSec}s 后恢复，本轮降级跳过`);
            return null;
        }
    }

    const totalStart = Date.now();
    for (let i = 0; i < candidates.length; i++) {
        if (opts.signal?.aborted) return null;
        const { key, index } = candidates[i];
        const mask = index >= 0 ? 掩码密钥(key, index) : '(无密钥)';
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (key) headers['x-goog-api-key'] = key;

        try {
            const res = await 发起带超时请求(fetchFn, endpoint, { method: 'POST', headers, body }, timeoutMs, opts.signal);
            if (res.ok) {
                let json: any;
                try {
                    json = await res.json();
                } catch (parseErr) {
                    console.warn(`[彼方·决策模型] ${mask} 响应 JSON 解析失败，本轮降级跳过:`, parseErr);
                    return null;
                }
                if (!json || typeof json !== 'object' || !json.answers || typeof json.answers !== 'object') {
                    console.warn(`[彼方·决策模型] ${mask} 响应缺少 answers 字段，本轮降级跳过`);
                    return null;
                }
                if (key) keyCooldowns.delete(key);
                if (keys.length > 0 && index >= 0) roundRobinIndex = (index + 1) % keys.length;
                const inputTokens = typeof json.usage?.total_input_tokens === 'number' ? json.usage.total_input_tokens : undefined;
                return {
                    answers: json.answers as Record<string, 决策答案项>,
                    usage: json.usage,
                    使用密钥序号: index >= 0 ? index + 1 : 0,
                    使用密钥掩码: mask,
                    输入token: inputTokens,
                    耗时ms: Math.max(0, Date.now() - totalStart),
                };
            }

            const errText = await res.text().catch(() => '');
            const safeErr = 脱敏错误文本(errText, keys);
            const isRateLimit = res.status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(errText);
            if (isRateLimit) {
                if (key) {
                    const cooldownMs = 解析限流冷却毫秒(res, errText);
                    keyCooldowns.set(key, { until: now + cooldownMs, reason: `HTTP ${res.status}` });
                    console.warn(`[彼方·决策模型] ${mask} 触发限流(${res.status})，冷却 ${Math.round(cooldownMs / 1000)}s，切换下一个密钥`);
                } else {
                    console.warn(`[彼方·决策模型] ${mask} 触发限流(${res.status}): ${safeErr}`);
                }
                continue;
            }
            if (res.status === 401 || res.status === 403) {
                if (key) {
                    keyCooldowns.set(key, { until: now + 600_000, reason: `HTTP ${res.status}` });
                    console.warn(`[彼方·决策模型] ${mask} 鉴权失败(${res.status})，冷却 600s，切换下一个密钥`);
                } else {
                    console.warn(`[彼方·决策模型] ${mask} 鉴权失败(${res.status}): ${safeErr}`);
                }
                continue;
            }
            if (res.status >= 500) {
                console.warn(`[彼方·决策模型] ${mask} 服务端异常(HTTP ${res.status}): ${safeErr}`);
                continue;
            }
            console.warn(`[彼方·决策模型] ${mask} 请求被拒绝(HTTP ${res.status}): ${safeErr}`);
            return null;
        } catch (error) {
            if (opts.signal?.aborted) return null;
            const msg = 脱敏错误文本(error instanceof Error ? error.message : String(error), keys);
            console.warn(`[彼方·决策模型] ${mask} 网络或超时异常(${msg})`);
            continue;
        }
    }

    return null;
}

export async function 测试决策接口(
    settings: any,
    opts?: { fetchFn?: typeof fetch; signal?: AbortSignal },
): Promise<决策测试结果> {
    const endpoint = 规范化决策地址(String(settings?.决策?.地址 ?? ''));
    const model = String(settings?.决策?.模型 ?? '').trim();
    const keys = 解析决策密钥池(settings?.决策?.密钥);
    const fetchFn = opts?.fetchFn ?? globalThis.fetch;
    const timeoutMs = 钳制超时毫秒(settings);

    if (!endpoint || !model) {
        return {
            ok: false,
            总数: 0,
            可用数: 0,
            平均耗时ms: 0,
            明细: [{ 序号: 0, 掩码: '(配置不全)', ok: false, 耗时ms: 0, 错误: '请先填写决策接口地址与模型名' }],
        };
    }
    if (typeof fetchFn !== 'function') {
        return {
            ok: false,
            总数: 0,
            可用数: 0,
            平均耗时ms: 0,
            明细: [{ 序号: 0, 掩码: '(环境受限)', ok: false, 耗时ms: 0, 错误: '当前环境不支持 fetch' }],
        };
    }
    if (keys.length === 0 && 是否Google决策域(endpoint)) {
        return {
            ok: false,
            总数: 0,
            可用数: 0,
            平均耗时ms: 0,
            明细: [{ 序号: 0, 掩码: '(未配置密钥)', ok: false, 耗时ms: 0, 错误: 'Google 官方接口需要至少配置 1 个 API 密钥' }],
        };
    }

    const targets = keys.length > 0
        ? keys.map((key, idx) => ({ key, 序号: idx + 1, 掩码: 掩码密钥(key, idx) }))
        : [{ key: '', 序号: 1, 掩码: '(无密钥反代)' }];

    const body = JSON.stringify({
        model,
        input: '今天晴空万里，阳光明媚，微风拂过街道。',
        questions: {
            q_ping: {
                type: 'noul',
                instructions: '判断这段文本是否描述了晴朗天气。',
                criteria: {
                    true_description: '文本明确描写了晴朗或阳光明媚的天气',
                    false_description: '文本没有描写晴朗天气，或描写了阴雨天气',
                },
            },
        },
    });

    const 明细: 决策测试明细[] = [];
    for (const target of targets) {
        const start = Date.now();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (target.key) headers['x-goog-api-key'] = target.key;
        try {
            const res = await 发起带超时请求(fetchFn, endpoint, { method: 'POST', headers, body }, timeoutMs, opts?.signal);
            const elapsed = Math.max(0, Date.now() - start);
            if (!res.ok) {
                const errText = await res.text().catch(() => '');
                明细.push({
                    序号: target.序号,
                    掩码: target.掩码,
                    ok: false,
                    耗时ms: elapsed,
                    错误: `HTTP ${res.status}${errText ? ` ${脱敏错误文本(errText, keys)}` : ''}`,
                });
                continue;
            }
            const json: any = await res.json();
            const ans = json?.answers?.q_ping;
            if (!ans || typeof ans !== 'object') {
                明细.push({ 序号: target.序号, 掩码: target.掩码, ok: false, 耗时ms: elapsed, 错误: '响应缺少 answers.q_ping' });
                continue;
            }
            if (target.key) keyCooldowns.delete(target.key);
            明细.push({
                序号: target.序号,
                掩码: target.掩码,
                ok: true,
                耗时ms: elapsed,
                概率: typeof ans.noul === 'number' ? ans.noul : undefined,
                置信度: typeof ans.confidence === 'number' ? ans.confidence : undefined,
            });
        } catch (error) {
            明细.push({
                序号: target.序号,
                掩码: target.掩码,
                ok: false,
                耗时ms: Math.max(0, Date.now() - start),
                错误: 脱敏错误文本(error instanceof Error ? error.message : String(error), keys),
            });
        }
    }

    const 总数 = 明细.length;
    const 可用数 = 明细.filter(m => m.ok).length;
    const 平均耗时ms = 总数 > 0 ? Math.round(明细.reduce((sum, m) => sum + m.耗时ms, 0) / 总数) : 0;
    return { ok: 可用数 > 0, 总数, 可用数, 平均耗时ms, 明细 };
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
