// The monoserver's port router: it answers the gateway methods the app's
// backend-worker calls, `<pkg.Service>/<Method>` as the conformance targets name them, with the
// API gateway's JSON in and out (protojson.ts). Served over postMessage by serve() from
// @microquant/contracts/rpc, so streams go back as async iterators and a cancelled call's signal
// aborts.
//
// It serves:
// - DagService, on the engine, and the runtime catalogue;
// - SimpleObjectStore, and FunctionService's list, get and temporary-brick methods and DescribeCode,
//   on the object store and the function registry, which read each source's by its namespace;
// - FunctionService's Compute, ComputeCode and ValidateSyntax, on the runtime hosts;
// - AiChatService and SuggestFunctionCode, the assistant with the user's own key, which runs its
//   operations through this router;
// - the single-user edition's own methods: Bundles, whose bodies and answers hold bytes; Storage,
//   which say where the object store's driver keeps the workspace and keep it in a folder too, over
//   a folder's driver; Widgets, which install the outside widget packages the workspace keeps and
//   keep the sources they may come from; CodeImport, which converts code into a dagboard in a draft
//   of the workspace, streamed; CodeReview, which scan code from outside the workspace and review
//   it with the user's key; Operations, which runs one AI operation for the app in an AI client's
//   frame; and Sources, which list, add and remove the sources of bricks and dagboards beside the
//   workspace, copy and move bricks and dagboards between them, and offer the update of the
//   workspace's release of the managed Python environment, whose pin the workspace's bricks wait for.
// Every other method answers UNIMPLEMENTED: those the app doesn't call.
//
// createDraft() builds the same router over a draft of the workspace, whose writes stay in memory.
// OpenSandbox builds one over a workspace of its own, in memory, that holds a bundle from outside
// alone, with runtime hosts of its own, and the router sends every call whose metadata names that
// sandbox to it.
//
// The router itself is in router/port-router.ts, over the routes of router/routes.ts, its options
// are in router/options.ts, and router/assemble.ts builds it over the services, for the workspace,
// a draft and a sandbox.

import { assemble } from './router/assemble.ts';
import type { RouterOptions } from './router/options.ts';
import type { Router } from './router/port-router.ts';

export { createDraft, type Draft } from './router/assemble.ts';
export type { RouterOptions, SandboxHosts } from './router/options.ts';
export { Router, type Services } from './router/port-router.ts';

/** The router over the monoserver's services. */
export function createRouter(options: RouterOptions = {}): Router {
  return assemble(options).router;
}
