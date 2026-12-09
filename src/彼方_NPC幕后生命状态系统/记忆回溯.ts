// 彼方 · 记忆回溯块压缩（纯函数）
const 说明段 = /[^\n]*(?:以上是用户的本轮输入|以下输入的代码为既定事实记忆)[\s\S]*?(?=<recall>)/g;
const 时间约束表段 = /\[时间约束词\][\s\S]*?(?=<recall>)/g;
const 新版输入外壳 = /以下是用户的本轮输入[：:]\s*<本轮用户输入>([\s\S]*?)<\/本轮用户输入>/g;
const 回溯块 = /<recall>([\s\S]*?)<\/recall>/g;

function 取编码(块: string): string[] {
    const 结果: string[] = [];
    for (const 行 of String(块 ?? '').replace(/(?:\\r)?\\n/g, '\n').split(/\r?\n/)) {
        const m = 行.match(/(AM\d+)\s*\|\s*([^\s|]+)/);
        if (m) 结果.push(`${m[1]}(${m[2]})`);
    }
    return 结果;
}

function 压缩记忆回溯(文本: string): string {
    const 原文 = String(文本 ?? '');
    if (!原文.includes('<recall>')) return 原文;
    return 原文
        .replace(新版输入外壳, (_, 正文: string) => 正文.trim())
        .replace(说明段, '').replace(时间约束表段, '')
        .replace(回溯块, (_, 块: string) => {
            const 编码 = 取编码(块);
            return 编码.length ? `[记忆回溯·历史, 不是本轮发生的事, 括号内为距今时长: ${编码.join(' ')}]` : '';
        })
        .replace(/\n{3,}/g, '\n\n').trim();
}

export { 压缩记忆回溯, 取编码 };
