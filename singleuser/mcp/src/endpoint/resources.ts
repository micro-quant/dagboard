// The endpoint's resources: the app's UI resource, with the frame policy its files need, the
// instructions' sections and the widget catalogue.
import { instructionSections, sectionMarkdown, widgetCatalog, type InstructionSection } from '@microquant/contracts/ai';
import { APP_RESOURCE_MIME_TYPE, APP_RESOURCE_URI, appResourceHtml, PYODIDE_CDN_ORIGIN } from '@microquant/contracts/mcp-app';
import { WIDGET_DESCRIPTION } from './apps.ts';
import { RESOURCE_NOT_FOUND, RpcError } from './protocol.ts';

const INSTRUCTIONS_URI = 'microquant://instructions/';
const CATALOG_URI = 'microquant://widget-catalog';

const sectionResource = (section: InstructionSection) => ({
  uri: `${INSTRUCTIONS_URI}${section.id}`,
  name: section.id,
  title: section.title,
  description: section.description,
  mimeType: 'text/markdown',
});

/** The resources' list, and the resource `read` answers for a URI, for the app at `appBase` and the frame's other hosts. */
export function createResources(appBase: string, connectDomains: readonly string[], sections: Map<string, InstructionSection>) {
  const appOrigin = new URL(appBase).origin;
  const catalog = JSON.stringify({ widgets: widgetCatalog });
  const app = {
    uri: APP_RESOURCE_URI,
    name: 'app',
    title: 'dagboard.ai',
    description: "The app, which runs the tools on the workspace in the user's browser.",
    mimeType: APP_RESOURCE_MIME_TYPE,
  };
  const resources = [
    app,
    ...instructionSections.map(sectionResource),
    {
      uri: CATALOG_URI,
      name: 'widget-catalog',
      title: 'Widget catalogue',
      description: "Every widget the app offers, with its slots, data types and settings: what widget_catalog returns for null.",
      mimeType: 'application/json',
    },
  ];

  const read = (uri: unknown) => {
    if (uri === APP_RESOURCE_URI) {
      return {
        uri,
        mimeType: APP_RESOURCE_MIME_TYPE,
        text: appResourceHtml(appBase),
        _meta: {
          ui: {
            // The app's modules, styles, fonts and images, and its fetches of its own files and of
            // Pyodide's from jsDelivr, where its release takes them from there. No domain: Claude
            // allows none for a local server, so the frame's origin is the client's
            csp: { resourceDomains: [appOrigin], connectDomains: [...new Set([appOrigin, PYODIDE_CDN_ORIGIN, ...connectDomains])] },
          },
          'openai/widgetDescription': WIDGET_DESCRIPTION,
        },
      };
    }
    if (uri === CATALOG_URI) {
      return { uri, mimeType: 'application/json', text: catalog };
    }
    const section = typeof uri === 'string' && uri.startsWith(INSTRUCTIONS_URI) ? sections.get(uri.slice(INSTRUCTIONS_URI.length)) : undefined;
    if (section === undefined) {
      throw new RpcError(RESOURCE_NOT_FOUND, 'Resource not found', { uri });
    }
    return { uri, mimeType: 'text/markdown', text: sectionMarkdown(section) };
  };

  return { resources, read };
}
