// The `character.*` RPC methods (src/shared/api.ts): entities, save, resolve, create. Behaviour follows
// docs/st-copilot-spec.md §4.2.9 (apply) and §4.3 (creation), adapted as written in docs/phase3-design.md (D22-D25, D30).
import type { CharacterDTO, CharacterUpdateDTO, PersonaDTO } from 'lumiverse-spindle-types';
import type { ApiMethod, ApiParams, ApiResult, CharFieldValues } from '../shared/api';
import {
    applyCharChange,
    currentCharValue,
    formatCharCreationHistoryLine,
    formatCharHistoryLine,
    groupChangesByCharacter,
    isKnownCharField,
    parseCharChangesFromText,
    reconstructCharChangesBlock,
    sanitizeProposedTags,
    stripCharChangesBlock,
    stripCharCreationBlock,
    type CharChange,
} from '../shared/char-changes';
import type { CharEditField, CharEntity, CharValues, PersonaEntity } from '../shared/types';
import { loadChatCharacters, readChat, resolveChatPersona, toCharacterInfo, type Deps } from './gather';
import { assertProposalTarget, writeBackProposal } from './proposals';
import type { HandlerContext } from './rpc-server';
import type { Store } from './store';

type CharacterMethod = 'character.entities' | 'character.save' | 'character.resolve' | 'character.create';
export type CharacterHandlers = { [M in CharacterMethod & ApiMethod]: (params: ApiParams<M>, ctx: HandlerContext) => Promise<ApiResult<M>> };

const EVENTS = ['CHARACTER_EDITED', 'CHARACTER_DELETED', 'PERSONA_CHANGED'] as const;

function errText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function requireString(value: unknown, name: string): string {
    if (typeof value !== 'string' || !value) throw new Error(`Invalid request: ${name} is required.`);
    return value;
}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export function toCharValues(c: CharacterDTO): CharValues {
    const info = toCharacterInfo(c);
    return {
        name: info.name,
        tags: info.tags.join(', '),
        description: info.description,
        personality: info.personality,
        scenario: info.scenario,
        first_mes: info.first_mes,
        mes_example: info.mes_example,
        system_prompt: info.system_prompt,
        post_history_instructions: info.post_history_instructions,
        creator_notes: info.creator_notes,
        depth_prompt: info.depth_prompt,
        alternate_greetings: info.alternate_greetings,
    };
}

export function toCharEntity(c: CharacterDTO): CharEntity {
    return { id: c.id, name: c.name ?? '', avatarUrl: typeof c.avatar_url === 'string' && c.avatar_url ? c.avatar_url : null, values: toCharValues(c) };
}

export function toPersonaEntity(p: PersonaDTO): PersonaEntity {
    return { id: p.id, name: p.name ?? '', avatarUrl: null, description: p.description ?? '' };
}

/** "a, b" to ["a", "b"] (spec 4.2.11 `tags`). */
function splitTags(text: string): string[] {
    return text
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
}

/** The id a CHARACTER_* payload names, or null (the payload shapes are not documented). */
export function characterIdFromPayload(event: string, payload: unknown): string | null {
    const str = (value: unknown) => (typeof value === 'string' && value ? value : null);
    if (!payload || typeof payload !== 'object') return event === 'PERSONA_CHANGED' ? null : str(payload);
    const record = payload as Record<string, unknown>;
    const explicit = str(record.characterId) ?? str(record.character_id);
    if (explicit) return explicit;
    if (event === 'PERSONA_CHANGED') return null; // `id` would be a persona id
    const nested = record.character;
    if (nested && typeof nested === 'object') {
        const found = str((nested as Record<string, unknown>).id);
        if (found) return found;
    }
    return str(record.id);
}

/** One character being edited: the host row plus the values as writes change them (so changes of one batch chain). */
interface Working {
    character: CharacterDTO;
    values: CharValues;
    persona: PersonaDTO | null;
    personaDescription: string;
}

export function createCharacterHandlers(
    deps: Deps,
    store: Store,
    options: { onChanged?: (userId: string | undefined, characterId: string | null) => void } = {},
): CharacterHandlers {
    const { spindle, log } = deps;

    const notify = (userId: string | undefined, characterId: string | null) => {
        try {
            options.onChanged?.(userId, characterId);
        } catch (error) {
            log('warn', `character.changed broadcast failed: ${errText(error)}`);
        }
    };

    if (typeof spindle.on === 'function') {
        const logged = new Set<string>();
        for (const event of EVENTS) {
            try {
                spindle.on(event, (payload: unknown, userId?: string) => {
                    if (!logged.has(event)) {
                        logged.add(event);
                        let text = '';
                        try {
                            text = JSON.stringify(payload) ?? '';
                        } catch {
                            text = String(payload);
                        }
                        log('info', `first ${event} payload (user ${userId ?? '?'}): ${text.slice(0, 300)}`);
                    }
                    notify(userId, characterIdFromPayload(event, payload));
                });
            } catch (error) {
                log('warn', `could not subscribe to ${event}: ${errText(error)}`);
            }
        }
    }

    async function readCharacter(userId: string, id: string): Promise<CharacterDTO> {
        const character = await spindle.characters.get(id, userId);
        if (!character) throw new Error('Character not found.');
        return character;
    }

    /** Write one field the way the design says (D22) and keep `work` in step. Throws on a bad value or a failed write. */
    async function writeField(userId: string, work: Working, field: CharEditField, value: string | string[]): Promise<void> {
        const { character, values } = work;
        const text = Array.isArray(value) ? value.join('\n\n') : value;
        switch (field) {
            case 'user_persona': {
                if (!work.persona) throw new Error('Persona not found.');
                await spindle.personas.update(work.persona.id, { description: text }, userId);
                work.personaDescription = text;
                return;
            }
            case 'name': {
                const name = text.trim();
                if (!name) throw new Error('Character name cannot be empty');
                await spindle.characters.update(character.id, { name }, userId);
                values.name = name;
                return;
            }
            case 'tags': {
                const tags = splitTags(text);
                await spindle.characters.update(character.id, { tags }, userId);
                values.tags = tags.join(', ');
                return;
            }
            case 'depth_prompt': {
                // Spindle merges `extensions` shallowly, so only depth_prompt is sent; depth and role keep what the card has.
                const existing = character.extensions?.depth_prompt;
                const merged = { depth: 4, role: 'system', ...(existing && typeof existing === 'object' ? existing : {}), prompt: text };
                await spindle.characters.update(character.id, { extensions: { depth_prompt: merged } }, userId);
                character.extensions = { ...(character.extensions ?? {}), depth_prompt: merged };
                values.depth_prompt = text;
                return;
            }
            case 'alternate_greetings': {
                if (!Array.isArray(value)) throw new Error('alternate_greetings needs a list.');
                const greetings = value.map(String);
                await spindle.characters.update(character.id, { alternate_greetings: greetings }, userId);
                values.alternate_greetings = greetings;
                return;
            }
            default: {
                await spindle.characters.update(character.id, { [field]: text } as CharacterUpdateDTO, userId);
                values[field] = text;
            }
        }
    }

    return {
        'character.entities': async (params, ctx) => {
            const chat = await readChat(deps, ctx.userId, requireString(params?.chatId, 'chatId'));
            const [{ characters }, persona] = await Promise.all([loadChatCharacters(deps, ctx.userId, chat), resolveChatPersona(deps, ctx.userId, chat)]);
            return {
                characters: characters.map(toCharEntity),
                persona: persona ? toPersonaEntity(persona) : null,
                mainId: chat.character_id || null,
                userName: persona?.name?.trim() || 'User',
            };
        },

        'character.save': async (params, ctx) => {
            const { userId } = ctx;
            const chatId = requireString(params?.chatId, 'chatId');
            const values: CharFieldValues = params.values && typeof params.values === 'object' ? params.values : {};
            const fields = (Object.keys(values) as string[]).filter((f) => values[f as CharEditField] !== undefined);
            for (const field of fields) if (!isKnownCharField(field)) throw new Error(`Unknown field "${field}"`);

            if (params.target?.kind === 'persona') {
                if (fields.some((f) => f !== 'user_persona')) throw new Error('A persona only has user_persona.');
                const persona = await resolveChatPersona(deps, userId, await readChat(deps, userId, chatId));
                if (!persona) throw new Error('Persona not found.');
                if (fields.length) {
                    const text = values.user_persona;
                    await spindle.personas.update(persona.id, { description: Array.isArray(text) ? text.join('\n\n') : String(text ?? '') }, userId);
                    notify(userId, null);
                }
                return { persona: toPersonaEntity((await spindle.personas.get(persona.id, userId)) ?? persona) };
            }

            const characterId = requireString((params.target as { id?: string } | undefined)?.id, 'target.id');
            if (fields.includes('user_persona')) throw new Error('user_persona belongs to the persona.');
            // an empty name must fail before anything is written
            if (typeof values.name === 'string' && !values.name.trim()) throw new Error('Character name cannot be empty');
            const character = await readCharacter(userId, characterId);
            const work: Working = { character, values: toCharValues(character), persona: null, personaDescription: '' };
            for (const field of fields) await writeField(userId, work, field as CharEditField, values[field as CharEditField]!);
            if (fields.length) notify(userId, characterId);
            return { character: toCharEntity(await readCharacter(userId, characterId)) };
        },

        'character.resolve': async (params, ctx) => {
            const { userId } = ctx;
            const chatId = requireString(params?.chatId, 'chatId');
            const characterId = requireString(params.characterId, 'characterId');
            const target = { userId, chatId, sessionId: requireString(params.sessionId, 'sessionId'), messageId: requireString(params.messageId, 'messageId'), swipeIndex: params.swipeIndex };
            const [apply, reject, dismiss, keep] = [params.apply, params.reject, params.dismiss, params.keep].map((v) => list<CharChange>(v));
            await assertProposalTarget(store, target);

            const chat = await readChat(deps, userId, chatId);
            const { characters } = await loadChatCharacters(deps, userId, chat);
            const persona = await resolveChatPersona(deps, userId, chat);
            const userName = persona?.name?.trim() || 'User';
            // Routing of the stored block uses the names it was written with, i.e. the ones before any rename of this apply.
            const entities = characters.map((c) => ({ id: c.id, name: c.name ?? '' }));
            const mainId = chat.character_id || null;

            let work: Working | null = null;
            try {
                const fresh = await readCharacter(userId, characterId); // read right now, not the copy loaded above
                work = { character: fresh, values: toCharValues(fresh), persona, personaDescription: persona?.description ?? '' };
            } catch (error) {
                log('warn', `character ${characterId} could not be read: ${errText(error)}`);
            }

            const results: { ok: boolean; error?: string }[] = [];
            const applied: CharChange[] = [];
            const failed: CharChange[] = [];
            let wrote = false;
            for (const change of apply) {
                try {
                    if (!work) throw new Error('Character not found.');
                    if (!isKnownCharField(change.field)) throw new Error(`Unknown field "${change.field}"`);
                    const current = currentCharValue(work.values, work.personaDescription, change.field);
                    const next = applyCharChange(current, change);
                    if (next.error) throw new Error(next.error);
                    if (JSON.stringify(next.value) !== JSON.stringify(current)) {
                        await writeField(userId, work, change.field, next.value);
                        wrote = true;
                    }
                    applied.push(change);
                    results.push({ ok: true });
                } catch (error) {
                    log('warn', `character change (${change?.action} "${change?.field}") failed: ${errText(error)}`);
                    results.push({ ok: false, error: errText(error) });
                    failed.push(change);
                }
            }
            if (wrote) notify(userId, characterId);

            const charName = work?.values.name || entities.find((e) => e.id === characterId)?.name || '';
            const lines = [
                ...applied.map((c) => formatCharHistoryLine(c, 'Accepted', charName)),
                ...reject.map((c) => formatCharHistoryLine(c, 'Rejected', charName)),
                ...dismiss.map((c) => formatCharHistoryLine(c, 'Dismissed', charName)),
            ];
            const mine = [...keep, ...failed].map((c): CharChange => ({ ...c, char: charName || c.char }));

            const bucket = await writeBackProposal(store, target, lines, (content) => {
                // Changes routed to other characters stay as they are stored; this character's become keep + failed.
                const others = (parseCharChangesFromText(content) ?? []).filter(
                    (c) => groupChangesByCharacter([c], entities, userName, mainId)[0]?.characterId !== characterId,
                );
                const remaining = [...others, ...mine];
                return stripCharChangesBlock(content) + (remaining.length ? '\n\n' + reconstructCharChangesBlock(remaining) : '');
            });
            // The card routes the rebuilt block with this before it renders, so a rename is never routed by a stale name.
            let character: CharEntity | undefined;
            try {
                character = toCharEntity(await readCharacter(userId, characterId));
            } catch {
                // the card reloads its entities on its own
            }
            return character ? { bucket, results, character } : { bucket, results };
        },

        'character.create': async (params, ctx) => {
            const { userId } = ctx;
            const chatId = requireString(params?.chatId, 'chatId');
            const target = { userId, chatId, sessionId: requireString(params.sessionId, 'sessionId'), messageId: requireString(params.messageId, 'messageId'), swipeIndex: params.swipeIndex };
            const data = params.data && typeof params.data === 'object' ? params.data : { name: '' };
            const name = String(data.name ?? '').trim();
            const mode = params.mode;
            if (mode !== 'create' && mode !== 'reject' && mode !== 'dismiss') throw new Error(`Invalid request: mode "${String(mode)}".`);
            await assertProposalTarget(store, target);

            let characterId: string | undefined;
            if (mode === 'create') {
                if (!name) throw new Error('Character name is required.');
                // A failure throws before the block is touched, so the card stays with its error (D30).
                const created = await spindle.characters.create(
                    {
                        name,
                        description: data.description ?? '',
                        personality: data.personality ?? '',
                        scenario: data.scenario ?? '',
                        first_mes: data.first_mes ?? '',
                        mes_example: data.mes_example ?? '',
                        tags: splitTags(sanitizeProposedTags(data.tags ?? '')),
                    },
                    userId,
                );
                characterId = created.id;
                notify(userId, characterId);
            }
            const shownName = name || String(data.name_suggestion ?? '').trim() || 'New Character';
            const status = mode === 'create' ? 'Accepted' : mode === 'reject' ? 'Rejected' : 'Dismissed';
            const bucket = await writeBackProposal(store, target, [formatCharCreationHistoryLine(shownName, status)], stripCharCreationBlock);
            return characterId ? { bucket, characterId } : { bucket };
        },
    };
}
