// Prompt-target regex scripts applied to roleplay messages before Copilot sees them. Mirrors SillyTavern's regex engine
// (public/scripts/extensions/regex/engine.js: getRegexedString, runRegexScript, filterString, and utils.regexFromString),
// but works on Lumiverse RegexScriptDTO rows. Pure: no spindle calls except the optional macro resolver you pass in.

export type RegexPlacement = 'user_input' | 'ai_output';

/** The part of Lumiverse's RegexScriptDTO this module reads (so tests can pass partial rows). */
export interface RegexScriptLike {
    id?: string;
    name?: string;
    find_regex: string;
    replace_string?: string;
    flags?: string;
    placement?: readonly string[];
    min_depth?: number | null;
    max_depth?: number | null;
    trim_strings?: readonly string[];
    substitute_macros?: string;
    disabled?: boolean;
}

export type MacroResolver = (text: string) => Promise<string>;

export interface RegexRunner {
    /** depth = how many messages from the end of the chat (0 = the last message). */
    apply(text: string, placement: RegexPlacement, depth: number): Promise<string>;
}

const JS_FLAGS = /^[dgimsuvy]*$/;

/**
 * `/pattern/flags` (ST style) or a bare pattern with the flags taken from `flags`. Returns null when the pattern or the
 * flags do not compile, so the caller can skip the script.
 */
export function parseFindRegex(find: string, flags = ''): RegExp | null {
    if (typeof find !== 'string' || !find) return null;
    let source = find;
    let finalFlags = flags;
    const delimited = /^\/([\s\S]+)\/([a-z]*)$/i.exec(find);
    if (delimited) {
        source = delimited[1];
        finalFlags = delimited[2] || flags;
    }
    finalFlags = Array.from(new Set(finalFlags.split(''))).join('');
    if (!JS_FLAGS.test(finalFlags)) return null;
    try {
        return new RegExp(source, finalFlags);
    } catch {
        return null;
    }
}

function escapeRegexText(value: string): string {
    return value.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (ch) => {
        switch (ch) {
            case '\n':
                return '\\n';
            case '\r':
                return '\\r';
            case '\t':
                return '\\t';
            case '\v':
                return '\\v';
            case '\f':
                return '\\f';
            case '\0':
                return '\\0';
            default:
                return '\\' + ch;
        }
    });
}

/** Resolve each `{{macro}}` token on its own (so escaped mode can escape the values and leave the pattern alone). */
async function resolveTokens(text: string, resolve: MacroResolver, escape: boolean): Promise<string> {
    const tokens = Array.from(new Set(text.match(/\{\{[^{}]+\}\}/g) ?? []));
    if (!tokens.length) return text;
    const values = new Map<string, string>();
    for (const token of tokens) {
        let value = token;
        try {
            value = await resolve(token);
        } catch {
            // keep the literal token
        }
        values.set(token, escape ? escapeRegexText(value) : value);
    }
    return text.replace(/\{\{[^{}]+\}\}/g, (token) => values.get(token) ?? token);
}

function inDepthRange(script: RegexScriptLike, depth: number): boolean {
    const min = script.min_depth;
    const max = script.max_depth;
    if (typeof min === 'number' && !Number.isNaN(min) && min >= -1 && depth < min) return false;
    if (typeof max === 'number' && !Number.isNaN(max) && max >= 0 && depth > max) return false;
    return true;
}

function stripTrimStrings(value: string, trimStrings: readonly string[]): string {
    let result = value;
    for (const trim of trimStrings) {
        if (typeof trim === 'string' && trim) result = result.split(trim).join('');
    }
    return result;
}

interface Compiled {
    regex: RegExp;
    /** replace_string with {{match}} turned into $0 (and macros resolved for the 'after' mode). */
    template: string;
}

export function createRegexRunner(scripts: readonly RegexScriptLike[], resolveMacros?: MacroResolver): RegexRunner {
    const cache = new Map<number, Promise<Compiled | null>>();

    async function compile(script: RegexScriptLike): Promise<Compiled | null> {
        let find = script.find_regex;
        const mode = script.substitute_macros;
        if (resolveMacros && (mode === 'find' || mode === 'raw')) find = await resolveTokens(find, resolveMacros, false);
        else if (resolveMacros && mode === 'escaped') find = await resolveTokens(find, resolveMacros, true);
        const regex = parseFindRegex(find, script.flags ?? '');
        if (!regex) return null;
        let template = (script.replace_string ?? '').replace(/{{match}}/gi, '$0');
        if (resolveMacros && mode === 'after') template = await resolveTokens(template, resolveMacros, false);
        return { regex, template };
    }

    function compiled(index: number): Promise<Compiled | null> {
        let entry = cache.get(index);
        if (!entry) {
            entry = compile(scripts[index]).catch(() => null);
            cache.set(index, entry);
        }
        return entry;
    }

    return {
        async apply(text, placement, depth) {
            if (typeof text !== 'string' || !text) return text;
            let result = text;
            for (let i = 0; i < scripts.length; i++) {
                const script = scripts[i];
                if (!script || script.disabled || !script.find_regex) continue;
                if (!script.placement?.includes(placement)) continue;
                if (!inDepthRange(script, depth)) continue;
                const entry = await compiled(i);
                if (!entry) continue;
                try {
                    entry.regex.lastIndex = 0;
                    const trimStrings = script.trim_strings ?? [];
                    result = result.replace(entry.regex, (...args: unknown[]) => {
                        // args: match, p1..pn, offset, string, [named groups]
                        const offsetIndex = args.findIndex((a, idx) => idx > 0 && typeof a === 'number');
                        const last = args[args.length - 1];
                        const named = typeof last === 'object' && last !== null ? (last as Record<string, unknown>) : undefined;
                        return entry.template.replace(/\$(\d+)|\$<([^>]+)>/g, (_whole, num?: string, name?: string) => {
                            let value: unknown;
                            if (num !== undefined) {
                                const n = Number(num);
                                value = n < offsetIndex ? args[n] : undefined;
                            } else if (name !== undefined) {
                                value = named?.[name];
                            }
                            return typeof value === 'string' && value ? stripTrimStrings(value, trimStrings) : '';
                        });
                    });
                } catch {
                    // a script that throws while running is skipped
                }
            }
            return result;
        },
    };
}
