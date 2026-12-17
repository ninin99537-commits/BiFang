// 彼方 · 平台边界(host)：唯一直接调用酒馆助手全局的地方
import { toastSuccess, toastWarning } from './toast';

interface HostVars {
    get(option: VariableOption): Record<string, any>;
    update(updater: (vars: Record<string, any>) => Record<string, any>, option: VariableOption): Record<string, any>;
    del(path: string, option: VariableOption): { variables: Record<string, any>; delete_occurred: boolean };
    insertOrAssign(variables: Record<string, any>, option: VariableOption): Record<string, any>;
    scriptId(): string;
}

interface HostMacros {
    expand(text: string): string;
}

interface HostEjs {
    prepareContext(): Promise<Record<string, any>>;
    evaluate(text: string, env: Record<string, any>): Promise<string | null>;
    syntaxError(text: string): Promise<string>;
}

interface HostChat {
    messages(range: number | string, options?: Omit<GetChatMessagesOption, 'include_swipes'> & { include_swipes?: false }): ChatMessage[];
    lastMessageId(): number;
    currentChatId(): string | null;
    swipeId?(messageId: number): number | undefined;
}

interface HostEvents {
    onMessageReceived(listener: (messageId: number) => void): EventOnReturn;
    onMessageDeleted(listener: () => void): EventOnReturn;
    onMessageSwiped(listener: (messageId?: number) => void): EventOnReturn;
    onGenerationAfterCommands(listener: () => void): EventOnReturn;
    onChatChanged(listener: (chatId: string) => void): EventOnReturn;
    emit?(eventName: string, payload?: unknown): void;
}

interface HostCharacter {
    name(): string | null;
}

interface HostPersona {
    name(): string | null;
    description(): string;
    lorebook(): string;
}

interface HostModel {
    list(api: { apiurl: string; key?: string }): Promise<string[]>;
    raw(config: GenerateRawConfig): Promise<string | GenerateDetailedResult>;
    stop(generationId: string): boolean;
}

interface HostWorldbook {
    boundNames(): { primary: string | null; additional: string[] };
    boundNamesOf(name: string): { primary: string | null; additional: string[] };
    groupMemberNames(): string[];
    chatName(): string | null;
    getOrCreateChat(): Promise<string>;
    entries(name: string): Promise<WorldbookEntry[]>;
    update(name: string, updater: (entries: WorldbookEntry[]) => TypeFest.PartialDeep<WorldbookEntry>[]): Promise<void>;
    create(name: string, entries: TypeFest.PartialDeep<WorldbookEntry>[]): Promise<void>;
    remove(name: string, predicate: (entry: WorldbookEntry) => boolean): Promise<void>;
}

interface HostToast {
    warn(text: string, title?: string): void;
    success(text: string, title?: string): void;
}

interface HostScript {
    注册按钮(name: string): void;
    监听按钮(name: string, listener: () => void): EventOnReturn | void;
}

interface HostAcu {
    tables(): any;
}

interface Host {
    vars: HostVars;
    chat: HostChat;
    events: HostEvents;
    worldbook: HostWorldbook;
    character: HostCharacter;
    persona: HostPersona;
    model: HostModel;
    macros: HostMacros;
    ejs: HostEjs;
    acu: HostAcu;
    toast: HostToast;
    script: HostScript;
}

function createTavernHost(): Host {
    const safe = <T>(fn: () => T, fallback: T): T => {
        try { return fn(); }
        catch { return fallback; }
    };
    const 卡绑定 = (name: string) => safe(() => {
        const 绑定 = getCharWorldbookNames(name);
        return { primary: 绑定?.primary ?? null, additional: [...(绑定?.additional ?? [])] };
    }, { primary: null, additional: [] });
    return {
        vars: {
            get: option => getVariables(option),
            update: (updater, option) => updateVariablesWith(updater, option),
            del: (path, option) => deleteVariable(path, option),
            insertOrAssign: (variables, option) => insertOrAssignVariables(variables, option),
            scriptId: () => getScriptId(),
        },
        chat: {
            messages: (range, options) => getChatMessages(range, options),
            lastMessageId: () => getLastMessageId(),
            currentChatId: () => safe(() => SillyTavern.getCurrentChatId(), null),
            swipeId: messageId => safe(() => {
                const msg = getChatMessages(messageId, { include_swipes: true })[0];
                return typeof msg?.swipe_id === 'number' && Number.isFinite(msg.swipe_id) ? msg.swipe_id : undefined;
            }, undefined),
        },
        events: {
            onMessageReceived: listener => eventOn(tavern_events.MESSAGE_RECEIVED, listener),
            onMessageDeleted: listener => eventOn(tavern_events.MESSAGE_DELETED, listener),
            onMessageSwiped: listener => eventOn(tavern_events.MESSAGE_SWIPED, listener),
            onGenerationAfterCommands: listener => eventOn(tavern_events.GENERATION_AFTER_COMMANDS, listener),
            onChatChanged: listener => eventOn(tavern_events.CHAT_CHANGED, listener),
            emit: (eventName, payload) => { safe(() => void eventEmit(eventName as EventType, payload), undefined); },
        },
        character: {
            name: () => safe(() => getCharData('current')?.name ?? null, null),
        },
        persona: {
            name: () => safe(() => getCurrentPersonaName() ?? null, null),
            description: () => safe(() => String(getPersona('current')?.description ?? ''), ''),
            lorebook: () => safe(() => String(getPersona('current')?.lorebook ?? ''), ''),
        },
        model: {
            list: api => getModelList(api),
            raw: config => generateRaw(config),
            stop: generationId => stopGenerationById(generationId),
        },
        worldbook: {
            boundNames: () => 卡绑定('current'),
            boundNamesOf: name => 卡绑定(name),
            groupMemberNames: () => safe(() => {
                const 群号 = SillyTavern.groupId;
                if (!群号) return [];
                const 群 = (SillyTavern.groups ?? []).find((item: { id?: unknown }) => String(item?.id) === String(群号));
                return Array.isArray(群?.members) ? [...群.members] : [];
            }, []),
            chatName: () => safe(() => getChatWorldbookName('current') ?? null, null),
            getOrCreateChat: () => getOrCreateChatWorldbook('current'),
            entries: name => getWorldbook(name),
            update: async (name, updater) => { await updateWorldbookWith(name, updater); },
            create: async (name, entries) => { await createWorldbookEntries(name, entries); },
            remove: async (name, predicate) => { await deleteWorldbookEntries(name, predicate); },
        },
        macros: { expand: text => substitudeMacros(text) },
        ejs: {
            prepareContext: () => EjsTemplate.prepareContext(),
            evaluate: async (text, env) => {
                const 插件 = EjsTemplate as unknown as { evalTemplate?: (code: string, context?: Record<string, any>) => Promise<string> };
                const evalFn = typeof 插件.evalTemplate === 'function' ? 插件.evalTemplate
                    : typeof EjsTemplate.evaltemplate === 'function' ? EjsTemplate.evaltemplate : null;
                return evalFn ? await evalFn.call(EjsTemplate, text, env) : null;
            },
            syntaxError: text => EjsTemplate.getSyntaxErrorInfo(text),
        },
        acu: {
            tables: () => safe(() => ((window.parent as any)?.AutoCardUpdaterAPI ?? (window as any).AutoCardUpdaterAPI)?.exportTableAsJson?.(), undefined),
        },
        toast: {
            warn: (text, title) => toastWarning(text, title),
            success: (text, title) => toastSuccess(text, title),
        },
        script: {
            注册按钮: name => appendInexistentScriptButtons([{ name, visible: true }]),
            监听按钮: (name, listener) => eventOn(getButtonEvent(name) as any, listener as any),
        },
    };
}

export { createTavernHost };
export type { Host, HostAcu, HostCharacter, HostChat, HostEjs, HostEvents, HostMacros, HostModel, HostPersona, HostScript, HostToast, HostVars, HostWorldbook };
