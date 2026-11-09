// Settings → Language, the app's section of ui-core's Settings dialog: the app's language,
// the locale its numbers, dates and currency are in, and the time zone its times are in. Each
// applies at once and is kept in this browser, not in the workspace (locale.ts). It lists English
// and each language with a catalog, which the catalog check passes only once it has every message.
// Studio has no such section. Each language and region is named in itself, so each says which
// language it's in, for a screen reader to read it in that language's voice.
import { CheckIcon, Combobox, Select, Stack, type ComboboxItem, type OptionsFilter, type SelectProps } from '@mantine/core';
import {
  appLanguages,
  chooseLocale,
  formatLocale,
  languageName,
  t,
  type LocaleChoice,
} from '@microquant/model/core/i18n/locale';
import { SearchableSelect } from '@microquant/ui-kit/core/custom/SearchableSelect.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import type { SettingsSection } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { useMemo } from 'react';

/** The regions the formats can be in, besides "Same as language". */
const FORMAT_LOCALES = [
  'en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IE', 'en-IN', 'en-NZ', 'en-SG', 'en-ZA',
  'de-DE', 'de-AT', 'de-CH', 'es-ES', 'es-AR', 'es-CO', 'es-MX', 'es-US', 'fr-FR', 'fr-BE',
  'fr-CA', 'fr-CH', 'it-IT', 'it-CH', 'nl-NL', 'nl-BE', 'pt-PT', 'pt-BR', 'da-DK', 'fi-FI',
  'nb-NO', 'sv-SE', 'pl-PL', 'cs-CZ', 'ja-JP', 'ko-KR', 'zh-CN', 'zh-TW',
];

// The Selects' values for the choices that follow something else
const SAME_AS_LANGUAGE = 'same';
const AUTOMATIC = 'automatic';

/** `tag`'s name in itself, such as "Deutsch (Schweiz)" for `de-CH`. */
function localeName(tag: string): string {
  return new Intl.DisplayNames([tag], { type: 'language', languageDisplay: 'standard' }).of(tag) ?? tag;
}

/**
 * An option named in its own language, whose value is that language's tag, as the Select draws it,
 * with the check on the chosen one, but in that language. "Same as language" is in the app's.
 */
const optionInItself: SelectProps['renderOption'] = ({ option, checked }) => (
  <>
    {checked && <CheckIcon className={Combobox.classes.optionsDropdownCheckIcon} />}
    <span lang={option.value === SAME_AS_LANGUAGE ? undefined : option.value}>{option.label}</span>
  </>
);

/** A number, and today's date and time, in the locale `tag`, as an example of its formats. */
function example(tag: string, timeZone: string | null): string {
  const number = new Intl.NumberFormat(tag).format(1234567.89);
  const date = new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone !== null && { timeZone }) }).format(new Date());
  return `${number} · ${date}`;
}

/**
 * The current IANA names of the zones Chromium and Node still list under their old names,
 * so that a search for Kolkata or Kyiv finds them.
 */
const RENAMED_ZONES: Readonly<Record<string, string>> = {
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

/** Whether the runtime knows the time zone `zone`. */
function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** `zone` under its current name, such as Asia/Kolkata for Asia/Calcutta, where the runtime knows it. */
function currentZoneName(zone: string): string {
  const renamed = RENAMED_ZONES[zone];
  return renamed !== undefined && knownZone(renamed) ? renamed : zone;
}

/**
 * The time zones to choose from: UTC first, which Chromium doesn't list, then the runtime's zones
 * under their current names, and `chosen` too if it is none of them, so the field can show it.
 */
export function timeZoneOptions(chosen: string | null = null): string[] {
  const zones = new Set(Intl.supportedValuesOf('timeZone').map(currentZoneName));
  zones.delete('UTC');
  if (chosen !== null && chosen !== 'UTC') zones.add(currentZoneName(chosen));
  return ['UTC', ...[...zones].sort()];
}

/** `text` as a zone search compares it: in lowercase, with a zone name's underscores as the spaces they stand for. */
const zoneSearchText = (text: string) => text.toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The time zones whose label holds the search, so that "new york" finds America/New_York and
 * "hong kong" Asia/Hong_Kong, as "new_york" and "America/New" do too, at most `limit` of them.
 */
export const zoneFilter: OptionsFilter = ({ options, search, limit }) => {
  const wanted = zoneSearchText(search);
  return (options as ComboboxItem[]).filter(({ label }) => zoneSearchText(label).includes(wanted)).slice(0, limit);
};

/** The browser's own time zone, under its current name. */
const browserTimeZone = () => currentZoneName(new Intl.DateTimeFormat().resolvedOptions().timeZone);

function LanguageSettingsForm() {
  const choice = useLocaleChoice();
  const choose = (change: Partial<LocaleChoice>) => void chooseLocale({ ...choice, ...change });
  const languages = useMemo(() => appLanguages().map((language) => ({ value: language, label: languageName(language) })), []);
  const formats = useMemo(
    () => FORMAT_LOCALES.map((tag) => ({ value: tag, label: localeName(tag) })).sort((a, b) => a.label.localeCompare(b.label)),
    []
  );
  const zones = useMemo(() => timeZoneOptions(choice.timeZone), [choice.timeZone]);

  return (
    <Stack gap={0}>
      <SettingsGroup>
        <Select
          label={t('Language')}
          data={languages}
          value={choice.language}
          allowDeselect={false}
          renderOption={optionInItself}
          onChange={(language) => language !== null && language !== choice.language && choose({ language })}
          styles={{ wrapper: { maxWidth: 320 } }}
          data-testid="language"
        />
      </SettingsGroup>
      <SettingsGroup>
        <SearchableSelect
          label={t('Formats')}
          description={t('Such as {example}', { example: example(formatLocale(choice), choice.timeZone) })}
          inputWrapperOrder={['label', 'description', 'input']}
          data={[{ value: SAME_AS_LANGUAGE, label: t('Same as language') }, ...formats]}
          value={choice.formats ?? SAME_AS_LANGUAGE}
          // The field shows the chosen region's name, in its language
          lang={choice.formats ?? undefined}
          allowDeselect={false}
          renderOption={optionInItself}
          onChange={(value) => value !== null && choose({ formats: value === SAME_AS_LANGUAGE ? null : value })}
          styles={{ wrapper: { maxWidth: 320 } }}
          data-testid="formats"
        />
      </SettingsGroup>
      <SettingsGroup>
        <SearchableSelect
          label={t('Time zone')}
          data={[{ value: AUTOMATIC, label: t('Automatic ({zone})', { zone: browserTimeZone() }) }, ...zones]}
          value={choice.timeZone === null ? AUTOMATIC : currentZoneName(choice.timeZone)}
          allowDeselect={false}
          filter={zoneFilter}
          limit={50}
          onChange={(value) => value !== null && choose({ timeZone: value === AUTOMATIC ? null : value })}
          styles={{ wrapper: { maxWidth: 320 } }}
          data-testid="time-zone"
        />
      </SettingsGroup>
    </Stack>
  );
}

/** The language, as the list says it. */
function useLanguageStatus(): string {
  return languageName(useLocaleChoice().language);
}

export const LANGUAGE_SETTINGS: SettingsSection = {
  id: 'language',
  get label() {
    return t('Language');
  },
  icon: 'tabler:language',
  useStatus: useLanguageStatus,
  Component: LanguageSettingsForm,
};
