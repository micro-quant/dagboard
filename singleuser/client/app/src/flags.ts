// The app's flags: parts that are built but off, which this browser's localStorage can turn on, as a
// page reads it as it loads. Settings → Widgets is off until the workspace's own widgets replace the
// packages installed there; off, the packages already installed are still drawn. Its Package
// registries, Publishers and Install from npm are off too until npm returns as a vetted source; the
// npm code path stays, for our own widgets later. Off, the
// packages already installed from npm are still listed, and still drawn. Settings → AI's Local AI apps are
// off until the build's config says `@micro-quant/mcp` is on npm: this browser can turn them on
// before then, for the browser tests and anyone who runs the server from its source.
import { APP_CONFIG, type AppConfig } from './config.ts';

/** Where this browser turns on Settings → Widgets: `on`, or nothing for off. */
export const WIDGETS_SETTINGS_KEY = 'microquant.flags.widgetsSettings';

/** Where this browser turns on Settings → Widgets' Package registries, Publishers and Install from npm: `on`, or nothing for off. */
export const NPM_SOURCES_KEY = 'microquant.flags.npmSources';

/** Where this browser turns on Settings → AI's Local AI apps before `@micro-quant/mcp` is on npm: `on`, or nothing for off. */
export const LOCAL_AI_KEY = 'microquant.flags.localAi';

/** Whether `key` turns its flag on in this browser: off unless turned on. */
function flagOn(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'on';
  } catch {
    // A browser that blocks the site's storage keeps the default
    return false;
  }
}

/** Whether Settings has Widgets, in this browser: off unless turned on. */
export const widgetsSettingsOn = (): boolean => flagOn(WIDGETS_SETTINGS_KEY);

/** Whether Settings → Widgets has Package registries, Publishers and Install from npm, in this browser: off unless turned on. */
export const npmSourcesOn = (): boolean => flagOn(NPM_SOURCES_KEY);

/** Whether Settings → AI has Local AI apps, and the page connects to an MCP server: once `config` says it's on npm, or this browser turns them on. */
export function localAiOn(config: AppConfig = APP_CONFIG): boolean {
  if (config.mcpOnNpm === true) {
    return true;
  }
  return flagOn(LOCAL_AI_KEY);
}
