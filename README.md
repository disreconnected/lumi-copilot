# Copilot for Lumiverse

An out-of-character assistant window for [Lumiverse](https://lumiverse.chat): brainstorm, ask about the story, get
ideas for your next turn, and manage lorebooks, characters and chat history, without anything being added to the
roleplay.

This is a port of [ST-Copilot](https://github.com/Supker/ST-Copilot) by Quaren (MIT) from SillyTavern to
Lumiverse's Spindle extension API.

**Status:** early development (phase 0 of the [port plan](docs/port-plan.md)). Not usable yet.

## Install

In Lumiverse, open **Extensions**, paste `https://github.com/disreconnected/lumi-copilot` and install, then grant
the requested permissions and enable it. Open the window with **Alt+Shift+C** or **Copilot** in the input bar's
extras menu.

## Development

```
bun install
bun run build   # writes dist/frontend.js and dist/backend.js (committed)
bun test
bun run typecheck
```

## License

MIT. See [LICENSE](LICENSE).
