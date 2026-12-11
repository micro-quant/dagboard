import { formatDate, t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import {
  ActionIcon,
  Button,
  Group,
  Popover,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import type { ChatThreadJson, SavedChats } from '@microquant/api-core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';

interface PastChatsProps {
  savedChats: SavedChats;
  /** The conversation shown, if any. */
  threadId: string | undefined;
  /** Shows a conversation, or none for a new one. */
  onOpen: (thread: ChatThreadJson | undefined) => void;
  /** While a question is answered, or code converted, the conversation stays. */
  disabled: boolean;
}

/**
 * The assistant's past chats, which the browser keeps: a list to open one again and ask in it, or
 * delete it, and a new chat in place of the one shown.
 */
export const PastChats = ({ savedChats, threadId, onOpen, disabled }: PastChatsProps) => {
  const [opened, setOpened] = useState(false);
  const [failed, setFailed] = useState<string>();
  const queryClient = useQueryClient();
  // Read each time the list opens, as each answer saves its chat
  const { data: chats = [], refetch } = useQuery({
    queryKey: ['saved-chats'],
    queryFn: () => savedChats.list(),
    enabled: opened,
    staleTime: 0,
  });

  const open = async (id: string) => {
    setFailed(undefined);
    try {
      const thread = await savedChats.open(id);
      await queryClient.invalidateQueries({ queryKey: ['chat-history', thread.id] });
      onOpen(thread);
      setOpened(false);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      void refetch();
    }
  };
  const remove = async (id: string) => {
    await savedChats.remove(id);
    if (id === threadId) onOpen(undefined);
    void refetch();
  };

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-end" width={300} shadow="md" withinPortal>
      <Popover.Target>
        <Tooltip label={t('Past chats')}>
          <ActionIcon
            variant="subtle"
            aria-label={t('Past chats')}
            disabled={disabled}
            onClick={() => setOpened((was) => !was)}
          >
            <CustomIconWrapper icon="tabler:list" />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Stack gap={4}>
          <Button
            variant="subtle"
            justify="flex-start"
            leftSection={<CustomIconWrapper icon="tabler:plus" />}
            disabled={threadId === undefined}
            onClick={() => {
              onOpen(undefined);
              setOpened(false);
            }}
          >
            {t('New chat')}
          </Button>
          {failed !== undefined && (
            <Text size="xs" c="red" px="xs">
              {failed}
            </Text>
          )}
          {chats.length === 0 ? (
            <Text size="sm" c="dimmed" px="xs" py={4}>
              {t('No saved chats yet: each chat is kept in this browser once the assistant answers.')}
            </Text>
          ) : (
            <ScrollArea.Autosize mah={320} type="auto">
              <Stack gap={2}>
                {chats.map((chat) => (
                  <Group key={chat.id} gap={4} wrap="nowrap" data-testid="saved-chat">
                    <Button
                      variant={chat.id === threadId ? 'light' : 'subtle'}
                      justify="flex-start"
                      flex={1}
                      miw={0}
                      onClick={() => void open(chat.id)}
                      title={chat.title}
                    >
                      <Stack gap={0} align="flex-start" miw={0}>
                        <Text size="sm" truncate maw={220}>
                          {chat.title || t('Untitled chat')}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {formatDate(new Date(chat.updatedAt), true)}
                        </Text>
                      </Stack>
                    </Button>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      aria-label={t('Delete {title}', { title: chat.title || t('Untitled chat') })}
                      onClick={() => void remove(chat.id)}
                    >
                      <CustomIconWrapper icon="tabler:trash" size="xs" />
                    </ActionIcon>
                  </Group>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
};
