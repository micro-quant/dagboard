// The welcome's last section, Community: the public repo on GitHub, the Discord server and the
// mailing list, each once the config has its URL, in a new tab. Without any, there's no section.
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { APP_CONFIG, type AppConfig } from '../config.ts';

/** The community's links, in their order, each with its icon, for those the config has. */
export function communityLinks({ githubUrl, discordUrl, mailingListUrl }: AppConfig): { title: string; icon: string; href: string }[] {
  return [
    ...(githubUrl === undefined ? [] : [{ title: 'GitHub', icon: 'tabler:brand-github', href: githubUrl }]),
    ...(discordUrl === undefined ? [] : [{ title: 'Discord', icon: 'tabler:brand-discord', href: discordUrl }]),
    ...(mailingListUrl === undefined ? [] : [{ title: t('Mailing list'), icon: 'tabler:mail', href: mailingListUrl }]),
  ];
}

export function Community({ config = APP_CONFIG }: { config?: AppConfig }) {
  const links = communityLinks(config);
  if (links.length === 0) return null;
  return (
    <Stack component="section" aria-labelledby="welcome-community" gap={10} mt={28}>
      <Stack gap={4}>
        <Title order={2} fz={16} fw={650} lts={0} id="welcome-community">
          {t('Community')}
        </Title>
        <Text size="sm" c="dimmed">
          {t('Ask a question, report a bug, or share what you built.')}
        </Text>
      </Stack>
      <Group gap={8}>
        {links.map((link) => (
          <Button
            key={link.href}
            component="a"
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            variant="default"
            radius="xl"
            h={36}
            px={14}
            fz="sm"
            fw={400}
            leftSection={<CustomIconWrapper icon={link.icon} size="sm" />}
          >
            {link.title}
          </Button>
        ))}
      </Group>
    </Stack>
  );
}
