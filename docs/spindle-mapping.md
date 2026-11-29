# ST-Copilot → Lumiverse (Spindle) mapping

Source of truth: `lumiverse-spindle-types@0.6.79` declarations in
`G:\SillyTavern\public\scripts\extensions\third-party\next-choices\node_modules\lumiverse-spindle-types\dist\`.
Citations are `file:line` in that folder. A citation is only as good as the
declaration plus its doc comment. Behaviour that is neither typed nor
documented is marked **verify at runtime**.

Secondary sources:
- docs.lumiverse.chat pages read on 2026-11-30: backend-api/storage, backend-api/generation, backend-api/llm-tools, frontend-api/ui-placement, getting-started/runtime, getting-started/capabilities, getting-started/permissions. They are cited as "docs".
- The working port `next-choices` (`src/lumiverse/backend.ts`, `frontend.ts`) and the earlier plan `C:\Users\Computer\.claude\plans\ok-lumiverse-a-similar-kind-flute.md`. Its "verified facts" are taken as given.
- A read-only look at the local Lumiverse DB (`G:\Lumiverse Data\lumiverse.db`, key names only, no values). Facts from it are marked **observed locally, undocumented**: they may change without notice.

Notation: **BE** = backend worker (`spindle` global), **FE** = frontend module (`ctx`).
Verdicts: **Supported**, **Partly** (what is missing, and the workaround), **Not possible**.

---

## 0. Architecture in one paragraph

The copilot is a backend-heavy extension:

- **Backend.** All LLM calls (`spindle.generate.*` exists only on BE), all reads of cards, lorebooks, presets and regex, and all writes to chats, characters and lorebooks. It also runs the agentic tool loop and owns persistence (`spindle.userStorage`).
- **Frontend.** Owns the floating window, input, rendering, search, sounds and hotkeys. It talks to the backend through `ctx.sendToBackend` / `ctx.onBackendMessage` (dom.d.ts:1275-1276) and `spindle.onFrontendMessage` / `spindle.sendToFrontend` (spindle-api.d.ts:1572, 1568).
- **Messaging.** Reuse the next-choices RPC pattern: a `requestId` on every request, a `hello` handshake, and replies routed with `userId` plus `frontendSessionId`.
- **No host hooks.** The copilot never touches the roleplay generation pipeline: no interceptor, no `registerTool`, no `registerMacro`.

---

## 1. Feature-by-feature mapping

### 1.1 Floating window: draggable, resizable, hotkey and button, ghost mode

| Piece | Spindle surface | Permission |
|---|---|---|
| Window | FE `ctx.ui.createFloatWidget({width,height,initialPosition,snapToEdge,chromeless,tooltip,fullscreen,touchScrollMode})` (dom.d.ts:1154; options dom.d.ts:288; handle dom.d.ts:307: `moveTo`, `getPosition`, `setSize` :316, `setVisible`, `setFullscreen`, `onDragEnd` :329, `destroy`) | `ui_panels` (docs) |
| Alternative window | FE `ctx.ui.mountApp({position:"app-overlay"})` (dom.d.ts:1156, options :374) gives a raw root that the extension fully owns | `app_manipulation` (docs) |
| Open button | Visible: render into `ctx.ui.mount("chat_input_tools_left"/"chat_input_tools_right"/"chat_header_right")` (dom.d.ts:1147; mount points :106). Extras popover: `ctx.ui.registerInputBarAction` (dom.d.ts:1157, max 8 per extension, docs). Command palette: BE `spindle.commands.register` + `onInvoked` (spindle-api.d.ts:2248, 2265) | free |
| Hotkey | No keybinding API. A `keydown` listener on `document` works because the FE module runs in the host document (`ctx.dom` writes into it, dom.d.ts:42-53). Clean it up in teardown. Owner-configured desktop key bindings arrive only as `SpindleCommandContextDTO.trigger` (api.d.ts:2905); that path is desktop-only and informational | free |
| Size and position persistence | `onDragEnd(pos)` → save to `userStorage`; at startup `moveTo(x,y)`. Resize is not provided by the host (docs: "No user resizing is documented"), so draw your own corner handle and call `handle.setSize(w,h)` | – |
| Ghost mode | Apply opacity to our root. Click-through means `pointer-events:none` on our root; with `chromeless:true` the host container should not intercept clicks. **Verify at runtime** whether the host wrapper still captures pointer events. With `mountApp` we own the whole element, so click-through is guaranteed | – |
| Mobile | The float widget is clamped to the viewport with 12 px gutters (docs). A dock panel turns into a full-width bottom sheet on mobile (docs). `ctx.client?.getInfo().isMobile` (client.d.ts:13, :30) picks the surface | – |

**Verdict: Partly.**
- Drag, hide and position work natively.
- Resize must be self-drawn on top of `setSize`.
- Ghost mode click-through is unverified on a float widget and guaranteed only on `mountApp`, which costs `app_manipulation`.
- The hotkey is a self-managed document listener.
- The host offers a right-click "reset position" on float widgets, and a user can hide the widget (docs). Re-show it on the hotkey with `setVisible(true)`.

### 1.2 Sessions: several per roleplay chat, per user, temporary, export/import

| Piece | Spindle surface |
|---|---|
| Persist | BE `spindle.userStorage.getJson/setJson/list/delete` (spindle-api.d.ts:413-438). Files land in `{DATA_DIR}/users/{userId}/extensions/{identifier}/` (docs). Suggested layout: `sessions/<chatId>/index.json` + `sessions/<chatId>/<sessionId>.json` |
| Current chat | FE `ctx.getActiveChat()` → `{chatId, characterId}` (dom.d.ts:1260). Events `CHAT_SWITCHED {chatId}` (api.d.ts:1324) and `CHAT_FORKED` (api.d.ts:1343) let you copy sessions to a forked chat |
| Temporary sessions | Keep them in FE memory only. BE memory is lost on a worker restart, and the FE survives backend restarts |
| Export | Browser: FE builds a `Blob` and clicks an `<a download>`. Desktop/WebView: BE `spindle.files` (spindle-api.d.ts:145, file-transfers-v1) then FE `ctx.files.download(fileId)` (dom.d.ts:1121; file-transfers.d.ts:102) |
| Import | FE `ctx.uploads.pickFile({accept:[".json"]})` → `SpindleUploadFile{name,mimeType,sizeBytes,bytes}` (dom.d.ts:1233, :474) → send the parsed JSON to the BE |
| Orphan cleanup | `CoreEventType` has no `CHAT_DELETED` (events.d.ts:12-49). Garbage-collect on startup: list `sessions/`, then for each id `spindle.chats.get(id)` returns `null` → delete |

Permission: none for storage; `chats` for `chats.get`.
**Verdict: Supported.** The orphan GC is the only extra work.

### 1.3 Context building

All of this runs on the BE. Fetch the pieces in parallel and assemble a plain `LlmMessageDTO[]` (api.d.ts:48).

| Source | Call | DTO fields | Permission | Verdict |
|---|---|---|---|---|
| Character card | `spindle.characters.get(characterId)` (spindle-api.d.ts:881) | `CharacterDTO` (api.d.ts:1191): `name, description, personality, scenario, first_mes, mes_example, creator_notes, system_prompt` (system prompt override), `post_history_instructions, tags, alternate_greetings, world_book_ids, extensions` | `characters` | Supported |
| "Character note" (ST depth prompt) | `CharacterDTO.extensions.depth_prompt` (observed locally, undocumented; present on ST-imported cards) | `{prompt, depth, role}` in ST format | `characters` | Partly: undocumented key |
| Active persona | `spindle.personas.getActive()` (spindle-api.d.ts:1347) | `PersonaDTO{name,title,description,attached_world_book_id}` (api.d.ts:2079) | `personas` | Supported |
| Author's note | No field, API or event in the types; nothing in the local DB either. Lumiverse puts this kind of text in Loom preset blocks (in-history / depth blocks) | – | – | **Not possible** as a native concept. Workaround: let the user type a copilot-side note, or read a user-chosen preset block (see main prompt) |
| Main preset system prompt | `spindle.presets.getActive(chatId)` (spindle-api.d.ts:949) → `ActivePresetDTO{preset_id, block_states}` (api.d.ts:1555) → `spindle.presets.get(preset_id)` (:942) → `UserPresetDTO.prompt_order: PromptBlockSnapshotDTO[]` (api.d.ts:1523). Pick the block with `marker === "main_prompt"` (marker field api.d.ts:1467; the value is observed locally). Apply the `block_states` overrides to `enabled`, then `macros.resolve`. Alternative: `generate.dryRun` (§2e) | `PromptBlockCoreDTO{name,content,role,enabled,position,depth,marker}` (api.d.ts:1458) | `presets` | Supported (marker value undocumented) |
| Last N messages / hand-picked | `spindle.chat.getMessages(chatId, {tail:N})` or `{limit, offset}` (spindle-api.d.ts:494; options api.d.ts:3189, lean reads need `chat-lean-messages-v1`) | `ChatGetMessageDTO` (api.d.ts:3204): `id, index_in_chat, is_user, name, content, swipe_id, swipes[], role, hidden, extra` | `chat_mutation` (and `chats`, per the plan) | Supported |
| All swipes of the last message | The same call **without** `light:true`; `swipes[]` holds every variant (api.d.ts:3179) | `swipes`, `swipe_id` | `chat_mutation` | Supported |
| Hidden-messages toggle | `hidden` on each row (api.d.ts:3207); filter client-side. Note: in the current build hidden messages *stay* in the roleplay prompt (spindle-api.d.ts:552-556). They are only removed from memory embeddings | `hidden` | `chat_mutation` | Supported |
| Lorebook keyword activation over recent messages + always/never overrides | No API scans arbitrary text (§2e). Write your own scanner over `WorldBookEntryDTO` | see §2e | `world_books` (+ `characters`, `personas`, `chats` to find the books) | **Partly** |
| Regex cleanup | `spindle.regex_scripts.getActive({target:"prompt", chatId, characterId})` (spindle-api.d.ts:1061; options api.d.ts:1729) returns the merged, ordered scripts. Apply them yourself in JS | `RegexScriptDTO{find_regex, replace_string, flags, placement[], min_depth, max_depth, trim_strings, substitute_macros, disabled}` (api.d.ts:1671) | `regex_scripts` | Partly: we re-implement placement, depth and macro-substitution semantics |
| Macros `{{char}}`, `{{user}}` | `spindle.macros.resolve(text, {chatId, characterId, commit:false})` (spindle-api.d.ts:1805; options api.d.ts:254) | `{text, diagnostics}` | free | Supported |
| Custom macros | Replace them client-side before or after `macros.resolve`. `spindle.registerMacro` (spindle-api.d.ts:217) is **global**: it would also expand inside the roleplay prompt, so do not use it for copilot-only macros | – | free | Supported |
| Group chats | No group API. `ChatDTO` has a single `character_id` (api.d.ts:1286). Group signals: `SpindleCommandContextDTO.isGroupChat` (api.d.ts:2917) and FE `ctx.chats.listRecentGrouped?()` → `SpindleGroupedRecentChat{is_group, group_character_ids, group_name}` (dom.d.ts:1095, :1345). That second call is optional, returns only the latest chat per group, and is frontend-only. Speakers are visible as `ChatMessageDTO.name` | – | – | **Partly / gap**: member list only through `listRecentGrouped` matching; no group-level prompt fields |
| One-shot snapshot | `spindle.runtimeState.read(chatId, characterId)` (runtime-state.d.ts:102) → `{chat, character, persona, messages, lore, globalVariables}`. Needs host capability `runtime-state-v1`, which is not in the 0.6.79 `SPINDLE_HOST_CAPABILITIES` list (host.js), so feature-detect it | `RuntimeStateSnapshotDTO` (runtime-state.d.ts:28) | `characters, chats, chat_mutation, personas, world_books` | Optional shortcut |

### 1.4 Generation

| Piece | Call | Verdict |
|---|---|---|
| Chosen connection profile | BE `spindle.connections.list()` (spindle-api.d.ts:646) → `ConnectionProfileDTO{id,name,provider,model,is_default,preset_id,reasoning_bindings}` (api.d.ts:689); generate with `connection_id` (api.d.ts:461). FE list for the picker: `ctx.connections.list({kind:"llm"})` (dom.d.ts:1027, `connection-kinds-v1`) | Supported |
| Current connection | `generate.quietStream` / `quiet` (no `connection_id`). It uses the active profile **and its preset parameters** (docs), so the roleplay `max_tokens`/temperature leak in. To control parameters, resolve the active id (`ctx.connections.getActive?.()` dom.d.ts:1035, or `is_default`) and call `rawStream` with explicit `parameters` | Supported |
| Streaming + stop | `rawStream` / `quietStream` (spindle-api.d.ts:351, :360); see §2b | Supported |
| Regenerate / swipes | Copilot-side: re-run with the same messages and store `swipes[]` in the session JSON | Supported (own code) |
| Continue | Send the prior assistant text as the last message with `partial: true` (api.d.ts:53, "Marks a trailing assistant message as a generation prefix"). Provider support for prefill varies: **verify per provider**. Fallback: send a user "continue" turn and concatenate | Partly |
| Reasoning display | Stream chunks `{type:"reasoning", token}` + `done.reasoning` (api.d.ts:565-573); `GenerationResponseDTO.reasoning` (api.d.ts:431). Per-request `reasoning: {source:"off"|"custom", effort}` (api.d.ts:482, :679) | Supported |
| Token usage | `done.usage{prompt_tokens, completion_tokens, total_tokens}` (api.d.ts:576); non-stream `GenerationResponseDTO.usage` (api.d.ts:438). Fallback when the provider omits it: `spindle.tokens.countMessages(msgs, {model})` (spindle-api.d.ts:705) → `TokenCountResultDTO{total_tokens, approximate}` (api.d.ts:3370) | Supported |
| Raw payload inspector | We build `messages[]` ourselves and `raw`/`quiet` do **not** assemble or modify them ("do not run prompt assembly, context handlers, or the pre-generation registerInterceptor chain", docs). So "exact messages sent" is our own array plus `parameters`. Provider adapters still translate the wire format (docs) | Supported (pre-adapter view) |

Permission: `generation`.

### 1.5 Agentic tool calling (loop)

The copilot runs its own loop on the BE (details in §2c). Tools such as `search_lorebook_entries`, `get_lorebooks`, `read_character_fields`, `read_chat_messages` and the memory tools are plain BE functions that call the APIs in §1.3, §1.6, §1.7 and §1.9.

- Do **not** use `spindle.registerTool` (spindle-api.d.ts:254, permission `tools`). It registers tools for Lumiverse's own generations and the Council, so the roleplay model would see them.

**Verdict: Partly.**
- The loop and wire format are supported (`tools` field, `ToolCallDTO`, `tool_use`/`tool_result` parts).
- Provider coverage is only stated for the Anthropic, OpenAI, Gemini and OpenAI-Responses adapters (docs).
- Streaming plus tools on reasoning models is at risk. In 0.6.79 the `done` chunk does not declare `thinking_blocks` / `reasoning_details` (api.d.ts:570-581), and these must be echoed back on tool continuations (docs).
- Keep a prompt-based (JSON-in-text) fallback for connections without native tools.

### 1.6 Lorebook manager

| Piece | Call (BE) | Permission |
|---|---|---|
| List all books | `world_books.list({limit,offset})` (spindle-api.d.ts:974) → `WorldBookDTO` (api.d.ts:1570) | `world_books` |
| Global books | `world_books.getGlobal()` (:1014); `setGlobal`/`activateGlobal`/`deactivateGlobal` (:1020-1030) | `world_books` |
| Character books | `CharacterDTO.world_book_ids` (api.d.ts:1212) | `characters` |
| Persona book | `PersonaDTO.attached_world_book_id` (api.d.ts:2085) or `personas.getWorldBook(id)` (spindle-api.d.ts:1354) | `personas` |
| Chat-bound books | `ChatDTO.metadata.chat_world_book_ids` (**observed locally, undocumented**) via `chats.get(chatId)` (spindle-api.d.ts:909) | `chats` |
| Entries CRUD | `world_books.entries.list/get/create/update/delete` (spindle-api.d.ts:986-999) → `WorldBookEntryDTO` (api.d.ts:1591), create/update DTO (api.d.ts:1631) | `world_books` |
| Apply AI-proposed edits | Show a diff in our UI and confirm with `ctx.ui.showConfirm` (dom.d.ts:1201), then `entries.update/create/delete` | `world_books` |
| Live refresh | Events `WORLD_BOOK_CHANGED`, `WORLD_BOOK_DELETED`, `WORLD_BOOK_ENTRY_CHANGED`, `WORLD_BOOK_ENTRY_DELETED` (events.d.ts:42-45) | free |
| FE alternative | `ctx.worldBooks?` (dom.d.ts:1358, :960). V2-only; its permission gating is undocumented, so assume `world_books` | – |

**Verdict: Supported.** The chat-bound book key is undocumented.

### 1.7 Character manager / editor

| Piece | Call (BE) | Permission |
|---|---|---|
| Read / list / search | `characters.get` (spindle-api.d.ts:881), `characters.list({search})` (:871, search needs `character-search-v1`) | `characters` |
| Edit fields | `characters.update(id, CharacterUpdateDTO)` (:890; DTO api.d.ts:1250: name, description, personality, scenario, first_mes, mes_example, creator_notes, system_prompt, post_history_instructions, tags, alternate_greetings, creator, world_book_ids, extensions = shallow merge) | `characters` |
| Create | `characters.create(CharacterCreateDTO)` (:888; api.d.ts:1232), avatar `setAvatar` (:889) | `characters` |
| Refresh | `CHARACTER_EDITED` / `CHARACTER_DELETED` events (events.d.ts:29-30) | free |
| Group members | See §1.3: no group API | – |
| Optional native tab | FE `ctx.ui.registerCharacterEditorTab` (dom.d.ts:1149) puts a "Copilot" tab inside the host character editor | free |

**Verdict: Supported** for cards. **Partly** for group membership.

### 1.8 Chat editor: AI-proposed bulk edits

| Operation | Call (BE) | Notes |
|---|---|---|
| Edit text | `chat.updateMessage(chatId, id, {content})` (spindle-api.d.ts:517); can also set `swipes`, `swipe_id`, `reasoning` | emits `MESSAGE_EDITED` / `SWIPE_EDITED` |
| Hide / unhide | `chat.setMessagesHidden(chatId, ids, bool)` (:565), **max 500 IDs per call** | |
| Delete | `chat.deleteMessage(chatId, id)` (:549) | no bulk call; loop |
| Insert at end | `chat.appendMessage(chatId, {role, content, name?, characterId?}, {triggerGeneration:false})` (:496; DTO api.d.ts:521; `name`/`characterId` need `chat-append-identity-v1`) | |
| Insert mid-chat | `appendMessage` takes no index. `spindle.runtimeState.write(chatId, {kind:"message.create", id, content, role, beforeId})` (runtime-state.d.ts:54-59, :104) can insert before a message, but only on hosts advertising `runtime-state-v1` (feature-detect) | Partly |
| Change role | `runtimeState.write({kind:"message.edit", role})` (runtime-state.d.ts:45-49), same capability caveat | Partly |
| Rename chat | `chats.update(chatId, {name})` (spindle-api.d.ts:912; api.d.ts:1296) | `chats` |
| Confirm | `ctx.ui.showConfirm` / `showModal` (dom.d.ts:1201, :1177) | |

Permissions: `chat_mutation`, `chats` (`runtimeState` needs `characters, chats, chat_mutation, personas, world_books`).
**Verdict: Partly.** Edit, hide, delete, append and rename are supported. Mid-chat insert and role change depend on `runtime-state-v1`.

### 1.9 Persistent memory: global / character / chat / session scopes

- Own store in `userStorage`: `memory/global.json`, `memory/char/<characterId>.json`, `memory/chat/<chatId>.json`, and inside the session JSON for session scope.
- The memory tools in §1.5 read and write these files.
- Lumiverse's Memory Cortex (`spindle.memories.*`, spindle-api.d.ts:1137, permission `memories`) is a different system: an entity graph plus vector chunks for roleplay. It is useful only as an optional read-only source.
- **Verdict: Supported** (own code).

### 1.10 Usage statistics with charts

- Record `{ts, chatId, characterId, connectionId, model, kind:"message"|"regen"|"continue"|"tool", tokensIn, tokensOut}` per generation from `done.usage`.
- Option A (recommended): append monthly shards `stats/2026-11.json` in `userStorage`.
- Option B: `spindle.events.track(name, payload, {chatId, retentionDays})` + `events.query` (spindle-api.d.ts:578-615, permission `event_tracking`). This is host-managed retention, but it is a telemetry store, not a product database.
- Charts: there is no host chart component (components.d.ts:680-699 lists form atoms only). Draw inline SVG ourselves, and avoid chart libraries that use `new Function` (§2g).
- **Verdict: Supported** (own code).

### 1.11 File and image attachments (vision), captioning fallback

- Pick files: FE `ctx.uploads.pickFile({accept, multiple, maxSizeBytes})` → bytes (dom.d.ts:1233). Base64-encode **in the FE** and send the result to the BE.
  - The message size limit of `sendToBackend` is undocumented. For large files use the tus upload `/api/v1/spindle-uploads` + BE `spindle.uploads.get(uploadId)` (spindle-api.d.ts:713).
- Send to the model: `LlmMessagePartDTO {type:"image", data:<base64>, mime_type}` on a user message (api.d.ts:19-22). Audio and video parts also exist (api.d.ts:6, :24). `GenerationParametersDTO.media_resolution` applies to Gemini (api.d.ts:452). Text files: inline them as text parts.
- Captioning fallback: a second `generate.raw` on a vision-capable connection, with the image part and a "describe" prompt. The caption text then replaces the image for non-vision connections. There is no capability probe for vision, so let the user flag connections, or catch provider errors.
- Optional: persist images with `spindle.images.upload` (spindle-api.d.ts:802, permission `images`). Not needed if the base64 lives in session JSON (watch the file size).
- **Verdict: Partly.** The mechanism is supported. Which providers accept image parts is undocumented (docs), and nothing detects vision support.

### 1.12 Quick prompt buttons, Ctrl+F search, completion sounds

- Quick prompts: plain DOM buttons in our window, stored in settings.
- Ctrl+F: a `keydown` listener on our root (or on `document` while the window is focused) with `preventDefault`. Highlight with DOM ranges or `<mark>`.
- Sounds: `new Audio(dataUrl).play()` in the FE (host document). Browsers need a prior user gesture, which the Send click provides.
- Optional OS notification when the app is hidden: `spindle.users.isVisible()` (spindle-api.d.ts:1816) + `spindle.push.send` (:1664, permission `push_notification`).
- **Verdict: Supported.**

---

## 2. Cross-cutting questions

### (a) `spindle.json` permissions and `requested_capabilities`

```json
"permissions": [
  "generation",      // generate.*, connections.list/get, dryRun, assemble; GENERATION_* events
  "chats",           // chats.get/getActive/update (rename), chat metadata (chat-bound books)
  "chat_mutation",   // chat.getMessages, updateMessage, deleteMessage, setMessagesHidden, appendMessage
  "characters",      // characters.get/update/create
  "world_books",     // world_books.* incl. entries, getGlobal, getActivated, resolveForChat
  "personas",        // personas.getActive / getWorldBook
  "presets",         // presets.getActive/get for the main prompt; required by resolveForChat
  "regex_scripts",   // regex_scripts.getActive for cleanup
  "ui_panels"        // createFloatWidget (and requestDockPanel fallback)
]
```

Optional extras. Users grant each permission individually, and `ctx.permissions.request([...], {reason})` (dom.d.ts:1245) can request them lazily:
- `app_manipulation`: only if the window uses `mountApp` (guaranteed ghost click-through, own resize).
- `push_notification`: completion notification while backgrounded.
- `images`: persist attachments as Lumiverse assets.
- `event_tracking`: only if stats use `spindle.events`.
- `memories`: only to read Memory Cortex.

Do **not** request:
- `tools`: `registerTool` would leak tools into roleplay.
- `interceptor`, `context_handler`, `macro_interceptor`: no prompt hooks are needed.
- `cors_proxy`: no external HTTP.

`requested_capabilities` (manifest.d.ts:25; values capabilities.d.ts:24, :32): **none**, if:
- the backend never calls `Buffer.from(x, "base64")` (encode in the FE; image parts take base64 strings as-is), and
- no bundled dependency contains `eval` / `new Function` (some schema/template libs probe `new Function("")`).

If either appears in the built `dist/backend.js`, add `"base64_decode"` or `"dynamic_code_execution"` accordingly.

### (b) Streaming to the frontend, and abort

The host offers no FE-side generation stream for extension calls. Streaming is BE iterate → `sendToFrontend` chunks:

```ts
// BE
const ctrl = new AbortController(); pending.set(requestId, ctrl);
try {
  const iter = connectionId
    ? spindle.generate.rawStream({ type: "raw", connection_id: connectionId, messages, parameters, tools, reasoning, signal: ctrl.signal, userId })
    : spindle.generate.quietStream({ type: "quiet", messages, parameters, tools, signal: ctrl.signal, userId });
  let buf = "", rbuf = "", last = Date.now();
  for await (const c of iter) {                      // StreamChunkDTO, api.d.ts:558
    if (c.type === "token") buf += c.token;
    else if (c.type === "reasoning") rbuf += c.token;
    else /* done */ { flush(); reply({ type: "done", requestId, content: c.content, reasoning: c.reasoning,
                                       finish_reason: c.finish_reason, tool_calls: c.tool_calls, usage: c.usage }); }
    if (Date.now() - last > 50) flush();             // coalesce: ~20 msgs/s, not one per token
  }
} catch (e) { reply({ type: "error", requestId, aborted: e?.name === "AbortError" || ctrl.signal.aborted, message: String(e) }); }
// flush() = spindle.sendToFrontend({type:"chunk", requestId, delta: buf, rdelta: rbuf}, userId, { frontendSessionId }); buf = rbuf = ""
```

- Signatures: `rawStream(input: GenerationRequestDTO): AsyncGenerator<StreamChunkDTO, void, void>` (spindle-api.d.ts:351); `quietStream` (:360). The `done` chunk comes exactly once, on success only. On failure or abort the generator throws (api.d.ts:552-557).
- Abort: the FE sends `{type:"cancel", targetRequestId}` → BE `ctrl.abort()`. The upstream HTTP request is torn down and the generator rejects with `AbortError` (spindle-api.d.ts:258-265; api.d.ts:489-498). Breaking out of `for await` also cancels (docs).
  - Keep the partial text that the FE already holds; that gives ST-like "stop keeps text".
- Routing: always pass the `userId` and `frontendSessionId` received in `onFrontendMessage` (spindle-api.d.ts:1572, 1568). Otherwise operator-scoped installs broadcast to every user.
- These calls emit no chat `GENERATION_*` events ("Ordinary raw requests emit no chat completion events", docs). As in next-choices, ignore `GENERATION_STARTED` events whose `extensionId` is ours (api.d.ts:3109).
- Not usable for this: `generate.observe(chatId)` (spindle-api.d.ts:385) watches the *roleplay* chat's generation.

### (c) Native tool calling with `generate`

Request: `GenerationRequestDTO.tools?: ToolSchemaDTO[]` ("raw/quiet only", api.d.ts:462-463), where

```ts
interface ToolSchemaDTO { name: string; description: string; parameters: Record<string, unknown> } // api.d.ts:401 (JSON Schema)
```

Response: `GenerationResponseDTO` (api.d.ts:431) or the stream `done` chunk (api.d.ts:570):

```ts
interface GenerationResponseDTO { content: string; reasoning?: string; finish_reason: string;
  tool_calls?: ToolCallDTO[]; thinking_blocks?: LlmThinkingBlockDTO[]; reasoning_details?: Record<string, unknown>[]; usage?: GenerationUsageDTO }
interface ToolCallDTO { name: string; args: Record<string, unknown>; call_id: string; thought_signature?: string } // api.d.ts:415
```

`raw`/`quiet` are typed `Promise<unknown>`, so normalise the result as next-choices `extractText` does.

Loop on the BE (cap it at around 8 rounds, keep the abort signal live):
1. Call with `tools`.
2. If `tool_calls?.length` (or `finish_reason === "tool_calls"`, docs), append the assistant turn:
   `{role:"assistant", content:[{type:"text",text:content}, ...calls.map(c => ({type:"tool_use", id:c.call_id, name:c.name, input:c.args, thought_signature:c.thought_signature}))], thinking_blocks, reasoning_details, reasoning_content}`.
   Parts: api.d.ts:28-34. Echo fields: api.d.ts:69-71. DeepSeek needs `reasoning_content` on tool continuations, Anthropic needs `thinking_blocks`, OpenRouter needs `reasoning_details` (docs).
3. Run our handlers. Append `{role:"user", content: results.map(r => ({type:"tool_result", tool_use_id:r.id, content:r.text, is_error:r.err}))}` (api.d.ts:35-41).
4. Repeat until there are no tool calls.

Stream each round's text to the FE and show the tool calls as collapsible cards.

Usable with arbitrary connections? Only where a provider adapter exists. The docs name Anthropic, OpenAI, Gemini and the OpenAI Responses API, with no full matrix. Text-completion or local backends may ignore `tools` or error out. Plan:
- a per-connection "native tools" toggle, auto-disabled after a provider error mentioning tools;
- a text protocol fallback: a system prompt that describes the tools and asks for a fenced JSON `{"tool":..., "args":...}` block, which we parse.

Streaming + tools: `tool_calls` arrive on the `done` chunk (spindle-api.d.ts:326-327). Because 0.6.79 does not type `thinking_blocks`/`reasoning_details` on `done`, use non-stream `raw` for tool rounds on reasoning models, or read those fields defensively from the untyped chunk.

### (d) UI surface for the window, and for settings

| Surface | Call | Perm | Size | Drag | Resize | Persistence | Mobile | Notes |
|---|---|---|---|---|---|---|---|---|
| **Float widget** | `ctx.ui.createFloatWidget` (dom.d.ts:1154) | `ui_panels` | `width/height`, `setSize()` | yes (host), `snapToEdge`, `onDragEnd` | no user resize: self-drawn handle + `setSize` | not documented: save `onDragEnd` pos and `moveTo` on load; host has "reset position" | clamped with 12 px gutters | max 4 per extension (docs); `chromeless`, `fullscreen` toggle, `touchScrollMode` for iOS PWA; native desktop pop-out via `entry_frontend_widget` (manifest.d.ts:34, dom.d.ts:1404) |
| Dock panel | `ctx.ui.requestDockPanel` (dom.d.ts:1155, options :335) | `ui_panels` | `size`, `min/maxSize` | no (edge-fixed) | yes (`resizable`) | host-managed collapse state; `onVisibilityChange` | left/right become full-width bottom sheets | best mobile fallback; not floating |
| App mount | `ctx.ui.mountApp({position:"app-overlay"})` (dom.d.ts:1156) | `app_manipulation` | ours | ours | ours | ours | ours | max 2 per extension; persists across routes; sits below drawer and modals; full control (true click-through ghost mode) but a heavier permission |
| Drawer tab | `ctx.ui.registerDrawerTab` (dom.d.ts:1148) | free | drawer width | no | no | host | native | good for the lorebook/character manager and stats pages; not a floating chat |
| Modal | `ctx.ui.showModal` (dom.d.ts:1177) | free | `width`, `maxHeight` | no | no | – | – | confirmations and diff previews only (2-stack limit) |

**Recommendation.**
- Desktop: float widget (`chromeless:true` so we draw our own header, drag affordance and resize handle).
- Mobile (`ctx.client.getInfo().isMobile`): dock panel (bottom sheet), or float widget with `fullscreen:true`.
- Ghost click-through: offer `mountApp` as an opt-in "advanced overlay" that requests `app_manipulation` at runtime. Use it only if runtime testing shows the float host wrapper swallows pointer events.
- Manager screens: an optional drawer tab.

**Verify at runtime** for the float widget: z-index relative to modals, whether `pointer-events:none` on our root passes clicks through, and which element is the drag handle in chromeless mode. I tried to inspect the static bundle at 127.0.0.1:7860; the lazy chunks came back as the SPA fallback page, so this is unverified.

**Settings UI.**
- `ctx.ui.registerSettingsTab?.({id, title, iconSvg, sections})` (dom.d.ts:1210, options :833) when present. The host's V2 marker is `frontend-extensibility-v2`.
- Otherwise `ctx.ui.mount("settings_extensions")`, as next-choices does.
- Controls: `ctx.components.mountSelect/mountSwitch/mountNumericInput/mountTextArea/mountModelCombobox` (components.d.ts:680-697).
- Persist via BE `userStorage` (`settings.json`). `ctx.settings` (dom.d.ts:812, :1352) is V2-only and its scope is undocumented.

### (e) Main preset system prompt, dry-run assembly, world-info activation

Main prompt: see §1.3 (`presets.getActive` → `presets.get` → block with `marker:"main_prompt"`, apply `block_states`, `macros.resolve`).

Dry run, the whole roleplay prompt without an LLM call (permission `generation`):

```ts
dryRun(input: DryRunRequestDTO, userId?: string): Promise<DryRunResultDTO>   // spindle-api.d.ts:362
interface DryRunRequestDTO { chatId: string; connectionId?; personaId?; presetId?; forcePresetId?; generationType?;
  parameters?; includeRequestMessages?; retainResponseContext? }              // api.d.ts:2163
interface DryRunResultDTO { messages: LlmMessageDTO[]; breakdown: AssemblyBreakdownEntryDTO[]; request_messages?;
  parameters; model; provider; tokenCount?; worldInfoStats?: ActivationStatsDTO; memoryStats?; contextClipStats? } // api.d.ts:2327
interface AssemblyBreakdownEntryDTO { type; name; role?; content?; blockId?; marker?; messageCount?; firstMessageIndex?; ... } // api.d.ts:2177
```

- Use it for an "Import roleplay prompt" option: take `breakdown` entries with `marker === "main_prompt"`, or the WI entries, as context sources.
- It runs the full pipeline: other extensions' context handlers (with `dryRun` set), WI activation and memory retrieval. That makes it slower and more side-effect-prone than direct reads.
- `spindle.assemble({blocks, chatId})` (spindle-api.d.ts:247; api.d.ts:2350) assembles an arbitrary Loom block graph against a chat, with no interceptors and no LLM. It can render a copilot-defined block list with native macros and WI.
- `generate.getBreakdown(messageId)` (spindle-api.d.ts:364) reads the saved breakdown of a past roleplay reply. That covers "what did the roleplay model actually see".

World-info activation for arbitrary text: **no such API.**
- `ActivationPatterns*` belongs to regex: `regex_scripts.prepareActivationPatterns` (spindle-api.d.ts:1051; api.d.ts:1713). It only resolves macro-bearing regex patterns against saved context.
- `world_books.getActivated(chatId)` (spindle-api.d.ts:1001) → `ActivatedWorldInfoEntryDTO{id, comment, keys, source:"keyword"|"vector", bookId, bookSource}` (api.d.ts:2135). It is chat-bound and reflects the chat's own scan.
- `world_books.resolveForChat(chatId, {reserveTokens})` (spindle-api.d.ts:1006) returns only `{content, role}` (api.d.ts:1941), is chat-bound, and needs `world_books, chats, characters, personas, presets`.
- `dryRun().worldInfoStats` holds counts only.
- `registerWorldInfoInterceptor` (spindle-api.d.ts:1517) runs on the roleplay assembly and needs `generation`. It is the wrong tool here.

**Verdict: Partly.** Use the chat-bound APIs as an "as the roleplay sees it" view. Implement the copilot scanner ourselves:
1. Books = global (`getGlobal`) ∪ character (`world_book_ids`) ∪ persona (`attached_world_book_id`) ∪ chat (`metadata.chat_world_book_ids`, undocumented). Narrowest source wins: character → persona → chat → global (`WorldBookSourceDTO`, api.d.ts:2126-2130).
2. Entries = `entries.list`. Skip `disabled`. `constant` = always. Apply the copilot per-entry overrides (always/never), stored in `userStorage`.
3. Scan the last `scan_depth ?? N` messages (after regex cleanup) for `key[]`, with `case_sensitive`, `match_whole_words` and `use_regex`. Combine with `keysecondary[]` by `selective` + `selective_logic` (ST semantics: 0 AND ANY, 1 NOT ALL, 2 NOT ANY, 3 AND ALL; **assumed** to match ST numbering). Optionally honour `probability`/`use_probability`, `group_name`, and recursion (`prevent_recursion`, `exclude_recursion`). Ignore `sticky`/`cooldown`/`delay`, which hold roleplay-turn state.
4. Order by `order_value` / `priority`. Fields: api.d.ts:1591-1630.

### (f) Storage for sessions, stats and settings

| Option | API | Scope | Limits | Use for |
|---|---|---|---|---|
| `userStorage` | spindle-api.d.ts:413 | per user, also for operator installs | **none documented** (docs list no quota or file-count limits); path traversal blocked | settings, sessions, memory, stats (primary) |
| `storage` | :388 | per extension (shared across users on operator installs) | none documented | nothing user-specific |
| `variables.chat` / `.global` | :839-863 | chat metadata `chat_variables` / user | strings only; visible to `{{getchatvar}}` macros | maybe a tiny per-chat "last session id" |
| Chat metadata | `chats.update(id,{metadata})` (:912, replaces the whole bag), `compareAndSetMetadata` (:915, `chat-conditional-metadata-v1`, needs `chats`+`chat_mutation`) | per chat, travels with forks | bloats the chat row; race-prone | **avoid** for session bodies |
| `ephemeral` | :448 (`ephemeral_storage`) | TTL, quota-pooled | `getPoolStatus` exposes quotas | not needed |
| `events.track` | :579 (`event_tracking`) | per extension, `retentionDays` | host retention | stats alternative |
| FE `localStorage` | browser | per device | ~5 MB | window geometry cache only |

Recommendation:
- `userStorage` with sharded files: one file per session plus a small index per chat, and monthly stats shards.
- Each `setJson` rewrites a whole file, so keep files small and write with a debounce. JSON only, binary stays out.
- No `CHAT_DELETED` event: run the GC described in §1.2.

### (g) Backend sandbox restrictions that affect the design

- Runtime: each extension runs in its own Bun subprocess (`process` mode, the default). On Windows, `sandbox` mode falls back to `process` (docs). Frontend loading is decoupled from backend start, so keep the next-choices `hello` + retry handshake and `ctx.deferReady()`/`ready()` (dom.d.ts:1268-1274).
- Install-time scanner, hard-blocked with no opt-out (docs):
  - `fs`, `child_process`, `net`/`tls`/`dgram`/`http`/`https`, `worker_threads`/`cluster`, `bun:sqlite`/`node:sqlite`;
  - `Bun.file/write/spawn/serve/connect/listen`;
  - `process.env/exit/kill/chdir/dlopen` (aliased and computed forms included).
  - Consequences: persistence must go through `spindle.*storage`, outbound HTTP only through `spindle.cors` (spindle-api.d.ts:1419, `cors_proxy`; not needed here), and `scripts/build.mjs` must never be bundled into `dist/backend.js`.
- Opt-in capabilities: `dynamic_code_execution` (eval / `new Function`) and `base64_decode` (`Buffer.from(…,"base64")`). Grep the built bundle before release.
- No DOM on the backend. All UI, `Audio`, keyboard and clipboard work stays in the FE, which runs in the host document, same-origin and unsandboxed (unlike `createSandboxFrame`).
- Message size limits for `sendToFrontend` / `sendToBackend` are undocumented. Coalesce stream chunks, and send attachments through the tus upload path when they are large.
- Worker restarts drop in-memory state (pending AbortControllers, temporary sessions). Make the FE the owner of transient UI state, and treat a missing `done` after a restart as an error.
- Multi-user: always use the `userId` from `onFrontendMessage` / `commands.onInvoked(…, origin)` (spindle-api.d.ts:2265) for user-scoped calls and replies.

---

## 3. Verdict summary

| Feature | Verdict | Main gap |
|---|---|---|
| Floating window, drag, hotkey, button | Partly | no host resize; ghost click-through unverified on float widget (`mountApp` + `app_manipulation` guarantees it); hotkey is a self-managed listener |
| Sessions, temp, export/import | Supported | orphan GC (no `CHAT_DELETED`) |
| Card fields, persona, main prompt, messages, swipes, hidden, macros | Supported | `main_prompt` marker and `depth_prompt` are undocumented keys |
| Author's note | Not possible (native) | no AN concept in Spindle; user-typed copilot note or a chosen preset block instead |
| Lorebook activation for copilot context | Partly | own keyword scanner; chat-bound book key undocumented |
| Regex cleanup | Partly | re-implement script semantics client-side |
| Group chats | Partly / gap | no group API; only `isGroupChat` and `listRecentGrouped` |
| Generation, profiles, stream/stop, regen, reasoning, usage, payload view | Supported | `continue` depends on provider prefill support |
| Agentic tool loop | Partly | native tools only on some adapters; reasoning echo fields untyped on stream `done` |
| Lorebook manager | Supported | – |
| Character manager | Supported | group members |
| Chat editor | Partly | mid-chat insert and role change need `runtime-state-v1`; hide capped at 500 IDs per call |
| Memory scopes | Supported | own store |
| Stats with charts | Supported | own SVG charts |
| Attachments / vision / caption fallback | Partly | per-provider image support undocumented, no vision probe |
| Quick prompts, Ctrl+F, sounds | Supported | – |
