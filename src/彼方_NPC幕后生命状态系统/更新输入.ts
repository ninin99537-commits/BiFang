// 本轮"取料 + 组装提示词"(候选2 第四块)。
// 从最近几条 AI 回复里取出正文/上下文/当前卡/人设, 汇成发给模型的消息数组。
// 读聊天记录的小工具在 聊天取料.ts, 这里直接用。
// 前置条件不满足时(如没有可用的 AI 回复)返回 null: 提示已经发过, 调用方直接收工。

// 依赖按实际用到的符号具名导入(形态守卫见 tests/no-bundle-artifacts.test.ts)
import { buildUpdateMessages } from './prompts';
import { 名字出现, 上下文, 最近回复, 正文过滤, 时间提示, 时间跳跃, 补全中文月日时间, 追踪NPC } from './聊天取料';
import { 剧情跨度 } from './剧情时间';
import { getPersonaTextForNpc, 创建本轮求值环境, 建世界书索引, 读取世界书段 } from './worldbook';
import { 压缩记忆回溯 } from './记忆回溯';
// ⚠ P10（2026-11-26）：恋爱对象判据走唯一构造点（原来是第五份内联判据）
import { 是恋爱对象 } from './卡字段';
import { 立场值键, 立场待重判键 } from './立场规则';
import { updateClearLayer, 读取快照序列 } from './快照';
import { 从存储重读 } from './当前状态';
import { 生成近期轨迹, 轨迹上限 } from './轨迹';
import { toastWarning } from './toast';
import { 确保周期长度 } from './生理规则';
import { 卡视图, 播种回写 } from './卡视图';
import { 计算规模 } from './规模';
import { 格式化烟火保密切片, 读取烟火保密切片 } from './烟火联动';
import { 提及名字们, 自动唤醒休眠NPC, 自动沉寂休眠NPC } from './提及';

type 取料参数 = { host: any; settings: any; force: any; timing: any; debugStore: any };
export async function 收集本轮输入(参数: 取料参数) {
    const { host, settings, force, timing, debugStore } = 参数;

    // ── 2026-11-20 C2：不再自己 `loadData`，走 `当前状态.从存储重读` ──
    //  六条读路径（update / 数据变更 / 清空 / 更新输入 / 世界书注入 / 数据仓 reload）
    //  收成一个入口。这里要的是"盘上那份"作为本轮增量重填的基底，
    //  `从存储重读` 同时把界面拉到同一份 —— 于是"算的时候用的"和"用户看到的"不会分叉。
    //
    // ⚠ 2026-11-22（需求方 #767 顺带一条）：**改 `从存储重读` 的签名时，两处都要动。**
    //
    //   这条路径（`收集本轮输入`）与 `应用更新.applyUpdate` 的路径**读的是同一个函数**
    //   （`从存储重读` → `快照.loadData`）。以前它们各写一遍 `loadData`，
    //   C2 收成一个入口之后只剩一处实现 —— 但**入口有两个**：
    //
    //     · 这里（取料：把盘上那份当作本轮增量重填的基底）
    //     · `applyUpdate` 一侧（合并前的基底）
    //
    //   所以改签名 / 改语义时，只改一处会让两条路径读到**不同形状的数据**，
    //   而且**不会报错** —— 这是最容易漏的一类。改之前先 grep `从存储重读`。
    let data = 从存储重读(host);
    // 获取玩家/主角名, 避免给主角建档; 顺带清理历史误建的主角卡
    const playerName = host.persona.name();
    // 主角信息(persona 描述): 主 AI 能看到 persona, 彼方此前没有读取渠道——
    // 主角设定不写在世界书里时, 更新 AI 完全不知道主角是谁, 这里补齐。
    // 零截断原则: 全量发送, 不在发送时砍内容(规模控制只做在源头的读取范围/账本容量)。
    const playerDescription = host.persona.description().trim();
    if (playerName && data.NPC[playerName]) {
        delete data.NPC[playerName];
        data.名单 = data.名单.filter(name => name !== playerName);
    }
    // 手动更新不再撤销当前快照(旧行为"先回退再重填"会把本轮自动更新积累的其他 NPC
    // 一起退回旧快照, 频繁手动更新时表现为角色/更新次数反复消失)——直接以现有状态为基底
    // 增量重填, 更新次数照常累加。
    const recentCount = Math.max(1, settings.更新.读取最近回复数 ?? 3);
    let clearLayer = data.清空层 ?? 0;
    // 清空层自适应: 清空后楼层被删到清空层以下时, 现有楼层号永远追不上清空层,
    // 自动更新会被静默卡死。此时把清空层自动挪到最新楼层(等价于"从没更新过",
    // 之后的新楼层照常分析), 与 v1.10 的行为一致。
    if (!force && clearLayer > 0) {
        let lastId = -1;
        try {
            lastId = host.chat.lastMessageId();
        }
        catch {
            // 取不到楼层就保持上面的 -1(不参与清空层下移)
        }
        if (lastId >= 0 && clearLayer > lastId) {
            const oldClearLayer = clearLayer;
            clearLayer = lastId;
            data.清空层 = clearLayer;
            try {
                updateClearLayer(host, clearLayer);
                console.warn(`[彼方] 清空层 #${oldClearLayer} 高于当前最新楼层 #${lastId}, 已自动下移到 #${lastId}(之后的新楼层照常分析)`);
            }
            catch (error) {
                console.warn('[彼方] 清空层下移失败(不影响本次更新):', error);
            }
        }
    }
    // 自动更新只分析清空之后的楼层；手动更新(force)强制分析最近 N 条
    let recent = 最近回复(host, recentCount);
    if (!force)
        recent = recent.filter((message: any) => message.message_id > clearLayer);
    // 慢一步: 自动更新只分析到**倒数第二层** —— 最新那条 AI 回复不进分析。
    // 放在清空层过滤之后: 先确定"这一轮本来要分析哪几条", 再去掉最后一条。
    // 手动更新(force)不受影响: 用户点了「更新」就是"现在要", 最新层必须算进去。
    // recent 去掉末位后, update.ts 里"锚点 = recent 末位的 message_id"自动落到 N−1,
    // 所以锚点写法一个字都不用改(这是选这个方案的原因)。
    if (!force && settings.更新.慢一步)
        recent = recent.slice(0, -1);
    if (recent.length === 0) {
        if (force) {
            toastWarning('彼方: 没有可分析的AI回复（请确认已生成至少一条AI回复）', '彼方');
        }
        else if (settings.更新.慢一步) {
            // 慢一步排除后为空 = 当前只有 1 条 AI 回复。这是开关的必然代价(首轮一定遇到),
            // 必须给可见提示 —— 只 console.warn 的话用户会以为"更新坏了"。
            // 两个渠道都给: toast 给用户看, console.warn 给"日志页/控制台"这条排查路
            // (提示条画在 DOM 上, 某些环境(无 document / 被抑制)会静默失败, 那时至少还有这一行)。
            const 文案 = '彼方：已开启「慢一步」，但当前只有 1 条 AI 回复，跳过本轮更新（至少需要两条）。';
            toastWarning(文案, '彼方');
            console.warn(文案);
        }
        else {
            console.warn('[彼方] 未找到新的AI回复(清空后或仅剩旧楼层), 跳过本次更新');
        }
        return null;
    }
    const filter = 正文过滤(settings.标签);
    // 标注每条回复的顺序，最后一条为【最新回复】，让 AI 明确当前场景以最新一条为准
    const reply = recent
        .map((message: any, index: number) => `【${index === recent.length - 1 ? '最新回复' : `较早回复 ${index + 1}`}】\n${filter(message.message)}`)
        .join('\n\n');
    // 正文提及自动唤醒：此前因长期沉寂进入「自动休眠」的角色，一旦正文再次提及即在本轮唤醒纳入追踪并按跨度补演
    const 唤醒结果 = 自动唤醒休眠NPC(data.NPC ?? {}, reply);
    const 本轮唤醒名单 = 唤醒结果.唤醒;
    const 本轮唤醒集合 = new Set(本轮唤醒名单);
    if (本轮唤醒名单.length > 0) {
        data = { ...data, NPC: 唤醒结果.NPC };
        console.info(`[彼方] 正文重新提及，已自动唤醒沉寂角色: ${本轮唤醒名单.join('、')}`);
    }
    // 更新前预判自动沉寂休眠：已达双阈值且本轮正文未提及的角色提前休眠，避免刚花 token 推完新状态、收尾立刻打成冷档案白忙活
    const 预判沉寂楼层 = settings.更新.自动休眠楼层 ?? 0;
    if (预判沉寂楼层 > 0) {
        const 预判锚点 = recent[recent.length - 1]?.message_id;
        const 本轮提及集 = new Set<string>();
        for (const [名, 卡] of Object.entries(data.NPC ?? {})) {
            if (提及名字们(名, 卡).some(n => 名字出现(reply, n)))
                本轮提及集.add(名);
        }
        const 预判休眠 = 自动沉寂休眠NPC(data.NPC ?? {}, 预判锚点, 预判沉寂楼层, {
            剧情时间: data.剧情时间 ?? '',
            阈值天数: settings.更新.自动休眠天数 ?? 0,
            跳过名: 本轮提及集,
        });
        if (预判休眠.休眠.length > 0) {
            data = { ...data, NPC: 预判休眠.NPC };
            console.info(`[彼方] 更新前预判沉寂休眠（跳过本轮推演省 token）: ${预判休眠.休眠.join('、')}`);
        }
    }
    const tracked = 追踪NPC(host, settings, data);
    const rawTimeJump = 时间跳跃(reply);
    // 名字提示用**过滤后**的正文判断(思维链/隐藏标签里提到的名字不算"出现过")，支持简称拆段与曾用名
    const inSceneHint = tracked.filter((name: string) =>
        提及名字们(name, data.NPC?.[name]).some(n => 名字出现(reply, n)),
    );
    const replyIds = new Set(recent.map(message => message.message_id));
    // 手动更新(force)连上下文一起完整分析（含清空前的用户输入）；自动更新才受清空层约束
    // 「最近剧情」上下文只取最新 1 层用户输入（正文仍按「读取最近 N 条」）
    const rawContext = 上下文(host, recent[recent.length - 1].message_id, filter, 1, replyIds, force ? 0 : clearLayer);
    // 记忆插件把 <recall> 编码块追加在用户输入后面: 世界书扫描要用原文(AM 编码靠它激活纪要),
    // 但发给更新 AI 的"本轮用户输入"里只留一行"编码(距今)", 免得把旧记忆当成本轮发生的事
    const context = 压缩记忆回溯(rawContext);
    timing.前置 = Date.now() - timing.start;
    const worldbookStart = Date.now();
    // 世界书段与条数出自**同一次组装**: 条数不能靠事后按分隔符数(条目正文里本来就有空行)。
    // 2026-11-20 C6: `已发身份` 一并取出来 —— 人设参考靠它**按身份**跳过已发条目，
    // 而不是渲染完再用文本猜（两条路径的 `<if seed:>` 会展开出不同文本）。
    const 本轮环境 = 创建本轮求值环境(host);
    const { 文本: worldbook, 条数: worldbook条数, 已发身份: 世界书已发身份 } = settings.更新.注入世界书
        ? await 读取世界书段(host, [rawContext, reply].filter(Boolean).join('\n\n'), settings.更新.注入世界书排除 ?? [], settings.更新.常驻世界书条目 ?? [], 本轮环境)
        : { 文本: '', 条数: 0, 已发身份: new Set<string>() };
    timing.世界书 = Date.now() - worldbookStart;
    // ── 2026-11-20 C5：时间提示改成**判别式联合**（需求方 #482）──
    //
    //  原来它返回裸字符串 —— `20:30` 和 `2026-01-02 20:30` 长得一样"能用"，
    //  于是三处消费方都把它当完整时间处理：
    //    · 跨度计算 → 靠解析失败兜底（能降级，但那是**碰巧**，不是设计）
    //    · `最后剧情时刻` 持久字段 → **裸时分落盘**
    //    · 提示词权威段 → **`20:30` 出现在「务必以此为准」后面**
    //
    //  最后那条是最糟的：模型面对"务必以此为准"的残缺值只能自己编日期，
    //  而规则同时写着"严禁自创时间线" —— **自相矛盾**。
    const 时间提示结果 = 时间提示(worldbook, reply, context);
    // 只有「完整」那支能当基准；其余两支一律按"没有可靠时间"处理
    const storyTimeHint = 时间提示结果.形 === '完整' ? 时间提示结果.文本 : '';
    // 「仅时分」仍要带出去（它还能进"上次推断，仅供参考"那一行），但**不进**上面那个变量。
    const 仅时分提示 = 时间提示结果.形 === '仅时分' ? 时间提示结果.文本 : '';
    if (仅时分提示) {
        // 显式记一句：不再靠"解析失败"隐式兜底，排查时一眼看得出是数据缺日期，不是代码坏了
        console.info(`[彼方] 本轮正文只提到时分(${仅时分提示})、未给出日期 —— 跨度跳过、不写「最后剧情时刻」、不进权威段`);
    }
    // 批1·A2: 跨度由**代码算**, 不让模型自己回忆 —— 模型只看得到最近 N 条回复,
    // 它没有"上次更新是什么时候"的可靠记忆, 让它自己判断"过了三天还是一小时"只能靠猜。
    // 唯一可算的口径: 本轮从正文提取的时刻(storyTimeHint) − 上轮快照里的 `剧情时间` 结束端。
    // 算不出来时**显式标注跳过**, 绝不当成 0 —— 当成 0 会让模型以为"刚刚才过", 比不算更糟。
    // 空值分支也保留同一个前缀句式("距上次更新已过"), 只是内容写"跳过（无时间）"——
    // 三个分支句式一致, 验收在注入里一眼能看出"这一步走了, 只是没算出时间", 而不是"这行没了"。
    const 跨度基准时刻 = storyTimeHint || (仅时分提示 ? 补全中文月日时间(reply, data.剧情时间 ?? '', 仅时分提示) : '');
    const spanResult = 剧情跨度(data.剧情时间, 跨度基准时刻);
    const storySpan = spanResult ? spanResult.文本 : '跳过（无时间）';
    // 已通过正文明确时刻算出为同日短跨度(<6h)时，抑制正则误捕到的"次日"等时间跳跃提示，避免与跨度正面冲突
    let timeJump = rawTimeJump;
    if (timeJump && spanResult && spanResult.档 === '短' && spanResult.小时 < 6) {
        console.info(`[彼方] 已算出短跨度(${spanResult.文本})，抑制正文时间跳跃词「${timeJump}」误报`);
        timeJump = null;
    }
    // 批1.5·方案0: 从最近几份楼层快照 diff 出"近期轨迹"。
    // 轨迹是**独立注入段**(不是注入表的一列), 用来告诉模型"过去几层谁变了什么方向" ——
    // 旧卡只说"现在是什么样", 没有这层信息模型就容易写回原地或前后矛盾。
    // 四个口子(无更早快照/中间缺/跨清空层/形状不一致)全部由 轨迹.ts 内部挡, 这里只负责取料。
    const 轨迹结果 = 生成近期轨迹(读取快照序列(host, 轨迹上限.K层), data.清空层 ?? 0, new Set(tracked));
    const recentTrace = 轨迹结果.文本;
    if (recentTrace)
        console.info(`[彼方] 近期轨迹: 用 ${轨迹结果.用了快照数} 份快照, 写出 ${轨迹结果.写出条数} 条变化${轨迹结果.跳过形状不一致 ? `, 跳过 ${轨迹结果.跳过形状不一致} 个形状不一致字段` : ''}${轨迹结果.截掉清空层前 ? `, 清空层截掉 ${轨迹结果.截掉清空层前} 份` : ''}`);
    const currentCards: Record<string, any> = {};
    // 批2·B2: 逐 NPC 的「最后剧情时刻」—— 与批1 的**全局**跨度是两回事, 别混用。
    // 全局跨度回答"这次更新离上次更新过了多久"; 这里回答"这个 NPC 自己多久没被更新过"。
    // 卡上没这个键(存量卡)就**用本轮时刻补写** —— 照 `确保周期长度` 的范式:
    // 改的是发给模型/写回数据的**副本**, 但同步回写 data, 让后续合并直接沿用, 不每轮重算。
    const 本轮剧情时刻 = storyTimeHint;
    for (const name of tracked) {
        const oldCard = data.NPC[name];
        if (!oldCard)
            continue;
        // ── 2026-11-20 候选 2：四个动作搬进 `卡视图.ts` ──
        //
        //  以前这一段是 40 行混在一起的 for 循环：
        //    · 删键 / 恋爱闸 / 台账归一（**纯**，只改副本）
        //    · 播种最后剧情时刻 / 周期长度（**有副作用**，写回 oldCard）
        //
        //  **混着的时候你没法回答"这行改了副本还是原卡"** —— 那正是最容易出错的地方。
        //  现在拆成两层，各自有判据：
        //    · `播种回写(oldCard, …)` —— 显式声明"我改入参"
        //    · `卡视图(oldCard, …)`   —— 保证不碰入参
        //
        //  ⚠ **顺序**：先播种（补齐），再取视图（投影）。
        //    反过来也能跑（播种写的键不在删除列表里），但"先补齐再投影"更合语义。
        播种回写(oldCard, {
            本轮剧情时刻,
            生理开: settings.更新.生理监测,
            确保周期长度,
        });
        currentCards[name] = 卡视图(oldCard, {
            // 优先用本轮从正文提取的时刻（含年号+中文月日沿用上轮年份的跨度时刻）做催更/攒批判定，没有才退回上一轮剧情时间
            剧情时间: 跨度基准时刻 || data.剧情时间,
            // 非出场、非刚唤醒且全局跨度为短档(≤6h)时省略未触发归档的「往事」，保住更新 AI 有效上下文
            精简往事: !inSceneHint.includes(name) && !本轮唤醒集合.has(name) && spanResult?.档 === '短',
        });
    }
    // 人设注入: 对每个已追踪 NPC, 收集**该 NPC 名字能触发的绿灯(关键词)条目**作为"人设参考"附在卡旁。
    // 与整包 worldbook 注入的区别: 这里**跳过蓝灯常驻条目**——蓝灯无条件下发, 给所有 NPC 的都是同一份
    // "基础世界观", 失去按 NPC 区分人设的意义; 只保留"keys 数组里显式包含 NPC 名字(或曾用名)"的条目,
    // 保证每张卡附的人设参考真的是它自己的人设, 而不是基础世界观。
    //
    // ── 去重（2026-11-20 C6 改）──
    //
    //  **原来**：累积"已经发出去的文本"，用 `已注入文本.includes(text)` 判重。
    //  **那不可靠**：两条路径的求值上下文不同（路径一带 scanText、路径二传空串），
    //  同一条条目里的 `<if seed:某词>` 会展开出**不同文本** → 包含判断失败 →
    //  **同一条设定发两遍，而且内容不一样** → 模型可能当成两个版本。
    //
    //  **现在**：`已发身份`（书名 + 条目标签）在**收集阶段**就跳过已发条目 ——
    //  不依赖渲染产物，所以不受上下文差异影响；而且同一条目**只求值一次**。
    //  `已发文本` 保留作兜底（挡"不同身份但渲染结果恰好相同"的条目）。
    if (settings.更新.注入世界书 && tracked.length > 0) {
        let 已发文本 = worldbook;
        // 跨 NPC 累积：第一个 NPC 发过的人设条目，后面的 NPC 不该再发一遍
        // （一条 keys 写了三个名字的条目，三个人都被追踪时原来会被求值 1+3=4 遍）
        const 已发身份 = new Set<string>(世界书已发身份);
        // ── 2026-11-20 C6b：**索引只建一次**，循环内复用 ──
        //
        //  原来 `getPersonaTextForNpc` 内部对每个 NPC 各遍历一遍所有绑定世界书：
        //  5 个 NPC + 2 本书 = 10 次 `entries()` 调用（本批实测的对照数）。
        //  现在建一次索引 = 书数 次（2 次）。
        //
        //  ⚠ **索引必须独立建，不能复用路径一的激活结果** ——
        //    路径一返回的是"按正文筛选过的激活条目"，而这里要"全量绿灯条目"。
        //    拿激活结果当索引会漏掉"正文没提到但名字匹配"的人设。
        const 索引 = await 建世界书索引(host, settings.更新.注入世界书排除 ?? []);
        for (const name of tracked) {
            const card = currentCards[name];
            if (!card)
                continue;
            const alias = String(card['曾用名'] ?? '').trim();
            try {
                const personaText = await getPersonaTextForNpc(host, name, alias, settings.更新.注入世界书排除 ?? [], 已发文本, 已发身份, 索引, 本轮环境);
                if (personaText && personaText.trim()) {
                    // 零截断原则: 全量发送, 不再截断到 1500 字(规模控制只做在源头的读取范围/条目排除)。
                    card['人设参考'] = personaText.trim();
                    已发文本 += `\n\n${personaText.trim()}`;
                }
            }
            catch (error) {
                console.warn(`[彼方] 获取 NPC「${name}」人设条目失败(不影响本次更新):`, error);
            }
        }
    }
    // 个人跨度明显长于全局跨度的 NPC: 用它自己的「最后剧情时刻」算跨度, 让 Step5 按它补推演。
    // 这是交接说明里「逐 NPC 跨度只写不读」那笔债的消费方。清空(清空全部)会删掉所有卡, 所以不会跨清空层算。
    const 久未更新: { 名: string; 跨度: string }[] = [];
    for (const name of Object.keys(currentCards)) {
        const 个人 = 剧情跨度(data.NPC[name]?.['最后剧情时刻'], 跨度基准时刻);
        if (!个人 || 个人.档 === '短')
            continue;
        if (spanResult && 个人.小时 - spanResult.小时 < 6)
            continue;
        久未更新.push({ 名: name, 跨度: 个人.文本 });
    }
    // 联动烟火保密事件(增强版方案B): 仅提取与当前已追踪(未休眠) NPC 关联的未公开保密事件,
    // 供当事反派/组织成员同步推进「藏起来的打算」(不注入主 AI); 未安装烟火或无关联事件时静默跳过。
    const 锚点楼层 = recent[recent.length - 1]?.message_id;
    const 烟火保密切片 = settings.更新.联动烟火保密 !== false && Object.keys(currentCards).length > 0
        ? 读取烟火保密切片(host, currentCards, 锚点楼层)
        : null;
    const 烟火保密动态 = 烟火保密切片 ? 格式化烟火保密切片(烟火保密切片) : '';
    if (烟火保密切片)
        console.info(`[彼方] 已联动烟火关联保密事件 (${烟火保密切片.条目.length} 条，来自烟火 #${烟火保密切片.楼层} 楼快照)`);
    const { messages } = buildUpdateMessages({
        reply,
        replyCount: recent.length,
        context,
        timeJump,
        tracked,
        inSceneHint,
        currentCards,
        autoTrackEnabled: settings.更新.自动建档 !== false,
        physioEnabled: settings.更新.生理监测,
        // 恋爱子系统: 标记即开关——只有被玩家标记为恋爱对象的 NPC 才进恋爱说明段。
        // 没有任何标记时是空数组, 恋爱段输出空串, 提示词与改动前逐字节相同(零成本、零回归)。
        恋爱对象名单: tracked.filter((name: string) => 是恋爱对象(currentCards[name])),
        // 2026-11-29: `立场值` 设了 发模型: false, 模型看不到卡上已有立场值 —— 必须由代码从原卡算出真正未初始化的名单点名催报,
        // 否则所有已初始化的非恋爱 NPC 都会在每轮被迫重复报「开局」。
        立场待开局名单: tracked.filter((name: string) => {
            const 原卡 = data.NPC[name];
            if (!原卡 || 是恋爱对象(原卡))
                return false;
            return !String(原卡[立场值键] ?? '').trim() || String(原卡[立场待重判键] ?? '').trim() === '是';
        }),
        自定义段: settings.提示词?.自定义段 ?? [], // 用户自定义段: 只插锚点, 不改内置提示词
        预填充: !!settings.更新.预填充,
        worldbook,
        烟火保密动态,
        currentStoryTime: data.剧情时间,
        storyTimeHint,
        // 仅时分那支单独传：它只进"仅供参考"，绝不进「务必以此为准」（2026-11-20 C5）
        storyTimeHint仅时分: 仅时分提示,
        storySpan,
        久未更新,
        本轮唤醒名单,
        recentTrace,
        playerName,
        playerDescription,
        // 宏展开由调用方注入: prompts.ts 因此不依赖宿主(与 模型请求.ts 的 发请求/记日志 同一路子)
        展开宏: (text: string) => {
            try {
                return host.macros?.expand?.(text) ?? text;
            }
            catch {
                return text;
            }
        },
    });
    const 请求体 = messages
        .map(message => `【${message.role === 'system' ? '系统指令' : message.role === 'user' ? '用户' : '助手'}】\n${message.content}`)
        .join('\n\n────────\n\n');
    // 规模四数与请求体同源: 都取自**这一轮真正要发出去的那份**(messages / currentCards / worldbook)
    const 规模 = 计算规模({
        追踪: tracked.length,
        卡片: currentCards,
        世界书条数: worldbook条数,
        世界书字数: worldbook.length,
        请求体,
    });
    debugStore.record({
        time: Date.now(),
        model: settings.接口.模型,
        replyIds: recent.map(message => message.message_id),
        replyPreview: reply.slice(0, 150),
        request: 请求体,
        规模,
    });
    console.info(`[彼方] 开始更新幕后NPC状态 (使用最近 ${recent.length} 条回复: #${recent.map(message => message.message_id).join(', #')})`);

    return { data, messages, playerName, recent, timeJump };
}



