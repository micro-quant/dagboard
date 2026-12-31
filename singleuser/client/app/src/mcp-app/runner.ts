// Runs the tool calls that reach the app in an AI client's frame: the call the client
// shows the app for, and those a client sends to the app's own tools. Each runs as its AI operation
// on the monoserver (backend-worker's `operations`), once the user confirms a write, since the call
// reached the endpoint before the frame showed it, and then the app opens the page of what it ran.
// For the call it was shown for, the app hands the model the operation's output, or that the user
// declined it, with ui/update-model-context, and starts the model's next turn with ui/message. A
// call of the app's own tools answers its output as the tool's result instead. A call the app ran
// before, as when the client shows the conversation again, doesn't run again, unless the user asks.
//
// start_import takes the files the user picks, or the model passes, once the user confirms
// that the data files of the model's go in the workspace, and the app keeps them for the import's
// operations, which send them with each call. call_function's and compute_dag's outputs come from
// the monoserver summarised, each column to its first rows, whether or not an import is under way.
//
// The user's own app tab runs the calls that the local server's relay passes it the same way
// (`relayed`): a write once the user confirms it in the tab, and each answers what the model
// gets, as a call of the app's own tools does: the output, cut as the shown call's is. The server
// can stop one, which drops its prompt.
// A call the frame is shown for that already ran in the tab runs nothing there.
//
// Where the client's frame can't run bricks (support.ts), the app runs nothing: the model
// gets why, and the link that opens the call's page at dagboard.ai (`cantRun`), which the
// frame shows in place of the app, and the app's own tools answer the same.
//
// The hosted endpoint's calls keep the user's dagboard.ai account too (account.ts): a
// save_dagboard the user confirmed goes to the account once the frame saved it, a rename or a
// delete the user confirmed goes to the account alone, and a dagboard opened from the account
// loads into the frame's workspace, with its bricks, and shows.

export { KEPT_CALLS } from './runner/entries.ts';
export { createCalls } from './runner/create-calls.ts';
export type { CallEntry, Calls } from './runner/types.ts';
