// Every port of a backend, as an edition provides them.

import type { AiCalls, Assistant, AssistantKey, SavedChats } from './assistant.ts';
import type { Bundles } from './bundles.ts';
import type { CodeImport } from './code-import.ts';
import type { CodeReview } from './code-review.ts';
import type { DagCompute } from './compute.ts';
import type { DagboardRepository } from './dagboards.ts';
import type { FunctionCatalog } from './functions.ts';
import type { HostTokens } from './git-hosts.ts';
import type { RuntimeCatalog } from './runtimes.ts';
import type { SettingsRepository } from './settings.ts';
import type { Snapshots } from './snapshots.ts';
import type { Sources } from './sources.ts';
import type { WorkspaceStorage } from './storage.ts';
import type { Widgets } from './widgets.ts';
import type { WorkspaceSources } from './workspace-sources.ts';

export interface Backend {
  dagCompute: DagCompute;
  functionCatalog: FunctionCatalog;
  dagboardRepository: DagboardRepository;
  settingsRepository: SettingsRepository;
  assistant: Assistant;
  runtimeCatalog: RuntimeCatalog;
  /** Only in the single-user edition. */
  bundles?: Bundles;
  /** Only in the single-user edition. */
  assistantKey?: AssistantKey;
  /** Only in the single-user edition. */
  aiCalls?: AiCalls;
  /** Only in the single-user edition. */
  savedChats?: SavedChats;
  /** Only in the single-user edition. */
  hostTokens?: HostTokens;
  /** Only in the single-user edition. */
  snapshots?: Snapshots;
  /** Only in the single-user edition. */
  storage?: WorkspaceStorage;
  /** In the single-user edition, and in studio over ai-assistant. */
  codeImport?: CodeImport;
  /** Only in the single-user edition. */
  codeReview?: CodeReview;
  /** Only in the single-user edition. */
  sources?: Sources;
  /** Only in the single-user edition. */
  workspaceSources?: WorkspaceSources;
  /** In the single-user edition, and in studio over the server's object store. */
  widgets?: Widgets;
}
