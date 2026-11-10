// A legal document of microQuant's, at /legal/<path>, one of the edition's (its `learnMore`
// slot's), which Learn more, About and the single-user app's Settings → Privacy open: its
// Termly document, as microquant.io shows it, in a frame, with a link that opens it on Termly, and
// the other documents under it. The frame is credentialless, with no cookies or storage of
// Termly's, and sandboxed to its own scripts and the links it opens. A cross-origin isolated page,
// such as the single-user app's, can frame Termly only in a credentialless frame, so in a browser
// without them, such as Firefox and Safari, it has the link alone, as a button. A page that isn't
// isolated, such as studio's, frames it in every browser. It loads lazily, so the home stays light.
import { t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { Anchor, Button, Group, Text } from '@mantine/core';
import { legalPage, type LegalDocument } from '@microquant/contracts/legal';
import { useEditionName } from '@microquant/ui-core/core/appearance/AppearanceProvider.tsx';
import { useShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import NotFoundPage from '@microquant/ui-core/core/utility-pages/NotFoundPage.tsx';
import { Link, useParams } from '@tanstack/react-router';
import { AppPage } from './AppPage.tsx';

/**
 * Whether this page can frame a Termly document. Any page can that isn't cross-origin isolated. An
 * isolated one can frame only a page that opts in with its own embedder policy, which Termly's
 * don't, or a credentialless frame, which loads with no cookies or storage, and which only Chromium
 * has.
 */
const canFrameTermly = (): boolean =>
  globalThis.crossOriginIsolated !== true || 'credentialless' in HTMLIFrameElement.prototype;

// What the document's frame may do: run Termly's own scripts in Termly's origin, and open its links
// in a new tab, outside the sandbox
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';

// As tall as most of the window, on white, which Termly's documents expect, as on the site
const FRAME_STYLE = {
  display: 'block', width: '100%', height: '75vh', minHeight: 480, border: '1px solid var(--mantine-color-default-border)', borderRadius: 8, background: '#ffffff',
} as const;

/** Termly's document, in a frame as tall as most of the window, or a button that opens it. */
function LegalFrame({ legal }: { legal: LegalDocument }) {
  const open = (
    <Anchor href={legal.document} target="_blank" rel="noopener">
      {t('open it on Termly')}
    </Anchor>
  );
  if (!canFrameTermly()) {
    return (
      <Group gap={12} data-testid="legal-link">
        <Text>{t("This browser can't show the {document} inside the app.", { document: legal.title })}</Text>
        <Button component="a" href={legal.document} target="_blank" rel="noopener">
          {t('Open it on Termly')}
        </Button>
      </Group>
    );
  }
  return (
    <>
      <iframe
        title={legal.title}
        src={legal.document}
        // React's types don't have the attribute, so it's spread in. React 19 takes it as a boolean
        // attribute, and drops it for an empty string
        {...{ credentialless: true }}
        sandbox={SANDBOX}
        referrerPolicy="no-referrer"
        data-testid="legal-frame"
        style={FRAME_STYLE}
      />
      <Text fz={14} c="dimmed">
        {tNodes("If the document doesn't show, {open}.", { open })}
      </Text>
    </>
  );
}

export default function LegalRoute() {
  const { document: shown } = useParams({ strict: false }) as { document: string };
  const all = useShellSlots().learnMore?.legal ?? [];
  const edition = useEditionName();
  // The edition's router lets only a document's path through
  const legal = all.find(({ path }) => path === shown);
  if (legal === undefined) return <NotFoundPage />;
  return (
    <AppPage
      id="legal-title"
      title={legal.title}
      lead={
        // An edition named microQuant isn't said to be a microQuant product
        edition === undefined || edition === 'microQuant'
          ? t("The app is a microQuant product. This is microQuant's {document}, kept in Termly.", { document: legal.title })
          : t("{edition} is a microQuant product. This is microQuant's {document}, kept in Termly.", { edition, document: legal.title })
      }
      maw={1048}
    >
      <LegalFrame key={legal.path} legal={legal} />
      <Group component="nav" aria-label={t('Legal')} gap={16}>
        {all.filter(({ path }) => path !== legal.path).map(({ path, title }) => (
          <Anchor key={path} component={Link} to={legalPage(path)} fz={14}>
            {title}
          </Anchor>
        ))}
      </Group>
    </AppPage>
  );
}
