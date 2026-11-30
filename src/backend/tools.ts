// Tool execution for the generation loop (docs/phase4-design.md, D41): the data the executors in
// src/shared/tool-exec.ts read is loaded from Lumiverse once per generation, on the first call that needs it.
import type { ToolDefinition } from '../shared/prompts';
import { stripHiddenBlocks } from '../shared/hidden-blocks';
import { executeTool, type ChatRow, type ToolData } from '../shared/tool-exec';
import { fetchMessages, isSystemRow, loadChatCharacters, readChat, resolveChatPersona, toCharacterInfo, type Deps } from './gather';

const NO_DATA: ToolData = { rows: [], books: [], character: null, names: { user: '', char: '' } };

/**
 * Every chat row by index_in_chat (system rows count as assistant), the chat's active books as the lorebook scanner
 * and lorebook.overview see them, the main character (chat.character_id, in a group too) and the names.
 */
export async function loadToolData(deps: Deps, userId: string, chatId: string, hiddenTags: string[] = []): Promise<ToolData> {
    const chat = await readChat(deps, userId, chatId);
    const [raw, { characters }, persona] = await Promise.all([
        fetchMessages(deps, chatId),
        loadChatCharacters(deps, userId, chat),
        resolveChatPersona(deps, userId, chat),
    ]);
    const books = deps.lorebooks ? await deps.lorebooks.activeBooksFor(userId, chat, characters) : [];
    const main = characters.find((c) => c.id === chat.character_id) ?? characters[0] ?? null;
    const rows: ChatRow[] = raw
        .slice()
        .sort((a, b) => a.index_in_chat - b.index_in_chat)
        .map((m) => ({
            index: m.index_in_chat,
            isUser: m.is_user === true && !isSystemRow(m),
            name: m.name ?? '',
            content: stripHiddenBlocks(typeof m.content === 'string' ? m.content : '', hiddenTags),
        }));
    return {
        rows,
        books,
        character: main ? toCharacterInfo(main) : null,
        names: { user: persona?.name?.trim() || '', char: main?.name?.trim() || '' },
    };
}

/** Runs calls for one generation; `enabled` is the effective tool list (a disabled tool is refused, D35). */
/** `hiddenTags`: the preset author blocks removed from chat rows, as in the context (hiddenTagsOf). */
export function createToolRunner(deps: Deps, userId: string, chatId: string, enabled: ToolDefinition[], hiddenTags: string[] = []) {
    let data: Promise<ToolData> | null = null;
    return {
        /** The executor's plain result; a failed data load rejects (the caller records it as an error). */
        async run(name: string, input: Record<string, unknown>): Promise<unknown> {
            // ask_user, unknown and disabled tools read no data.
            const needsData = name !== 'ask_user' && enabled.some((def) => def.name === name);
            if (!needsData) return executeTool(name, input, NO_DATA, enabled);
            data ??= loadToolData(deps, userId, chatId, hiddenTags);
            return executeTool(name, input, await data, enabled);
        },
    };
}
