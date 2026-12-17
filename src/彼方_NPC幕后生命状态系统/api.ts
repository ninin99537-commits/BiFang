import { getSettings } from './settings';
import type { Host } from './host';

type 接口宿主 = Pick<Host, 'model' | 'vars'>;
const 直连超时 = 300_000;
const 截断错误文案 = '输出被截断(finish_reason=length): 已达「最大输出Token」上限，请调大最大输出Token或精简追踪名单';

function normalizeBaseUrl(url: string) {
    const raw = (url ?? '').trim();
    if (!raw) return '';
    if (raw.endsWith('#')) return raw.slice(0, -1).trim().replace(/\/+$/, '');
    const trimmed = raw
        .replace(/\?.*$/, '')
        .replace(/\/+$/, '')
        .replace(/\/chat\/completions$/i, '')
        .replace(/\/+$/, '');
    return !trimmed ? '' : /\/v\d+(?:[a-z]+\d*)?(?:\/|$)/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}
function 解析接口参数(host: 接口宿主, options?: any) {
    const baseCfg = getSettings(host).接口, ov = options?.接口;
    const timeoutMs = typeof options?.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 0;
    return {
        地址: String(ov?.地址 ?? baseCfg.地址 ?? ''), 密钥: String(ov?.密钥 ?? baseCfg.密钥 ?? ''),
        模型: ov?.模型 ?? baseCfg.模型, 温度: options?.temperature ?? ov?.温度 ?? baseCfg.温度,
        最大token: options?.max_tokens ?? ov?.最大token ?? baseCfg.最大token,
        直连: ov?.直连 ?? baseCfg.直连, 流式: ov?.流式 ?? baseCfg.流式 ?? false,
        signal: options?.signal as AbortSignal | undefined, timeoutMs,
    };
}
function requestContext(host: 接口宿主, options?: any) {
    const cfg = 解析接口参数(host, options);
    const maskedUrl = cfg.地址.trim().replace(/([?&](?:key|token|api_key|apiKey|apikey)=)[^&]*/gi, '$1***');
    return `地址=${maskedUrl || '(未填)'}, 模型=${cfg.模型 || '(未选)'}, 最大token=${cfg.最大token}, 方式=${cfg.直连 ? '直连' : '酒馆转发'}`;
}
/** 日志标签：调用方显式传 `标签` 优先；未传时按「是否覆盖了接口配置」推断（目前只有副接口会传 options.接口） */
function 日志标签(options?: any) {
    const 显式 = String(options?.标签 ?? '').trim();
    return 显式 || (options?.接口 ? '副接口' : '主接口');
}
const policyBlockHint = (message: string) =>
    /violat|prohibit|policy|sensitive words|unsupported content|content filter/i.test(message)
        ? '\n(疑似被接口/模型的成人内容政策拦截, 如 Google Gemini 的 Prohibited Use policy——这类服务在请求输入层就会拒绝含敏感词的提示词, 无法靠提示词绕过。可尝试: 关闭「女性NPC生理监测」, 或换用 DeepSeek/GLM/Qwen/Claude 等无此类硬过滤的模型)'
        : '';
const buildHeaders = (密钥: string): Record<string, string> => {
    const key = String(密钥 ?? '').trim();
    return key ? { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` } : { 'Content-Type': 'application/json' };
};
/**
 * 报错预览：给前 N 字，**并标明总字数**。
 *
 * ⚠ 零截断纪律：预览不带字数标注 = "看起来完整其实被砍过"的假象。
 *   报错要能一眼看出错在哪；完整错误体另有落点（控制台 / 日志页）。
 */
const 报错预览 = (文本: unknown, 上限: number): string => {
    const 文 = String(文本 ?? '');
    return 文.length > 上限 ? `${文.slice(0, 上限)}…（预览，共 ${文.length} 字）` : 文;
};
function readableError(status: number, bodyText: string) {
    let msg = 报错预览(bodyText, 300);
    try { const d = JSON.parse(bodyText), detail = d?.error?.message ?? d?.message; if (detail) msg = 报错预览(detail, 300); } catch { /* 忽略非 JSON 错误体 */ }
    return `${status}: ${msg || '未知错误'}`;
}
function extractTextContent(choice: any) {
    const c = choice?.message?.content;
    if (typeof c === 'string' && c) return c;
    if (Array.isArray(c)) { const p = c.map(x => (typeof x === 'string' ? x : x?.text ?? x?.content ?? '')).filter(Boolean).join(''); if (p) return p; }
    return [choice?.text, choice?.message?.text, choice?.message?.content_text].find(v => typeof v === 'string' && v) ?? '';
}
function describeEmptyContent(choice: any, data: any) {
    const finish = choice?.finish_reason, detail = 报错预览(JSON.stringify(data), 300);
    if (choice?.message?.reasoning_content)
        return `模型只返回了推理内容而没有正文(reasoning_content 非空, finish_reason=${finish})。这通常是「最大输出Token」被推理过程占满所致, 请调大最大输出Token, 或改用不带思考/推理的模型。\n响应摘要: ${detail}`;
    return `choices 数量=${Array.isArray(data?.choices) ? data.choices.length : 0}, finish_reason=${finish}, content 为空。请检查模型名是否正确、是否支持当前参数。\n响应摘要: ${detail}`;
}

async function fetchModelList(host: 接口宿主, options?: any) {
    const cfg = 解析接口参数(host, options), base = normalizeBaseUrl(cfg.地址);
    if (!base) throw Error('请先填写接口地址');
    if (!cfg.直连) {
        try { return await host.model.list({ apiurl: base, key: cfg.密钥.trim() }); }
        catch (error) { throw Error(`通过酒馆服务器获取模型列表失败(${requestContext(host, options)}), 请检查地址与密钥`, { cause: error }); }
    }
    let response: Response;
    try { response = await fetch(`${base}/models`, { headers: buildHeaders(cfg.密钥) }); }
    catch (error) { throw Error(`无法连接到接口地址(${requestContext(host, options)}), 请检查地址是否正确或是否允许跨域(CORS)`, { cause: error }); }
    if (!response.ok) throw Error(`获取模型列表失败(${requestContext(host, options)}) (${readableError(response.status, await response.text())})`);
    const data = await response.json();
    return (data?.data ?? []).map((m: any) => (typeof m === 'string' ? m : m?.id)).filter((id: any) => typeof id === 'string' && id.length > 0);
}

async function chatCompletion(host: 接口宿主, messages: any[], options?: any) {
    const startedAt = Date.now();
    const inputChars = messages.reduce((sum: number, m: any) => sum + String(m.content ?? '').length, 0);
    const 标签 = 日志标签(options), 模型 = String(解析接口参数(host, options).模型 ?? '').trim() || '(未选)';
    try {
        const content = await chatCompletionInner(host, messages, options);
        console.info(`[彼方·${标签}] 请求完成: ${((Date.now() - startedAt) / 1000).toFixed(1)}s, 模型=${模型}, 输入${inputChars}字, 输出${content.length}字`);
        return content;
    } catch (error) {
        console.warn(`[彼方·${标签}] 请求${error instanceof Error && /中断/.test(error.message) ? '被中断' : '失败'}: ${((Date.now() - startedAt) / 1000).toFixed(1)}s 后结束, 模型=${模型}, ${error instanceof Error ? error.message.split('\n')[0] : error}`);
        throw error;
    }
}

async function chatCompletionInner(host: 接口宿主, messages: any[], options?: any) {
    const cfg = 解析接口参数(host, options);
    messages = messages.map((m: any) => ({
        ...m,
        content: String(m.content ?? '').replace(/\{\{\s*roll\s+(\d+)d(\d+)\s*\}\}/gi, (_m, c, s) => {
            const count = Math.min(100, Math.max(1, +c)), sides = Math.min(10000, Math.max(1, +s));
            let t = 0; for (let i = 0; i < count; i++) t += 1 + Math.floor(Math.random() * sides);
            console.info(`[彼方] 掷骰: ${count}d${sides} = ${t}`); return String(t);
        }),
    }));
    const base = normalizeBaseUrl(cfg.地址);
    if (!base) throw Error('请先填写接口地址');
    if (!cfg.模型) throw Error('请先选择模型');
    if (cfg.signal?.aborted) throw Error('用户已中断本次更新');
    if (cfg.直连) return await 直连请求(host, base, cfg, messages, options);

    const orderedPrompts = messages.map((m: any) => ({ role: m.role, content: m.content }));
    const userInput = orderedPrompts[orderedPrompts.length - 1]?.role === 'user' ? orderedPrompts.pop()!.content : '';
    const generationId = `bifang_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const stopHandler = () => { try { host.model.stop(generationId); } catch { /* 忽略停止异常 */ } };
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null, timedOut = false;
    let rejectOnAbort: (() => void) | undefined;
    const racers: Promise<any>[] = [
        host.model.raw({
            generation_id: generationId, user_input: userInput, should_silence: true, should_stream: cfg.流式, max_chat_history: 0,
            custom_api: { apiurl: base, key: cfg.密钥.trim(), model: cfg.模型, source: 'openai', temperature: cfg.温度, max_tokens: cfg.最大token },
            ordered_prompts: orderedPrompts,
        }),
        new Promise((_, reject) => {
            rejectOnAbort = () => reject(Error('用户已中断本次更新'));
            cfg.signal?.addEventListener('abort', rejectOnAbort, { once: true });
        }),
    ];
    if (cfg.timeoutMs > 0) racers.push(new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => { timedOut = true; stopHandler(); reject(Error(`请求超时(${Math.round(cfg.timeoutMs / 1000)}s)`)); }, cfg.timeoutMs);
    }));
    cfg.signal?.addEventListener('abort', stopHandler, { once: true });
    try {
        const result = await Promise.race(racers);
        const content = typeof result === 'string' ? result : (result as any)?.content ?? '';
        if (!content) throw Error(`响应中没有找到有效的正文内容(${requestContext(host, options)})。可能是推理模型把最大输出Token用尽(无正文), 或模型不支持当前参数。请调大「最大输出Token」或更换模型后重试。`);
        return content;
    } catch (error) {
        if (cfg.signal?.aborted) throw Error('用户已中断本次更新', { cause: error });
        if (timedOut) throw Error(`请求超时(${Math.round(cfg.timeoutMs / 1000)}s, ${requestContext(host, options)})`, { cause: error });
        if (error instanceof Error && /无法连接到|接口返回错误|响应中|获取模型/.test(error.message)) throw error;
        if (error instanceof Error && /Gateway|timeout|time-out|超时/i.test(error.message))
            throw Error(`生成超时(${requestContext(host, options)}，可能是推理模型的思考时间过长, 或接口负载高)。可调小「最大输出Token」或换更快的模型后重试。原始错误: ${error.message}`, { cause: error });
        const errText = error instanceof Error ? error.message : String(error);
        throw Error(`通过酒馆服务器请求失败(${requestContext(host, options)}): ${errText}${policyBlockHint(errText)}`, { cause: error });
    } finally {
        if (timeoutTimer !== null) clearTimeout(timeoutTimer);
        cfg.signal?.removeEventListener('abort', stopHandler);
        if (rejectOnAbort) cfg.signal?.removeEventListener('abort', rejectOnAbort);
    }
}

async function 直连请求(host: 接口宿主, base: string, cfg: ReturnType<typeof 解析接口参数>, messages: any[], options: any) {
    const controller = new AbortController(), timeoutMs = cfg.timeoutMs || 直连超时;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const onAbort = () => controller.abort();
    cfg.signal?.addEventListener('abort', onAbort, { once: true });
    const 翻译中断 = (error: unknown): never => {
        if (cfg.signal?.aborted) throw Error('用户已中断本次更新', { cause: error });
        if (timedOut || (error instanceof Error && error.name === 'AbortError'))
            throw Error(`请求超时(${Math.round(timeoutMs / 1000)}s, ${requestContext(host, options)})`, { cause: error });
        throw error;
    };
    try {
        let response: Response;
        try {
            response = await fetch(`${base}/chat/completions`, {
                method: 'POST', headers: buildHeaders(cfg.密钥), signal: controller.signal,
                body: JSON.stringify({ model: cfg.模型, messages, stream: cfg.流式, temperature: cfg.温度, max_tokens: cfg.最大token }),
            });
        } catch (error) {
            if (cfg.signal?.aborted || timedOut || (error instanceof Error && error.name === 'AbortError')) return 翻译中断(error);
            throw Error(`无法连接到接口地址(${requestContext(host, options)})。请检查地址是否正确或是否允许跨域(CORS)`, { cause: error });
        }
        if (!response.ok) {
            let bodyText = '';
            try { bodyText = await response.text(); } catch (error) { return 翻译中断(error); }
            const errText = readableError(response.status, bodyText);
            throw Error(`请求失败 (${errText})${policyBlockHint(errText)}`);
        }
        if (cfg.流式) {
            if (!response.body) throw Error('接口不支持流式响应(body 为空), 请关闭「流式输出」后重试');
            const reader = response.body.getReader(), decoder = new TextDecoder();
            let content = '', reasoning = '', buffer = '', 结束原因 = '', 流错误 = '';
            const 处理事件 = (事件文本: string) => {
                const 载荷 = 事件文本.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n').trim();
                if (!载荷 || 载荷 === '[DONE]') return;
                try {
                    const obj = JSON.parse(载荷);
                    if (obj?.error) {
                        流错误 = typeof obj.error === 'string' ? obj.error : (obj.error?.message ?? JSON.stringify(obj.error));
                        return;
                    }
                    const choice = obj?.choices?.[0];
                    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) 结束原因 = choice.finish_reason;
                    const delta = choice?.delta ?? {};
                    if (typeof delta.content === 'string') content += delta.content;
                    if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
                } catch { /* 忽略非完整 SSE 分片 */ }
            };
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    let 边界;
                    while ((边界 = buffer.search(/\r?\n\r?\n/)) >= 0) {
                        处理事件(buffer.slice(0, 边界));
                        buffer = buffer.slice(边界).replace(/^\r?\n\r?\n/, '');
                        if (流错误) throw Error(`接口返回错误: ${报错预览(流错误, 300)}${policyBlockHint(流错误)}`);
                    }
                }
                buffer += decoder.decode();
                if (buffer.trim()) 处理事件(buffer);
                if (流错误) throw Error(`接口返回错误: ${报错预览(流错误, 300)}${policyBlockHint(流错误)}`);
            } catch (error) {
                if (error instanceof Error && error.message.startsWith('接口返回错误:')) throw error;
                return 翻译中断(error);
            } finally {
                try { reader.releaseLock(); } catch { /* 忽略释放锁异常 */ }
            }
            if (结束原因 === 'length') throw Error(截断错误文案);
            if (!content) throw Error(reasoning.length > 0
                ? `响应中没有找到有效的正文内容。模型只返回了推理内容(${reasoning.length}字)而没有正文, 通常是「最大输出Token」被推理占满, 请调大最大输出Token。`
                : `响应中没有找到有效的正文内容(${requestContext(host, options)})。请检查模型名是否正确、是否支持当前参数。`);
            return content;
        }
        let data: any;
        try { data = await response.json(); } catch (error) { return 翻译中断(error); }
        if (data?.error) { const msg = typeof data.error === 'string' ? data.error : (data.error?.message ?? JSON.stringify(data.error)); throw Error(`接口返回错误: ${报错预览(msg, 300)}${policyBlockHint(String(msg))}`); }
        if (data?.choices?.[0]?.finish_reason === 'length') throw Error(截断错误文案);
        const content = extractTextContent(data?.choices?.[0]);
        if (!content) throw Error(`响应中没有找到有效的正文内容。${describeEmptyContent(data?.choices?.[0], data)}`);
        return content;
    } finally { clearTimeout(timer); cfg.signal?.removeEventListener('abort', onAbort); }
}
export { chatCompletion, fetchModelList, normalizeBaseUrl, requestContext };
export type { 接口宿主 };
