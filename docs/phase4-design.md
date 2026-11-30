# Phase 4 design: agentic tools and persistent memory

Sources: spec Part 2 §C (memory) and Part 5 §5.1 (tools); the verbatim prompts are already in `src/shared/prompts.ts`
(`DEFAULT_MEMORY_PROMPT`, `MEMORY_FORMAT_BLOCK`, `DEFAULT_TOOLS_PROMPT`, `TOOL_CALL_FORMAT_BLOCK`, `TOOL_DEFINITIONS`).
Other verbatim strings come from the spec appendix: the `<persistent_memory>` header (feature-memory.js:97), the tool
result wrapper and continuation sentence (src/api.js:950-954), the `search_chat` and `get_recent_messages` notes and
truncation suffixes (feature-tools-engine.js:55-70, 222-235), and the tools-prompt fallbacks (feature-tools-engine.js:
300-327).

## Lumiverse facts this rests on

- Everything runs on Copilot's own backend over data it already reads: chat rows (`fetchMessages`, exact
  `index_in_chat`), the chat's active books (the same set as the lorebook scanner), character cards (`toCharacterInfo`)
  and userStorage. No new host API and no new permission.
- RPC requests are handled concurrently (`rpc-server.ts` does not serialize), so `generate.answer` can arrive while
  `generate.send` is still running.
- Tools stay a text protocol (`tool_call` fences), as in the original. Native function calling is not used (the
  original's `buildAnthropicToolsPayload` is dead code).

## Deviations (approved on 2026-11-30)

| # | Original | In the port |
|---|---|---|
| D31 | Memories live in the global extension settings; `charId` is the character's index in ST's array, which shifts when characters are added or deleted | Stored per user in Copilot's storage (`memories.json`); bound to the stable Lumiverse character id (the chat's `character_id`), chat id and session id. |
| D32 | Editing a memory re-stamps it to the current character, chat and session, silently moving it | Editing keeps its bindings. Only a change of scope re-binds it, to the context the dialog was opened in. |
| D33 | The `{{current_memories}}` key list is malformed (`- GLOBAL: ""A"", "B"`) | Well formed: `- GLOBAL: "A", "B"`. |
| D34 | Memory and tool switches are read partly from global settings and partly from effective settings (session overrides) | Effective settings everywhere. |
| D35 | A tool switched off is left out of the prompt, but still runs if the model calls it | It is refused: result `{"error": "Tool \"<name>\" is disabled."}`, status `error`. |
| D36 | The tool loop runs only for a new reply; a regenerated swipe shows its fences but never runs them; one `toolCalls` list per message goes stale across swipes | The loop also runs for a regenerated swipe. Tool calls are stored with the swipe they belong to. Continue still runs no tools. |
| D37 | Cards are numbered reasoning-first, so a fence in the reasoning shifts every card; fences after the round budget render as empty boxes | Only content fences are cards, in text order. Calls the budget did not allow are stored as `skipped` and shown "Not run". |
| D38 | `ask_user` needs streaming, and nothing can cancel the wait (Stop and chat change leave the loop suspended) | Works with streaming on or off. Stop (and a chat change, which stops the generation) cancels the wait; the run ends as stopped. With no answer within 10 minutes (a closed or reloaded window), the call is an error result and the run goes on, so the chat is not held. |
| D39 | A result that is an `{error}` object is sent and shown with status `done` | Sent and shown with status `error`. |
| D40 | Each round rebuilds the whole prompt with the round turns pushed into the session as temporary messages, which leak on an exception and count against the history limit | The prompt built for the first call is reused and the round turns are appended to it; nothing temporary touches the session. |
| D41 | Tool data comes from ST (`ctx.chat`, ST world info, card fields with `authors_note`) | From Lumiverse: chat rows by `index_in_chat` (system rows count as assistant, as before); the chat's active books with the same outlet test as the lorebook scanner (the original's tool engine tests position 5, which is not ST's outlet position); card fields as in phase 3 (`character_note` = `depth_prompt`, no `authors_note`), raw text; in a group chat `get_char_info` reads the main character. |
| D42 | Editing a message leaves its tool calls as they were, so a card can show another call's result | An edit keeps only the leading tool records whose fences (name and input) are still in place; the rest show "Not run". A stored record that cannot be read stays as a "Not run" placeholder, so later cards keep their place. |

## Data contracts

### `src/shared/types.ts`

```ts
export type MemoryScope = 'global' | 'character' | 'chat' | 'session';
export interface Memory {
    id: string;                 // 'mem_<ts>_<rand4>'
    key: string;
    value: string;
    scope: MemoryScope;
    createdAt: number;
    updatedAt?: number;
    characterId: string | null; // null: the chat had no character
    characterName: string;
    chatId: string | null;
    chatName: string;
    sessionId: string | null;
    sessionName: string;
    disabled: boolean;
}
/** Where a memory is read or written from. */
export interface MemoryContext {
    characterId: string | null; characterName: string;
    chatId: string | null; chatName: string;
    sessionId: string | null; sessionName: string;
}
export type ToolCallStatus = 'running' | 'done' | 'error' | 'skipped';
export interface ToolCallRecord {
    id: string;                 // 'tc_<ts>_<rand5>'
    name: string;
    input: Record<string, unknown>;
    status: ToolCallStatus;
    /** What the model was sent: the string result, or the JSON.stringify(result, null, 2) text. Absent while running or skipped. */
    result?: string;
}
```

`Swipe` and `CopilotMessage` get `toolCalls?: ToolCallRecord[]` (a message without swipes keeps them on the message,
mirroring `historyLines`; `addSwipe` takes them for the new swipe).

### `src/shared/memory.ts` (pure)

- `normalizeScope(value): MemoryScope` (invalid → `character`).
- `visibleMemories(all, ctx): Memory[]`: not disabled, then spec C.2 with `characterId` / `chatId` / `sessionId`.
- `buildMemoryContextBlock(visible, settings): string`: `''` unless `memoryEnabled && memoryInject` and there is one;
  otherwise the verbatim `<persistent_memory>` block (C.4), trimmed of the leading blank lines (the context builder
  adds the spacing).
- `buildMemoryInstructions(visible, settings): string`: `''` unless `memoryEnabled`; `memoryManagePrompt ||
  DEFAULT_MEMORY_PROMPT.trim()`, first-occurrence replace of `{{memory_format}}` and `{{current_memories}}` (D33 list,
  `None` when empty), `ensureWrapped(…, 'memory_system')`.
- `parseMemoryBlockFromText(text): MemoryUpdate[] | null`: C.6 (first block, case-insensitive, trailing-comma retry,
  array only). `MemoryUpdate = { action: string; scope?: string; key?: string; value?: string }`.
- `stripMemoryBlock(text): string`: removes every closed block, case-insensitive, then trims (an unterminated block
  stays, as in the original; the frontend hides an unterminated trailing block while streaming).
- `applyMemoryUpdates(all, updates, ctx, now, makeId): { memories: Memory[]; applied: AppliedMemory[] }`: C.6 apply
  semantics on copies (add appends `'\n' + value` to a visible same-scope same-key memory and reports `update`;
  edit/update replace; delete removes; matching sees only visible memories). `AppliedMemory = { action: 'add' |
  'update' | 'delete'; key: string; value: string }`.
- `memoryToastLines(applied): string[]`: up to 3 lines `icon key: value[0..60]` (C.7 icons).

### `src/shared/tools.ts` (pure)

- `enabledTools(settings): ToolDefinition[]`: `[]` unless `toolsEnabled`; else every definition whose
  `toolsEnabledTools[settingKey]` is not `false` (D34; the settings type keeps one record, keyed by `settingKey`).
- `buildToolsInstructions(settings): string`: spec 5.1.2 steps 1-7 (`toolsSystemPrompt || DEFAULT_TOOLS_PROMPT`).
- `parseToolCallsFromText(text): { name: string; input: Record<string, unknown> }[]`: spec 5.1.4, all four strategies,
  unterminated fence included, `parsing...` placeholder included.
- `toolFenceSegments(text): ({ kind: 'text'; text: string } | { kind: 'tools'; first: number; calls: ParsedCall[] })[]`:
  splits text at each fence (closed, or a trailing unterminated one); `calls` = `parseToolCallsFromText` of that fence
  alone, and an empty fence gives `[{ name: 'parsing...', input: {} }]`, so every fence has at least one call; `first`
  counts up across the text (D37). **This is the one source of call positions on both sides:** the backend runs exactly
  `segments.flatMap(s => s.calls)` of a round, and the UI maps `toolCalls[first + k]` from the same function over the
  stored content. No parser strategy matches outside a `tool_call` fence (all four work on the fence regex), so there is
  no call without a segment.
- `closeOpenFence(text): string`: appends `'\n```'` when the text ends inside an unterminated `tool_call` fence. The
  backend applies it to each round's text before it joins the rounds, so a cut-off fence cannot swallow the next round.
- `formatToolResults(records): string`: the user turn of src/api.js:950-954, verbatim, with `status` from the record.
- `toolLabel(name): string`: the definition's `label`, else the raw name.

### `src/shared/tool-exec.ts` (pure executors over plain data)

`ChatRow = { index: number; isUser: boolean; name: string; content: string }`, `ToolNames = { user: string; char:
string }`, books as `LbBook[]`, character as `CharacterInfo | null`. Each returns the plain object of the spec table
5.1.3 (same fields, caps, truncation suffixes and notes), adapted per D41:

- `searchChat(rows, input, names)`; `searchLorebook(books, input)` (book filter by name substring; `book` = book name;
  `uid` = entry id; outlet = the scanner's test, `outletName(entry) !== '' || position === 7`, and `outlet_name` = `outletName(entry) || null`); `getLorebooks(books, input)`;
  `getCharInfo(character, input)` (default fields description, personality, scenario; `character_note`,
  `creator_notes`, `system_prompt`, `post_history_instructions`, `tags` as names, `alternate_greetings` array; unknown
  field → `''`; `{error: 'No active character.'}`-style object when null, verbatim from the original);
  `getChatStats(rows, names)`; `getRecentMessages(rows, input, names)`.
- `isErrorResult(result)`: an object with an `error` key (D39).

## RPC (`src/shared/api.ts`)

```ts
'generate.answer': { params: { askId: string; answer: string }; result: { ok: boolean } }; // ok false: nothing waiting
'memory.list': { params: void; result: Memory[] };
/** New when id is absent (stamped from chatId/sessionId); an edit keeps its bindings unless scope changed (D32). */
'memory.save': { params: { id?: string; key: string; value: string; scope: MemoryScope; chatId?: string; sessionId?: string }; result: Memory };
'memory.setDisabled': { params: { id: string; disabled: boolean }; result: Memory };
'memory.delete': { params: { id: string }; result: { ok: true } };
'memory.clear': { params: void; result: { ok: true } };
```

`GenerationChunk` gains:
- `{ type: 'tool'; call: ToolCallRecord }`: sent when a call starts (`running`) and when it ends; the frontend
  upserts by id.
- `{ type: 'round'; round: number; maxRounds: number }`: before each follow-up model call (round 2..maxRounds + 1).
  The backend then sends a `token` chunk `'\n\n'` before that round's text.
- `{ type: 'ask'; askId: string; question: string; context?: string }`: the generation waits for `generate.answer`.

These three are sent through `emit` whether or not the reply streams (`forceStreaming === 'off'` included), so tool
cards and `ask_user` work without streaming (D38). `generate.answer` only resolves an ask that belongs to the caller's
`userId`.

`GenerationResult` gains `memory?: AppliedMemory[]` (what this reply changed). `ApiEvents` gains
`'memory.changed': { memories: Memory[] }`, broadcast to the user's frontends after any memory write.

## Backend

- **Memory store** (`store.ts`): `getMemories(userId)`, `mutateMemories(userId, fn)` on `memories.json`, through a
  per-user queue like the settings; written at once (memories are small and rare). A `memory.ts` handler module
  implements the five methods and broadcasts `memory.changed`. `memory.save` validates non-blank key and value and the
  scope; the context comes from `chatId` (chat name, `character_id`, character name) and `sessionId` (session name).
- **Context:** `buildMessages` gets the visible memories for (chat's `character_id`, chatId, sessionId) and sets
  `memoryBlock` and the first module block (`buildMemoryInstructions`); the module order becomes memory, lorebook,
  character, chat-edit, tools (`buildToolsInstructions` last).
- **Tool loop** (`generate.ts`), for mode `new` and `swipe` when `enabledTools(settings).length > 0`:
  1. After the first reply, for round 1..maxRounds: `closeOpenFence` the round's content, then take
     `toolFenceSegments(...).flatMap(s => s.calls)` (content only, never reasoning). None: stop.
  2. Run the calls in order. Each gets a record; emit `tool` running, run, emit `tool` with the result. A disabled
     tool → D35. An unknown tool (including `parsing...`) → the original's unknown-tool error, status `error`. An
     executor that throws → `error` with `{error: message}`. An `{error}` result → `error` (D39).
     `ask_user` → emit `ask`, wait for `generate.answer` with this id or the abort signal; the answer string is the
     result (`done`); abort ends the run as stopped (D38).
  3. Append `{assistant: stripMemoryBlock(roundText)}` and `{user: formatToolResults(roundRecords)}` to the messages
     of the first call (D40); emit `round`, emit token `'\n\n'`, call the model again; content and reasoning
     accumulate joined by `'\n\n'`, usage adds up.
  4. After the loop, calls parsed from the last round's text (the budget ran out) are added as `skipped` (D37).
  The tool data is loaded once per generation on first use (rows, books, character, names). Records go to the new
  message or the new swipe (D36). Abort or error mid-loop keeps the accumulated text and the records so far, as any
  stopped reply does; a record still `running` (an `ask_user` waiting, or the call in progress) becomes `skipped`, and
  the calls of that round not yet started are added as `skipped`, so the stored records always cover every fence of the
  stored content. Invariant, asserted in the loop tests (budget out, abort, error): `records.length` = the sum of
  `calls.length` over `toolFenceSegments(storedContent)`.
- **Memory updates at finalize:** for mode `new` the whole accumulated text, for `continue` only the continuation,
  never for `swipe` (as the original, src/api.js:1015 and 1180). Only the first block of that text is applied, as the
  original does on the joined rounds, so a second block in a later round is dropped (parity). Applied when
  `memoryEnabled`; the stored content has the memory blocks removed in every mode. The applied list goes into
  `GenerationResult.memory`, and `memory.changed` is broadcast.
- **Executors wiring** (`src/backend/tools.ts`): maps tool names to `tool-exec.ts`, loads the data through gather
  (`fetchMessages` full rows → `ChatRow`, names: persona name and main character name), the lorebooks module (the
  chat's active books, as `lorebook.overview` lists them), and the main character.

## Frontend

- **Streaming:** `tool` chunks upsert live cards; `round` shows `Round n/m…` in the generating indicator; `ask` shows
  the ask box (context line, question, textarea "Your answer…", "Submit Answer"; Enter submits, Shift+Enter is a new
  line, an empty answer is ignored) under the streaming message, which calls `generate.answer`. Stop cancels.
- **Message body:** memory blocks are stripped for display (and an unterminated trailing one while streaming). The
  content is split by `toolFenceSegments`; each fence becomes its cards (`toolCalls[first + k]` of the shown swipe, or
  a synthesized `skipped` card, "Not run", when there is no record: a continuation, a reply made with tools off, or a
  message from before phase 4). While streaming, a fence whose record has not arrived yet shows as `running`. Card: icon (spinner while
  running), label, status (`Running`, `Done`, `Error`, `Not run`), chevron; body with Input (pretty JSON) and Result
  (`<pre>`, error style). Collapsed by default; the open state survives re-renders (keyed by record id).
- **Memory toast:** after a generation whose result has `memory` (and `memoryNotify`): `Memory Updated (<n>)` plus
  `memoryToastLines`, through the host toast.
- **Memory Manager** (host modal, toolbar button "Memory" with a dot when any memory is stored): the C.7 tree (Global;
  Characters → name; Chats → name; Sessions → name), newest first, value truncated at 120 chars with click to expand,
  "Added/Updated <time>", toggle-disable (50% opacity when off), edit, delete (confirm); Add (dialog: key, value, scope
  select; key and value required); Clear all (confirm). Live through `memory.changed`.
- **Settings:** a "Memory" section (enabled, inject, notify, prompt with Reset) and a "Tools" section (enabled, max
  rounds 1-10, prompt with Reset, one switch per tool with its description).

## Verification

- Unit: memory visibility, apply semantics (append on add, edit, delete, disabled ignored), D33 list; tool parser
  strategies (differential against the original where the module imports allow), executors on fixtures, results
  wrapper verbatim, segments with counts; loop on the fake Spindle: rounds, budget → skipped, disabled tool refused,
  ask_user answered and aborted, records on the right swipe, memory applied on new and continue but not swipe.
- Live: "what do my lorebooks say about X?" runs a search round and the answer cites the entry; a fact saved in chat
  scope appears in a new session of the same chat and not in another chat; ask_user round trip; Stop during ask_user.
