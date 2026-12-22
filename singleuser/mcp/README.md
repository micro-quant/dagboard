# dagboard.ai's MCP server

The MCP server of the single-user edition, as the npm package `@micro-quant/mcp`.
It runs on the user's own machine: a local AI client starts it over stdio.
For the clients that connect only to servers on the internet, such as Claude on the web and on the phone, microQuant hosts two MCP endpoints, which serve this package's endpoint, so the same tools, prompts and resources:
- **The hosted relay,** `https://relay.dagboard.ai/mcp/<key>`, which passes each call to the user's own open app tab, with no account or sign-in ([below](#the-hosted-relay)). Its code is this package's `@micro-quant/mcp/hosted-relay`.
- **The subscription service's,** `https://api.dagboard.ai/mcp`, once the user signs in to their dagboard.ai account through OAuth, with each tool's scope checked. It also keeps the user's dagboards in their account, with tools of its own, which this server doesn't have, since it keeps no user data.
When the model calls one of its tools, a client that shows MCP apps shows the single-user app in a frame of the conversation, and the app runs the call on the workspace in the user's browser ([the app's README](../client/app/README.md#in-an-ai-clients-frame)).
While the user's own app tab is connected to the server's relay, the call runs in that tab instead, on the user's own workspace, and the answer is its outcome ([below](#the-relay-to-your-tab)).

The server keeps no user data and no secrets, asks for no sign-in, and calls no server.
Its one state is the hash of the paired tab's token, in one file.
Every other answer comes from the build: the contracts' AI files and the app's page.

## Add it to a client

The package's command is `dagboard-mcp`, which `npx @micro-quant/mcp` runs.
It needs Node 20 or later, except in Claude Desktop's extension, which runs on Claude Desktop's own Node.

**Claude Code:**

```bash
claude mcp add dagboard-ai -- npx -y @micro-quant/mcp
```

Add `--scope user` to have it in every project, or `--scope project` to share it in the project's `.mcp.json`.
Or install it as a plugin, from this repo's marketplace: `claude plugin marketplace add micro-quant/dagboard`, then `claude plugin install dagboard-ai@dagboard-ai` ([the plugin](https://github.com/micro-quant/dagboard/tree/main/singleuser/claude-plugin)).

**Claude Desktop:** open `dagboard-ai.mcpb`, the extension, from the [release](https://github.com/micro-quant/dagboard/releases/tag/mcp/v0.1.0), with Claude Desktop, and confirm the install.
It needs no terminal, and the server's log, with the pairing code, is in Claude Desktop's logs folder: `~/Library/Logs/Claude` on a Mac, `%APPDATA%\Claude\logs` on Windows.
Or add the server to `claude_desktop_config.json` (Settings → Developer → Edit Config), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "dagboard-ai": { "command": "npx", "args": ["-y", "@micro-quant/mcp"] }
  }
}
```

**Other local clients,** such as VS Code or Cursor, take the same command and arguments in their own MCP settings.
A client that speaks only HTTP gets it on this machine with `npx @micro-quant/mcp --http`, at `http://127.0.0.1:8080/mcp`, such as `claude mcp add --transport http dagboard-ai http://127.0.0.1:8080/mcp`.

**From the source,** before the package is published: `npm run build --workspace @micro-quant/mcp`, then give the client `node <repo>/singleuser/mcp/dist/server.mjs` as the command.

## What each client gets

| Client | With the relay: the user's tab open, sharing on and paired | With no tab connected |
|---|---|---|
| Claude Desktop | The tools act on the user's own workspace in their tab, and a frame Claude shows for a call says it ran there, and runs nothing | The app in a frame of the conversation, which runs each call, as Claude's MCP Apps docs describe for local servers. Claude allows no fixed frame origin (`ui.domain`) for a local server, so the frame's origin, and with it the workspace in its storage, is whichever Claude gives it |
| Claude Code | The tools act on the user's own workspace in their tab ([below](#claude-code-on-your-workspace)) | No app: it shows no MCP app. A tool's answer tells the model that nothing ran and to send the user to the app at `MCP_APP_BASE`, whose own assistant does the same |
| Cursor, VS Code and other local clients | The tools act on the user's own workspace in their tab | The app where the client shows MCP apps; otherwise what Claude Code gets |
| claude.ai on the web, Claude's mobile apps and ChatGPT | They can't reach a server on the user's machine, so they reach the tab through [the hosted relay](#the-hosted-relay) instead, which the user turns on in the tab | The hosted relay answers that the tab isn't connected, and how to connect it |

`read_instructions`, the prompts and the resources are the server's own, and work the same in every local client.

A client that says in `initialize` that it shows MCP apps, with the MCP Apps extension's `io.modelcontextprotocol/ui` capability, gets answers with no word on where the app is.
Any other client gets that word in both the answer's text and its `structuredContent` (`note`), since Claude Code gives the model the `structuredContent` in place of the text.

## The relay to your tab

Beside stdio or `--http`, the server listens on `ws://127.0.0.1:8787/relay`.
The app's tab connects on port `8787` only, the one port its page's policy names.
The user's open app tab connects to it once the user lets local AI apps use the workspace in the app's settings, since a page can't listen on a port itself.
Then each tool call that needs the workspace goes to that tab, which runs it as the frame does, asks the user to confirm a write, and sends back what the model gets.
`read_instructions` stays the server's own.
With no tab connected, every tool answers as it does with no relay: the frame in a client that shows apps, or where the app is.

**Pairing,** once per machine:

1. When it starts, the server prints a one-time pairing code, such as `7K2Q-M9XD`, in its log on stderr, with the relay's address.
2. The user enters the code in the app's tab, which sends it once and gets a token back.
3. The server keeps the token's SHA-256 in `~/.config/dagboard-mcp/relay.json`, readable by the user alone, and the tab keeps the token, which it sends each time it connects.

Every copy of the server on the machine reads the same file, so a tab paired once works with each client that starts the server.
Pairing again replaces the token, and the tab paired before has to pair again.
A code works once, and the server prints the next one; after 5 wrong codes, it changes the code and prints the new one too.

**Who may connect:** a request whose `Host` is this machine, against DNS rebinding as for `--http`, from a page whose `Origin` is the app's (`MCP_APP_BASE`), with the relay's subprotocol, `dagboard-relay.v1`.
Then only the paired tab, and only one at a time: a second is refused while one is connected.
If another program has the port, such as the server that another client started, this one serves with no relay.

**Calls:** one at a time per tool, each stopped in the tab after 5 minutes, or when the client cancels it.
If the tab disconnects mid-call, the call answers an error that says it may or may not have run.
The messages, their version and the close codes are in `@microquant/contracts/mcp-relay` ([its README](../../common/contracts/README.md)).

**Safety:**

- The relay listens on `127.0.0.1` only, so nothing off the machine reaches it.
- It accepts only a page whose `Origin` is the app's, and then only the paired tab.
- While sharing is on, reads go through without a prompt, and each write, such as saving a dagboard, waits until the user confirms it in the tab.
- The tab shows while an AI app is connected.
- Its Disconnect, or turning off Settings → AI → Let local AI apps use this workspace, drops the connection, and the tools answer as with no tab.
- `--relay-port off`, or `MCP_RELAY_PORT=off`, starts the server with no relay at all.

### Claude Code on your workspace

1. Add the server, as [above](#add-it-to-a-client): `claude mcp add dagboard-ai -- npx -y @micro-quant/mcp`.
2. Pair once, with Claude Code and any other client that starts the server closed, since Claude Code doesn't show the server's log:
   - in a terminal, run `npx -y @micro-quant/mcp`, which prints the relay's address and the pairing code, such as `7K2Q-M9XD`;
   - open the app at `dagboard.ai`, and turn on Settings → AI → Let local AI apps use this workspace;
   - enter the code there, and Pair: the section says Connected;
   - stop the server in the terminal, with Ctrl+C.
3. Start Claude Code.
   Its own copy of the server reads the same pairing, and the tab connects to it within 30 seconds, showing that an AI app is connected.
4. Ask Claude Code to list your dagboards, to open one, which the tab shows, and to compute it.
   These go through with no prompt.
5. Ask it to change the dagboard and save it.
   The tab asks you to confirm the save; once you do, the change shows in the tab at once.
6. Disconnect in the tab when you're done, or close the tab.

## The hosted relay

AI apps on the internet, such as Claude on the web, on the phone and in Claude Desktop, run in their maker's cloud, so they can't reach this server on the user's computer, and the user's tab can't listen.
So both connect out to dagboard.ai's hosted relay, at `relay.dagboard.ai`: the tab over a WebSocket at `/relay`, with the same messages as the relay above, and the AI app over MCP's Streamable HTTP at `/mcp/<key>`.
`@micro-quant/mcp/hosted-relay` (`src/hosted-relay.ts`) is its code, which microQuant's service imports and hosts.

**The key:** the user turns on Settings → AI → Let AI apps on the internet use this workspace in the app's tab, which makes 32 random bytes, keeps them in the browser's storage, and says hello with them.
The tab shows the connector URL that names them, which the user adds in their AI app as a custom connector with no sign-in: in Claude, Connectors (under Plugins, Customize or Settings, as the app shows it) → Add → Add custom connector.
A client that sends headers may give the key as `Authorization: Bearer <key>` to `/mcp` instead.
New URL in the tab makes a new key, which ends the old URL.

**Who may connect a tab:** a page whose `Origin` is the app's, or one of `tabOrigins`, such as a test deployment's, with the subprotocol `dagboard-relay.v1`, whose first message, within 10 seconds, is `hello` with a key of 43 base64url characters.
One tab per key at a time: a second is refused with `4003` while one is connected, and the relay takes at most `maxTabs`, by default 10,000, refusing the next with `4005`.
A `pair` gets `4000`, and a key of another form `4001`.

**Calls** go to the tab of the URL's key as the relay's above do: one at a time per tool, each stopped in the tab after 5 minutes or when the client cancels it, which only requests with the same key can.
With no tab connected for the key, a call answers that the user's tab isn't connected, and how to connect it: the relay can't tell a key whose tab is away from one that never had a tab, since it keeps none.

**What it keeps and logs:**

- It keeps the connected tabs in memory alone, by the key's SHA-256, and nothing on disk: no user data, no key and no call.
- Its log says when a tab connects or leaves, and each MCP request's method, status and time, as `POST /mcp 200 12ms`, never a key, a body, a call's arguments or its outcome.
- The service in front of it keeps its own request logs, which hold the path, and with it the key, unless they're excluded.
- Whoever has the URL can use the workspace while the tab is connected, as the user's AI app does: reads go through, and each write waits for the user's confirmation in the tab.

**Plain requests:** `/` answers `200` for health checks, `/relay` without a WebSocket `426`, and any other path, or `/mcp` without a key it takes, `404`.
MCP's own answers are those of `--http` below, without its checks for this machine: `405` but for POST, `413` over 1 MiB, `400` for JSON that doesn't parse.
The relay's tab messages are read up to 8 MiB.

### Later: WebMCP

WebMCP, where a page registers tools for an AI agent that runs in the browser, could let a browser agent, such as Claude in Chrome, use the open tab with no local server.
Checked in October 2026: it's a W3C Community Group draft, which Chrome offers as an origin trial, as `document.modelContext`, and other browsers have announced no timeline.
The app doesn't register WebMCP tools yet.

## What it reads and writes

- **The server** reads nothing but its own bundle, its settings and the relay's token file, and writes only that file, when a tab pairs. It opens no connection: over stdio it reads the client's messages on stdin and answers on stdout. Its log, on stderr, never holds a message's body.
- **The relay** listens on `127.0.0.1` only, for the app's page alone. It sends the tab the model's arguments and gets back what the model gets. Its log says when a tab connects or leaves and why a connection was refused, never a call's arguments or outcome, and never a token.
- **With `--http`** it listens on `127.0.0.1` only. It refuses a request whose `Host` names another machine, or that comes from a page on another, as MCP asks of a local server against DNS rebinding.
- **The app in the frame** loads its files from `MCP_APP_BASE`, `https://dagboard.ai/` by default, and keeps the workspace in the frame's own storage. It runs a write, such as `save_dagboard`, only once the user confirms it there. A brick in the frame reaches only the app's origin and `MCP_CONNECT_DOMAINS`.

## Settings

`--http` serves MCP's Streamable HTTP in place of stdio, with `--port`, by default `8080`.
When another program has that port, the server stops and says so: pick another `--port`, or `0` for any free one.
`--port` can't be the relay's port.
`--relay-port` is the relay's port, by default `8787`, or `off` for no relay.
The app connects on `8787` only: another port is for tests and tools that connect to the relay themselves, and the server's log says that the app won't reach it.
The rest come from the environment, and none is secret:

| Variable | Default | What |
|---|---|---|
| `MCP_APP_BASE` | `https://dagboard.ai/` | The app's files, from which the frame loads `mcp-app/app.js` and `mcp-app/app.css`, and whose home, `~`, a client with no app sends the user to. It's a folder: `http://localhost:4173/app` reads as `http://localhost:4173/app/` |
| `MCP_CONNECT_DOMAINS` | none | Origins the frame may call beside the app's and jsDelivr's, comma-separated, such as `https://api.github.com`. A brick in the frame reaches only these, the app's origin and jsDelivr's |
| `MCP_RELAY_PORT` | `8787` | The relay's port, or `off`, as `--relay-port`, which wins |
| `MCP_RELAY_TIMEOUT` | `300` | How long a call may take in the tab, the user's confirmation included, in seconds, at most `2147483` (about 24 days), which a timer can hold |
| `MCP_RELAY_FILE` | `$XDG_CONFIG_HOME/dagboard-mcp/relay.json`, or `~/.config/…` | The file that keeps the paired token's hash |
| `MCP_VARIANTS` | none | Prototype variants to turn on, comma-separated. `one_file_build` adds `build_from_module`, which builds a dagboard from one Python module, and `as_module` to `get_dagboard`. With none, the tools and the instructions are as without the setting |

`MCP_APP_BASE` and `MCP_CONNECT_DOMAINS` must be `https`, except on this machine.

## Build

From the repo root:

```bash
npm start --workspace @micro-quant/mcp                # over stdio, from the source
npm run build --workspace @micro-quant/mcp            # the bundle, singleuser/mcp/dist/server.mjs, which is the package's command
npm run build:mcpb --workspace @micro-quant/mcp       # Claude Desktop's extension, singleuser/mcp/dist/dagboard-ai.mcpb
npm pack --workspace @micro-quant/mcp                 # the npm package, with only the bundle, this README and package.json
npm test --workspace @micro-quant/mcp
```

The bundle holds the server and the contracts it reads, so the package has no dependencies.
The extension is an MCP Bundle: its manifest (`build/mcpb.ts`) and the bundle, packed with Anthropic's `mcpb`, which checks the manifest.
Publishing the package and the extension under microQuant's accounts is a person's step.

## What it serves

`src/endpoint.ts` answers MCP's JSON-RPC, at the revisions `2025-11-25`, `2025-06-18` and `2025-03-26`:

- **`initialize`:** the revision asked for, or the latest. Its capabilities are tools, prompts and resources, none of which change. The instructions, at most 1,200 characters (`MAX_SERVER_INSTRUCTIONS`), say where the tools run, then the build path: an import, of code, of a workbook or of a CSV file, starts with `start_import`, whose answer gives a build guide, the file's analysis and the import's steps, with no `read_instructions` call first, then one `build_dagboard` call.
  Then the change path: `get_dagboard`, `read_instructions` for the sections the change needs, then `create_function`, `compute_dag` and `save_dagboard`.
  Another line says that a client that has the model load a tool before calling it should load a path's tools together.
  The rest, such as the contracts' "Using the operations" section, is in `read_instructions` and the tools' descriptions.
  A last line says where the app is if no app shows.
  It notes whether the client shows MCP apps, for the rest of the connection, and leaves that last line out for one that does.
- **`tools/list`:** `read_instructions`, then the 13 AI operations of `common/contracts/ai/`, then the 7 of `import_code` that an MCP app offers, from `start_import` to `import_bundle`, then the 3 of `create_widgets`, as [its README](../../common/contracts/ai/README.md) maps them to MCP tools (`ENDPOINT_OPERATIONS`).
  The description of each `import_code` tool that reads the import's files, from `analyze_code` to `import_bundle`, ends by saying to call `start_import` first, since the app refuses them until it has the files (`START_IMPORT_FIRST`); the app's own conversion, which hands its specialists the files itself, gets the descriptions as the contracts have them.
  Each tool but `read_instructions` names the app's UI resource in `_meta.ui.resourceUri`.
  ChatGPT reads the same key, and each of those tools also has its status lines, `openai/toolInvocation/invoking` and `openai/toolInvocation/invoked` (`CHATGPT_TOOL_META`), which MCP Apps has no key for and other clients ignore.
  None has an `outputSchema`, since the answer isn't the operation's output.
- **`tools/call`:** a short answer, saying that the call runs in the app shown with it, once the user confirms it if it's a write other than `import_bundle`, or picks the files for `start_import` unless the model passed them, and confirms the data files it passed, and that the app reports the outcome. Its `structuredContent` names the operation and a new random id for the call (`EndpointAnswer` in `@microquant/contracts/mcp-app`). The app reads both, and the id keeps a replayed call from running twice. Nothing of the arguments comes back, and an unknown tool is a JSON-RPC error.
  `read_instructions` is the exception: the server answers it itself, with no app, and its one text item is the Markdown of the sections it names, or of every one for null, the operations section first (`endpointInstructions`), or why it can't give them, with `isError`.
  While a tab is connected to the relay, the answer is the call's outcome there instead: its text, `isError`, and a `structuredContent` with `ranInTab` and the same output, so a frame the client shows runs nothing: as JSON in `outputJson` when the text is a JSON object or array, so a client that gives the model the `structuredContent` in place of the text shows it once, with no quote escaped, and as the text in `output` otherwise, such as an error's message (`ranInTabAnswer` in `@microquant/contracts/mcp-app`). The client's `notifications/cancelled` stops the call in the tab, and then it gets no answer.
- **`resources/read` of `ui://dagboard.ai/app`** (`text/html;profile=mcp-app`): the page that loads the app's entry and CSS from `MCP_APP_BASE` (`appResourceHtml`), with `_meta.ui.csp`:
  - `resourceDomains`: the app's origin, for its modules, styles, fonts and images;
  - `connectDomains`: the app's origin, for its own files, jsDelivr's, `https://cdn.jsdelivr.net`, for Pyodide's own files where the release takes them from there (`PYODIDE_SOURCE=cdn`), since the frame has no Service Worker and the page fetches them itself, with `MCP_CONNECT_DOMAINS`.
  A release's `PYODIDE_FALLBACK_URL` on another origin goes in `MCP_CONNECT_DOMAINS` too.

  And `_meta`'s `openai/widgetDescription`, which tells ChatGPT's model what the app is, so it doesn't describe what the app shows.
  There's no `openai/outputTemplate` or `text/html+skybridge` resource: ChatGPT shows MCP Apps' resources from their own keys.
- **Prompts and resources:** the instructions' sections, as prompts named by their ids and as `microquant://instructions/<id>`, and the widget catalogue as `microquant://widget-catalog`. Every microQuant MCP server serves the same names.
- **The app's variants:** the instructions, the tools' descriptions, `read_instructions`' answer and the prompts and resources are as the contracts' variants that the app's operations need change them (`APP_VARIANTS` in `@microquant/contracts/mcp-app`).
  So the model proves a dagboard with `compute_dag`, which validates it first, and then saves it, with no `validate_dagboard` step.
- **Other methods:** `ping` and `resources/templates/list` (none). Any other method gets "method not found". Notifications get no answer.

`src/endpoint.ts` is the module the hosted endpoint shares, which the account service imports as `@micro-quant/mcp/endpoint`, from the workspace: the published package holds only the bundle.
Its parts are in `src/endpoint/`: the JSON-RPC messages and errors, the options and interfaces, the MCP Apps and ChatGPT keys, the tools, the texts for the model, the resources, the calls through the relay, and the methods themselves, in `create.ts`.
Its tool tests, in `src/endpoint-testing.ts` (`@micro-quant/mcp/endpoint-testing`), run on the endpoint here, and over HTTP against the hosted one, so both serve the same.

`src/stdio.ts` serves it over stdio: one message, or a batch, per line of stdin, and one answer per line of stdout, with nothing else there.
An answer goes once it's ready, so a call in the tab may answer after a later request.

`src/http.ts` serves it over Streamable HTTP for `--http`, with no sessions and no streams:

- each POST to `/mcp` carries one message or a batch, and gets JSON back, or `202` when it holds only notifications;
- `GET` and `DELETE` get `405`, since there's no stream to open or session to end;
- a body over 1 MiB gets `413`, JSON that doesn't parse gets `400`, and so does an `MCP-Protocol-Version` header it doesn't speak;
- a `Host` or `Origin` not on this machine gets `403`, CORS lets in only pages on this machine, such as an MCP inspector's, and every answer is `no-store`;
- a call in the tab stops when the client goes away before its answer;
- the log has each request's method, status and time, never a body.

`src/relay.ts` is the relay, on the little of WebSocket it needs, in `src/websocket.ts`, so the package keeps no dependencies, and with what it shares with the hosted relay, `src/hosted-relay.ts`, in `src/tab.ts`: the handshake's checks and the calls to a connected tab:

- a plain request gets `426` on `/relay` and `404` elsewhere, and a `Host` not on this machine gets `403`, as does an `Origin` that isn't the app's;
- a handshake without the subprotocol `dagboard-relay.v1` gets `400`;
- a connection with no `pair` or `hello` in 10 seconds is closed, and so is one that sends a binary message or a message over 32 MiB;
- it pings the tab every 30 seconds, and drops one that doesn't answer.
