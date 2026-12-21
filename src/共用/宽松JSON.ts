// 共用 · 零依赖 ES2018+ JSON5 解析器（利用引擎原生 Unicode 属性替代 json5 包内 ES5.1 码位表）

const WS_RE = /^[\t\v\f\r\n \u00A0\uFEFF\u2028\u2029\p{Zs}]$/u;
const ID_START_RE = /^[\p{ID_Start}$_]$/u;
const ID_CONT_RE = /^[\p{ID_Continue}$\u200C\u200D]$/u;
const HEX_DIGIT_RE = /^[0-9a-fA-F]$/;
const DIGIT_RE = /^[0-9]$/;

export function parseJson5(text: string): unknown {
    const src = String(text ?? '');
    const len = src.length;
    let i = 0;

    const fail = (msg: string): never => {
        throw new SyntaxError(`JSON5: ${msg} at position ${i}`);
    };

    const skipWs = (): void => {
        while (i < len) {
            const ch = src[i];
            if (ch === '/' && src[i + 1] === '/') {
                i += 2;
                while (i < len && src[i] !== '\n' && src[i] !== '\r' && src[i] !== '\u2028' && src[i] !== '\u2029') i++;
                continue;
            }
            if (ch === '/' && src[i + 1] === '*') {
                i += 2;
                const end = src.indexOf('*/', i);
                if (end < 0) fail('Unterminated block comment');
                i = end + 2;
                continue;
            }
            if (WS_RE.test(ch)) {
                i++;
                continue;
            }
            break;
        }
    };

    const readHex = (count: number): number => {
        let val = 0;
        for (let k = 0; k < count; k++) {
            const ch = src[i++];
            if (!ch || !HEX_DIGIT_RE.test(ch)) fail('Invalid hexadecimal escape sequence');
            val = (val << 4) | parseInt(ch, 16);
        }
        return val;
    };

    const readUnicodeEscape = (): string => String.fromCharCode(readHex(4));

    const readString = (quote: string): string => {
        i++; // skip opening quote
        let out = '';
        while (i < len) {
            const ch = src[i++];
            if (ch === quote) return out;
            if (ch === '\n' || ch === '\r') fail('Invalid unescaped newline in string');
            if (ch === '\\') {
                if (i >= len) fail('Unterminated escape sequence');
                const esc = src[i++];
                switch (esc) {
                    case "'": out += "'"; break;
                    case '"': out += '"'; break;
                    case '\\': out += '\\'; break;
                    case '/': out += '/'; break;
                    case 'b': out += '\b'; break;
                    case 'f': out += '\f'; break;
                    case 'n': out += '\n'; break;
                    case 'r': out += '\r'; break;
                    case 't': out += '\t'; break;
                    case 'v': out += '\v'; break;
                    case '0':
                        if (i < len && DIGIT_RE.test(src[i])) fail('Octal escape is not allowed');
                        out += '\0';
                        break;
                    case 'x': out += String.fromCharCode(readHex(2)); break;
                    case 'u': out += readUnicodeEscape(); break;
                    case '\r':
                        if (src[i] === '\n') i++;
                        break;
                    case '\n':
                    case '\u2028':
                    case '\u2029':
                        break;
                    default:
                        if (DIGIT_RE.test(esc)) fail('Invalid numeric escape sequence');
                        out += esc;
                        break;
                }
                continue;
            }
            out += ch;
        }
        return fail('Unterminated string literal');
    };

    const readCodePoint = (): { ch: string; size: number } => {
        const cp = src.codePointAt(i);
        if (cp === undefined) return { ch: '', size: 0 };
        const size = cp > 0xFFFF ? 2 : 1;
        return { ch: String.fromCodePoint(cp), size };
    };

    const readIdentifier = (): string => {
        let out = '';
        if (src[i] === '\\' && src[i + 1] === 'u') {
            i += 2;
            const ch = readUnicodeEscape();
            if (!ID_START_RE.test(ch)) fail('Invalid Unicode escape in identifier start');
            out += ch;
        } else {
            const { ch, size } = readCodePoint();
            if (!ch || !ID_START_RE.test(ch)) fail('Expected identifier');
            out += ch;
            i += size;
        }
        while (i < len) {
            if (src[i] === '\\' && src[i + 1] === 'u') {
                i += 2;
                const ch = readUnicodeEscape();
                if (!ID_CONT_RE.test(ch)) fail('Invalid Unicode escape in identifier part');
                out += ch;
                continue;
            }
            const { ch, size } = readCodePoint();
            if (!ch || !ID_CONT_RE.test(ch)) break;
            out += ch;
            i += size;
        }
        return out;
    };

    const readNumber = (): number => {
        const start = i;
        let sign = 1;
        if (src[i] === '+' || src[i] === '-') {
            if (src[i] === '-') sign = -1;
            i++;
        }
        if (src.startsWith('Infinity', i)) {
            i += 8;
            return sign * Infinity;
        }
        if (src.startsWith('NaN', i)) {
            i += 3;
            return NaN;
        }
        if (src[i] === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
            i += 2;
            const hexStart = i;
            while (i < len && HEX_DIGIT_RE.test(src[i])) i++;
            if (i === hexStart) fail('Invalid hexadecimal number');
            return sign * parseInt(src.slice(hexStart, i), 16);
        }
        const numStart = i;
        let hasInt = false;
        let hasFrac = false;
        if (src[i] === '0') {
            hasInt = true;
            i++;
            if (i < len && DIGIT_RE.test(src[i])) fail('Leading zero in decimal number');
        } else {
            while (i < len && DIGIT_RE.test(src[i])) {
                hasInt = true;
                i++;
            }
        }
        if (src[i] === '.') {
            i++;
            while (i < len && DIGIT_RE.test(src[i])) {
                hasFrac = true;
                i++;
            }
        }
        if (!hasInt && !hasFrac) fail(`Invalid number near "${src.slice(start, start + 10)}"`);
        if (src[i] === 'e' || src[i] === 'E') {
            i++;
            if (src[i] === '+' || src[i] === '-') i++;
            const expStart = i;
            while (i < len && DIGIT_RE.test(src[i])) i++;
            if (i === expStart) fail('Invalid exponent in number');
        }
        const raw = src.slice(numStart, i);
        const val = Number(raw);
        if (Number.isNaN(val)) fail(`Invalid number "${src.slice(start, i)}"`);
        return sign * val;
    };

    const readObject = (): Record<string, unknown> => {
        i++; // skip '{'
        const obj: Record<string, unknown> = {};
        skipWs();
        if (src[i] === '}') {
            i++;
            return obj;
        }
        while (i < len) {
            const key = (src[i] === '"' || src[i] === "'") ? readString(src[i]) : readIdentifier();
            skipWs();
            if (src[i] !== ':') fail('Expected ":" after object key');
            i++;
            const value = readValue();
            if (key === '__proto__') {
                Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
            } else {
                obj[key] = value;
            }
            skipWs();
            if (src[i] === ',') {
                i++;
                skipWs();
                if (src[i] === '}') {
                    i++;
                    return obj;
                }
                continue;
            }
            if (src[i] === '}') {
                i++;
                return obj;
            }
            fail('Expected "," or "}" in object');
        }
        return fail('Unterminated object literal');
    };

    const readArray = (): unknown[] => {
        i++; // skip '['
        const arr: unknown[] = [];
        skipWs();
        if (src[i] === ']') {
            i++;
            return arr;
        }
        while (i < len) {
            arr.push(readValue());
            skipWs();
            if (src[i] === ',') {
                i++;
                skipWs();
                if (src[i] === ']') {
                    i++;
                    return arr;
                }
                continue;
            }
            if (src[i] === ']') {
                i++;
                return arr;
            }
            fail('Expected "," or "]" in array');
        }
        return fail('Unterminated array literal');
    };

    const readValue = (): unknown => {
        skipWs();
        if (i >= len) fail('Unexpected end of input');
        const ch = src[i];
        if (ch === '{') return readObject();
        if (ch === '[') return readArray();
        if (ch === '"' || ch === "'") return readString(ch);
        if (ch === '+' || ch === '-' || ch === '.' || DIGIT_RE.test(ch)) return readNumber();
        if (src.startsWith('true', i) && !ID_CONT_RE.test(src[i + 4] ?? '')) { i += 4; return true; }
        if (src.startsWith('false', i) && !ID_CONT_RE.test(src[i + 5] ?? '')) { i += 5; return false; }
        if (src.startsWith('null', i) && !ID_CONT_RE.test(src[i + 4] ?? '')) { i += 4; return null; }
        if (src.startsWith('Infinity', i) && !ID_CONT_RE.test(src[i + 8] ?? '')) { i += 8; return Infinity; }
        if (src.startsWith('NaN', i) && !ID_CONT_RE.test(src[i + 3] ?? '')) { i += 3; return NaN; }
        return fail(`Unexpected character "${ch}"`);
    };

    const result = readValue();
    skipWs();
    if (i < len) fail(`Unexpected trailing character "${src[i]}"`);
    return result;
}
