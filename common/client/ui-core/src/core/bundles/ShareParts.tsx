// The parts the Share dialog and Share via git have in common, in the look of Make's dialog:
// the title beside its icon on a tinted tile, the ways to share as cards with an icon, a short title
// and one line, the chosen one's details under them, and where the dagboard is kept as a row with
// its icon. The icons are the app's own, from its subset, so nothing is fetched to show them.
import type { ReactNode } from 'react';
import {
  Group,
  Radio,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import CustomRadioGroup from '@microquant/ui-kit/core/custom/CustomRadioGroup.tsx';

// The app's border and tint where the shell has them, else Mantine's
const BORDER = 'var(--app-control-border, var(--mantine-color-default-border))';
const TINT = 'var(--app-tint, var(--mantine-primary-color-light))';
const PRIMARY = 'var(--mantine-primary-color-filled)';

/** A dialog's title, beside its icon on a tinted tile, as Make's is. */
export function ShareTitle({ icon, title }: { icon: string; title: string }) {
  return (
    <Group gap={12} wrap="nowrap" component="span">
      <ThemeIcon size={36} radius={10} variant="light" aria-hidden>
        <CustomIconWrapper icon={icon} size="sm" />
      </ThemeIcon>
      <Text component="span" fz={19} fw={700} lh={1.3}>
        {title}
      </Text>
    </Group>
  );
}

/** A way to share, as its card shows it. */
export interface ShareWay<K extends string> {
  value: K;
  icon: string;
  title: string;
  /** Its one line. */
  hint: string;
}

/**
 * The ways, as a row of cards, one under another on a phone, of which `value` is chosen, and under
 * them `children`, the chosen one's details.
 */
export function WayCards<K extends string>({
  label,
  ways,
  value,
  onChange,
  children,
}: {
  label: string;
  ways: ShareWay<K>[];
  value: K;
  onChange: (value: K) => void;
  children: ReactNode;
}) {
  return (
    <Stack gap="md">
      <CustomRadioGroup
        value={value}
        onChange={(chosen) => onChange(chosen as K)}
        aria-label={label}
      >
        <SimpleGrid cols={{ base: 1, xs: ways.length }} spacing={10}>
          {ways.map((way) => {
            const checked = way.value === value;
            return (
              <Radio.Card
                key={way.value}
                value={way.value}
                data-way={way.value}
                p="12px 14px"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  borderRadius: 12,
                  borderColor: checked ? PRIMARY : BORDER,
                  backgroundColor: checked ? TINT : undefined,
                }}
              >
                <Group gap={12} wrap="nowrap" align="flex-start">
                  <ThemeIcon
                    size={32}
                    radius={9}
                    variant={checked ? 'filled' : 'light'}
                    aria-hidden
                    style={{ flexShrink: 0 }}
                  >
                    <CustomIconWrapper icon={way.icon} size="sm" />
                  </ThemeIcon>
                  <Stack gap={2}>
                    <Text component="span" fz={14} fw={650} lh={1.3}>
                      {way.title}
                    </Text>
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
      {children}
    </Stack>
  );
}

/** Where the dagboard is kept, beside its icon, with one line on who its link opens it for. */
export function PlaceRow({
  icon,
  place,
  line,
  testId,
}: {
  icon: string;
  place: ReactNode;
  line?: ReactNode;
  testId?: string;
}) {
  return (
    <Group
      gap={12}
      wrap="nowrap"
      align="flex-start"
      p="10px 12px"
      style={{ border: `1px solid ${BORDER}`, borderRadius: 12 }}
      data-testid={testId}
    >
      <ThemeIcon
        size={32}
        radius={9}
        variant="light"
        aria-hidden
        style={{ flexShrink: 0 }}
      >
        <CustomIconWrapper icon={icon} size="sm" />
      </ThemeIcon>
      <Stack gap={2} miw={0}>
        <Text fz={14} fw={600} lh={1.3} style={{ overflowWrap: 'anywhere' }}>
          {place}
        </Text>
        {line && (
          <Text fz={12.5} lh={1.4} c="dimmed">
            {line}
          </Text>
        )}
      </Stack>
    </Group>
  );
}
