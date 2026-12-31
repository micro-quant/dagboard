// dagboard.ai's MCP server: the server that each user runs on
// their own machine, over stdio or on 127.0.0.1 (main.ts), and adds to a
// local AI client such as Claude Desktop or Claude Code. It's also the one MCP endpoint microQuant
// hosts, api.dagboard.ai/mcp, a route group of the account service, the subscription service,
// which imports this module and checks each request's OAuth token first, so
// both serve the same tools, prompts and resources. It keeps
// no user data, no secrets and no state but what the client said it shows, and asks for no
// sign-in: every answer comes from the build. Its tools are
// the AI operations (@microquant/contracts/ai), each naming the app's UI resource, so a client that
// shows MCP apps shows the single-user app in a frame of the conversation, and the app runs the
// call on the workspace in the user's browser (singleuser/client/app, "In an AI client's frame").
// So a call's answer says only that it runs in the app, with the operation and a new id for the
// call, which the app reads (readAnswer), and where to open the app for a client that shows none.
// The model gets the outcome from the app. The resource is the page
// that loads the app's files from dagboard.ai, with the frame policy those files need. The
// instructions and the widget catalogue are prompts and resources, as for every microQuant MCP
// server (common/contracts/ai/README.md). The tools also import code:
// start_import hands the app the files, and its output gives the model the import's instructions.
// They make the user's own Input and Viz Bricks too, and read_instructions, which the server
// answers itself with no app, gives the model the sections it follows to write bricks and
// dagboards, since a client's model reads no prompt or resource by itself.
// With a relay (relay.ts) that the user's own app tab is connected to, each call the app
// runs goes to that tab instead, and its answer is the call's outcome there.
// ChatGPT's Apps SDK shows the same UI resource, from the same keys, and reads two of its own that
// MCP Apps has no key for: a tool's status lines, and what the resource is for
// its model (CHATGPT_TOOL_META, WIDGET_DESCRIPTION).
// Its parts are in endpoint/, and this module is the entry that the package exports.
export { CHATGPT_TOOL_META, showsApps, UI_EXTENSION, WIDGET_DESCRIPTION } from './endpoint/apps.ts';
export { createEndpoint } from './endpoint/create.ts';
export {
  INTERNAL_ERROR, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND, PARSE_ERROR, PROTOCOL_VERSIONS, RESOURCE_NOT_FOUND, SERVER_INFO, type JsonRpcMessage,
} from './endpoint/protocol.ts';
export { callText, MAX_SERVER_INSTRUCTIONS, noAppText, serverInstructions } from './endpoint/texts.ts';
export { toolOf } from './endpoint/tools.ts';
export type { Connection, Endpoint, EndpointOptions, RelayOutcome, ToolRelay } from './endpoint/types.ts';
