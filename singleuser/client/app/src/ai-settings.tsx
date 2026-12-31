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
// The Set up AI dialog, which Make, the prompt's Go, Add a file and the conversion open while no
// AI is set up, offers the same choice and opens on the same way, so the two places read as one:
// a first visit there learns of Claude on the web too, not only of credits and keys. Its built-in
// AI has the flow's own buttons, and its AI apps say that the app builds from its own chat, since
// a prompt typed in dagboard.ai needs the AI built into it. Opened with a provider, as from the
// dagboard.ai site, it shows the built-in AI.
import { Badge, Box, Button, Flex, Group, Radio, SimpleGrid, Stack, Text, ThemeIcon } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import CustomRadioGroup from '@microquant/ui-kit/core/custom/CustomRadioGroup.tsx';
import { AI_SOURCE_PART, AiSourceSettings, useAiLinked, useAiStatus } from '@microquant/app-shell/link-ai.tsx';
import { AiSetupDialogForm } from '@microquant/app-shell/link-ai/AiSetup.tsx';
import { AiSourceForm } from '@microquant/app-shell/link-ai/AiSourceForm.tsx';
import { lazyPart } from '@microquant/ui-core/core/common/lazy-part.tsx';
import type { AssistantSetupFormProps, SettingsSection } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { settingsPartId } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { SectionIntro, SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { ACCOUNT } from './account/config.ts';
import { localAiOn } from './flags.ts';
import { RELAY_ORIGIN } from './local-ai/relay-origin.ts';
import { LOCAL_AI_KEYS, REMOTE_AI_KEYS } from './local-ai/settings.ts';
import { CopyField, Hint } from './local-ai/setup-steps.tsx';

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
      <Stack gap={6} data-testid="hosted-connector">
        <Text size="sm" fw={600}>
          {t('Or use the hosted connector')}
        </Text>
        <CopyField value={url} label={t('Hosted connector')} />
        <Hint>{t('For Claude and ChatGPT: add it as a custom connector, then sign in. Needs a dagboard.ai account.')}</Hint>
      </Stack>
    </SettingsGroup>
  );
}

interface Way {
  id: string;
  title: string;
  hint: string;
  icon: string;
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
      ? [{ id: AI_WEB_PART, title: t('Claude on the web or phone'), hint: t('Uses your Claude plan. Nothing to install.'), icon: 'tabler:world', recommended: true }]
      : []),
    ...(apps ? [{ id: AI_APPS_PART, title: t('AI app on this computer'), hint: t('Claude Desktop, Claude Code, Cursor and more.'), icon: 'tabler:device-desktop' }] : []),
    { id: AI_SOURCE_PART, title: t('Built-in AI'), hint: t('Your own API key, or AI credits.'), icon: 'tabler:sparkles' },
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

/** The choice of one way, as cards: each with its icon, its name and a line, and the recommended one marked. */
function WayChoice({ ways, value, onChange }: { ways: Way[]; value: string; onChange: (id: string) => void }) {
  return (
    <CustomRadioGroup value={value} onChange={onChange} aria-label={t('How do you want to use AI?')}>
      <SimpleGrid cols={{ base: 1, sm: ways.length }} spacing={10} pt={ways.some((way) => way.recommended) ? 8 : 0}>
        {ways.map((way) => {
          const checked = way.id === value;
          return (
            <Radio.Card
              key={way.id}
              value={way.id}
              data-way={way.id}
              p="14px 14px 12px"
              radius="md"
              style={{
                // A button centres what it holds: the cards' content starts at their top, as in the others
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'flex-start',
                textAlign: 'start',
                position: 'relative',
                overflow: 'visible',
                borderColor: checked ? 'var(--mantine-primary-color-filled)' : undefined,
                boxShadow: checked ? '0 0 0 1px var(--mantine-primary-color-filled)' : undefined,
                backgroundColor: checked ? 'var(--mantine-primary-color-light)' : undefined,
              }}
            >
              {way.recommended === true && (
                <Badge size="xs" variant="filled" pos="absolute" top={-8} right={12} data-testid="ai-way-recommended">
                  {t('Recommended')}
                </Badge>
              )}
              {/* Beside its icon on a phone, where the cards stack, and under it where they're side by side */}
              <Flex gap={{ base: 12, sm: 8 }} direction={{ base: 'row', sm: 'column' }} align="flex-start">
                <ThemeIcon size={32} radius={9} variant={checked ? 'filled' : 'light'} style={{ flex: 'none' }} aria-hidden>
                  <CustomIconWrapper icon={way.icon} size="sm" />
                </ThemeIcon>
                <Stack gap={2} style={{ minWidth: 0 }}>
                  <Text component="span" fz={14} fw={650} lh={1.3}>
                    {way.title}
                  </Text>
                  <Text component="span" fz={12.5} lh={1.4} c="dimmed">
                    {way.hint}
                  </Text>
                </Stack>
              </Flex>
            </Radio.Card>
          );
        })}
      </SimpleGrid>
    </CustomRadioGroup>
  );
}

/**
 * The ways this build offers, the one to show and the pick, which Settings → AI and the Set up AI
 * dialog share: `part` asked for, until the user picks; else the way picked last; else the way in
 * use when it first showed.
 */
function useWays(part: string | undefined) {
  const linked = useAiLinked();
  const ways = waysOffered();
  const [picked, setPicked] = useLocalStorage<string>({ key: AI_PART_KEY, defaultValue: '', getInitialValueInEffect: false });
  // The part asked for, until the user picks a way
  const [asked, setAsked] = useState(part);
  useEffect(() => setAsked(part), [part]);
  // The way in use when it first showed, once the AI's status is read, which stays while it shows,
  // so a change in it, such as a key removed, doesn't swap the settings under the user
  const [first, setFirst] = useState<string>();
  useEffect(() => {
    if (linked !== undefined) setFirst((was) => was ?? wayInUse(ways, linked.linked));
  }, [linked, ways]);
  const wanted = asked ?? picked;
  const shown = ways.find((way) => way.id === wanted) ?? ways.find((way) => way.id === first);
  const pick = (id: string) => {
    setAsked(undefined);
    setPicked(id);
  };
  return { ways, shown, pick };
}

/** An AI app's way: on this computer, through the MCP server there, or on the internet, through the hosted relay. */
function AiAppWay({ id }: { id: string }) {
  const connector = hostedConnectorUrl();
  if (id === AI_WEB_PART) {
    return (
      <Suspense fallback={null}>
        <RemoteAiSettings />
      </Suspense>
    );
  }
  return (
    <>
      <Suspense fallback={null}>
        <LocalAiSettings />
      </Suspense>
      {connector !== undefined && <HostedConnector url={connector} />}
    </>
  );
}

const waysIntro = () => t('Pick one way. You can switch at any time.');

function AiSettings({ part }: { part?: string }) {
  const { ways, shown, pick } = useWays(part);
  if (shown === undefined) {
    return null;
  }
  return (
    <Stack gap={0}>
      <SectionIntro>{waysIntro()}</SectionIntro>
      {ways.length > 1 && <WayChoice ways={ways} value={shown.id} onChange={pick} />}
      <Part key={shown.id} id={shown.id} title={shown.title}>
        {shown.id === AI_SOURCE_PART ? (
          <>
            <AiSourceSettings />
            <Suspense fallback={null}>
              <AiCallsLog />
            </Suspense>
          </>
        ) : (
          <AiAppWay id={shown.id} />
        )}
      </Part>
    </Stack>
  );
}

/**
 * The Set up AI dialog's form: the same choice of ways as Settings → AI, with the chosen way's
 * settings under it. The built-in AI's form has the flow's two buttons. An AI app's way says what
 * to do next and keeps the flow's other button. A build that offers the built-in AI alone shows its
 * form alone.
 */
export function AiSetupWaysForm(props: AssistantSetupFormProps) {
  const { ways, shown, pick } = useWays(props.initialVendor === undefined ? undefined : AI_SOURCE_PART);
  if (ways.length === 1) {
    return <AiSetupDialogForm {...props} />;
  }
  if (shown === undefined) {
    return null;
  }
  return (
    <Stack gap="md">
      <Text c="dimmed" lh={1.55}>
        {waysIntro()}
      </Text>
      <WayChoice ways={ways} value={shown.id} onChange={pick} />
      <Box key={shown.id} component="section" aria-label={shown.title} data-testid="ai-setup-way" data-shown-way={shown.id}>
        {shown.id === AI_SOURCE_PART ? (
          // The choice above says what to pick, so the form needs no intro of its own
          <AiSourceForm {...props} />
        ) : (
          <Stack gap="md">
            <AiAppWay id={shown.id} />
            <Text size="sm" c="dimmed" lh={1.5}>
              {t('Then ask your AI app for a dagboard, and it builds it in this tab. Prompts typed in dagboard.ai need the built-in AI.')}
            </Text>
            <Group justify="flex-end">
              <Button variant="default" size="md" h={48} radius={12} fw={550} onClick={props.onDismiss}>
                {props.dismiss}
              </Button>
            </Group>
          </Stack>
        )}
      </Box>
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
