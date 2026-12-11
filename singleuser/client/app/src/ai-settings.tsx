// Settings → AI, the app's section of ui-core's Settings dialog, in two parts, as two tabs that
// show one at a time, the last one picked first. "Use AI in dagboard.ai" is the AI that the
// assistant, the conversion and Make use: AI credits or an own key, and the model (app-shell's
// link-ai.tsx), then the AI calls since the app opened, with what each cost, to download. "Use dagboard.ai from an AI app" says only that it's coming soon, naming no AI app,
// until the MCP server is on npm (flags.ts). Then it holds the AI apps that use dagboard.ai through
// MCP: the local ones, through the MCP server on the user's computer (local-ai/), the ones on the
// internet, such as Claude on the web and on the phone, through dagboard.ai's hosted relay to this
// tab, and the hosted connector in the account service, where the build has one.
// Opened at a part, by its id or by the ids of the two sections it replaced, Link AI and AI
// clients, it shows that part's tab.
import { Box, Code, Stack, Tabs, Text } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { AI_SOURCE_PART, AiSourceSettings, useAiStatus } from '@microquant/app-shell/link-ai.tsx';
import { lazyPart } from '@microquant/ui-core/core/common/lazy-part.tsx';
import type { SettingsSection } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { settingsPartId } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { SectionIntro, SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { ACCOUNT } from './account/config.ts';
import { localAiOn } from './flags.ts';

// The log of AI calls loads when the AI settings open, and the local AI apps' settings when their tab
// shows, so they stay out of the app's first load
const AiCallsLog = lazyPart(async () => ({ default: (await import('@microquant/ui-core/core/ai-calls/AiCallsLog.tsx')).AiCallsLog }));
const LocalAiSettings = lazyPart(async () => ({ default: (await import('./local-ai/LocalAiSettings.tsx')).LocalAiSettings }));
const RemoteAiSettings = lazyPart(async () => ({ default: (await import('./local-ai/RemoteAiSettings.tsx')).RemoteAiSettings }));

/** The part with the AI apps that use dagboard.ai, which `openSettings()` takes. */
export const AI_APPS_PART = 'ai-to-dagboard';

/** The hosted connector's URL, on the build's account service, or none without one. */
function hostedConnectorUrl(service: string | undefined = ACCOUNT?.service): string | undefined {
  return service === undefined ? undefined : new URL('/mcp', service).href;
}

/** Where the tab last picked is kept, in this browser. */
export const AI_PART_KEY = 'dagboard.settings.ai-part';

/** One of the section's parts, in its tab: its line, then its settings. */
function Part({ id, title, text, children }: { id: string; title: string; text: string; children?: ReactNode }) {
  return (
    <Box component="section" id={settingsPartId(id)} aria-label={title} pt="md" style={{ scrollMarginTop: 8 }}>
      <Text size="sm" c="dimmed" mb="sm">
        {text}
      </Text>
      {children}
    </Box>
  );
}

/** The AI apps' part before the MCP server is on npm. */
function AiAppsComingSoon({ title }: { title: string }) {
  return (
    <Box component="section" id={settingsPartId(AI_APPS_PART)} aria-label={title} pt="md" style={{ scrollMarginTop: 8 }}>
      <Text size="sm" c="dimmed" data-testid="local-ai" data-coming-soon="">
        {t('Coming soon')}
      </Text>
    </Box>
  );
}

/** Claude's and ChatGPT's connector, which the account service serves. */
function HostedConnector({ url }: { url: string }) {
  return (
    <SettingsGroup>
      <Stack gap={4} data-testid="hosted-connector">
        <Text size="sm" fw={600}>
          {t('Hosted connector')}
        </Text>
        <Text size="xs" c="dimmed">
          {tNodes("For Claude and ChatGPT. Add {url} as a custom connector in the app's settings, then sign in. Needs a dagboard.ai account.", {
            url: <Code>{url}</Code>,
          })}
        </Text>
      </Stack>
    </SettingsGroup>
  );
}

function AiSettings({ part }: { part?: string }) {
  const connector = hostedConnectorUrl();
  const [picked, setPicked] = useLocalStorage<string>({ key: AI_PART_KEY, defaultValue: AI_SOURCE_PART, getInitialValueInEffect: false });
  // The part asked for, until the user picks a tab
  const [asked, setAsked] = useState(part);
  useEffect(() => setAsked(part), [part]);
  const wanted = asked ?? picked;
  const shown = wanted === AI_APPS_PART ? AI_APPS_PART : AI_SOURCE_PART;
  const parts = [
    { id: AI_SOURCE_PART, title: t('Use AI in dagboard.ai') },
    { id: AI_APPS_PART, title: t('Use dagboard.ai from an AI app') },
  ];
  return (
    <Stack gap={0}>
      <SectionIntro>{t('The AI that dagboard.ai uses, and the AI apps that use dagboard.ai.')}</SectionIntro>
      <Tabs
        value={shown}
        onChange={(value) => {
          if (value === null) return;
          setAsked(undefined);
          setPicked(value);
        }}
        keepMounted={false}
        // Side by side on a phone too, each label on two lines there
        styles={{ list: { flexWrap: 'nowrap' }, tab: { whiteSpace: 'normal' } }}
      >
        <Tabs.List grow>
          {parts.map(({ id, title }) => (
            <Tabs.Tab key={id} value={id}>
              {title}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={AI_SOURCE_PART}>
          <Part id={AI_SOURCE_PART} title={parts[0]!.title} text={t('For the assistant, the conversion and Make.')}>
            <AiSourceSettings />
            <Suspense fallback={null}>
              <AiCallsLog />
            </Suspense>
          </Part>
        </Tabs.Panel>
        <Tabs.Panel value={AI_APPS_PART}>
          {localAiOn() ? (
            <Part id={AI_APPS_PART} title={parts[1]!.title} text={t('AI apps that use dagboard.ai, through MCP.')}>
              <Suspense fallback={null}>
                <LocalAiSettings />
                <RemoteAiSettings />
              </Suspense>
              {connector !== undefined && <HostedConnector url={connector} />}
            </Part>
          ) : (
            <AiAppsComingSoon title={parts[1]!.title} />
          )}
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

export const AI_SETTINGS: SettingsSection = {
  id: 'ai',
  get label() {
    return t('AI');
  },
  icon: 'tabler:cpu',
  // The sections it replaced
  parts: { 'link-ai': AI_SOURCE_PART, 'ai-clients': AI_APPS_PART, [AI_SOURCE_PART]: AI_SOURCE_PART, [AI_APPS_PART]: AI_APPS_PART },
  useStatus: useAiStatus,
  Component: AiSettings,
};
