# Finibara

A local-first design canvas where every element is real HTML and CSS. Your designs are plain JSON files you own; AI agents can read and edit them through an MCP server, and any frame exports to standalone HTML or a Svelte component.

## Run

```sh
bun install
bun run dev
```

The editor opens on a landing-page template. Press V to select, H for hand, F for frame, T for text, B for box. Double-click text to edit it. Everything autosaves to your browser storage; use File > Export JSON to keep a portable copy.

## MCP

```sh
cd mcp && bun install
FINIBARA_FILE=/absolute/path/to/design.finibara.json bun run src/server.ts
```

One multiplexed tool, `finibara_canvas`, with actions: get, list_frames, add_frame, add_element, update_element, delete_element, export_frame, add_comment. See `mcp/SKILL.md` for the agent contract and the MCP button in the app for host config snippets. Verify with `cd mcp && bun run test.ts`.


### Connect from your editor

Export a design as JSON from the app (File > Export JSON, or the MCP button), then point your editor's MCP config at the server and that file. Use absolute paths; editors launch the server from their own working directory.

**Claude Code** (one command, or `.mcp.json` at your project root):

    claude mcp add --scope project finibara -- bun run /absolute/path/to/finibara/mcp/src/server.ts /absolute/path/to/design.finibara.json

    { "mcpServers": { "finibara": { "command": "bun", "args": ["run", "/absolute/path/to/finibara/mcp/src/server.ts", "/absolute/path/to/design.finibara.json"] } } }

**Cursor** (`.cursor/mcp.json`): same `mcpServers` shape as above.

**VS Code** (`.vscode/mcp.json`; note the `servers` key):

    { "servers": { "finibara": { "type": "stdio", "command": "bun", "args": ["run", "/absolute/path/to/finibara/mcp/src/server.ts", "/absolute/path/to/design.finibara.json"] } } }

**Codex** (`~/.codex/config.toml`, or `.codex/config.toml` per project):

    [mcp_servers.finibara]
    command = "bun"
    args = ["run", "/absolute/path/to/finibara/mcp/src/server.ts"]

    [mcp_servers.finibara.env]
    FINIBARA_FILE = "/absolute/path/to/design.finibara.json"

Then ask the agent to list the frames or add an element. Verify your setup any time with `cd mcp && bun run test.ts`, which launches the server the way each editor does and edits a throwaway design file.
## Verify

```sh
bun run check   # svelte-check, 0 errors
bun test src    # document model + exporter tests
bun run build   # static build into build/
```

Plan and full spec live in AI-Plans (`plans/finibara/`) and are copied locally under `plan/` in development checkouts (git-ignored).
