// The lint rule for the app's languages: in an area whose text has been extracted, JSX text
// and the user-facing props are wrapped in t(), so none stays English in another language. Each
// extraction PR adds its area to EXTRACTED; elsewhere the rule does nothing.
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The folders whose text is extracted, from the repo's root. @type {string[]} */
export const EXTRACTED = [
  // Settings
  'common/client/app-shell/src/home/HomeSettings.tsx',
  'common/client/app-shell/src/link-ai',
  'common/client/app-shell/src/link-ai.tsx',
  'common/client/ui-core/src/core/appearance/AppearanceEditor.tsx',
  'common/client/ui-core/src/core/sources/SourcesSettings.tsx',
  'common/client/ui-core/src/core/sources/settings',
  'common/client/ui-core/src/core/user-settings',
  'common/client/ui-core/src/core/workspace-storage',
  'common/client/ui-core/src/dashboards/widgets/installed/WidgetsSettings.tsx',
  'singleuser/client/app/src/account',
  'singleuser/client/app/src/ai-settings.tsx',
  'singleuser/client/app/src/home/language-offer.tsx',
  'singleuser/client/app/src/language-settings.tsx',
  'singleuser/client/app/src/privacy-settings.tsx',
  'singleuser/client/app/src/settings-sections.tsx',
  // Dialogs
  'common/client/app-shell/src/make/MakeDialog.tsx',
  'common/client/app-shell/src/make/make.ts',
  'common/client/ui-core/src/core/bundles/HostTokenField.tsx',
  'common/client/ui-core/src/core/bundles/git-share',
  'common/client/ui-core/src/core/bundles/ShareRepoModal.tsx',
  'common/client/ui-core/src/core/bundles/share-repo.ts',
  'common/client/ui-core/src/core/bundles/sources/drives.tsx',
  'common/client/ui-core/src/core/bundles/untrusted/BundleTrustDialog.tsx',
  'common/client/ui-core/src/core/bundles/untrusted/CodeFindings.tsx',
  'common/client/ui-core/src/core/bundles/untrusted/CodeFindings',
  'common/client/ui-core/src/core/bundles/untrusted/TrustDialog.tsx',
  'common/client/ui-core/src/core/bundles/untrusted/UntrustedBanner.tsx',
  'common/client/ui-core/src/core/bundles/untrusted/UntrustedBanner',
  'common/client/ui-core/src/core/code-import',
  'common/client/ui-core/src/core/sources/AddSourceDialog.tsx',
  'common/client/ui-core/src/core/sources/CloudSourceTab.tsx',
  'common/client/ui-core/src/core/sources/CrossSourceFix.tsx',
  'common/client/ui-core/src/core/sources/EnvironmentUpdate.tsx',
  'common/client/ui-core/src/core/sources/FolderSourceTab.tsx',
  'common/client/ui-core/src/core/sources/GitSourceTab.tsx',
  'common/client/ui-core/src/core/sources/ReadOnlySourceBanner.tsx',
  'common/client/ui-core/src/core/sources/add-source',
  'common/client/ui-core/src/core/sources/source-places.ts',
  'common/client/ui-core/src/dashboards/toolbar/PdfDialog.tsx',
  'common/client/ui-core/src/dashboards/toolbar/ShareDialog.tsx',
  // The home, the welcome, the sidebar, the menus and the app's pages
  'common/client/app-shell/src/Prompt.tsx',
  'common/client/app-shell/src/prompt',
  'common/client/app-shell/src/Upcoming.tsx',
  'common/client/app-shell/src/docs',
  'common/client/app-shell/src/home',
  'common/client/app-shell/src/routes',
  'common/client/app-shell/src/sidebar',
  'common/client/ui-core/src/core/bundles/BundleOverlays.tsx',
  'common/client/ui-core/src/core/bundles/FirstSaveWarning.tsx',
  'common/client/ui-core/src/core/bundles/WorkspaceButtons.tsx',
  'common/client/ui-core/src/core/common/ActionCard.tsx',
  'common/client/ui-core/src/core/layouts/main-layout/drawers/DrawerResizer.tsx',
  'common/client/ui-core/src/core/layouts/main-layout/drawers/SideDrawer.tsx',
  'common/client/ui-core/src/core/layouts/main-layout/header/MainHeader.tsx',
  'common/client/ui-core/src/core/layouts/main-layout/shell-slots',
  'common/client/ui-core/src/core/layouts/main-layout/ShellSlots.tsx',
  'common/client/ui-core/src/core/overlays/AboutContent.tsx',
  'common/client/ui-core/src/core/overlays/KeyboardShortcutsModal.tsx',
  'common/client/ui-core/src/core/overlays/spotlight',
  'common/client/ui-core/src/core/utility-pages',
  'singleuser/client/app/src/SampleCards.tsx',
  'singleuser/client/app/src/SampleError.tsx',
  'singleuser/client/app/src/home',
  'singleuser/client/app/src/hosting-notice.tsx',
  'singleuser/client/app/src/release.tsx',
  'singleuser/client/app/src/routes',
  // Dagboards and bricks
  'common/client/ui-core/src/core/tips',
  'common/client/ui-core/src/dashboards',
  'common/client/ui-core/src/functions',
  'common/client/ui-kit/src/core',
  // The built-in widgets
  'common/client/widgets/src',
  // Notifications, errors, the assistant's panel and the local AI's calls
  'common/client/ui-core/src/core/ai-assistant',
  'common/client/ui-core/src/core/bundles/untrusted/UntrustedPreviewPage.tsx',
  'common/client/ui-core/src/core/common/CommonForm/components/FormField.tsx',
  'common/client/ui-core/src/core/common/CommonForm/components/inputs',
  'common/client/ui-core/src/core/layouts/main-layout/drawers/MenuToggle.tsx',
  'singleuser/client/app/src/account-sign-in',
  'singleuser/client/app/src/local-ai',
  'singleuser/client/app/src/mcp-app/CallPanel.tsx',
  // Restore from a backup, Import from a repo or folder, the shared link's page, a source's update
  // and the library banners, which the extracted pages open
  'common/client/ui-core/src/core/bundles/BundleContents.tsx',
  'common/client/ui-core/src/core/bundles/ConflictsChoice.tsx',
  'common/client/ui-core/src/core/bundles/ImportBundleModal.tsx',
  'common/client/ui-core/src/core/bundles/Missing.tsx',
  'common/client/ui-core/src/core/bundles/PreviewParts.tsx',
  'common/client/ui-core/src/core/bundles/WidgetPackages.tsx',
  'common/client/ui-core/src/core/bundles/bundle-preview.ts',
  'common/client/ui-core/src/core/bundles/restore',
  'common/client/ui-core/src/core/bundles/sources/AddSourceModal.tsx',
  'common/client/ui-core/src/core/bundles/sources/OpenLinkPage.tsx',
  'common/client/ui-core/src/core/bundles/sources/update',
  'common/client/ui-core/src/core/bundles/sources/UpdateSourceModal.tsx',
  'common/client/ui-core/src/core/sources/LibrariesBanner.tsx',
  'common/client/ui-core/src/core/sources/LibraryNoteBanner.tsx',
  'common/client/ui-core/src/core/sources/NeededLibrariesBanner.tsx',
  'common/client/ui-core/src/core/sources/PinnedBrickBanner.tsx',
  'common/client/ui-core/src/core/sources/SourceUpdateDialog.tsx',
  'common/client/ui-core/src/core/sources/source-update',
  'singleuser/client/app/src/mcp-app/CantRunHere.tsx',
  'singleuser/client/app/src/mcp-app/main.tsx',
];

/** The props whose text the user reads. */
export const TEXT_PROPS = ['label', 'description', 'title', 'placeholder', 'aria-label'];

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** @param {string} text */
const words = (text) => /\p{L}/u.test(text);

/**
 * A node of ESTree or JSX, as much of one as the rule reads.
 * @typedef {{ type: string, value?: unknown, quasis?: { value: { cooked?: string | null } }[], name?: { type: string, name?: unknown }, expression?: Node }} Node
 */

/** @type {import('eslint').Rule.RuleModule} */
const noLiteralText = {
  meta: {
    type: 'problem',
    docs: { description: 'Text the user reads goes through t() in the areas already extracted' },
    schema: [{ type: 'object', properties: { areas: { type: 'array', items: { type: 'string' } } }, additionalProperties: false }],
    messages: { text: 'Wrap "{{text}}" in t(), as this area\'s text is translated' },
  },
  create(context) {
    /** @type {{ areas?: string[] }} */
    const { areas = EXTRACTED } = context.options[0] ?? {};
    const path = relative(ROOT, context.filename).split('\\').join('/');
    // A test's own text is the test's, not the app's
    if (/\.test\.[jt]sx?$/.test(path)) return {};
    if (!areas.some((area) => path === area || path.startsWith(area.endsWith('/') ? area : `${area}/`))) return {};
    /** @param {Node} node @param {string} text */
    const report = (node, text) => context.report({ node: /** @type {import('eslint').Rule.Node} */ (/** @type {unknown} */ (node)), messageId: 'text', data: { text: text.trim().slice(0, 40) } });
    /** @param {Node | null | undefined} node */
    const literal = (node) => {
      if (node?.type === 'Literal' && typeof node.value === 'string' && words(node.value)) report(node, node.value);
      const quasis = node?.type === 'TemplateLiteral' ? (node.quasis ?? []).map((quasi) => quasi.value.cooked ?? '') : [];
      if (node && quasis.some(words)) report(node, quasis.join('…'));
    };
    // JSX's nodes aren't in ESTree's types, so the handlers take the rule's own Node
    /** @type {Record<string, (node: Node) => void>} */
    const handlers = {
      JSXText(node) {
        if (typeof node.value === 'string' && words(node.value)) report(node, node.value);
      },
      JSXAttribute(node) {
        const value = /** @type {Node | null} */ (node.value);
        if (node.name?.type !== 'JSXIdentifier' || !TEXT_PROPS.includes(String(node.name.name))) return;
        literal(value?.type === 'JSXExpressionContainer' ? value.expression : value);
      },
      'JSXElement > JSXExpressionContainer, JSXFragment > JSXExpressionContainer'(node) {
        literal(node.expression);
      },
    };
    return /** @type {import('eslint').Rule.RuleListener} */ (handlers);
  },
};

export default { rules: { 'no-literal-text': noLiteralText } };
