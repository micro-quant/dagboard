// Settings → AI, the app's section of ui-core's Settings dialog: the ways to use AI with
// dagboard.ai, as a choice of one, since one is enough, with the chosen way's settings under it.
// Claude on the web or the phone comes first, recommended, as it uses the person's own Claude
// subscription and needs nothing installed: AI apps on the internet reach this tab through
// dagboard.ai's hosted relay (local-ai/RemoteAiSettings.tsx). Then an AI app on this computer,
// through the MCP server there (local-ai/), with the account service's hosted connector where the
// build has one; then the AI built into dagboard.ai, which the assistant, the conversion and Make
// use: AI credits or an own key, and the model (app-shell's link-ai.tsx), with the AI calls since
// the app opened, to download. The first two show only once the MCP server is on npm (flags.ts),
// and the first only where the build names a hosted relay.
// The way picked last opens first; before any pick, the way already in use, else the recommended
// one. Opened at a part, by its id or by the ids of the sections it replaced, Link AI and AI
// clients, it shows that way.
import { Badge, Box, Code, Group, Radio, SimpleGrid, Stack, Text } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import CustomRadioGroup from '@microquant/ui-kit/core/custom/CustomRadioGroup.tsx';
import { AI_SOURCE_PART, AiSourceSettings, useAiLinked, useAiStatus } from '@microquant/app-shell/link-ai.tsx';
import { lazyPart } from '@microquant/ui-core/core/common/lazy-part.tsx';
import type { SettingsSection } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { settingsPartId } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { SectionIntro, SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { ACCOUNT } from './account/config.ts';
import { localAiOn } from './flags.ts';
import { RELAY_ORIGIN } from './local-ai/relay-origin.ts';
import { LOCAL_AI_KEYS, REMOTE_AI_KEYS } from './local-ai/settings.ts';

// The log of AI calls and each way's settings load when that way shows, so they stay out of the
// app's first load
const AiCallsLog = lazyPart(async () => ({ default: (await import('@microquant/ui-core/core/ai-calls/AiCallsLog.tsx')).AiCallsLog }));
const LocalAiSettings = lazyPart(async () => ({ default: (await import('./local-ai/LocalAiSettings.tsx')).LocalAiSettings }));
const RemoteAiSettings = lazyPart(async () => ({ default: (await import('./local-ai/RemoteAiSettings.tsx')).RemoteAiSettings }));

/** The part with the AI apps on this computer that use dagboard.ai, which `openSettings()` takes. */
export const AI_APPS_PART = 'ai-to-dagboard';

/** The part with the AI apps on the internet, such as Claude on the web and the phone, which `openSettings()` takes. */
export const AI_WEB_PART = 'ai-web-to-dagboard';

/** The hosted connector's URL, on the build's account service, or none without one. */
function hostedConnectorUrl(service: string | undefined = ACCOUNT?.service): string | undefined {
  return service === undefined ? undefined : new URL('/mcp', service).href;
}

/** Where the way last picked is kept, in this browser. */
export const AI_PART_KEY = 'dagboard.settings.ai-part';

/** One of the ways, under the choice: its settings. */
function Part({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <Box component="section" id={settingsPartId(id)} aria-label={title} pt="md" style={{ scrollMarginTop: 8 }}>
      {children}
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

interface Way {
  id: string;
  title: string;
  hint: string;
  recommended?: boolean;
}

/** Whether this browser turned on the AI apps at `key`, as local-ai/settings.ts keeps it. */
function turnedOn(key: string): boolean {
  try {
    return globalThis.localStorage?.getItem(key) === 'on';
  } catch {
    return false;
  }
}

/** The ways this build offers, the recommended one first. */
function waysOffered(): Way[] {
  const apps = localAiOn();
  return [
    ...(apps && RELAY_ORIGIN !== null
      ? [{ id: AI_WEB_PART, title: t('Claude on the web or your phone'), hint: t('Uses your Claude subscription. Nothing to install.'), recommended: true }]
      : []),
    ...(apps ? [{ id: AI_APPS_PART, title: t('An AI app on this computer'), hint: t('Claude Desktop, Claude Code and other AI apps, through dagboard.ai’s MCP server.') }] : []),
    { id: AI_SOURCE_PART, title: t('AI built into dagboard.ai'), hint: t('AI credits or your own API key, paid for each use.') },
  ];
}

/** The way to show before any pick: the one already in use, else the first, the recommended one. */
function wayInUse(ways: Way[], linked: boolean): string {
  const offered = (id: string) => ways.some((way) => way.id === id);
  if (offered(AI_WEB_PART) && turnedOn(REMOTE_AI_KEYS.on)) return AI_WEB_PART;
  if (offered(AI_APPS_PART) && turnedOn(LOCAL_AI_KEYS.on)) return AI_APPS_PART;
  if (linked) return AI_SOURCE_PART;
  return ways[0]!.id;
}

/** The choice of one way, as cards. */
function WayChoice({ ways, value, onChange }: { ways: Way[]; value: string; onChange: (id: string) => void }) {
  return (
    <CustomRadioGroup value={value} onChange={onChange} aria-label={t('How do you want to use AI?')}>
      <SimpleGrid cols={{ base: 1, sm: ways.length }} spacing={10}>
        {ways.map((way) => {
          const checked = way.id === value;
          return (
            <Radio.Card
              key={way.id}
              value={way.id}
              data-way={way.id}
              p="12px 14px"
              radius="md"
              style={{
                borderColor: checked ? 'var(--mantine-primary-color-filled)' : undefined,
                backgroundColor: checked ? 'var(--mantine-primary-color-light)' : undefined,
              }}
            >
              <Group gap={10} wrap="nowrap" align="flex-start">
                <Radio.Indicator mt={2} />
                <Stack gap={4}>
                  <Text component="span" fz={14} fw={650} lh={1.3}>
                    {way.title}
                  </Text>
                  {way.recommended === true && (
                    <Badge size="xs" variant="light" w="fit-content" data-testid="ai-way-recommended">
                      {t('Recommended')}
                    </Badge>
                  )}
                  <Text component="span" fz={12.5} lh={1.4} c="dimmed">
                    {way.hint}
                  </Text>
                </Stack>
              </Group>
            </Radio.Card>
          );
        })}
      </SimpleGrid>
    </CustomRadioGroup>
  );
}

function AiSettings({ part }: { part?: string }) {
  const connector = hostedConnectorUrl();
  const linked = useAiLinked();
  const ways = waysOffered();
  const [picked, setPicked] = useLocalStorage<string>({ key: AI_PART_KEY, defaultValue: '', getInitialValueInEffect: false });
  // The part asked for, until the user picks a way
  const [asked, setAsked] = useState(part);
  useEffect(() => setAsked(part), [part]);
  // The way in use when the section opened, once the AI's status is read, which stays while it's
  // open, so a change in it, such as a key removed, doesn't swap the settings under the user
  const [first, setFirst] = useState<string>();
  useEffect(() => {
    if (linked !== undefined) setFirst((was) => was ?? wayInUse(ways, linked.linked));
  }, [linked, ways]);
  const wanted = asked ?? picked;
  const shown = ways.find((way) => way.id === wanted) ?? ways.find((way) => way.id === first);
  if (shown === undefined) {
    return null;
  }
  return (
    <Stack gap={0}>
      <SectionIntro>{t('Pick one way to use AI with dagboard.ai. One is enough, and you can switch at any time.')}</SectionIntro>
      {ways.length > 1 && (
        <WayChoice
          ways={ways}
          value={shown.id}
          onChange={(id) => {
            setAsked(undefined);
            setPicked(id);
          }}
        />
      )}
      <Part key={shown.id} id={shown.id} title={shown.title}>
        {shown.id === AI_SOURCE_PART && (
          <>
            <AiSourceSettings />
            <Suspense fallback={null}>
              <AiCallsLog />
            </Suspense>
          </>
        )}
        {shown.id === AI_APPS_PART && (
          <>
            <Suspense fallback={null}>
              <LocalAiSettings />
            </Suspense>
            {connector !== undefined && <HostedConnector url={connector} />}
          </>
        )}
        {shown.id === AI_WEB_PART && (
          <Suspense fallback={null}>
            <RemoteAiSettings />
          </Suspense>
        )}
      </Part>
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
  parts: {
    'link-ai': AI_SOURCE_PART, 'ai-clients': AI_APPS_PART, [AI_SOURCE_PART]: AI_SOURCE_PART, [AI_APPS_PART]: AI_APPS_PART, [AI_WEB_PART]: AI_WEB_PART,
  },
  useStatus: useAiStatus,
  Component: AiSettings,
};
