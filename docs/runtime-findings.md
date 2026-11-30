# Runtime findings (phase 0 spike, 2026-11-30)

Tested against the user's Lumiverse at http://127.0.0.1:7860 in the in-app browser pane (Windows, desktop browser
client, viewport about 814 x 1197).

## Host

- Lumiverse **1.3.0** (backend and frontend), commit `8e0f394`. Types package in use: `lumiverse-spindle-types`
  0.6.84.
- Backend host capabilities include `runtime-state-v1`, `runtime-message-mutations-v1`, `frontend-extensibility-v2`,
  `chat-metadata-patch-v1`, `chat-conditional-metadata-v1`, `generation-assembly-v1`,
  `world-info-resolve-for-chat-v1`, `uuid-v1`. Frontend capabilities include `connection-kinds-v1`, `composer-v1`,
  `client-info-v1`, `frontend-extensibility-v2`.
  - **D9 resolved:** mid-chat message insert and role change can be supported (`runtime-state-v1` is present).
  - The settings tab API (`ctx.ui.registerSettingsTab`, V2) is available.
- `ctx.client.getInfo()` → `{ kind: "browser", platform: "windows", isMobile: false }`.

## Install and permissions

- `POST /api/v1/spindle/install {github_url}` installs as `install_scope: "operator"`, disabled, with no permissions.
- `POST /api/v1/spindle/<id>/enable {approved_permissions}` enabled it but granted only `chat_mutation` and
  `ui_panels`. The rest had to be granted with `POST /api/v1/spindle/<id>/permissions {grant: [...]}`.
- Extension id in this install: `996be47b-5cd6-4cc6-96fd-8d37dcada5f3`. Installed clone:
  `G:\Lumiverse Data\extensions\lumi_copilot\repo`.

## Dev loop

- `bun run sync` builds and copies `dist/*.js` into the installed clone.
- Backend changes: `POST /api/v1/spindle/<id>/restart`, then the new backend answers within about 2.5 s.
- Frontend changes: a restart does **not** reload the frontend module; reload the page.
- Before using Lumiverse's own Update on this extension, run `git -C "<installed clone>" checkout -- dist`.

## RPC

- `sendToFrontend` handled 1 MB (11 ms), 5 MB (39 ms) and 15 MB (133 ms) payloads. No practical size limit for
  sessions or attachments.
- The `hello` broadcast plus ping retry works; the backend answered the first ping after a restart.

## Generation

- `generate.quietStream` (current connection) streams `{type:"token", token}` chunks, then one
  `{type:"done", content, finish_reason}`. The token chunks can be large (the provider here sent the whole reply in
  two chunks).
- **No `usage` in the `done` chunk** on the current connection. Stats need a token estimate as a fallback (the
  original's `estimateTokens`), and should use `usage` when a provider sends it.
- Abort: aborting the frontend signal sends `cancel`; the call rejects with `aborted: true` and no further chunks
  arrive.
- Quiet/raw streams added **no messages** to the roleplay chat (checked by message `created_at`).

## Data (chat "Cocolia")

- Chat: `id, character_id, name, metadata, variable_revision, created_at, updated_at`.
  - `metadata.chat_world_book_ids` exists (array of world book ids): chat-bound lorebooks.
  - `metadata.loom_summary` / `loom_last_summarized_at` exist: Lumiverse's own story summary. Candidate context
    source.
  - Other metadata keys: `activeGreetingIndex, active_persona_id, macro_variables, chat_variables,
    _swipe_variable_state, wi_state, ltcm_config_hash`.
- Character: `id, name, description, personality, scenario, first_mes, mes_example, creator_notes, system_prompt,
  post_history_instructions, tags, alternate_greetings, creator, image_id, avatar_url, world_book_ids, extensions,
  created_at, updated_at`. `extensions.depth_prompt` exists (`{depth: 0}` here, no text): this is the ST "character's
  note".
- Messages (`spindle.chat.getMessages`): `id, chat_id, index_in_chat, is_user, name, role, content, send_date, extra,
  hidden, metadata, swipe_id, swipes, swipe_dates, parent_message_id, branch_id, created_at`.
- Active preset: `presets.getActive(chatId)` → `{preset_id, source, source_id, block_states}`. The preset has 186
  blocks (`id, name, content, role, enabled, position, depth, marker, ...`).
  - **The `main_prompt` marker block exists but is disabled and empty** in the user's preset; the real roleplay
    instructions are spread over many unmarked blocks. So "include the roleplay system prompt" cannot mean one
    block. Phase 1 option: take the system part of `generate.dryRun(...)` (everything before the `chat_history`
    marker), behind a setting that is off by default.

## Floating window (float widget, `chromeless: true`)

- `createFloatWidget` returns a handle whose `root` sits in a host wrapper (`position: fixed; z-index: 9980`).
- A newly created widget is visible. (The spike's toggle hid it on first use; fixed in phase 1.)
- **Drag:** the host drags the widget from anywhere inside it, including the body, which blocks text selection.
  Fix: stop propagation of `pointerdown`/`mousedown`/`touchstart` on everything except our header. Verified: the
  body no longer drags and text can be selected.
- **Resize:** our own handle calling `setSize` works and does not trigger a host drag (we stop propagation there).
- **Geometry:** position from `onDragEnd` plus size, saved in `localStorage`, restored correctly after a page reload.
- **Ghost click-through works without `mountApp`:** set `pointer-events: none` on the host wrapper, its content
  element and our root, and `pointer-events: auto` on the header. Clicks then reach the chat under the window while
  the header buttons stay clickable. `app_manipulation` is not needed.
- **Stacking:** host modals (`ctx.ui.showModal`, z 10003), toasts (10010) and the side drawer (9992) all sit above
  the window (9980). Confirmations and diff dialogs shown as host modals will appear above Copilot; the window
  goes under an open drawer.

## Decisions for phase 1

- Window: chromeless float widget on desktop as planned; ghost mode via pointer-events on the wrapper chain.
  Mobile (`isMobile`) falls back to a dock panel (not tested yet; no mobile client available).
- Permissions stay as in `spindle.json`; `app_manipulation` is dropped from the plan.
- Stats: use provider `usage` when present, otherwise estimate.

## Phase 1 test in Lumiverse (2026-11-30, chat "Cocolia")

Passed:

- **Ask:** the answer streams into the window and uses the roleplay context. The first token came after about 6 s,
  then tokens flowed steadily.
- **Stop:** stops the stream and keeps partial text with the "Stopped" note. If nothing had arrived yet, the
  empty reply is removed and the question stays (ST-Copilot parity).
- **Nothing leaks into the roleplay chat:** it still has 41 messages, none created or changed during the test.
- **Persistence:** sessions and messages survive a page reload. A changed setting (CTX) survives a reload too.
- **Sessions:** creating a temporary session works. Leaving it asks for confirmation, then deletes it.
- **Replies:** regenerate adds a swipe (2/2) and the previous/next arrows work. Continue appends to the shown
  swipe, using the original join rule.
- **Inspector:** the payload inspector shows system, `<roleplay_context>` user, acknowledgement, history and the
  question.
- **Ghost mode:** the body clicks through and the header stays clickable. Dragging works only by the header.
- **Chat switch:** switching to another chat loads that chat's sessions. A profile bound to the character is
  applied when that chat opens.

Fixed during the test:

- Lumiverse's surface colours are translucent (`--lumiverse-bg-elevated` has alpha 0.9), so the chat showed
  through the window and its dropdowns. They now use `--lcp-surface`: the theme colour over
  `--lumiverse-bg-opaque`. Only the opacity setting lets the chat through now. `backdrop-filter` had no visible
  effect inside the float widget, so it is not used.
- A hidden float widget is taken out of the page, which reset the message list to the top. The list now goes back
  to the bottom, or to the saved position if the user had scrolled up.
- Inspector cards shrank to their header in the flex column (`flex: none` fixes it).

Not tested yet: export/import, editing and deleting messages, reasoning blocks (this connection sends none), quick
prompts, mobile layout.

Notes:

- Opening a chat writes an empty session file for it. ST-Copilot does the same (spec Part 2, storage load step 8).
- Lumiverse shows "Extension update available: Copilot" while the installed clone differs from GitHub. Run
  `git -C "G:/Lumiverse Data/extensions/lumi_copilot/repo" checkout -- dist` before using Lumiverse's Update.

## Phase 2 test in Lumiverse (2026-11-30)

The test ran on the "Cocolia" chat (read only), plus a scratch character, chat and lorebook that were deleted
afterwards. The Copilot settings matched the backup exactly at the end.

Passed:

- **Scanner on a large book:** the chat book "Honkai Star Rail" has 1509 entries. It is read across two pages, and
  `lorebook.overview` takes about 0.6 s. The scan picks 35 entries for the Cocolia chat (Cocolia, Bronya, Belobog,
  Silvermane Guards and so on), with nothing omitted. The chat's `wi_state` cannot serve as ground truth: its ids
  belong to no book attached to this chat.
- **Scanner on the scratch book:** the constant entry is in. The keyword entry stays out until a Copilot message
  mentions its key, since Copilot's own messages are scanned too.
- **Patch proposal:** the model gave the real entry id. The card validated, and the diff showed only `212` → `230`
  highlighted. After Apply, only `content` changed. The block was removed from the message, a history line was
  added and the toast said "Change applied."
- **Reject + add into a new book:** the reject line names the entry. The add created "LCP Scratch Extra", appended
  it to the character's `extensions.world_book_ids` with the other extension keys intact, and created the entry.
  The rejected patch was never written.
- **Manager:** the override cycle (force on, force off, default) and the book toggle (selected, excluded, default)
  each change the scan as expected. Save sends only the edited field. New entry works, and Delete asks through the
  host confirm, which stacks above the Manager.
- **Events:** an entry edited through REST outside Copilot raises `lorebook.changed` with the book id, and the
  next read shows the change at once (the cache is dropped).

Fixed after the test and the code review:

- History lines named entries `Entry #<id>` when the model gave no name. They now use the entry's own name.
- The Manager re-split keys that contain a comma when only another field was saved.
- An exact entry id lost to a name match from the active-entries hint in another book.
- Emptying the Keys box on a card made the entry constant. Empty now keeps the original keys; the Constant toggle
  is the way to make an entry constant.
- An apply that is still running wrote to whichever swipe is shown when it finishes. The card now sends its swipe.
- A book that cannot be linked to a character (group chat, or a chat without a character) now gets a note on the
  toast.
- Items left on a card are validated again after an apply.

Notes:

- The browser pane was hidden during the test, so screenshots did not show host modals. The checks read the DOM
  instead.
- `GET /api/v1/world-books/<id>/entries/<entryId>` does not exist; the SPA answers it with HTML.

## Phase 3 spike (2026-11-30, scratch character and chat, deleted afterwards)

These were checked through a temporary backend RPC calling Spindle directly:

- **`index_in_chat` has gaps.** Neither `chat.deleteMessage` nor Lumiverse's own REST delete renumbers the later
  messages; after deleting #1 the chat reads 0, 2, 3, … An insert does renumber: every message at or after the
  insert point moves up by one. Copilot's `<msg index="N">` is `index_in_chat`, so chat edits address a message by
  an exact `index_in_chat` match, never by array position.
- **Insert:** `runtimeState.write(chatId, {kind: 'message.create', id, content, role, beforeId?})` works.
  - `id` is a new UUID that the caller supplies (`crypto.randomUUID()` works in the backend).
  - Without `beforeId` the message is appended; with `beforeId` it goes before that message.
  - `role: 'system'` works. The row's `name` is empty, and the system message is included in the roleplay prompt.
  - The acknowledgement carries the new row with its `index_in_chat`.
- **Hide removes the message from the roleplay prompt** in this build: a dry run no longer contains the hidden
  message's text. The Spindle type comment, which says hidden messages stay in the prompt, is out of date.
- **`characters.update` through Spindle merges `extensions` shallowly**: sending only `{extensions: {depth_prompt}}`
  kept the other keys. This differs from the REST character PUT, which replaces `extensions`. Field updates are
  partial; `tags` is a plain string array.
- **Chat rename:** `chats.update(chatId, {name})` changes the name and leaves `metadata` as it was.
- **Persona:** the active persona is the chat's `metadata.active_persona_id`; `personas.getActive()` returned the
  same one for the Cocolia chat.
- **Host modals have no close guard.** `onDismiss` fires after the modal is gone, and `showConfirm` has two
  buttons. There is a `persistent` option, which only stops backdrop clicks from closing the modal.

## Phase 3 test in Lumiverse (2026-11-30)

The test ran on a scratch character ("LCP Scratch Mira"), a scratch chat and a created character ("LCP Scratch
Bo"), all deleted afterwards along with Copilot's session file for the chat. The Copilot settings matched the backup
exactly at the end. The user's persona was read but never written.

Passed:

- **Model proposals:** asked for a description replace, a tags overwrite and [delete #2, overwrite #4], the model
  wrote both blocks correctly (a `||` range anchor, `char=` with the real name). The cards showed one character card
  and one chat card.
- **Character apply:** Apply all changed only `description` and `tags` (a full before/after diff of the character);
  `extensions` (with `depth_prompt` and an unrelated key) was untouched. Toast and history lines were right.
- **Index drift:** [delete #2, overwrite #4] deleted exactly one message and overwrote the message that was #4
  before the delete. The indices then read 0, 1, 3, 4, 5, 6.
- **Insert, hide, rename:** `add` at #3 with role `system`, `hide` of [1–5] and `rename_chat` in one batch. The new
  message went before the old #3, every later message moved up by one, the range hid exactly the four old messages
  and not the new one, and the chat was renamed.
- **System rows:** Lumiverse stores the role of an inserted system message as `extra.spindle_role: 'system'`; rows
  have no role column. Copilot now reads that, and the roleplay context sends it as `role="system"`.
- **Instruction blocks:** the chat-edit block lists the ids with their gaps (`#0, #1, #3, …`) and the chat's new
  name.
- **Creation:** the card was filled from the block; Create made the character with those fields, removed the block
  and recorded a history line.
- **A failed item:** with one replace whose anchor is missing and one valid append, Apply all applied only the
  append; the other stayed pending with its warning and its `char=`.
- **Character Manager:** fields load; Save of two edited fields wrote only those two; overrides (Description off,
  Alternate greetings on with greeting #1 unticked) change what the preview sends; closing with an unsaved edit asks
  "Save changes to <name>?" after the close, and Discard writes nothing.
- **Settings:** the "Characters and chat edits" section is in the Global tab.

Fixed during the test:

- The role of system rows was read from the wrong place (see above).
- The Manager lost an edit when two fields changed before a re-render: each edit built on the edits of the last
  render.

Not tested live: the persona's `user_persona` write (unit tests only, to leave the real persona alone), group chats
(no group chat in this install), and Reject/Dismiss on the creation card (unit tests only).

## Phase 4 test in Lumiverse (2026-11-30, scratch character, two chats and a book, deleted afterwards)

- **Lorebook question through a tool round:** "What do my lorebooks say about the lighthouse?" (the entry's key is
  another word, so the scanner did not inject it). The model called `search_lorebook_entry`, the second call got the
  result, and the answer quoted the entry and named its book. One card, "Search Lorebook Entries · Done", opens to
  the input and the result; no raw fence is shown.
- **Chat-scope memory:** asked to remember a fact for this chat, the model wrote a `memory-update` block. It was
  saved with the chat's character id, chat and session names, removed from the stored text, and the toast said
  "Memory Updated (1)". A new session of the same chat had it in `<persistent_memory>`; the other chat's prompt had
  none and its key list said `None`.
- **ask_user:** the ask box showed the context and question under the running card; the answer went back to the
  model and the record stored it. Stop while the box was open closed it, the record became "Not run" and the reply
  ended as "Stopped".
- **Memory Manager:** opens as a host modal from the toolbar button (which shows a dot); the tree is Characters →
  character → Chats → chat; the toggle and delete (with the host confirm) write through. Escape does not close
  the host modal; its X does.
- **Settings:** switching off "Search Chat History" saved `toolsEnabled_search_chat: false` and removed the tool
  from the prompt.

Fixed after the test and the code review:

- ask_user waited with no limit, so a reloaded or closed window held the chat's generation until a backend
  restart. It now gives up after 10 minutes with an error result and the run goes on.
- Memory blocks of a stopped or failed reply were applied. As in the original, only a finished reply changes memory
  now (the block is still removed from the stored text).
- A `tool_call` fence inside an inline `<think>` block put every later card on the wrong record.
- A stored record that could not be read was dropped on load, shifting later cards. It stays as a "Not run"
  placeholder.
- Editing a message kept records its fences no longer matched (D42).
- Cards opened while a regenerated swipe streamed closed when it finished (keys are now the record ids).
- The frontend removed memory blocks before splitting cards, so an unterminated block before a fence hid the fence.

## Deleted-chat cleanup (2026-12-01, scratch chats, deleted afterwards)

- `chats.get(id, userId)` returns `null` for a deleted chat and for an id that never existed, and the chat for one
  that exists. With a user id that does not own the chat it also returns `null`, so `null` alone cannot prove a
  deletion: the cleanup first looks up a chat from `chats.list({ limit: 1, userId })` and stops if that returns `null`.
- Without a user id, `chats.get` and `chats.list` throw "userId is required for operator-scoped extensions".
- `userStorage.list('sessions/')` returns bare file names; `userStorage.delete('attachments/<chatId>')` removes the
  emptied folder.
- Live run: a scratch chat with a session and an attachment was deleted in Lumiverse; about 60 s after the next page
  load its session file, attachment and folder were gone, as were the session files of two chats deleted in earlier
  phases. The files of the two existing chats were byte-identical afterwards.
