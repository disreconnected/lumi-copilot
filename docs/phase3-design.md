# Phase 3 design: character edits, character creation, chat edits, Character Manager

The source for behaviour is `docs/st-copilot-spec.md` Part 4 (and Part 2 §A.2, §A.5, §A.8). This file records how
that behaviour maps onto Lumiverse and fixes the contracts between the shared, backend and frontend parts. Where this
file and the spec disagree, this file wins. The original code is at
`G:/SillyTavern/public/scripts/extensions/third-party/ST-Copilot/src` (read-only reference). Phase 2's patterns
(`docs/phase2-design.md`) carry over: ids, failed changes stay pending, Apply all skips invalid items, history lines on
the card's swipe.

The message picker (spec 4.7) is phase 5 and is not built here; the existing `session.pickedChatIndices` is honoured.

## Lumiverse facts (checked on 2026-11-30, `runtime-findings.md` "Phase 3 spike")

- **`index_in_chat` has gaps.** Deletes (Spindle or Lumiverse's own) do not renumber; inserts renumber every message at
  or after the insert point by +1. Copilot shows the model `<msg index="N">` = `index_in_chat`, so a chat edit targets
  the message whose `index_in_chat` equals N exactly. Never use array positions.
- **Insert:** `spindle.runtimeState.write(chatId, {kind: 'message.create', id: crypto.randomUUID(), content, role,
  beforeId?}, userId)`. No `beforeId` appends. `role` may be `user`, `assistant` or `system`; the row's `name` is empty.
- **Hide removes the message from the roleplay prompt** in this build (dry run checked). `chat.setMessagesHidden` takes
  at most 500 ids per call.
- **`characters.update` merges `extensions` shallowly** and updates only the fields sent. `tags` is a `string[]`.
  The character note is `extensions.depth_prompt = {prompt, depth, role}`.
- **Chat rename:** `chats.update(chatId, {name})` keeps `metadata`. Never send `metadata` (it replaces the whole bag).
- **Persona:** the chat's persona is `chat.metadata.active_persona_id`, else `personas.getActive()` (as
  `resolvePersona` in `gather.ts` already does). Persona edits go to that persona with `personas.update(id,
  {description})`.
- **Host modals have no close guard**; `onDismiss` fires after the modal is gone.

## Deviations (added to the port plan as D22–D30)

| # | Original | In the port |
|---|---|---|
| D22 | Editable fields include `authors_note` and Evolutia virtual fields; a field is never checked, so an unknown one fails at save | Fields: `name, tags, description, personality, scenario, first_mes, mes_example, alternate_greetings, system_prompt, post_history_instructions, creator_notes, depth_prompt` (character note), plus `user_persona`. `authors_note` and Evolutia are gone (D3, D5). An item with any other field is invalid ("Unknown field"). |
| D23 | Name normalization rewrites the `char="Name"` routing attribute to `{{char}}`, which breaks routing; the rebuilt block drops `char=` | Names become `{{char}}` / `{{user}}` inside values only; the `char` attribute, a `field="name"` value and an existing macro are never rewritten, and a creation block gets `{{user}}` only (`{{char}}` there would mean the new character). The rebuilt block writes `char="<name>"` on every change of the card's character; other characters' changes stay as stored. |
| D24 | A failed character or chat change is still marked applied; Apply All also applies invalid items; only `replace` is validated, only at render | As D18: a failed change stays pending with its error; Apply all skips invalid items; every action is validated (field, greeting index, patches chained as apply runs them, chat targets), and validation reruns after edits. |
| D25 | `<append>` on a field other than `alternate_greetings` is ignored without a word | Treated as `append_text`. |
| D26 | Chat messages are array positions; an `add` or `delete` shifts the later targets of the same batch and of the cards left; a single delete can remove two messages | Targets are exact `index_in_chat` values (gaps are normal). After an `add`, the indices at or after the insert point in the rest of the batch and in the items left on the card move up by one. Delete removes exactly one message. Patches, validation and diffs run on the stored text, not the regex-cleaned text the model saw. |
| D27 | `add` without `msg_index` defaults to 99999 and is invalid until edited; new rows are plain array inserts | `add` without `msg_index` appends at the end. `msg_index` N inserts before the first message at or after N (so before the next one when N is a gap); with none, it appends. A range the insert point falls inside becomes the list of the messages it held, so it never takes in the new message. Inserted through `runtimeState.write` with the requested role (`system` included). |
| D28 | `hide`/`unhide` without a target: validation says invalid, apply hides the whole chat | Invalid ("Target index or range not specified"). |
| D29 | `/renamechat` plus rebinding the Copilot session to the new file name | `chats.update(chatId, {name})`; sessions are keyed by chat id, so nothing to rebind. |
| D30 | Character creation strips the proposal block before the API call (lost on failure) and sends seven fields to ST's form endpoint | `characters.create` with name, tags (array), description, personality, scenario, first_mes, mes_example. The block is removed only after it succeeds; a failure keeps the card with its error. |

Also (no OK needed, recorded here):
- **Character Manager unsaved edits:** host modals cannot block a close, so closing with unsaved edits asks right
  after the close "Save changes to <name>?" (Save / Discard). The original had a three-button dialog that blocked it.
- **Alternate-greetings picker** lives in the Character Manager's Overrides tab, per character (the original put it
  in the settings, for the current solo character only). It writes the global `altGreetingIndices[characterId]`.
  The Overrides tab's default column shows the effective value (session override, else global).
- **History lines** of character edits end with ` for <name>`, so a group chat's lines say whose card changed. The
  history context classifies **each** line (not only the first) and sends one notification per run of lines of the
  same kind.
- `RoleplayMessage.role` gets `'system'` for system rows (they were shown as `assistant`), and the message count no
  longer assumes `index_in_chat` is contiguous.

## Data contracts

### `src/shared/types.ts`

```ts
/** Everything Copilot may edit on a character (D22). `user_persona` targets the chat's persona. */
export type CharEditField = CharField | 'user_persona';   // CharField already lists name, depth_prompt, creator_notes
/** Values in the shape the parsers and the anchor matcher use: tags as "a, b", greetings as an array. */
export interface CharValues {
    name: string; tags: string; description: string; personality: string; scenario: string;
    first_mes: string; mes_example: string; system_prompt: string; post_history_instructions: string;
    creator_notes: string; depth_prompt: string; alternate_greetings: string[];
}
export interface CharEntity { id: string; name: string; avatarUrl: string | null; values: CharValues }
export interface PersonaEntity { id: string; name: string; avatarUrl: string | null; description: string }
```

`RoleplayMessage.role` becomes `'user' | 'assistant' | 'system'`.

### `src/shared/char-changes.ts` (pure; spec 4.2–4.3)

```ts
export type CharAction = 'replace' | 'overwrite' | 'append' | 'prepend' | 'append_text';
export interface CharPatch { search: string; replace: string }
export interface CharChange { field: string; action: CharAction; char: string | null; index?: number; patches?: CharPatch[]; value?: string }

export function sanitizeProposedTags(value: unknown): string;                 // util-text.js:26-51
/** D23: inside every character-changes / character-create block (closed or open-ended), replace the character name
 *  (when longer than 2 chars) with {{char}} and the user name (same rule) with {{user}}, case-insensitive whole
 *  words — but never inside a char="…" attribute value. charName may be null (group chats). */
export function normalizeCharNamesInBlock(text: string, charName: string | null, userName: string | null): string;
export function repairCharChangesXML(raw: string): string;                     // spec 4.2.5, same outcomes
export function parseCharChangesFromText(text: string): CharChange[] | null;   // spec 4.2.4 (order included), D25 applied: append on a non-greeting field → append_text
export function stripCharChangesBlock(text: string): string;
/** Spec 4.2.10 plus D23: every tag carries char="<name>" when change.char is set; index kept for every action but append. */
export function reconstructCharChangesBlock(changes: CharChange[]): string;
export function isKnownCharField(field: string): field is CharEditField;      // D22
export function fieldLabel(field: string): string;  // spec 4.2.8 labels; creator_notes → "Creator Notes", depth_prompt → "Character Note"
/** Spec 4.2.6. `entities` in chat order; returns the entity id or null. */
export function resolveCharacterByName(aiName: string, entities: { id: string; name: string }[], userName: string): string | null;
/** Spec 4.2.6 with ids: fallback = the single entity, else mainId, else the first entity; no entity → dropped.
 *  Groups keep first-seen order. Each change's `char` is set to the entity's name. */
export function groupChangesByCharacter(changes: CharChange[], entities: { id: string; name: string }[], userName: string, mainId: string | null): { characterId: string; changes: CharChange[] }[];
/** The value an apply would write (spec 4.2.9, D24/D25), from the current value. Greetings: `current` is the array.
 *  append → array + value; other actions on greetings use index (1-based, missing → 1). Separators: '\n\n' for
 *  prepend / append_text when the current text is non-empty. replace: patches chained with applySearchReplaceToField;
 *  the first miss → error `SEARCH not found: "<first 50>"`. Out-of-range greeting → error `Greeting index N out of range`.
 *  Unknown field → `Unknown field "<field>"`. An overwrite whose value starts with "<<<<<<< " → `Malformed patch block`. */
export function applyCharChange(current: string | string[], change: CharChange): { value: string | string[]; error?: string };
export function currentCharValue(values: CharValues, personaDescription: string, field: CharEditField): string | string[];
export type HistoryStatus = 'Accepted' | 'Rejected' | 'Dismissed';             // reuse from lb-changes
/** Spec 4.2.12 line plus ` for <charName>`. */
export function formatCharHistoryLine(change: CharChange, status: HistoryStatus, charName: string): string;
export interface CharCreation { name_suggestion?: string; tags?: string; description?: string; personality?: string; scenario?: string; first_mes?: string; mes_example?: string }
export function parseCharCreationFromText(text: string): CharCreation | null;  // spec 4.3.2
export function stripCharCreationBlock(text: string): string;
/** Spec 4.3.3 line, using the edited name (the original always printed "New Character"). */
export function formatCharCreationHistoryLine(name: string, status: HistoryStatus): string;
/** Spec 4.2.1 without Evolutia: `name` always, then the D22 fields whose effective session/global switch is on (per-
 *  character overrides ignored, as the original), then user_persona when includeUserPersonality. '' when disabled. */
export function buildCharEditInstructions(settings: EffectiveSettings): string;
```

### `src/shared/chat-changes.ts` (pure; spec 4.6)

```ts
export type ChatAction = 'replace' | 'overwrite' | 'prepend' | 'append' | 'bulk_replace' | 'regex' | 'delete' | 'add' | 'hide' | 'unhide' | 'rename_chat';
export interface ChatPatch { search: string; replace: string; anchor?: string }
export interface ChatChange {
    action: ChatAction; msg_index?: number; msg_indices?: number[]; msg_range?: [number, number]; msg_id?: unknown;
    content?: string; role?: 'user' | 'assistant' | 'system'; patches?: ChatPatch[]; replacements?: ChatPatch[];
    regex?: string; replace?: string; name?: string;
}
/** Spec 4.6.3, on copies, with D27 (no 99999 default: an add without msg_index keeps none). */
export function sanitizeChatChanges(raw: unknown): ChatChange[] | null;
export function parseChatChangesFromText(text: string): ChatChange[] | null;
export function stripChatChangesBlock(text: string): string;
export function reconstructChatChangesBlock(changes: ChatChange[]): string;    // lossless JSON
/** Target indices among `existing` (the chat's index_in_chat values): msg_indices as given; msg_range = every existing
 *  index in [a, b]; msg_index exact. Missing ones are reported separately. */
export function resolveTargets(change: ChatChange, existing: number[]): { found: number[]; missing: number[] };
export function parseRegex(source: string): RegExp | null;                     // "/body/flags" or bare → 'g'
/** New text of one message (spec 4.6.4/getChatChangeResult): overwrite, prepend/append (no separator), replace
 *  (chained; first miss → matched false), bulk_replace (each matching pair chained; matched = any matched), regex. */
export function chatChangeResult(change: ChatChange, content: string): { content: string; matched: boolean };
/** D26: shift a not-yet-applied change after an add inserted at index `at` (every index ≥ at moves +1). */
export function shiftAfterInsert(change: ChatChange, at: number): ChatChange;
export function chatTargetLabel(change: ChatChange): string;                    // spec 4.6.6 updateTargetDesc, without the role part
export function formatChatHistoryLine(change: ChatChange, status: HistoryStatus, affected?: number): string; // spec 4.6.5
/** Spec 4.6.1: visible = the indices shown to the model (picked, else the chosen last messages), as "#i, #j" or 'none'. */
export function buildChatEditInstructions(settings: EffectiveSettings, visibleIndices: number[], chatName: string): string;
```

### `src/shared/lb-changes.ts` change (history)

`guessHistoryCategory` classifies one line: a line holding `Character Creation Proposal` or matching
``/\*\*: `[^`]+` — /`` is `character_card_changes`; a line holding `` ` on message `` is `chat_messages_edits`; the
rest `lorebook_changes`. In `context.ts`, the history lines of one message are split into runs of the same category
and each run becomes its own `buildHistoryContext` user message, in order.

### `src/shared/context.ts` change

`moduleBlocks` order stays memory, lorebook, character, chat-edit, tools. The backend passes
`[buildLorebookInstructions(…), buildCharEditInstructions(settings), buildChatEditInstructions(settings, visible, chatName)]`.

### RPC (`src/shared/api.ts`)

```ts
export interface ChatTarget { index: number; id: string; role: 'user' | 'assistant' | 'system'; name: string; hidden: boolean; content: string }
export interface ChatValidation { ok: boolean; error?: string; targets: ChatTarget[] }   // content = stored (raw) text
export type CharFieldValues = Partial<Record<CharEditField, string | string[]>>;

/** The chat's characters (group: every member) and persona, with raw values (Manager and proposal cards). */
'character.entities': { params: { chatId: string }; result: { characters: CharEntity[]; persona: PersonaEntity | null; mainId: string | null; userName: string } };
/** Write fields (Manager save). `target` 'persona' accepts only user_persona. Returns the fresh entity. */
'character.save': { params: { chatId: string; target: { kind: 'character'; id: string } | { kind: 'persona' }; values: CharFieldValues }; result: { character?: CharEntity; persona?: PersonaEntity } };
/** One character's card. Apply in order (spec 4.2.9 with D24/D25); record history lines; rewrite the stored
 *  character-changes block: every other character's changes stay as stored, this character's become keep + failed. */
'character.resolve': { params: { chatId: string; sessionId: string; messageId: string; swipeIndex?: number; characterId: string; apply: CharChange[]; reject: CharChange[]; dismiss: CharChange[]; keep: CharChange[] }; result: { bucket: Bucket; results: { ok: boolean; error?: string }[] } };
/** The creation card. 'create' makes the character and removes the block only on success (D30). */
'character.create': { params: { chatId: string; sessionId: string; messageId: string; swipeIndex?: number; mode: 'create' | 'reject' | 'dismiss'; data: CharCreation & { name: string } }; result: { bucket: Bucket; characterId?: string } };
'chatEdit.validate': { params: { chatId: string; changes: ChatChange[] }; result: ChatValidation[] };
/** Apply in order (spec 4.6.4 with D24, D26–D29), history lines, rewrite the chat-changes block to keep + failed,
 *  shifted after any add (D26). `results` lines up with `apply`. */
'chatEdit.resolve': { params: { chatId: string; sessionId: string; messageId: string; swipeIndex?: number; apply: ChatChange[]; reject: ChatChange[]; dismiss: ChatChange[]; keep: ChatChange[] }; result: { bucket: Bucket; results: { ok: boolean; error?: string; affected?: number }[] } };
```

`ApiEvents` gets `'character.changed': { characterId: string | null }` when the backend sees `CHARACTER_EDITED` /
`CHARACTER_DELETED` / `PERSONA_CHANGED` (payload shapes unknown: log the first of each, `null` when no id).

## Backend

- **One write-back helper** (`src/backend/proposals.ts`) used by `lorebook.resolve`, `character.resolve`,
  `character.create` and `chatEdit.resolve`: inside one `store.mutateWith`, take the target swipe's stored content
  (`swipeIndex` when given, else the shown swipe; or the message without swipes), run the caller's
  `rewrite(content) → content` (which strips only its own block and appends its rebuilt block), append the history
  lines to that swipe's `historyLines`, write it back (`updateMessage` for the shown swipe, `updateSwipe` otherwise).
  Move phase 2's code onto it; its tests must still pass.
- **Generation:** after a reply (and a regenerate or continue) is stored, run `normalizeCharNamesInBlock` with the
  chat's main character name (solo chats only, else null) and the persona name. Add the two instruction blocks to
  `moduleBlocks`. `visible` for the chat-edit block = the `index` values of the roleplay messages that were sent.
- **Characters** (`src/backend/characters.ts`): entities from `loadChatCharacters` (main id = `chat.character_id`).
  `CharValues` from the DTO (`tags` joined `', '`, `depth_prompt` = `extensions.depth_prompt.prompt ?? ''`).
  Writes, per field:
  - `tags`: split on `,`, trim, drop empties → `update({tags})`;
  - `depth_prompt`: read the character, `update({extensions: {depth_prompt: {depth: 4, role: 'system', ...existing, prompt}}})`;
  - `user_persona`: `personas.update(personaId, {description})`;
  - everything else: `update({[field]: value})` (`alternate_greetings` as the array);
  - `name`: trimmed, empty → error `Character name cannot be empty`.
  Apply reads fresh values first and validates with `applyCharChange`; a miss or error leaves the change pending.
  History line per applied, rejected and dismissed change (`formatCharHistoryLine`). Routing of the stored block uses
  `groupChangesByCharacter` with the current entities.
- **Character create:** `characters.create({name, description, personality, scenario, first_mes, mes_example, tags})`
  (tags via `sanitizeProposedTags` then split). History line through the helper. No chat is opened.
- **Chat edits** (`src/backend/chat-edits.ts`): read the chat's messages once per call (`chat.getMessages`, full
  rows), map `index_in_chat` → row. Validation per spec 4.6.6 with D26–D28 on stored content:
  - `rename_chat`: non-empty name.
  - `add`: role in user/assistant/system; `msg_index`, when present, ≥ 0.
  - `hide`/`unhide`/`bulk_replace`/`regex`: a target is required; every `msg_indices` entry must exist
    (`Indices not found: …`); a range needs `a ≤ b` and at least one message in it (`Range [a-b] holds no messages`);
    `bulk_replace` needs one target where every replacement matches; `regex` must compile and match one target.
  - others: every target must exist (`Message not found (Index: N)`); `replace` patches must match each target, chained.
  Apply in order, re-reading nothing between steps except the index map, which is updated after each add/delete:
  - edits: `chat.updateMessage(chatId, id, {content})`;
  - `delete`: `chat.deleteMessage(chatId, id)` for each target;
  - `hide`/`unhide`: `chat.setMessagesHidden` in chunks of 500;
  - `add`: `runtimeState.write` `message.create` with `beforeId` = the id at `msg_index` (append when none), then
    shift the rest of the batch and the keep list with `shiftAfterInsert`;
  - `rename_chat`: `chats.update(chatId, {name})`.
  A change that fails stays pending with its error; `affected` counts changed messages.
- **Small fixes:** roleplay rows with `role === 'system'` keep that role; the message count is the number of rows, not
  the last index + 1.

## Frontend

- **Cards under a message**, in this order: lorebook, character edits (one card per character), character creation,
  chat edits. Each strips its own block from the shown text (the markdown shows what no card owns).
- **Character edit card** (spec 4.2.8 with D24): header `Proposed edits: <name>`, count, Dismiss. Items: action label
  (`↺ Overwrite`, `⬆ Prepend`, `⬇ Append`, `+ New greeting`, `✎ Replace (n)`), field label and `#index`, preview,
  warning, edit panel (patches with add/remove, or one Value box), Diff (every action: current vs `applyCharChange`),
  Apply, Reject; footer Apply all / Reject all. Validation runs locally with `applyCharChange` against
  `character.entities` values, on mount, after every edit (debounced) and after any resolve. Values come from one
  `character.entities` call per message, refreshed on `character.changed`.
- **Character creation card** (spec 4.3.3): form with Name *, Tags, Description, Personality, Scenario, First
  message, Example dialogue; Create / Cancel / Dismiss through `character.create`. Toast `Character "<name>" created.`
- **Chat edit card** (spec 4.6.6 with D24, D26–D28): header `Proposed chat edits`; action badges; target line; preview;
  warning (click opens the panel); edit panel per action; Diff for replace, overwrite, prepend, append, bulk_replace
  and regex (targets' stored text vs `chatChangeResult`, `[Message #i]` blocks joined by a 30 × `—` separator when
  several); Apply / Reject / Apply all / Reject all / Dismiss. Validation through `chatEdit.validate` on mount and
  500 ms after edits.
- **Character Manager** (host modal, toolbar button "Characters"): list with the persona row first (lock icon; context
  inclusion is the global persona setting) then the chat's characters with an include checkbox (`charMgrExcluded`).
  Detail: banner (avatar, name, `~N tokens`), tabs Current info / Overrides.
  - Current info: Name, Tags, Description, Personality; Scenario, First message, Example dialogue; Creator notes,
    Character note, Main prompt override, Post-history instructions (persona: Description only), with per-field token
    counts; Save (only dirty fields, through `character.save`) and Revert. Closing with dirty fields asks "Save changes
    to <name>?" after the close.
  - Overrides: one row per context field (tags, description, personality, scenario, first_mes, mes_example,
    creator_notes, depth_prompt, system_prompt, post_history_instructions, alternate_greetings) with a checkbox and a
    clear button (`charMgrFieldOverrides`, removed when it equals the effective default); under Alternate greetings, the
    greeting picker (`altGreetingIndices[characterId]`, Select all / Deselect all, `#N: <first 80 chars>`).
- **Settings:** a "Characters and chat edits" section: character edits on/off and prompt (empty = default, Reset),
  chat edits on/off and prompt. The field switches already exist.
- **History lines** reuse phase 2's component; the summary counts work for every kind of line.
