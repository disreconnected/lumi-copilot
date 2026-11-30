# Phase 2 design: lorebooks

The source for behaviour is `docs/st-copilot-spec.md` Part 3 (and Part 2 §A.6, §A.8). This file records how that
behaviour maps onto Lumiverse, and fixes the contracts between the shared, backend and frontend parts. Where this file
and the spec disagree, this file wins. The original code is at
`G:/SillyTavern/public/scripts/extensions/third-party/ST-Copilot/src` (read-only reference).

## Lumiverse facts (checked on 2026-11-30)

- A world book is `WorldBookDTO {id, name, description, metadata}`. **Names are not unique** (this user has two books
  named "aespa"). Entries are `WorldBookEntryDTO` (types `api.d.ts:1609`). `id` and `uid` are both UUID strings;
  `entries.update/delete` take `id`.
- Lists are paged. One book has 1509 entries and the REST list returned 1000 per page. **Always page**
  `world_books.list` and `world_books.entries.list` with `offset` until `total` is reached.
- Book sources for a chat:
  - global: `world_books.getGlobal()` (ids);
  - character: `character.extensions.world_book_ids` (REST shows it there; read `world_book_ids` at the top level
    too, in case the Spindle DTO lifts it). Group chats: every member character;
  - persona: `persona.attached_world_book_id` of the chat's persona (`chat.metadata.active_persona_id`, else the
    active persona);
  - chat: `chat.metadata.chat_world_book_ids`.
  De-duplicate by id. A book's `source` is the narrowest scope it appears in: character → persona → chat → global.
  Order: character, persona, chat, global, each in list order.
- Character card books are imported as ordinary books (metadata `auto_managed_by_character`) and bound through
  `extensions.world_book_ids`. There is **no embedded book** in Lumiverse.
- `entries.update(id, patch)` changes only the fields in `patch` (verified on a scratch book: order, whole-word,
  probability, selective logic and keys all survived a content-only update).
- Storage accepts `position: 7` with an `automation_id`. No outlet macro is documented, and no entry in the user's
  main book uses position 7 or `automation_id`.
- Secondary keys: in the chat's `wi_state`, entries with `selective: true, selective_logic: 0` whose primary key
  appears in recent text but none of their secondary keys appear were **not** activated. That fits ST's 0 = AND ANY.
  For 1–3 we assume ST numbering (1 NOT ALL, 2 NOT ANY, 3 AND ALL). The Spindle docs' one-line labels are garbled.
- Events: `WORLD_BOOK_CHANGED`, `WORLD_BOOK_DELETED`, `WORLD_BOOK_ENTRY_CHANGED`, `WORLD_BOOK_ENTRY_DELETED`.

## Deviations (added to the port plan as D15–D21)

| # | Original | In the port |
|---|---|---|
| D15 | Books and override keys use names; entry uids are numbers | Ids everywhere. `lorebookSelectedBooks` / `lorebookExcludedBooks` hold book ids; `lorebookEntryOverrides` is keyed by entry id. The model sees `(uid: <entry id>)`; proposals give `uid` = entry id. `worldName` resolves by name among the active books only. The numeric-uid rules (`max+1`, "numeric name used as uid") are dropped. |
| D16 | Keyword scan: case-insensitive substring, secondary keys are plain OR alternatives | Honour each entry's Lumiverse flags: `case_sensitive`, `match_whole_words`, `use_regex` (plus the original `/pattern/flags` key form), and `selective` + `selective_logic` for secondary keys. Same activation rules as the roleplay, minus probability, groups, recursion, sticky, cooldown and delay. |
| D17 | No size limit: a selected book injects every entry | New setting `lorebookMaxEntries` (default 150, 0 = no limit). Priority when cutting: forced on, constant, keyword match, selected book; then book order, then entry order. The block ends with a line saying how many were left out. |
| D18 | Apply bugs: a failed change is still marked applied; Apply All also applies items that failed validation; validation copies the original keys into `triggers`, which turns a keyless entry constant on apply | A failed change stays pending with its error shown. Apply All skips invalid items. Validation never writes `triggers`; only an explicit `"triggers": []` from the model means "make constant". |
| D19 | Embedded character book (read-only, outlet lookup only) | Dropped: Lumiverse has none. |
| D20 | Creating a book binds it as an extra ST character book (`charLore`) | Create with `world_books.create`, bind by appending its id to the character's `extensions.world_book_ids`. An existing but inactive book with that exact name is bound, not duplicated. With no character, the book is created unbound and the result says so. |
| D21 | Outlets (ST position 7) | Read side kept: entries with position 7, an `automation_id`, or `extensions.outlet_name` are outlets, listed separately, and `{{outlet::name}}` is expanded in Copilot's outgoing messages. Proposals may still create outlet entries (position 7 + `automation_id`), and the card notes that Lumiverse's roleplay does not use outlets. |

Also: history lines are plain text (the original HTML-escaped names because it rendered HTML). No stats (phase 5).

## Data contracts

### `src/shared/types.ts` additions

```ts
export type BookSource = 'character' | 'persona' | 'chat' | 'global';

/** The entry fields Copilot reads (a subset of WorldBookEntryDTO). */
export interface LbEntry {
    id: string; world_book_id: string;
    key: string[]; keysecondary: string[];
    content: string; comment: string;
    position: number; order_value: number;
    selective: boolean; selective_logic: number;
    constant: boolean; disabled: boolean;
    case_sensitive: boolean; match_whole_words: boolean; use_regex: boolean;
    automation_id: string | null; group_name: string;
    extensions: Record<string, unknown>;
}
export interface LbBook { id: string; name: string; source: BookSource; entries: LbEntry[] }
/** An entry that made it into the last context block (spec `lastActiveEntries`). */
export interface ActiveEntry { bookId: string; bookName: string; entryId: string; entryName: string; outlet: boolean }
```

`Swipe` gets `historyLines?: string[]`. `CopilotMessage` gets `historyLines?: string[]` (used when the message has
no swipes). `session-ops` must keep both through normalize, swipe switching and export/import.

### `src/shared/settings.ts`

Add `lorebookMaxEntries: number` (default 150, range [0, 5000]) to the settings, defaults, ranges and `PROFILE_KEYS`.
The meaning of the three id-based keys changes as in D15; their shapes stay.

### `src/shared/lorebook.ts` (pure)

```ts
/** Does one key match? `/pattern/flags` keys, or any key when entry.use_regex (flags '' or 'i' by case_sensitive),
 *  are regexes; an invalid regex falls back to the literal rule. Literal: substring, case-insensitive unless
 *  case_sensitive; with match_whole_words the match must not touch a letter, digit or '_' on either side (Unicode-aware). */
export function keyMatches(key: string, text: string, entry: Pick<LbEntry, 'case_sensitive' | 'match_whole_words' | 'use_regex'>): boolean;
/** Primary: any key matches. If selective and keysecondary is non-empty, apply selective_logic
 *  (0 AND ANY, 1 NOT ALL, 2 NOT ANY, 3 AND ALL; others = AND ANY). Disabled entries never match. */
export function entryMatches(entry: LbEntry, text: string): boolean;
/** Outlet name ('' if not an outlet). Same rule as spec 3.2.4 d with Lumiverse fields:
 *  automation_id, extensions.outlet_name, extensions.outlet; position 7 falls back to group_name. */
export function outletName(entry: LbEntry): string;
/** Scan text (spec 3.2.4 step 4): user texts joined '\n', then the others, then the Copilot texts.
 *  `roleplay` is already the chosen messages; `copilot` is the session history (isLBHistory/system notes skipped,
 *  last lorebookCopilotScanDepth, where 0 = all, as in the original). */
export function buildScanText(roleplay: RoleplayMessage[], copilot: CopilotMessage[], copilotDepth: number): string;
export interface LorebookContext { block: string; active: ActiveEntry[]; omitted: number }
/** Spec 3.2.4 with D15–D17 and the original template strings (`(uid: <id>)`, `[keys: first 5]`, the outlet
 *  section). `books` are already without excluded books, in source order. Entries in a book are ordered by
 *  `extensions.displayIndex` when numeric, else `order_value`, stable. Empty content is skipped. Override false
 *  beats everything; override true or a selected book include disabled entries too (original behaviour). */
export function buildLorebookContext(books: LbBook[], settings: EffectiveSettings, scanText: string): LorebookContext;
/** Spec 3.3.1, verbatim prompt handling; the active list is the unique book names in `active`. '' when disabled. */
export function buildLorebookInstructions(settings: EffectiveSettings, active: ActiveEntry[]): string;
/** Spec 3.2.5 over `books` (all active books, overrides ignored), synchronous, depth limit 3. */
export function expandOutlets(text: string, books: LbBook[]): string;
```

### `src/shared/lb-changes.ts` (pure)

```ts
export type LbAction = 'add' | 'edit' | 'patch' | 'prepend' | 'append' | 'delete';
export interface LbPatch { search: string; replace: string }
export interface LbChange {
    action: LbAction; worldName?: string; uid?: string; name?: string; originalName?: string;
    triggers?: string[] | null; content?: string; constant?: boolean; patches?: LbPatch[];
    outlet?: boolean; outlet_name?: string; position?: number; group?: string;
}
export function repairJSON(raw: string): string;                       // spec 3.3.3 step 3
export function sanitizeLBChanges(raw: unknown): LbChange[] | null;    // returns copies, uid → string
export function parseLBChangesFromText(text: string): LbChange[] | null; // spec 3.3.3
export function stripLBChangesBlock(text: string): string;
export function reconstructLBChangesBlock(changes: LbChange[]): string;
export type HistoryStatus = 'Accepted' | 'Rejected' | 'Dismissed';
export function formatHistoryLine(change: LbChange, status: HistoryStatus, bookName?: string): string; // spec 3.5.5, no HTML escaping
export type HistoryCategory = 'lorebook_changes' | 'character_card_changes' | 'chat_messages_edits';
export function guessHistoryCategory(firstLine: string): HistoryCategory; // spec A.8
export function buildHistoryContext(lines: string[], category: HistoryCategory, charName?: string): string; // `_buildAiContextForHistoryMsg`
/** New content for the diff preview (spec 3.6 `openDiffModal`). */
export function previewChangeContent(change: LbChange, originalContent: string): string;
```

### `src/shared/anchor.ts` (pure)

`applySearchReplaceToField(field, search, replace): { result: string; matched: boolean }` and
`findFuzzyRange(src, query, minScore = 0.72): { start: number; end: number; score: number } | null`, exactly as spec
3.4 (including the leading-punctuation fix noted there). Tests: the eight vectors in 3.4.5, plus a differential test
against the original `src/utils/util-text.js` on generated inputs (skipped when the original is absent, as in
`test/shared/prompts.test.ts`).

### `src/shared/diff.ts` (pure)

Spec 3.6 algorithms (same LCS and tie rules), returning data instead of HTML:

```ts
export interface DiffLine { type: 'added' | 'removed' | 'unchanged'; text: string }
export interface Segment { text: string; changed: boolean }
export function computeLineDiff(orig: string, mod: string): DiffLine[];
export function inlineDiff(oldLine: string, newLine: string): { old: Segment[]; new: Segment[] };
/** Unified rows: removed/added runs paired for word highlights (processDiffLinesForInline). */
export function unifiedRows(lines: DiffLine[]): { type: DiffLine['type']; segments: Segment[] }[];
/** Split rows (renderDiffSplit): left/right cells, null for an empty cell. */
export function splitRows(orig: string, mod: string): { type: 'changed' | 'unchanged'; left: Segment[] | null; right: Segment[] | null }[];
```

### `src/shared/context.ts` change (spec A.8)

In `assembleMessages`, after a history message whose active swipe (or the message itself, without swipes) has
`historyLines`, push one extra `user` message: `buildHistoryContext(lines, guessHistoryCategory(lines[0]))`.

### RPC (`src/shared/api.ts`)

```ts
export interface LbBookInfo { id: string; name: string; source: BookSource; entryCount: number }
export interface LbValidation {
    ok: boolean;              // false → card shows `error` and disables Apply
    error?: string;           // 'Lorebook not found', 'Entry not found', 'ANCHOR not found: "<first 40>..."'
    bookId?: string; bookName?: string; entryId?: string;
    originalName?: string; originalKeys?: string[]; originalContent?: string;
    willCreateBook?: boolean; // add into a book name that no active book matches (D20)
}
export type LbEntryPatch = Partial<Pick<LbEntry, 'key' | 'keysecondary' | 'content' | 'comment' | 'constant' | 'disabled'>>;

'lorebook.overview': { params: { chatId: string; sessionId: string }; result: { books: LbBookInfo[]; active: ActiveEntry[]; omitted: number } };
'lorebook.entries':  { params: { bookId: string }; result: LbEntry[] };
/** Create when entryId is absent (comment defaults to 'New Entry'). */
'lorebook.saveEntry': { params: { bookId: string; entryId?: string; patch: LbEntryPatch }; result: LbEntry };
'lorebook.deleteEntry': { params: { entryId: string }; result: { ok: true } };
/** Resolve targets and dry-run patches for a proposal card (spec 3.5.1 validation, strict book when worldName is set). */
'lorebook.validate': { params: { chatId: string; changes: LbChange[] }; result: LbValidation[] };
/**
 * Resolve a proposal card: apply `apply` in order (spec 3.5.3 with D18/D20), record history lines for applied,
 * rejected and dismissed changes on the message's active swipe, and rewrite the message's lorebook block to hold
 * `keep` plus the applied changes that failed. `results` lines up with `apply`.
 */
'lorebook.resolve': {
    params: { chatId: string; sessionId: string; messageId: string; apply: LbChange[]; reject: LbChange[]; dismiss: LbChange[]; keep: LbChange[] };
    result: { bucket: Bucket; results: { ok: boolean; error?: string }[] };
};
```

`ApiEvents` gets `'lorebook.changed': { bookId: string | null }`, broadcast when the backend sees a `WORLD_BOOK_*`
event (null = unknown book).

## Backend (`src/backend/lorebooks.ts` + wiring)

- Loader: per user, the book list and each book's entries cached for 30 s, invalidated by the `WORLD_BOOK_*`
  events (by book id when the payload gives one, otherwise all). Paged reads. Map DTOs to `LbEntry`.
- `activeBooks(userId, chatId)` → `LbBook[]` per the source rules above, excluding nothing.
- Context (in `buildMessages`): drop books in `lorebookExcludedBooks`, compute the scan text (roleplay: the
  session's picked messages, else the last `max(1, lorebookSTScanDepth)` roleplay messages, which may need a
  longer tail than `contextDepth`), `buildLorebookContext`, then `buildLorebookInstructions` into `moduleBlocks`
  (order: memory, lorebook, character, chat-edit, tools). After `assembleMessages`, run `expandOutlets` over every
  text content with all active books. Only when `lorebookAutoKeyword` is off is the scan skipped (empty scan text).
- Validation and apply follow spec 3.3.4 / 3.5.3 adapted to ids (D15). The "active entries" hint comes from a fresh
  context build for the chat. Apply writes with `entries.create / update (changed fields only) / delete`.
  - add: `{key: triggers ?? [], keysecondary: [], content, comment: name, constant, position, automation_id,
    group_name, disabled: false}` with the original's outlet and auto-constant rules; add on an existing name
    (case-insensitive `comment`) becomes edit.
  - edit/patch/prepend/append/delete as the spec, with D18. Patch uses `applySearchReplaceToField`.
  - Book creation and binding as D20. **`extensions` is replaced, not merged** (checked over REST on a scratch
    character: a partial object dropped the other keys). Read the character, then send the full `extensions` object
    with only `world_book_ids` changed (append the new id; keep the order; no duplicates).
- History: lines go to `swipes[swipeIndex].historyLines`, or `message.historyLines` when there are no swipes.

## Frontend

- **Lorebook Manager** in a host modal (like the inspector), opened from a new toolbar button "Lorebooks":
  book list (three-state toggle Default → Selected → Excluded, source badge, entry count), entry list with search,
  per-entry override cycle and "in context" badge, bulk Force all on / Force all off / Reset, entry detail
  (name, keys, secondary keys, content, enabled toggle, injection override, save, delete, copy), New entry.
  Overrides and book states are settings (`updateSettings`). Refresh on `lorebook.changed`.
- **Proposal card** under an assistant message whose content parses (after streaming ends): stripped text above,
  card below. Book dropdown (active book names + the proposal's own name + "Create new lorebook…" for add),
  per item: name, constant badge, preview, keys line, warning, edit panel, diff, Apply, Reject; header: count and
  Dismiss; footer: Apply all, Reject all. Validation through `lorebook.validate` on render and on book change.
  Every resolve goes through `lorebook.resolve`. Unresolved edits made in the panel are sent as `keep`.
- **Diff viewer** in a host modal: Split (default) and Unified tabs, from `shared/diff.ts`.
- **History lines** under the message: summary "X applied, Y rejected, Z dismissed" and a details list.
- **Settings**: a Lorebooks section with auto-keyword, both scan depths, max entries, AI management toggle and the
  management prompt (empty = default, with a reset).
