// Grouping of stored memories for the Memory Manager (spec Part 2 §C.7): Global, then Characters -> character ->
// its memories and Chats -> chat -> its memories and Sessions -> session. Newest first by creation time.
import type { Memory } from '../../shared/types';

export interface SessionNode { key: string; name: string; memories: Memory[] }
export interface ChatNode { key: string; name: string; memories: Memory[]; sessions: SessionNode[] }
export interface CharacterNode { key: string; name: string; memories: Memory[]; chats: ChatNode[] }
export interface MemoryTree { global: Memory[]; characters: CharacterNode[] }

export const VALUE_PREVIEW_CHARS = 120;
const UNKNOWN = 'unknown';

/** Memories sorted newest first (createdAt, as the original). */
export function newestFirst(all: Memory[]): Memory[] {
    return all.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function node<T extends { key: string }>(list: T[], key: string, make: () => T): T {
    let found = list.find((n) => n.key === key);
    if (!found) {
        found = make();
        list.push(found);
    }
    return found;
}

/** Group by ids; the first memory met (newest) names the node. Group order follows the newest member. */
export function buildMemoryTree(all: Memory[]): MemoryTree {
    const tree: MemoryTree = { global: [], characters: [] };
    for (const m of newestFirst(all)) {
        if (m.scope === 'global' || !m.scope) {
            tree.global.push(m);
            continue;
        }
        const characterKey = m.characterId || UNKNOWN;
        const character = node(tree.characters, characterKey, () => ({ key: characterKey, name: m.characterName || characterKey, memories: [], chats: [] }));
        if (m.scope === 'character') {
            character.memories.push(m);
            continue;
        }
        const chatKey = m.chatId || UNKNOWN;
        const chat = node(character.chats, chatKey, () => ({ key: chatKey, name: m.chatName || chatKey, memories: [], sessions: [] }));
        if (m.scope === 'chat') {
            chat.memories.push(m);
            continue;
        }
        const sessionKey = m.sessionId || UNKNOWN;
        node(chat.sessions, sessionKey, () => ({ key: sessionKey, name: m.sessionName || sessionKey, memories: [] })).memories.push(m);
    }
    return tree;
}

/** The value, cut at 120 characters with an ellipsis unless `expanded`. */
export function previewValue(value: string, expanded: boolean): string {
    return expanded || value.length <= VALUE_PREVIEW_CHARS ? value : `${value.slice(0, VALUE_PREVIEW_CHARS)}…`;
}

/** "Updated <time>" when edited, else "Added <time>". */
export function memoryTimeLabel(m: Memory, format: (timestamp: number) => string = (t) => new Date(t).toLocaleString()): string {
    return m.updatedAt ? `Updated ${format(m.updatedAt)}` : `Added ${format(m.createdAt || 0)}`;
}
