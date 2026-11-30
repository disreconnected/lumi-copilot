# Lumi Copilot: port plan

Port of ST-Copilot v2.9.0 (Quaren, MIT, https://github.com/Supker/ST-Copilot) to Lumiverse as a Spindle
extension. Scope chosen by the user on 2026-11-30: near-full parity, everything except the theme engine, in a
new Lumiverse-only repo.

Reference docs in this folder:
- `st-copilot-spec.md`: what the original does, with `src/file:line` references. Use it as an index into the
  original source, not as ground truth; only some references were checked by content. When the spec and the source
  disagree, the source wins.
- `spindle-mapping.md`: which Spindle API, permission and UI surface implements each feature, and the gaps.
- Original source (read-only): `G:\SillyTavern\public\scripts\extensions\third-party\ST-Copilot\src\`.
- Working Spindle example: `G:\SillyTavern\public\scripts\extensions\third-party\next-choices\src\lumiverse\`.

## Decisions

| Topic | Decision |
|---|---|
| Repo | `G:\lumi-copilot`, local git first. GitHub repo (name and visibility to be confirmed by the user) only when phase 0 needs an install. |
| Manifest | `spindle.json`, identifier `lumi_copilot`, name "Copilot". |
| Language and build | TypeScript, `Bun.build` → `dist/frontend.js` (browser ESM) and `dist/backend.js` (bun ESM), like next-choices. `dist/` is committed because Lumiverse installs from GitHub. |
| UI | Preact + TSX in the frontend bundle (about 4 KB). The original has about 9,000 lines of jQuery UI; components keep that manageable. No `eval`/`new Function`, so no extra capabilities. Theme via `--lumiverse-*` CSS variables. |
| Split | Backend: every LLM call, every read and write of chats, characters, lorebooks, presets and regex, the tool loop, and all persistence (`spindle.userStorage`). Frontend: window, rendering, input, search, sounds, hotkeys. RPC with `requestId` and a `hello` handshake, as in next-choices. |
| Host-independent logic | Carried over almost verbatim from the MIT source, typed, with the MIT notice and Quaren's copyright kept: `util-text.js` (anchor matcher, JSON repair), `util-diff.js`, the proposal, tool-call and memory-update parsers, and the prompt constants in `constants.js`. Pinned with `bun test`, including the spec's conformance vectors (Part 3 §3.4.5). Only the host adapters and UI are rewritten. |
| Tool calls | Text-parsed ```` ```tool_call ```` fences, as in the original. Works on every connection, so native tool calling is not needed. |
| Window | Desktop: chromeless float widget (`ui_panels`) with our own header, drag area and resize handle. Mobile: the same float widget, fullscreen, with a compact layout below 400 px of window width (D51). Phase 0 confirmed resize, header-only drag and ghost click-through on the float widget, so `mountApp` / `app_manipulation` is not needed (see `runtime-findings.md`). |
| Storage | `userStorage`, per user: `settings.json` (lorebook overrides and profiles included), `sessions/<chatId>.json` (one bucket per chat), `memories.json`, `stats.json`, `attachments/<chatId>/<id>.txt`, `sounds/index.json` and `sounds/<id>.txt`. Keyed by stable Lumiverse ids (character UUID, chat UUID), not ST's array index. Deleted chats: Spindle has no chat-deleted event, so once per user per backend run (60 s after the user's first request) each chat with Copilot files is looked up with `chats.get`, and the session and attachment files of a chat that returns `null` are removed. A lookup that throws keeps the files, and a run first checks one chat the host lists, stopping if that lookup fails (a wrong user id also gives `null`). Stats, chat-scoped memories and `chat_<id>` profile bindings of deleted chats are kept. |
| Permissions | `generation, chats, chat_mutation, characters, world_books, personas, presets, regex_scripts, ui_panels`. Not needed after all: `app_manipulation` (ghost mode works on the float widget) and `images` (attachments live in userStorage, D46). `tools` is never requested; it would expose Copilot's tools to the roleplay. |

## Deviations from the original (need the user's OK)

D1–D12 were approved with this plan, and D13–D14 were approved too (confirmed on 2026-12-01). D15–D21 (lorebooks) and D22–D30 (characters and chat edits) were approved on 2026-11-30. D31–D43 (tools, memory and hidden preset blocks) were approved on 2026-11-30. D44–D52 (extras and polish) were approved on 2026-12-01.

| # | Original feature | In the port | Why |
|---|---|---|---|
| D1 | Theme engine, colour picker, theme import/export | Dropped | Agreed: Lumiverse themes its own UI. |
| D2 | Window backgrounds (image/video), drag "wobble" | Dropped | Part of the theming layer. |
| D3 | Author's note in context | Dropped | Lumiverse has no author's note. |
| D4 | Custom endpoint (direct `/chat/completions` URL + key) and the `window.fetch` patching | Dropped. Use Lumiverse connection profiles; you can add a cheap model as its own profile. | The backend sandbox blocks direct HTTP, and keys belong in Lumiverse's connection manager. |
| D5 | Summaryception and Aspect Evolutia integrations | Dropped | Those are ST extensions. |
| D6 | Image captioning fallback (ST Captioning extension) | Dropped. Images go only to vision-capable models. | No captioning extension in Lumiverse. |
| D7 | Group chats: edit any member's card | Limited: Copilot knows that a chat is a group, and works on the characters it can identify from the messages. | Spindle has almost no group API. |
| D8 | Lorebook activation | Copilot's own keyword scanner over the same books and entries (global, character, persona, chat). | Lumiverse can't run activation over arbitrary text. |
| D9 | Inserting messages mid-chat, changing a message's role | Only if this Lumiverse build has `runtime-state-v1` (checked in phase 0); otherwise the proposal card says it can't be applied. | API limit. |
| D10 | Macros: `{{char}}`/`{{user}}` are left unexpanded in Copilot's prompts and directives | Kept as in the original (revised in phase 1): the default system prompt defines `{{user}}` and `{{char}}` as roles for the model, so expanding them would change its meaning. Your own messages are expanded through `spindle.macros.resolve` when "auto-expand macros" is on. | Not a bug after all. |
| D13 | Summaryception summary in the roleplay context | Lumiverse's own story summary (chat `loom_summary`), on by default. | Same purpose, native source. |
| D14 | "Include ST system prompt" (dead in the original) | "Include roleplay system prompt": the system part of a Lumiverse dry-run assembly, off by default. | Lumiverse presets spread the prompt over many blocks (runtime-findings). |
| D11 | Chat-edit delete removes two messages (double splice), custom key leaks into logs and exports, settings keys that are never read | Fixed or dropped. | Bugs and dead code in the original. |
| D12 | Uploaded completion sounds | Built-in sounds plus upload, stored per user. | The original's uploads can't play. |
| D15 | Lorebooks and overrides keyed by name; numeric entry uids | Ids everywhere (selected/excluded books, overrides, `uid` in prompts and proposals). | Lumiverse book names are not unique; ids are UUIDs. |
| D16 | Keyword scan is a plain case-insensitive substring match; secondary keys are OR alternatives | Honours each entry's case-sensitive, whole-word, regex and secondary-key logic flags. | Matches what the roleplay itself activates. |
| D17 | No size limit on the lorebook block | `lorebookMaxEntries` (default 150, 0 = none), cut by priority. | A selected 1500-entry book would flood the prompt. |
| D18 | Failed proposal changes are marked applied; Apply All applies invalid items; validation turns keyless entries constant | Fixed. | Bugs in the original. |
| D19 | Embedded character book | Dropped. | Lumiverse imports card books as normal books. |
| D20 | New books bound as extra ST character books | Created with `world_books.create` and appended to the character's `extensions.world_book_ids`. | Lumiverse's binding model. |
| D21 | Outlets (ST position 7) | Read and expanded inside Copilot; proposals may create them, with a note that the roleplay does not use them. | No outlet support documented in Lumiverse. |
| D22 | Editable character fields include the author's note and Evolutia fields; unknown fields fail only at save | The Lumiverse card fields plus the character note (`depth_prompt`), creator notes and the persona; an unknown field makes the proposal invalid. | Lumiverse has no author's note (D3) and no Evolutia (D5). |
| D23 | Name normalization rewrites the `char="Name"` routing attribute; the rebuilt block drops it | Names become macros inside values only, never in `char=`, a `field="name"` value or an existing macro; a creation block gets `{{user}}` only. `char=` keeps the real name: the rebuilt block writes it on every change of the character the card was for, and other characters' changes stay as stored. | Bugs: group-chat proposals were routed to the wrong character. |
| D24 | Failed character and chat changes are marked applied; Apply All applies invalid items; only `replace` is validated | Same fix as D18 for character and chat edits; every action is validated, again after edits. | Bugs in the original. |
| D25 | `<append>` on a field other than alternate greetings does nothing | Treated as "append text". | Silent no-op in the original. |
| D26 | Chat messages addressed by array position; add/delete shift later targets; one delete can remove two messages | Exact `index_in_chat` (Lumiverse leaves gaps after deletes); targets after an insert are shifted; delete removes one message; edits run on the stored text. | Lumiverse's numbering, and bugs in the original. |
| D27 | `add` without an index is invalid until edited (99999) | Appends at the end; an index N inserts before the first message at or after N (a gap included), or appends when there is none, through `runtimeState` (system role supported). A range the insert falls inside keeps the messages it held. | Usability; Lumiverse API. |
| D28 | `hide`/`unhide` without a target hides the whole chat on apply | Invalid until a target is given. | Validation and apply disagreed. |
| D29 | `/renamechat` plus rebinding the session | `chats.update({name})`; nothing to rebind. | Sessions are keyed by chat id. |
| D30 | Character creation strips the proposal before the API call | The proposal is removed only after the character is created. | A failure lost the proposal. |
| D31 | Memories in the global settings, bound to the character's array index | Per-user storage, bound to the stable character id, chat id and session id. | Indexes shift when characters change. |
| D32 | Editing a memory re-binds it to the current character, chat and session | An edit keeps its bindings; only a scope change re-binds. | Edits silently moved memories. |
| D33 | Malformed `{{current_memories}}` key list | Well-formed quoting. | Bug in the original. |
| D34 | Memory and tool switches read partly from global settings | Effective settings (session overrides) everywhere. | Inconsistent in the original. |
| D35 | A disabled tool still runs when the model calls it | It is refused with an error result. | Bug in the original. |
| D36 | Tools run only for a new reply; one tool list per message | Also for a regenerated swipe; tool calls stored per swipe. | Regenerated swipes showed calls that never ran. |
| D37 | Cards numbered reasoning-first; fences past the budget show empty | Cards follow content fences only; calls not run show "Not run". | Cards landed on the wrong results. |
| D38 | `ask_user` needs streaming and cannot be cancelled | Works with streaming on or off; Stop cancels it; no answer in 10 minutes makes it an error result. | The wait could hang forever. |
| D39 | An `{error}` result has status `done` | Status `error`. | Bug in the original. |
| D40 | Each round rebuilds the prompt with temporary session messages | The first prompt plus the round turns. | The temporary messages could leak. |
| D41 | Tool data from ST | From Lumiverse (chat rows, active books, card fields as in D22; main character in groups). | Host differences. |
| D42 | An edited message keeps tool calls that no longer match its fences | Only the records still matching their fences are kept; the rest show "Not run". | Cards showed another call's result. |
| D43 | Roleplay messages are read with every block the preset makes the model write | On by default, preset author blocks (hidden truths, scene plans, plotlines, meanwhile, undercurrents, …; tag list in settings) are removed from roleplay messages before Copilot reads them, in the context, the keyword scan and the tools. A switch turns it off. | Copilot spoiled hidden plot; chosen by the user on 2026-11-30. |
| D44 | Message picker stores indices; previews show the raw message | Picks stored by message id (they survive inserts, deletes and Copilot's own chat edits); deleted picks drop out, and when none are left the context depth applies again; previews strip preset author blocks and are cut by the backend. | Indices pointed at other messages after any change. |
| D45 | Stats in the global settings, keyed by character index; browser-clock days; a regenerate counts twice; tokens always estimated | Per-user `stats.json` keyed by character and chat id; days in the user's timezone; a regenerate counts once; provider token usage when sent; group chats count to Global and Chat; a bar chart instead of the line chart. | Host differences and bugs in the original. |
| D46 | Image data URLs inside the session; `.pdf` read as text; no size limit | Metadata in the message, bodies in per-chat files; large images re-encoded in the browser (JPEG, 2048 px); text files up to 512 KB; no `.pdf`; earlier images re-sent every turn as in the original; a missing body is sent as "(not available)"; unreferenced files are pruned. | The host drops frontend calls over about 2 MB. |
| D47 | Search rewrites the message DOM; Ctrl+F caught page-wide | CSS Custom Highlight ranges, rebuilt while a reply streams; Ctrl+F opens Copilot's search only after a click inside the window. | The DOM rewrite broke on re-render; the page's own search stays usable. |
| D48 | Uploaded sounds saved as `snd_` but played as `custom_`, stored in the settings | Built-in sounds synthesized as before; uploads (up to 1 MB) stored per user and played; deleting the chosen sound resets the setting. | Extends D12. |
| D49 | Font size is a theme pixel value | A 0.8–1.5× multiplier on Lumiverse's font size. | Lumiverse themes the base size. |
| D50 | Low performance mode turns off the wobble and theme effects | Turns off shadows, blur, transitions and animations, and renders a streaming reply at most every 250 ms. | The port has no wobble or theme layer. |
| D51 | ST's mobile CSS | Fullscreen float widget on a mobile client; a compact layout below 400 px of window width (container queries); managers stack on narrow screens. | Native Lumiverse layout. |
| D52 | Debug log wraps `console.error`/`toastr` page-wide; export includes the connection profile and every setting | Copilot's own events only (RPC method, time and error; generation start and end; own window errors; changed setting names), per user; prompt texts replaced by their length; no message, memory, lorebook or connection data. | Privacy. |

## Phases

Each phase ends installed in Lumiverse and checked in the browser pane. The steps use the
`step → verify: check` form.

### Phase 0: scaffold and runtime spike

1. Repo skeleton: `package.json`, `tsconfig.json`, `scripts/build.mjs`, `spindle.json`, `LICENSE` (MIT, both
   copyrights), README stub, `src/backend`, `src/frontend`, `src/shared`, `test/`.
   → verify: `bun run build` and `bun test` pass; `dist/backend.js` contains none of the blocked imports.
2. Minimal extension: backend `hello`, ping RPC, settings load and save; frontend registers the input-bar action,
   the Alt+Shift+C hotkey and a float widget with "hello".
3. Dev loop: install from GitHub once, then find the fastest update path: the Update button or API, pointing the
   installed clone's remote at the local repo, or rebuilding into the installed `dist/` plus an extension reload.
   → verify: a one-line change shows up in Lumiverse without a new GitHub push.
4. Spike every item the mapping marks "verify at runtime", and record the results in `docs/runtime-findings.md`:
   - float widget: own resize handle with `setSize`, `pointer-events:none` click-through, z-index against modals,
     drag handle in chromeless mode, saved position;
   - host capabilities: `runtime-state-v1`, `frontend-extensibility-v2` (settings tab), `connection-kinds-v1`;
   - `quietStream`/`rawStream` chunk shape, reasoning chunks, the `done` chunk with usage, abort;
   - `sendToFrontend` size limit (send 1 MB, then 5 MB);
   - undocumented keys: preset block `marker: "main_prompt"`, chat `metadata.chat_world_book_ids`, character
     `depth_prompt`;
   - server version against `lumiverse-spindle-types` 0.6.79.
   → verify: every item has a recorded answer and the window design is final.

### Phase 1: working Copilot (vertical slice)

**Status: done and tested in Lumiverse on 2026-11-30** (see `runtime-findings.md`, "Phase 1 test").

This phase alone already answers the original request.

1. Context builder (backend): Copilot system prompt, character card fields, persona, main preset prompt, last N
   roleplay messages (hidden toggle, swipes of the last message), regex cleanup, macros. Message layout as in the
   original (spec Part 2 §A.4): system, `<roleplay_context>` user turn plus an assistant acknowledgement, Copilot
   history, then the new question.
   → verify: unit tests for the layout; the payload inspector shows the expected messages for a real chat.
2. Generation: current connection or a chosen profile, streaming to the window, stop, regenerate with swipes,
   continue, reasoning shown in a collapsible block, token counts.
   → verify: ask "what should I do next turn?" in a real chat: the answer streams, Stop works, and nothing is added to
   the roleplay chat.
3. Sessions: several per chat, new, rename, delete, temporary sessions, export and import, kept across reloads.
   → verify: two sessions in one chat, reload, both are still there; switching chats switches the sessions.
4. Chat UI: Markdown rendering, edit and delete Copilot messages, swipes, copy, favourites, quick prompts with
   macros, CTX slider, payload inspector (formatted and JSON).
5. Settings: settings tab (or the extensions mount), configuration profiles bound to a character or chat, session
   overrides.
   → verify: a changed setting survives a reload; a profile bound to a character applies when you open that chat.

### Phase 2: lorebooks

**Status: done and tested in Lumiverse on 2026-11-30** (see `runtime-findings.md`, "Phase 2 test").

Design and contracts: `docs/phase2-design.md`.

1. Lorebook selection and scanner: books from global, character, persona and chat sources; three-state book toggle;
   per-entry always/never overrides; keyword scan with secondary keys and logic, case sensitivity, whole words,
   regex keys, `{{outlet::name}}`, `{{active_lorebooks}}`. "In context" badges.
   → verify: unit tests on fixture entries; in a real chat the entries the scanner picks match what you'd expect.
2. Lorebook Manager (drawer tab or modal): list books and entries, edit, create, delete.
3. AI edit proposals: directive prompt, parser, target resolution, anchor matcher (carried-over code plus the
   conformance vectors), diff viewer, apply/reject per change or all, binding a new book to the character.
   → verify: on a scratch lorebook that Copilot created, ask Copilot to edit an entry; the diff is right; after Apply,
   every field you didn't change (order, whole-word matching, keys) is unchanged.

### Phase 3: characters and chat edits

**Status: done and tested in Lumiverse on 2026-11-30** (see `runtime-findings.md`, "Phase 3 test").

Design and contracts: `docs/phase3-design.md`.

1. Character Manager: read and edit card fields, per-character context inclusion rules.
2. Character edit and create proposals with diff and apply.
   → verify: on a scratch character, Apply changes only the proposed fields.
3. Chat edit proposals: edit text, hide/unhide, delete, insert (if `runtime-state-v1`), rename chat; history
   notices.
   → verify: in a scratch chat, the proposals land on the right messages; delete removes exactly one message.

### Phase 4: tools and memory

**Status: done and tested in Lumiverse on 2026-11-30** (see `runtime-findings.md`, "Phase 4 test").

Design and contracts: `docs/phase4-design.md`.

1. Tool loop on the backend: the 7 original tools (lorebook search, `get_lorebooks`, character fields, chat
   messages, memory, `ask_user`), round limit, tool results shown in the chat, a settings pane for which tools are
   enabled.
   → verify: "what do my lorebooks say about X?" triggers a search tool round and the answer cites the entry.
2. Persistent memory: global, character, chat and session scopes, the `memory-update` block parser, memory UI.
   → verify: a fact saved in chat scope shows up in a new session of the same chat but not in another chat.

### Phase 5: extras and polish

1. Message picker: hand-pick roleplay messages for the context.
2. Usage stats: messages, regenerations, sessions, lorebook edits, tokens in/out; SVG charts; filters by global,
   character or chat over 30 days, 12 weeks or years.
3. Attachments: text files and images (vision models), internal viewer.
4. Ctrl+F search inside the window, ghost mode (Alt+Shift+G), completion sounds, font size, low performance
   mode, mobile layout, debug log export (without secrets).
   → verify: full manual pass over the README feature list in Lumiverse, desktop and mobile size.

## Testing and safety

- `bun test` for all pure logic: parsers, anchor matcher, diff, context layout, lorebook scanner, settings
  migration.
- Browser checks in the in-app browser pane with your Lumiverse login. That doesn't take over your screen or mouse.
- Write tests (phases 2-4) only touch scratch characters, lorebooks and chats that the tests create, and remove them
  afterwards. `G:\Lumiverse Data\lumiverse.db` is backed up before the first write test.

## Delegation

Following the model routing in your CLAUDE.md, with the main session reviewing every diff, running the tests and
doing the browser checks:
- Carried-over logic and its tests (well specified): DeepSeek.
- Frontend UI and backend adapters (needs judgment): Sonnet 5.5, high effort.
- Review at the end of each phase: Opus 5.5, medium effort.
- Never two writers on the same files at once.
