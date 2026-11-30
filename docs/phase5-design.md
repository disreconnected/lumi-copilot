# Phase 5 design: extras and polish

Sources:
- Message picker: `ui/ui-chat.js` (`openChatPicker`, `setupChatPickerListeners`).
- Stats: `features/feature-stats.js` (all of it). Call sites:
  - `api.js:846`, `:1047`, `:1196`
  - `ui/ui-chat.js:845-848`, `:1100`, `:1119`, `:1163`, `:1171`
  - `session.js:416-432`
  - `ui/ui-widgets.js:33`
  - `features/feature-lorebook-ui.js:334`
- Attachments: `features/feature-attachments.js`; send path `index.js:411-421`; history `api.js:219-230`.
- Search: `ui/ui-chat.js` (`openSearch`, `performSearch`, `navigateSearch`, `toggleSearchWholeWord`,
  `setupSearchHotkey`); wiring `index.js:342`, `:369-383`.
- Sounds: `ui/ui-widgets.js` (`_SOUND_PRESETS`, `_synthSound`, `playCompletionSound`).
- Debug log: `utils/util-debug.js`, `state.js` (`DBG_STATE`, `DBG_SKIP`).
- Performance mode: `ui/ui-window.js:126`, `:245`, `:406`.

All paths are relative to `G:\SillyTavern\public\scripts\extensions\third-party\ST-Copilot\src`.

## Lumiverse facts this rests on (measured on 2026-11-30)

- **Frontend → backend RPC.** A message of 2 MB arrives (61 ms). 4 MB is silently dropped: no error, and the call
  never settles. A run of 5, 12 and 25 MB left even an empty ping hanging until the page was reloaded (a backend
  restart did not help). Every upload therefore stays well under 2 MB, and the RPC client refuses larger calls itself.
- **Backend → frontend.** A 12 MB reply arrives in 177 ms. Downloads (attachment bodies, sounds, buckets) need no
  limit.
- **`userStorage`.**
  - A 1.5 MB string round-trips in 37 ms.
  - `list(prefix)` returns paths relative to the prefix, recursively. On Windows the separator is `\`, so normalize
    with `replace(/\\/g, '/')`.
  - `delete`, `exists` and `stat` (`sizeBytes`, `modifiedAt`) work.
  - Deleting the last file leaves its folder behind.
- **Images to the model.** An image part (`{type:'image', mime_type, data}`) sent through `generate.quiet` on the
  current connection works. A 64 px PNG got the answer "Red" (203 prompt tokens). An 864 KB JPEG got "Blue" (861 prompt
  tokens). `toDtoMessages` (`src/backend/generate.ts:130`) already converts `image_url` data URLs. A provider without
  vision surfaces as an ordinary generation error.
- **Rendering.** The widget root is a plain `DIV` in the page document (no shadow root, no iframe), and
  `'highlights' in CSS` is true. CSS Custom Highlight with `::highlight()` rules in our stylesheet works.
- **Handshake.** `hello` (backend → frontend) carries no payload. The controller reacts to it at
  `controller/index.ts:242`, which is where the timezone is sent.
- **No deleted-chat cleanup exists yet** (the Storage row of `port-plan.md` promises one). It stays out of scope, and
  attachment folders of deleted chats stay behind like their session files.

## Deviations (approved on 2026-12-01)

| # | Original | In the port |
|---|---|---|
| D44 | **Message picker.**<br>- Picks are stored as indices, so they point at other messages once the chat changes, including after Copilot's own chat edits.<br>- Previews show the raw message. | - Picks are stored by roleplay message id and resolved to the current messages at send time. A picked message that was deleted drops out, and the picker says how many did. If none of the picks exist any more, the context depth is used again.<br>- Previews strip the preset's hidden author blocks (D43) and are cut to the preview-lines settings by the backend, so full message text never crosses the RPC. |
| D45 | **Usage stats.**<br>- Stats live in the global extension settings (`stats.g/c/ch`), keyed by character index and chat file name.<br>- Days follow the browser's clock.<br>- An assistant regenerate counts twice (`ui-chat.js:1171` and again at `:848`).<br>- Tokens are always estimated. | - Stored per user in `stats.json`, keyed by character id and chat id.<br>- Days follow the user's timezone, which the frontend sends on connect.<br>- A regenerate counts once.<br>- Tokens use the provider's usage when it sends one, otherwise our estimate.<br>- A group chat counts toward Global and Chat only; Character shows "This chat has no single character". |
| D46 | **Attachments.**<br>- Image data URLs live inside the session message, and files are read in the browser at send time.<br>- `.pdf` is read as text (garbage).<br>- No size limit (only a debug note above 25 MB).<br>- Captioning mode (dropped in D6). | - The message holds metadata only. Bodies live in `attachments/<chatId>/<id>.txt` in the user's storage, uploaded one per call.<br>- Images larger than 2048 px or 1.2 MB of base64 are re-encoded in the browser (JPEG, longest side 2048 px).<br>- Text files are limited to 512 KB of UTF-8, so an accepted file always fits one upload.<br>- `.pdf` is not offered.<br>- As in the original, images and files in earlier messages are sent again on every turn.<br>- A body that is missing (an imported session, a deleted file) is sent as `[Attached file "name" (not available)]`.<br>- Files no message points to any more are removed when the chat's bucket is next loaded. |
| D47 | **Search.**<br>- Highlights by rewriting the message DOM, which breaks on re-render and while streaming.<br>- Ctrl+F is caught page-wide while the window is open. | - CSS Custom Highlight ranges, rebuilt as messages render or stream (the message DOM is never touched).<br>- Ctrl+F opens Copilot's search only while the last pointer press was inside the window, and then Lumiverse's own "Find in chat" does not also open; otherwise Lumiverse's search (or the browser's) runs. |
| D48 | **Completion sounds** (extends D12).<br>- Uploads are saved as `snd_<id>` but played only as `custom_<id>`, so they never play.<br>- Uploads are stored inside the settings. | - Built-in sounds are synthesized as in the original.<br>- Uploads (up to 1 MB of audio) are stored per user as files, listed in `sounds/index.json`, chosen as `custom_<id>` and played. |
| D49 | **Font size** is a theme pixel value (default 13px). | A multiplier from 0.8× to 1.5× on Lumiverse's own font size (`fontScale`), because Lumiverse themes the base size. (Built in phase 1, recorded here.) |
| D50 | **Low performance mode** only turns off the window wobble and some theme effects. | The port has no wobble or theme layer. The mode turns off backdrop blur, shadows, transitions and animations (including the streaming cursor) in the window, and renders a streaming reply at most every 250 ms. |
| D51 | **Mobile layout.**<br>- ST's mobile CSS.<br>- The window keeps its desktop layout. | - When Lumiverse reports a mobile client, the float widget opens fullscreen (built in phase 1).<br>- Below 400 px of window width (desktop or mobile; the default desktop window is about 520 px and keeps the normal layout) the layout compacts: the toolbar wraps, the header hides labels, the settings tabs scroll, and the managers stack into one column. The layout keys on the window's width (container queries), not the viewport, because the desktop window resizes. |
| D52 | **Debug log export.**<br>- Wraps `console.error` and `toastr` page-wide.<br>- The export includes the full connection profile (with only the secret id redacted) and every setting. | - Copilot records only its own events, in two ring buffers of 500 entries (frontend and backend):<br>&nbsp;&nbsp;- RPC calls: method, duration, error text;<br>&nbsp;&nbsp;- generation start and end with token counts;<br>&nbsp;&nbsp;- window errors from Copilot's own bundle;<br>&nbsp;&nbsp;- error texts cut to their first line and 300 characters, with quoted spans blanked;<br>&nbsp;&nbsp;- the names of settings that changed.<br>- The export is a JSON file with the version, user agent, viewport, settings and both buffers.<br>- Prompt texts in the settings are replaced by their length.<br>- It never contains message, memory or lorebook text, or anything from the connection. |

## Data contracts

### `src/shared/types.ts`

```ts
export type AttachmentKind = 'image' | 'text';
export interface Attachment {
    id: string;       // 'att_<ts>_<rand5>'
    name: string;
    mime: string;
    size: number;     // bytes of the stored body
    kind: AttachmentKind;
}
// CopilotMessage gains:  attachments?: Attachment[];   (user messages only; kept by normalizeMessage, export, import)
// Session: pickedChatIndices is replaced by  pickedMessageIds?: string[];   (roleplay message ids, D44)

export interface PickerMessage {
    index: number;            // index_in_chat
    id: string;
    role: 'user' | 'assistant' | 'system';
    name: string;
    hidden: boolean;
    preview: string;          // hidden blocks stripped; first N lines, '…', last M lines; each line ≤ 200 chars
    truncated: boolean;
}

export type StatMetric = 'msg' | 'regen' | 'sess' | 'tokIn' | 'tokOut' | 'qp' | 'lb' | 'edit';
export type StatDays = Record<string, number[]>;   // 'YYYYMMDD' -> 8 counts in STAT_METRICS order
export interface StatsView { g: StatDays; c: StatDays | null; ch: StatDays }   // c null: group chat

export interface CustomSound { id: string; name: string; size: number }

export interface DebugEntry { ts: number; type: string; data?: Record<string, unknown> }
```

### `src/shared/attachments.ts` (pure)

- **Constants:**
  - `RPC_MAX_BYTES = 1_500_000` (UTF-8 bytes of one call's JSON)
  - `IMAGE_MAX_SIDE = 2048`
  - `IMAGE_MAX_BASE64 = 1_200_000`
  - `TEXT_MAX_BYTES = 512 * 1024` (UTF-8 bytes; `utf8Bytes(text)` counts them)
  - `SOUND_MAX_BYTES = 1_000_000` (the decoded audio)
  - `ATTACH_ACCEPT = 'image/*,text/*,.json,.txt,.md,.csv,.log,.js,.ts,.py,.html,.css,.xml,.yaml,.yml'`
- `attachmentId(now, rand)`
- `mergeAttachmentContent(text: string, items: { attachment: Attachment; body: string | null }[]): string | LlmContentPart[]`
  ports `_mergeContent`:
  - Each text file becomes `[Attached file "name"]\n<body>`.
  - A missing body becomes `[Attached file "name" (not available)]`.
  - Text parts are joined by a blank line, then a blank line, then the message text.
  - Images become `image_url` parts placed before the text part. With no images the result is a plain string.
- `attachmentPreviewText(items)`: the payload inspector's form, in which each image is `[Image "name"]`.

### `src/shared/stats.ts` (pure)

- `STAT_METRICS: readonly StatMetric[]` in the original's order: msg, regen, sess, tokIn, tokOut, qp, lb, edit.
- `dayKey(date: Date, timeZone?: string): string`: YYYYMMDD in that zone, falling back to the runtime's zone when the
  zone is missing or invalid.
- `addStat(days, key, metric, value)` returns a new object.
- `statBuckets(days, period: 'day' | 'week' | 'month' | 'year', now: Date): { label: string; vals: number[] }[]` and
  `statTotals(days)` are ports of `getStatBuckets` and `getStatTotals`, with the labels unchanged.
- `formatStat(n)` ports `_fmtNum`.

### Settings

There are no new keys. The existing keys get their UI:
- `searchHotkey`, `searchHotkeyEnabled`
- `performanceMode`
- `completionSound` (`'none'`, a preset key, or `'custom_<id>'`), `completionSoundVolume`,
  `completionSoundOnlyWhenUnfocused`
- `pickerPreviewLines`, `pickerPreviewLastLines`

`normalizeSettings` keeps any `completionSound` that is `'none'`, a preset key, or `custom_<id>`, and turns anything
else into `'none'`.

## RPC (`src/shared/api.ts`)

```ts
'chat.messages':   { params: { chatId: string; sessionId: string }; result: { messages: PickerMessage[] } };
'session.setPicked': { params: { chatId: string; sessionId: string; ids: string[] }; result: Bucket };   // was indices

'attachment.upload': { params: { chatId: string; name: string; mime: string; kind: AttachmentKind; data: string }; result: Attachment };
    // data: a data URL (image) or the text (text). Rejects 'File too large.' over the limits, 'Unsupported file.' otherwise.
'attachment.get':    { params: { chatId: string; id: string }; result: { data: string } };   // rejects 'File not available.'
'generate.send':     { params: { chatId; sessionId; text; attachments?: Attachment[] } ... }   // text may be '' when attachments is non-empty
'generate.preview':  { params: { chatId; sessionId; draft; pendingAttachments?: { name: string; kind: AttachmentKind; text?: string }[] } ... }

'stats.setTimezone': { params: { timeZone: string }; result: { ok: true } };
'stats.get':         { params: { chatId: string }; result: StatsView };
'stats.record':      { params: { chatId: string; metric: 'qp' }; result: { ok: true } };   // only qp comes from the frontend
'stats.reset':       { params: void; result: { ok: true } };

'sounds.list':   { params: void; result: CustomSound[] };
'sounds.get':    { params: { id: string }; result: { dataUrl: string } };
'sounds.upload': { params: { name: string; dataUrl: string }; result: CustomSound };   // rejects 'File too large.'
'sounds.delete': { params: { id: string }; result: { ok: true } };   // a setting pointing at it falls back to 'none'

'debug.log':     { params: void; result: { entries: DebugEntry[] } };
```

The frontend RPC client refuses any call whose JSON is over `RPC_MAX_BYTES` with the error
`Request too large to send.` It never sends such a call, because one dropped call can stall the connection (see
above). There is no general call timeout: generation and ask legitimately wait.

## Backend (owner: backend agent)

- **`src/backend/stats.ts`**
  - Per-user cache of `stats.json` (`{ v: 1, timeZone?, g, c, ch }`).
  - Writes are serialized per user, debounced by 2 s, and flushed on `flush()`.
  - `record(userId, chatId, characterId | null, metric, value)`.
- **Recording.** `record` is called only where the original counts:
  - `msg`: `generate.send` added a user message.
  - `regen`: once per `generate.regenerate` call.
  - `sess`: `session.create` only. Not auto-creation in `bucket.get`, not `session.import`.
  - `tokIn` / `tokOut`: a generation that finished without an error or stop. Sources are send, regenerate and continue,
    summed over the tool rounds, from `message.usage`.
  - `lb`: the number of `ok` results in `lorebook.resolve`.
  - `edit`: a `message.update` whose patch has `content`.
  - `qp`: `stats.record`.
  - A failure to record is logged and never fails the call.
- **`src/backend/attachments.ts`**
  - Upload validation: kind and mime agree; image data must be a `data:image/...;base64,` URL no longer than
    `IMAGE_MAX_BASE64 + 100`; text no longer than `TEXT_MAX_BYTES`.
  - `read(userId, chatId, id)` and `remove(...)`.
  - `prune(userId, chatId, bucket)`: removes files in `attachments/<chatId>/` that no message in any session points to
    and that are older than 10 minutes, which protects an upload whose send is still on its way. It runs after the
    first `bucket.get` of a chat per backend run, and after `message.delete`, `session.delete`, and a regenerate that
    drops messages.
- **Send.**
  - `generate.send` stores `attachments` on the new user message, after checking that every id exists.
  - The history builder (gather) loads the bodies for user messages with attachments and builds their content with
    `mergeAttachmentContent`.
  - `estimateTokens` counts images as a flat 1000 tokens.
  - `generate.preview` uses `pendingAttachments` through `attachmentPreviewText`.
- **`chat.messages`**: every roleplay message, with the hidden blocks stripped (`hiddenTagsOf(effective settings)`)
  and cut to `pickerPreviewLines` / `pickerPreviewLastLines`.
- **Picks.**
  - `session.setPicked` stores `pickedMessageIds`.
  - gather resolves ids against the fetched rows, and a missing id drops out.
  - `normalizeSession` drops the old `pickedChatIndices` (no UI ever wrote it).
- **`src/backend/sounds.ts`**: `sounds/index.json` plus `sounds/<id>.txt`, all under the user. Deleting a sound
  resets a `completionSound` that pointed at it.
- **Debug log.** `src/backend/debug-log.ts` is a ring buffer of 500 entries per user, fed by:
  - generation start and end (`{ kind, ms, tokIn, tokOut, error }`);
  - each handler error (method and message).

  It never stores params or content. Backend log lines are not kept: they carry no user, so on a shared
  installation they could not be shown to the right person.
- **Tests** go in `test/backend/` and `test/shared/`. Cover stats bucketing (day, week, month and year, a month
  boundary, a timezone), the recording hooks, the merge format, the upload limits, prune, the picker preview cutting,
  picks by id, sounds and the debug log.

## Frontend

| Area | Owner | Files |
|---|---|---|
| Picker, stats, attachments | agent B | `components/message-picker.tsx`, `components/stats-tab.tsx`, `components/attachments.tsx` (bar, badges, lightbox), `components/composer.tsx`, `components/message.tsx`, `components/toolbar.tsx`, `components/settings-panel.tsx`, `controller/generation-actions.ts`, `controller/index.ts`, `lib/attachments.ts` (file read, image re-encode), `css/extras.ts` |
| Search, sounds, performance, debug export | agent C | `components/search-bar.tsx`, `lib/search.ts`, `lib/sounds.ts`, `lib/debug-log.ts`, `components/header.tsx`, `components/settings/window-section.tsx`, `components/settings/global-tab.tsx` (sounds group, debug export button), `rpc-client.ts` (debug entries), `css/polish.ts` |
| Mobile and performance CSS | lead, after B and C | `window-manager.tsx`, `css/*` |

Mount points and stubs are already in place, and the lead owns them:
- `app.tsx` renders `<SearchBar />` above the message list and `<LightboxHost />`.
- `generation-actions.ts` calls `onGenerationFinished(kind, ok)` from `lib/completion.ts` after each send, regenerate
  or continue.
- `styles.ts` includes `EXTRAS_CSS` and `POLISH_CSS`.
- The RPC size guard is in `rpc-client.ts`.

### Behaviour

- **Picker.** A modal (`openHostModal`) opened from a toolbar button, as in the original's `scp-pick-btn`.
  - It lists `chat.messages` with checkboxes, plus Select all, Clear and Last N.
  - Save calls `session.setPicked`.
  - The toolbar shows the pick count while picks exist; the depth sliders show "Picked: N" and are disabled.
  - Missing picks get a note.
- **Stats.** A third settings tab, "Stats", next to Global and This session.
  - Scope pills (Global, Character, Chat), period pills (30 Days, 12 Weeks, 12 Mo, All Years), 8 metric cards with
    totals, and an SVG bar chart of the chosen metric. The original draws a line and area chart; the port keeps its axes, ticks, label thinning and hover tooltip.
  - A danger-zone Reset with a confirm and a 3-second delay, as in the original.
  - The quick-prompt chip calls `stats.record({ metric: 'qp' })`.
- **Attachments.**
  - The composer gets an attach button (the `ATTACH_ACCEPT` file input, multiple files) and a bar of pending items:
    a thumbnail, or an icon and name, plus a remove button. Clicking an item opens the lightbox.
  - On send, each pending item is uploaded, then `generate.send` runs with the returned metadata. A failed upload
    keeps the draft and the pending items and shows the error.
  - Sent user messages show badges, which open the lightbox through `attachment.get` (cached per id).
  - Lightbox: images zoom on click 1× → 2× → 3× → 1× around the click point; text shows in a `pre`. Escape or a click
    on the backdrop closes it.
  - The message counter and the payload inspector account for pending attachments.
- **Search.**
  - Opened by a header button or the hotkey (`searchHotkeyEnabled`, `searchHotkey`, D47).
  - The input has a 220 ms debounce, a whole-word toggle and an "n / m" count.
  - Enter and Shift+Enter move between matches; Escape closes. The current match scrolls into view.
  - Highlights are `CSS.highlights` named `lumi-copilot-search` and `lumi-copilot-search-current`, rebuilt by a
    MutationObserver on the message list while search is open.
- **Sounds.**
  - `lib/sounds.ts` ports `_SOUND_PRESETS` and `_synthSound` (WebAudio) and plays `custom_<id>` through
    `sounds.get` (cached).
  - `onGenerationFinished(kind, ok)` plays when `ok` and the "only when unfocused" setting allows.
  - The settings group has a select (None, the presets, uploads), a volume slider, the unfocused toggle, a preview
    button, Upload (up to 1 MB) and Delete for uploads.
- **Performance mode.** A toggle in the Window section; `app.tsx` already adds `lcp-lowperf` to the root when it is on. The CSS and the stream throttle
  are the lead's pass (D50).
- **Debug export.** A button in the Global tab, "Download debug log". It writes
  `lumi-copilot-debug-<yyyymmdd-hhmm>.json` (D52) from the frontend buffer, `debug.log` and the settings with each
  prompt text replaced by `{ length }`.

## Verification

- `bun run typecheck` and `bun test` pass.
- Live, at desktop size:
  - pick 3 messages and ask what they say;
  - send a text file and an image, reopen them in the lightbox, then reload and send again (the image goes in the
    history);
  - stats count a send, a regenerate, a new session, an edit and a quick prompt;
  - search finds text and survives a streaming reply;
  - a preset sound and an uploaded sound play;
  - performance mode;
  - the debug export holds no message text.
- Live, at mobile size (`resize_window` preset mobile): the widget opens fullscreen and every overlay and manager can
  be used.
- Afterwards, remove the test data: uploads, sounds, `stats.json` if it did not exist before, scratch characters and
  chats.
