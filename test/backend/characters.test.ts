import { describe, expect, test } from 'bun:test';
import { createHarness, raw, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';

const textOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content));

function options(extra: FakeOptions = {}): FakeOptions {
    return {
        persona: { name: 'Sam', description: 'A traveller.' },
        character: {
            description: 'A baker who loves bread.',
            personality: 'Warm.',
            tags: ['cozy', 'baker'],
            alternate_greetings: ['Hi there.', 'Welcome in.'],
            extensions: { depth_prompt: { prompt: 'note', depth: 2, role: 'user' }, keep_me: { a: 1 }, world_book_ids: ['bk'] },
        },
        messages: [raw(0, 'assistant', 'The baker waves.'), raw(1, 'user', 'I say hello.')],
        ...extra,
    };
}

const GROUP: FakeOptions = {
    chat: { metadata: { group_character_ids: ['char1', 'char2'] } },
    characters: { char2: { name: 'Bob', description: 'A smith.', tags: [], alternate_greetings: [], extensions: {} } },
};

async function setup(extra: FakeOptions = {}) {
    const h = createHarness(options(extra));
    const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
    return { h, sessionId: sessionId! };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const fence = (body: string) => '```character-changes\n' + body + '\n```';
const overwrite = (field: string, value: string, char?: string) => `<overwrite field="${field}"${char ? ` char="${char}"` : ''}>${value}</overwrite>`;

/** Put a finished assistant reply with `content` into the session (as if generated). */
async function reply(h: Setup['h'], sessionId: string, content: string) {
    h.setScript(['x']);
    const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'go' });
    const messageId = result!.messageId;
    await h.call('message.update', { chatId: CHAT, sessionId, messageId, patch: { content } });
    return messageId;
}

const change = (field: string, action: string, extra: Record<string, unknown> = {}, char: string | null = 'Alice') => ({ field, action, char, ...extra });

async function resolve(s: Setup, messageId: string, characterId: string, parts: Partial<Record<'apply' | 'reject' | 'dismiss' | 'keep', any[]>>, swipeIndex?: number) {
    return s.h.call('character.resolve', { chatId: CHAT, sessionId: s.sessionId, messageId, characterId, swipeIndex, apply: [], reject: [], dismiss: [], keep: [], ...parts });
}

const messageOf = (bucket: any, sessionId: string, id: string) => bucket.sessions.find((x: any) => x.id === sessionId).messages.find((m: any) => m.id === id);
const charWrites = (h: Setup['h']) => h.calls.wbWrites.filter((w) => w.op.startsWith('characters.') || w.op.startsWith('personas.'));

describe('character.entities', () => {
    test('raw values of the chat character, the persona, the main id and the user name', async () => {
        const { h } = await setup();
        const result = await h.call('character.entities', { chatId: CHAT });
        expect(result.mainId).toBe('char1');
        expect(result.userName).toBe('Sam');
        expect(result.persona).toEqual({ id: 'p1', name: 'Sam', avatarUrl: null, description: 'A traveller.' });
        expect(result.characters).toHaveLength(1);
        expect(result.characters[0].values).toEqual({
            name: 'Alice',
            tags: 'cozy, baker',
            description: 'A baker who loves bread.',
            personality: 'Warm.',
            scenario: '',
            first_mes: '',
            mes_example: '',
            system_prompt: '',
            post_history_instructions: '',
            creator_notes: '',
            depth_prompt: 'note',
            alternate_greetings: ['Hi there.', 'Welcome in.'],
        });
    });

    test('a group chat lists every member', async () => {
        const { h } = await setup(GROUP);
        const result = await h.call('character.entities', { chatId: CHAT });
        expect(result.characters.map((c) => c.name)).toEqual(['Alice', 'Bob']);
    });
});

describe('name normalisation after generation', () => {
    const BLOCK = (name: string) => `Here.\n\n${fence(overwrite('description', `${name} is kind and Sam likes ${name}.`, name))}`;

    test('values use {{char}} and {{user}}; the char="..." routing name is untouched', async () => {
        const { h, sessionId } = await setup();
        h.setScript([BLOCK('Alice')]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'propose' });
        const m = messageOf(result!.bucket, sessionId, result!.messageId);
        expect(m.content).toContain('<overwrite field="description" char="Alice">{{char}} is kind and {{user}} likes {{char}}.</overwrite>');
    });

    test('without a persona the user name is not normalised (no User placeholder)', async () => {
        const { h, sessionId } = await setup({ persona: null });
        const body = fence(overwrite('description', 'Alice greets {{user}} and the user.', 'Alice'));
        h.setScript([`Here.

${body}`]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'propose' });
        const m = messageOf(result!.bucket, sessionId, result!.messageId);
        expect(m.content).toContain('>{{char}} greets {{user}} and the user.</overwrite>');
    });

    test('a group chat keeps the character name (null) but still normalises the user', async () => {
        const { h, sessionId } = await setup(GROUP);
        h.setScript([BLOCK('Bob')]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'propose' });
        const m = messageOf(result!.bucket, sessionId, result!.messageId);
        expect(m.content).toContain('char="Bob">Bob is kind and {{user}} likes Bob.</overwrite>');
    });

    test('regenerate and continue normalise too, a block that started before the continuation included', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Plain reply.']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'propose' });
        h.setScript([BLOCK('Alice')]);
        const regen = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: result!.messageId });
        const swipe = messageOf(regen.result!.bucket, sessionId, result!.messageId);
        expect(swipe.content).toContain('{{char}} is kind');

        h.setScript(['Intro.\n\n```character-changes\n<overwrite field="description" char="Alice">']);
        const first = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'again' });
        h.setScript(['Alice is cool.</overwrite>\n```']);
        const cont = await h.stream('generate.continue', { chatId: CHAT, sessionId, messageId: first.result!.messageId });
        const m = messageOf(cont.result!.bucket, sessionId, first.result!.messageId);
        expect(m.content).toContain('{{char}} is cool.');
        expect(m.content).toContain('char="Alice"');
    });
});

describe('instruction blocks', () => {
    test('the character and chat-edit blocks follow the lorebook block; the chat-edit block lists the indices that were sent', async () => {
        const { h, sessionId } = await setup({ chat: { name: 'Bakery chat' }, messages: [raw(2, 'assistant', 'two'), raw(5, 'user', 'five'), raw(7, 'assistant', 'seven', { hidden: true })] });
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: 'x' });
        const system = textOf(messages[0].content);
        const lore = system.indexOf('<lorebook_management>');
        const chars = system.indexOf('<character_management>');
        const chat = system.indexOf('<chat_messages_editing>');
        expect(chars).toBeGreaterThan(-1);
        expect(chat).toBeGreaterThan(chars);
        expect(system).toContain('#2, #5');
        expect(system).not.toContain('#2, #5, #7');
        expect(system).toContain('Current chat name: "Bakery chat"');
        if (lore >= 0) expect(chars).toBeGreaterThan(lore);
    });

    test('both are left out when switched off', async () => {
        const { h, sessionId } = await setup();
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, charEditAIEnabled: false, chatEditAIEnabled: false } });
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: 'x' });
        const system = textOf(messages[0].content);
        expect(system).not.toContain('<character_management>');
        expect(system).not.toContain('<chat_messages_editing>');
    });
});

describe('character.resolve', () => {
    test('Apply changes only the proposed fields, each as its own update with exactly that field', async () => {
        const s = await setup();
        const a = change('description', 'replace', { patches: [{ search: 'loves bread', replace: 'loves rye bread' }] });
        const b = change('tags', 'overwrite', { value: 'cozy, bakery, rye' });
        const c = change('scenario', 'append_text', { value: 'In the shop.' });
        const d = change('alternate_greetings', 'append', { value: 'Good day.' });
        const e = change('alternate_greetings', 'overwrite', { index: 2, value: 'Come in!' });
        const id = await reply(s.h, s.sessionId, `Plan.\n\n${fence(overwrite('description', 'x', 'Alice'))}`);
        const { results, character } = await resolve(s, id, 'char1', { apply: [a, b, c, d, e] });
        expect(results.every((r) => r.ok)).toBe(true);
        // the fresh character comes back, so the card can route the rebuilt block with its current name
        expect(character?.values.description).toBe('A baker who loves rye bread.');
        expect(charWrites(s.h)).toEqual([
            { op: 'characters.update', id: 'char1', input: { description: 'A baker who loves rye bread.' } },
            { op: 'characters.update', id: 'char1', input: { tags: ['cozy', 'bakery', 'rye'] } },
            { op: 'characters.update', id: 'char1', input: { scenario: 'In the shop.' } },
            { op: 'characters.update', id: 'char1', input: { alternate_greetings: ['Hi there.', 'Welcome in.', 'Good day.'] } },
            { op: 'characters.update', id: 'char1', input: { alternate_greetings: ['Hi there.', 'Come in!', 'Good day.'] } },
        ]);
        const card = s.h.world.character('char1');
        expect(card.personality).toBe('Warm.'); // untouched
    });

    test('two changes to one field chain, the second sees the first', async () => {
        const s = await setup();
        const first = change('personality', 'append_text', { value: 'Brave.' });
        const second = change('personality', 'replace', { patches: [{ search: 'Brave.', replace: 'Very brave.' }] });
        const id = await reply(s.h, s.sessionId, 'Plan.');
        const { results } = await resolve(s, id, 'char1', { apply: [first, second] });
        expect(results).toEqual([{ ok: true }, { ok: true }]);
        expect(s.h.world.character('char1').personality).toBe('Warm.\n\nVery brave.');
    });

    test('depth_prompt keeps the other extensions keys and the card depth and role; a new note gets depth 4 and role system', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'Plan.');
        await resolve(s, id, 'char1', { apply: [change('depth_prompt', 'overwrite', { value: 'new note' })] });
        expect(charWrites(s.h).at(-1)).toEqual({ op: 'characters.update', id: 'char1', input: { extensions: { depth_prompt: { depth: 2, role: 'user', prompt: 'new note' } } } });
        expect(s.h.world.character('char1').extensions).toEqual({
            depth_prompt: { prompt: 'new note', depth: 2, role: 'user' },
            keep_me: { a: 1 },
            world_book_ids: ['bk'],
        });

        const bare = await setup({ character: { extensions: {} } });
        const id2 = await reply(bare.h, bare.sessionId, 'Plan.');
        await resolve(bare, id2, 'char1', { apply: [change('depth_prompt', 'overwrite', { value: 'fresh' })] });
        expect(charWrites(bare.h).at(-1)!.input).toEqual({ extensions: { depth_prompt: { depth: 4, role: 'system', prompt: 'fresh' } } });
    });

    test('user_persona goes to the chat persona through personas.update', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'Plan.');
        const { results } = await resolve(s, id, 'char1', { apply: [change('user_persona', 'append_text', { value: 'Carries a satchel.' })] });
        expect(results).toEqual([{ ok: true }]);
        expect(charWrites(s.h)).toEqual([{ op: 'personas.update', id: 'p1', input: { description: 'A traveller.\n\nCarries a satchel.' } }]);
    });

    test('a failed change stays pending with its error, the others are untouched; a no-op writes nothing', async () => {
        const s = await setup(GROUP);
        const text = 'Proposal.\n\n' + fence([overwrite('personality', 'Quiet.', 'Alice'), overwrite('scenario', 'Same.', 'Alice'), overwrite('description', 'Bob stays.', 'Bob'), overwrite('tags', 'cozy, baker', 'Alice')].join('\n'));
        const id = await reply(s.h, s.sessionId, text);
        const good = change('personality', 'overwrite', { value: 'Quiet.' });
        const bad = change('description', 'replace', { patches: [{ search: 'zzzz qqqq xxxx', replace: 'y' }] });
        const noop = change('tags', 'overwrite', { value: 'cozy, baker' });
        const { bucket, results } = await resolve(s, id, 'char1', { apply: [good, bad, noop] });
        expect(results[0]).toEqual({ ok: true });
        expect(results[1].ok).toBe(false);
        expect(results[1].error).toContain('SEARCH not found');
        expect(results[2]).toEqual({ ok: true });
        expect(charWrites(s.h)).toEqual([{ op: 'characters.update', id: 'char1', input: { personality: 'Quiet.' } }]);

        const m = messageOf(bucket, s.sessionId, id);
        expect(m.content.startsWith('Proposal.')).toBe(true);
        // Bob's change stays as stored, Alice's failed one is kept, with the routing name written on every tag
        expect(m.content).toContain('<overwrite field="description" char="Bob">Bob stays.</overwrite>');
        expect(m.content).toContain('<replace field="description" char="Alice">');
        expect(m.content).not.toContain('field="personality"');
        expect(m.content).not.toContain('field="tags"');
        expect(m.historyLines).toEqual([
            '✓ **ACCEPTED**: `Personality` — overwrite for Alice',
            '✓ **ACCEPTED**: `Tags` — overwrite for Alice',
        ]);
    });

    test('keep and failed become this character\'s block; reject and dismiss are recorded with the name; an empty block is removed', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'Prose.\n\n' + fence(overwrite('scenario', 'S', 'Alice')));
        const keep = change('scenario', 'overwrite', { value: 'S' });
        const rejected = change('personality', 'overwrite', { value: 'P' });
        const dismissed = change('creator_notes', 'prepend', { value: 'C' });
        const first = await resolve(s, id, 'char1', { reject: [rejected], dismiss: [dismissed], keep: [keep] });
        const m = messageOf(first.bucket, s.sessionId, id);
        expect(m.content).toBe('Prose.\n\n```character-changes\n<overwrite field="scenario" char="Alice">S</overwrite>\n```');
        expect(m.historyLines).toEqual([
            '✕ **REJECTED**: `Personality` — overwrite for Alice',
            '· **DISMISSED (ignored)**: `Creator Notes` — prepend for Alice',
        ]);
        expect(charWrites(s.h)).toEqual([]);

        const second = await resolve(s, id, 'char1', { apply: [keep] });
        expect(messageOf(second.bucket, s.sessionId, id).content).toBe('Prose.');
        expect(messageOf(second.bucket, s.sessionId, id).historyLines).toHaveLength(3);
    });

    test('an unknown field fails without a write, the name is read fresh, and the lines name the renamed character', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'x');
        const { results, bucket } = await resolve(s, id, 'char1', {
            apply: [change('authors_note', 'overwrite', { value: 'n' }), change('name', 'overwrite', { value: ' Alicia ' })],
        });
        expect(results[0]).toEqual({ ok: false, error: 'Unknown field "authors_note"' });
        expect(results[1]).toEqual({ ok: true });
        expect(charWrites(s.h)).toEqual([{ op: 'characters.update', id: 'char1', input: { name: 'Alicia' } }]);
        const m = messageOf(bucket, s.sessionId, id);
        expect(m.historyLines).toEqual(['✓ **ACCEPTED**: `Name` — overwrite for Alicia']);
        expect(m.content).toContain('char="Alicia"');
    });

    test('an empty name fails and the change stays', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'x');
        const { results } = await resolve(s, id, 'char1', { apply: [change('name', 'overwrite', { value: '   ' })] });
        expect(results).toEqual([{ ok: false, error: 'Character name cannot be empty' }]);
        expect(charWrites(s.h)).toEqual([]);
    });

    test('a character that is gone fails every change and keeps them', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'x');
        const { results, bucket } = await resolve(s, id, 'nobody', { apply: [change('scenario', 'overwrite', { value: 'S' })] });
        expect(results).toEqual([{ ok: false, error: 'Character not found.' }]);
        expect(messageOf(bucket, s.sessionId, id).content).toContain('<overwrite field="scenario"');
    });

    test('the lines go to the swipe the card was shown on, even when another swipe is shown by then', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'First.');
        s.h.setScript(['Second.']);
        await s.h.stream('generate.regenerate', { chatId: CHAT, sessionId: s.sessionId, messageId: id });
        const { bucket } = await resolve(s, id, 'char1', { reject: [change('scenario', 'overwrite', { value: 'S' })] }, 0);
        const m = messageOf(bucket, s.sessionId, id);
        expect(m.swipeIndex).toBe(1);
        expect(m.swipes[0].historyLines).toHaveLength(1);
        expect(m.swipes[1].historyLines).toBeUndefined();
    });

    test('a refused target writes nothing; the change is broadcast and the host event reaches the frontends', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, 'x');
        await expect(resolve(s, 'missing', 'char1', { apply: [change('scenario', 'overwrite', { value: 'S' })] })).rejects.toThrow('Message not found.');
        expect(charWrites(s.h)).toEqual([]);
        await resolve(s, id, 'char1', { apply: [change('scenario', 'overwrite', { value: 'S' })] });
        expect(s.h.events.filter((e) => e.name === 'character.changed')).toEqual([{ name: 'character.changed', data: { characterId: 'char1' }, userId: 'u1' }]);
    });
});

describe('character.save', () => {
    test('tags are split into an array, only the sent fields are written', async () => {
        const { h } = await setup();
        const { character } = await h.call('character.save', { chatId: CHAT, target: { kind: 'character', id: 'char1' }, values: { tags: ' a, b ,, c ', scenario: 'S' } });
        expect(charWrites(h)).toEqual([
            { op: 'characters.update', id: 'char1', input: { tags: ['a', 'b', 'c'] } },
            { op: 'characters.update', id: 'char1', input: { scenario: 'S' } },
        ]);
        expect(character!.values.tags).toBe('a, b, c');
        expect(character!.values.scenario).toBe('S');
    });

    test('depth_prompt merges into extensions', async () => {
        const { h } = await setup();
        await h.call('character.save', { chatId: CHAT, target: { kind: 'character', id: 'char1' }, values: { depth_prompt: 'N' } });
        expect(h.world.character('char1').extensions.keep_me).toEqual({ a: 1 });
        expect(h.world.character('char1').extensions.depth_prompt).toEqual({ prompt: 'N', depth: 2, role: 'user' });
    });

    test('an empty name is refused before anything is written', async () => {
        const { h } = await setup();
        await expect(h.call('character.save', { chatId: CHAT, target: { kind: 'character', id: 'char1' }, values: { description: 'D', name: '  ' } })).rejects.toThrow('Character name cannot be empty');
        expect(charWrites(h)).toEqual([]);
    });

    test('the persona target takes only user_persona', async () => {
        const { h } = await setup();
        const { persona } = await h.call('character.save', { chatId: CHAT, target: { kind: 'persona' }, values: { user_persona: 'New text.' } });
        expect(persona!.description).toBe('New text.');
        expect(charWrites(h)).toEqual([{ op: 'personas.update', id: 'p1', input: { description: 'New text.' } }]);
        await expect(h.call('character.save', { chatId: CHAT, target: { kind: 'persona' }, values: { description: 'x' } })).rejects.toThrow();
        await expect(h.call('character.save', { chatId: CHAT, target: { kind: 'character', id: 'char1' }, values: { user_persona: 'x' } })).rejects.toThrow();
    });

    test('an unknown character or field is refused', async () => {
        const { h } = await setup();
        await expect(h.call('character.save', { chatId: CHAT, target: { kind: 'character', id: 'zzz' }, values: { scenario: 'x' } })).rejects.toThrow('Character not found.');
        await expect(h.call('character.save', { chatId: CHAT, target: { kind: 'character', id: 'char1' }, values: { authors_note: 'x' } as any })).rejects.toThrow('Unknown field');
    });
});

describe('character.create', () => {
    const data = { name: ' Nova ', name_suggestion: 'Nova', tags: '["space", "pilot"]', description: 'D', personality: 'P', scenario: 'S', first_mes: 'F', mes_example: 'E' };
    const block = '```character-create\n{"name_suggestion": "Nova"}\n```';

    async function create(s: Setup, id: string, mode: 'create' | 'reject' | 'dismiss', d: any = data) {
        return s.h.call('character.create', { chatId: CHAT, sessionId: s.sessionId, messageId: id, mode, data: d });
    }

    test('success creates the character, removes the block and records one line with the edited name', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, `Here is one.\n\n${block}`);
        const { bucket, characterId } = await create(s, id, 'create');
        expect(characterId).toBe('char_new1');
        expect(charWrites(s.h)).toEqual([
            { op: 'characters.create', input: { name: 'Nova', description: 'D', personality: 'P', scenario: 'S', first_mes: 'F', mes_example: 'E', tags: ['space', 'pilot'] } },
        ]);
        const m = messageOf(bucket, s.sessionId, id);
        expect(m.content).toBe('Here is one.');
        expect(m.historyLines).toEqual(['✓ **ACCEPTED**: Character Creation Proposal for "Nova"']);
        expect(s.h.events.filter((e) => e.name === 'character.changed')).toEqual([{ name: 'character.changed', data: { characterId: 'char_new1' }, userId: 'u1' }]);
    });

    test('a failure keeps the block and writes no history line', async () => {
        const s = await setup({ failCreate: 'database is locked' });
        const id = await reply(s.h, s.sessionId, `Here is one.\n\n${block}`);
        await expect(create(s, id, 'create')).rejects.toThrow('database is locked');
        const bucket = await s.h.call('bucket.get', { chatId: CHAT });
        const m = messageOf(bucket, s.sessionId, id);
        expect(m.content).toContain('character-create');
        expect(m.historyLines).toBeUndefined();
    });

    test('an empty name is refused and nothing is created', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, block);
        await expect(create(s, id, 'create', { ...data, name: '  ' })).rejects.toThrow('Character name is required.');
        expect(charWrites(s.h)).toEqual([]);
    });

    test('reject and dismiss remove the block with a line and create nothing', async () => {
        const s = await setup();
        const id = await reply(s.h, s.sessionId, `Text.\n\n${block}`);
        const rejected = await create(s, id, 'reject');
        expect(messageOf(rejected.bucket, s.sessionId, id).content).toBe('Text.');
        expect(messageOf(rejected.bucket, s.sessionId, id).historyLines).toEqual(['✕ **REJECTED**: Character Creation Proposal for "Nova"']);
        const id2 = await reply(s.h, s.sessionId, `Text.\n\n${block}`);
        const dismissed = await create(s, id2, 'dismiss', { ...data, name: '' });
        expect(messageOf(dismissed.bucket, s.sessionId, id2).historyLines).toEqual(['· **DISMISSED (ignored)**: Character Creation Proposal for "Nova"']);
        expect(charWrites(s.h)).toEqual([]);
    });
});

describe('character.changed from the host', () => {
    test('CHARACTER_EDITED, CHARACTER_DELETED and PERSONA_CHANGED are broadcast; the first payload of each kind is logged once', async () => {
        const { h } = await setup();
        h.emit('CHARACTER_EDITED', { id: 'char1' }, 'u1');
        h.emit('CHARACTER_EDITED', { character: { id: 'char2' } }, 'u1');
        h.emit('CHARACTER_DELETED', { characterId: 'char3' }, 'u1');
        h.emit('PERSONA_CHANGED', { id: 'persona1' }, 'u1');
        h.emit('PERSONA_CHANGED', undefined, undefined);
        const got = h.events.filter((e) => e.name === 'character.changed').map((e) => [e.data, e.userId]);
        expect(got).toEqual([
            [{ characterId: 'char1' }, 'u1'],
            [{ characterId: 'char2' }, 'u1'],
            [{ characterId: 'char3' }, 'u1'],
            [{ characterId: null }, 'u1'],
            [{ characterId: null }, undefined],
        ]);
        expect(h.calls.logs.filter((l) => l.includes('first CHARACTER_EDITED payload'))).toHaveLength(1);
        expect(h.calls.logs.filter((l) => l.includes('first PERSONA_CHANGED payload'))).toHaveLength(1);
    });
});
