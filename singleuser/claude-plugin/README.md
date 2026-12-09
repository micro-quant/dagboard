# dagboard.ai for Claude

This plugin adds dagboard.ai's MCP server, `@micro-quant/mcp`, to Claude Code and to Cowork sessions that run on your computer.
With it, Claude builds and runs microQuant's Python bricks and dagboards in the dagboard.ai app: it lists, opens, computes, changes and saves dagboards, and writes bricks.
Claude's chat on claude.ai doesn't start local servers, so there the plugin adds nothing yet.

## Install

In Claude Code:

```bash
claude plugin marketplace add micro-quant/dagboard
claude plugin install dagboard-ai@dagboard-ai
```

The server runs with `npx`, so it needs Node 20 or later.
In Claude Desktop's chat, use the extension, `dagboard-ai.mcpb`, from the server's release instead: it needs no Node.

## Use it

Ask Claude to build a dagboard from a description, to change one, or to write a brick.
With no dagboard.ai tab paired, the tools run in the dagboard.ai app inside the conversation, where the client shows apps.
To work on your own workspace instead, open dagboard.ai, turn on Settings → AI → Let local AI apps use this workspace, and pair the tab once, as [the server's README](https://github.com/micro-quant/dagboard/blob/main/singleuser/mcp/README.md#claude-code-on-your-workspace) says.
Each write, such as saving a dagboard, runs only once you confirm it in the tab.

## What it runs and sends

- It runs `npx -y @micro-quant/mcp@0.1.0`, which downloads that exact version of the server from npm.
- The server keeps no data, needs no account or key, and calls no server of its own.
- The app it shows loads from `https://dagboard.ai/`, and your workspace stays in your browser's storage.
- It listens on `127.0.0.1` only, on port 8787, for your paired dagboard.ai tab, and writes one file on your machine, `~/.config/dagboard-mcp/relay.json`, with the hash of the pairing token.
- The bricks you run reach only the hosts their own code names.

## Licence

Apache License 2.0, in [LICENSE](LICENSE).
