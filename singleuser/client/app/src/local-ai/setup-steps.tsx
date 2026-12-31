// The parts that Settings → AI's ways are made of, so that each way reads as a few numbered steps
// with a link or a button to act on, rather than a paragraph to follow: the numbered steps, a field
// with Copy for a URL or a command, a button that opens another app or site, and the link to the
// docs' step-by-step guide.
import { Anchor, Box, Button, CopyButton, Group, Text, TextInput, ThemeIcon } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import type { ReactNode } from 'react';

/** Numbered steps, as an ordered list. */
export function Steps({ children }: { children: ReactNode }) {
  return (
    <Box component="ol" m={0} p={0} style={{ listStyle: 'none', display: 'grid', gap: 14 }}>
      {children}
    </Box>
  );
}

/** One step: its number, filled once the step is done, its title and what it holds, which a step not reached yet dims. */
export function Step({ n, title, done, waiting, children }: { n: number; title: ReactNode; done?: boolean; waiting?: boolean; children?: ReactNode }) {
  return (
    <Box component="li" style={{ display: 'grid', gridTemplateColumns: '24px minmax(0, 1fr)', columnGap: 12, opacity: waiting ? 0.55 : 1 }}>
      <ThemeIcon size={24} radius="xl" variant={done ? 'filled' : 'light'} aria-hidden>
        <Text component="span" fz={12} fw={700} lh={1}>
          {n}
        </Text>
      </ThemeIcon>
      <Box style={{ minWidth: 0 }}>
        <Text fz={14} fw={600} lh="24px">
          {title}
        </Text>
        {children !== undefined && <Box mt={6}>{children}</Box>}
      </Box>
    </Box>
  );
}

/** A value to copy, such as a URL or a command, in a read-only field with Copy. */
export function CopyField({ value, label, mono, testId }: { value: string; label: string; mono?: boolean; testId?: string }) {
  return (
    <Group gap="xs" align="center" wrap="nowrap">
      <TextInput
        aria-label={label}
        value={value}
        readOnly
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
        style={{ flex: 1, minWidth: 0 }}
        styles={mono ? { input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 13 } } : undefined}
        data-testid={testId}
      />
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Button
            size="sm"
            variant={copied ? 'light' : 'default'}
            onClick={copy}
            leftSection={<CustomIconWrapper icon={copied ? 'tabler:check' : 'tabler:copy'} size="xs" />}
          >
            {copied ? t('Copied') : t('Copy')}
          </Button>
        )}
      </CopyButton>
    </Group>
  );
}

/** A button that opens another site, or an app through its link, in a new tab. */
export function OpenButton({ href, children, testId, download }: { href: string; children: ReactNode; testId?: string; download?: boolean }) {
  const web = href.startsWith('https:');
  return (
    <Button
      component="a"
      href={href}
      {...(web && !download && { target: '_blank', rel: 'noopener noreferrer' })}
      size="sm"
      variant="light"
      rightSection={<CustomIconWrapper icon={download ? 'tabler:download' : 'tabler:external-link'} size="xs" />}
      data-testid={testId}
    >
      {children}
    </Button>
  );
}

/** A short line under a step's control. */
export function Hint({ children }: { children: ReactNode }) {
  return (
    <Text size="xs" c="dimmed" mt={6} lh={1.5}>
      {children}
    </Text>
  );
}

/** How a connection is doing, which its dot's colour says too. */
export type Tone = 'ok' | 'busy' | 'warn' | 'error';

const TONE_COLOR: Record<Tone, string> = {
  ok: 'var(--mantine-color-green-6)',
  busy: 'var(--mantine-color-blue-5)',
  warn: 'var(--mantine-color-yellow-6)',
  error: 'var(--mantine-color-red-6)',
};

/** A connection's state, beside a dot of its tone. */
export function StatusLine({ tone, children, testId, state }: { tone: Tone; children: ReactNode; testId?: string; state?: string }) {
  return (
    <Group gap={8} wrap="nowrap" align="flex-start" mt={8}>
      <Box w={8} h={8} mt={7} style={{ flex: 'none', borderRadius: '50%', background: TONE_COLOR[tone] }} aria-hidden />
      <Text size="sm" lh={1.5} c={tone === 'error' ? 'red' : undefined} data-testid={testId} data-state={state}>
        {children}
      </Text>
    </Group>
  );
}

/** The link to the docs' step-by-step guide for a way. */
export function GuideLink({ href }: { href: string }) {
  return (
    <Anchor href={href} target="_blank" rel="noopener noreferrer" size="sm" w="fit-content">
      <Group gap={4} wrap="nowrap" component="span">
        <CustomIconWrapper icon="tabler:book" size="xs" />
        <span>{t('Step-by-step guide')}</span>
      </Group>
    </Anchor>
  );
}
