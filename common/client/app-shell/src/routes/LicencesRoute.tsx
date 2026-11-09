// Third-party licences, at /licences, which Learn more and About open in place of the raw
// licenses.txt: the charting libraries the build ships, credited at its top, its
// groups, with each package or data file as a row that opens on its text, and a search over their
// names, licences and texts. It reads the file the licenses slot names, and loads lazily.
import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Accordion, Alert, Anchor, Box, Code, List, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import { useShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { accordionValue } from '@microquant/ui-kit/core/utils/accordion-value.ts';
import { useQuery } from '@tanstack/react-query';
import { chartingCredits, entryMatches, parseLicences, type LicenceEntry, type Licences } from '../licences.ts';
import { AppPage } from './AppPage.tsx';

// An entry's id, for its row, which a name and version make unique, and which keeps no space for
// the accordion's ids
const idOf = (group: string, entry: LicenceEntry) => accordionValue(`${group}:${entry.title}`);

// The charting libraries the build ships, by name, with the attribution and link TradingView's
// licence asks for
function Charting({ licences }: { licences: Licences }) {
  const credits = chartingCredits(licences);
  if (credits.length === 0) {
    return null;
  }
  return (
    <Stack component="section" gap={8} aria-labelledby="licences-charting" data-testid="licences-charting">
      <Title order={2} id="licences-charting" fz={20} fw={650}>
        {t('Third-party charting')}
      </Title>
      <Text fz={14}>{t('The charts are drawn with these libraries, whose licences are below.')}</Text>
      <List spacing={6} fz={14}>
        {credits.map((credit) => (
          <List.Item key={credit.name}>
            <Anchor href={credit.href} target="_blank" rel="noopener">
              {credit.name}
            </Anchor>
            {credit.notice !== undefined && (
              <Text fz={13} c="dimmed">
                {credit.notice}
              </Text>
            )}
          </List.Item>
        ))}
      </List>
    </Stack>
  );
}

export default function LicencesRoute() {
  const { licenses } = useShellSlots();
  const [query, setQuery] = useState('');
  // The rows open, whose text alone is drawn
  const [open, setOpen] = useState<string[]>([]);
  const read = useQuery({
    queryKey: ['licences', licenses],
    queryFn: async () => {
      const response = await fetch(licenses!);
      if (!response.ok) {
        throw new Error(`licenses.txt: ${response.status} ${response.statusText}`);
      }
      return parseLicences(await response.text());
    },
    enabled: licenses !== undefined,
    staleTime: Infinity,
    // A file the release has or hasn't
    retry: false,
  });

  const groups = (read.data?.groups ?? [])
    .map((group) => ({ ...group, entries: group.entries.filter((entry) => entryMatches(entry, query)) }))
    .filter((group) => group.entries.length > 0 || (group.intro !== '' && entryMatches({ title: group.title, fields: [], text: group.intro }, query)));

  return (
    <AppPage id="licences-title" title={t('Third-party licences')} lead={read.data?.intro}>
      {licenses === undefined && <Text c="dimmed">{t('This build lists no third-party licences.')}</Text>}
      {read.isPending && licenses !== undefined && <Loader size="sm" aria-label={t('Reading the licences')} />}
      {read.isError && (
        <Alert color="red" title={t("The licences couldn't be read")}>
          {read.error.message}.{' '}
          <Anchor href={licenses} target="_blank" rel="noopener">
            {t('Open {file}', { file: 'licenses.txt' })}
          </Anchor>
        </Alert>
      )}
      {read.data && (
        <>
          <Charting licences={read.data} />
          <TextInput
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder={t('Search by name, licence or text')}
            aria-label={t('Search the licences')}
            leftSection={<CustomIconWrapper icon="tabler:search" size="sm" />}
            data-testid="licences-search"
          />
          {/* There before a search leaves none, so that screen readers say it when it does */}
          <Box role="status" data-testid="licences-search-status">
            {groups.length === 0 && <Text c="dimmed">{t('No licence matches "{query}".', { query: query.trim() })}</Text>}
          </Box>
          {groups.map((group) => (
            <Stack key={group.title} component="section" gap={8} data-testid="licence-group">
              <Title order={2} fz={20} fw={650}>
                {group.title}
                {group.entries.length > 0 && (
                  <Text component="span" c="dimmed" fz={14} fw={400} ml={8}>
                    {group.entries.length}
                  </Text>
                )}
              </Title>
              {group.intro !== '' && (
                <Text fz={14} style={{ whiteSpace: 'pre-wrap' }}>
                  {group.intro}
                </Text>
              )}
              {group.entries.length > 0 && (
                <Accordion multiple value={open} onChange={setOpen} variant="separated" chevronPosition="left">
                  {group.entries.map((entry) => {
                    const id = idOf(group.title, entry);
                    return (
                      <Accordion.Item key={id} value={id} data-testid="licence">
                        <Accordion.Control>
                          <Text fz={14} fw={600}>
                            {entry.title}
                          </Text>
                          {entry.fields.length > 0 && (
                            <Text fz={13} c="dimmed">
                              {entry.fields.join(' · ')}
                            </Text>
                          )}
                        </Accordion.Control>
                        <Accordion.Panel>
                          {open.includes(id) && (
                            <Code block fz={12} style={{ whiteSpace: 'pre-wrap' }}>
                              {entry.text}
                            </Code>
                          )}
                        </Accordion.Panel>
                      </Accordion.Item>
                    );
                  })}
                </Accordion>
              )}
            </Stack>
          ))}
        </>
      )}
    </AppPage>
  );
}
