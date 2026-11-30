// Chat-switch event payloads vary between Lumiverse versions: {chatId}, {chat: {id}}, or nothing useful.

const asRecord = (value: unknown): Record<string, unknown> | null =>
    typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/**
 * The chat id carried by a CHAT_SWITCHED / CHAT_CHANGED payload.
 * string = that chat, null = explicitly no chat, undefined = the payload says nothing (ask the host).
 */
export function chatIdFromEvent(payload: unknown): string | null | undefined {
    const record = asRecord(payload);
    if (!record) return undefined;
    if (typeof record.chatId === 'string' && record.chatId) return record.chatId;
    const nested = asRecord(record.chat);
    if (typeof nested?.id === 'string' && nested.id) return nested.id;
    if ('chatId' in record && record.chatId === null) return null;
    return undefined;
}
