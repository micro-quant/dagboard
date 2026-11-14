// Make's dialog, "Make a…": a row of five choices, each an icon card with its one line, the
// one made last picked, then the prompt, whose placeholder fits the choice, and Go.
//
// Go builds a dagboard from the prompt as the home's prompt does, or opens the new brick's editor,
// where the assistant writes the code from the prompt, a Link Brick's starting from its template;
// with no prompt, it opens the new dagboard or the editor.
//
// Input and Viz Bricks ask the assistant for the widget in its panel, where the edition's assistant
// makes widgets, as a dagboard's picker does; with no prompt, or where it doesn't, they open the
// docs on widget packages, in a tab of their own where they're the host's pages, and Settings →
// Widgets where the edition shows it, which is why Go says Install a widget there and Widget docs
// elsewhere. A card that can't start blank says so before it's picked: From a prompt where the
// assistant can make it now, and otherwise what Go opens.
//
// With no AI linked, the prompt is disabled with Set up AI beside it, which comes back here once
// set up, and Go is Start blank, with a plus.
//
// Under the prompt are the shell's other things to make, such as the conversion of a notebook or
// code.
//
// Enter goes, Esc closes, and ←/→ move between the choices. On a phone it fills the screen, with
// the choices one under another. In an AI client's frame, where the client is the assistant, it
// has no prompt.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Badge, Button, Group, Modal, Paper, rem, SimpleGrid, Stack, Text, Textarea, ThemeIcon, Title, UnstyledButton } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { useAskAssistant, useHasAssistant } from '@microquant/ui-core/core/ai-assistant/hooks/useAskAssistant.ts';
import { newWidgetQuestion, useAssistantMakesWidgets } from '@microquant/ui-core/dashboards/edit-mode/node/AskForWidget.tsx';
import { useShellSlots, type SidebarItem } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { t } from '@microquant/model/core/i18n/locale';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { isSubmitEnter } from '@microquant/ui-core/core/utils/keyboard.ts';
import { useFocusReturnOnMount } from '@microquant/ui-core/core/hooks/useFocusReturnOnMount.ts';
import { leaveThen } from '@microquant/ui-core/core/hooks/useAppRouter.tsx';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { startNewDagboard } from '@microquant/ui-core/dashboards/new-dagboard.ts';
import { setBrickDraft, type NewBrickKind } from '@microquant/ui-core/functions/brick-draft.ts';
import { newFunctionPage } from '@microquant/ui-core/functions/utils/fn-utils.ts';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useNavigate } from '@tanstack/react-router';
import { openLinkAiDialog, useAiLinked } from '../link-ai.tsx';
import { docsLink, useOpenBeside } from '../page-links.ts';
import { useBuildDagboard } from '../Prompt.tsx';
import { useShownItems } from '../sidebar/shown-items.ts';
import {
  closeMakeDialog, linkBrickPrompt, MAKE_CHOICE_KEY, MAKE_CHOICES, MAKE_ICON, makeChoice, openMakeDialog, useMakeDialog, WIDGET_DOCS,
  type MakeChoice, type MakeKind,
} from './make.ts';

/** A phone's screen, where the dialog fills it. */
const NARROW = '(max-width: 48em)';


const useStyles = createStyles((_theme, _params, u) => ({
  card: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 10,
    height: '100%',
    padding: '14px 14px 12px',
    borderRadius: 14,
    border: '1px solid var(--app-control-border)',
    '&:hover': { borderColor: 'var(--mantine-primary-color-filled)' },
    '&[aria-checked="true"]': {
      backgroundColor: 'var(--app-tint)',
      borderColor: 'var(--mantine-primary-color-filled)',
      boxShadow: '0 0 0 0.5px var(--mantine-primary-color-filled)',
    },
    '&:focus-visible': { outline: '2px solid var(--mantine-primary-color-filled)', outlineOffset: 2 },
    // One under another, each a row
    [u.smallerThan('sm')]: { flexDirection: 'row', alignItems: 'center', padding: '10px 12px' },
  },
  cardTitle: { fontSize: rem(14.5), fontWeight: 650, lineHeight: 1.3 },
  cardHint: { fontSize: rem(12.5), lineHeight: 1.4, color: 'var(--mantine-color-dimmed)' },
  // At the card's foot, so the marks line up whatever their lines' lengths
  cardMark: { marginTop: 'auto', alignSelf: 'flex-start', fontWeight: 600, textTransform: 'none' },
}));

/** The dialog, while it's open: the sidebar's layout draws it, so it's on every page with the sidebar. */
export function MakeDialog() {
  const opened = useMakeDialog((state) => state.opened);
  const narrow = useMediaQuery(NARROW, false, { getInitialValueInEffect: false }) ?? false;
  // Its chunk loads as it first opens, so it mounts open, where Mantine can't give the focus back
  useFocusReturnOnMount(opened);
  return (
    <Modal
      opened={opened}
      onClose={closeMakeDialog}
      title={<MakeTitle />}
      size={800}
      padding={narrow ? 20 : 28}
      radius={narrow ? 0 : 'lg'}
      fullScreen={narrow}
      // Over a phone's sidebar sheet, at 201, which opens it, as Settings is
      zIndex={202}
      data-testid="make-dialog"
    >
      <MakeForm />
    </Modal>
  );
}

/** "Make a…", beside Make's icon on a tinted tile, as Link AI's heading is. */
function MakeTitle() {
  return (
    <Group gap={14} wrap="nowrap" component="span">
      <ThemeIcon size={44} radius={13} variant="light" aria-hidden>
        <CustomIconWrapper icon={MAKE_ICON} size="md" />
      </ThemeIcon>
      <Title order={2} component="span" fz={23} fw={700}>
        {t('Make a…')}
      </Title>
    </Group>
  );
}

function MakeForm() {
  const { classes } = useStyles();
  const [kind, setKind] = useLocalStorage<MakeKind>({ key: MAKE_CHOICE_KEY, defaultValue: 'dagboard', getInitialValueInEffect: false });
  const choice = makeChoice(kind);
  const [text, setText] = useState('');
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const hasAssistant = useHasAssistant();
  const makesWidgets = useAssistantMakesWidgets();
  const linked = useAiLinked();
  const { sidebarNew, widgetsSettings = true } = useShellSlots();
  const others = useShownItems(sidebarNew);
  // Settings → Widgets, where the edition shows it for a backend that installs widget packages
  const installs = useBackend().widgets !== undefined && widgetsSettings;

  // The prompt is for a choice the assistant makes, once an AI is linked: a widget only where it
  // makes widgets
  const widget = choice.kind === 'input' || choice.kind === 'viz';
  const assistantMakes = hasAssistant && choice.placeholder !== undefined && (!widget || makesWidgets);
  const canPrompt = assistantMakes && linked?.linked === true;
  const question = canPrompt ? text.trim() : '';
  const go = useMakeGo(choice, question, installs);
  const goButton = goButtonOf(question, choice, installs);
  // Whether the assistant can make a widget from a prompt now, which the cards that can't start blank say
  const widgetsFromPrompt = hasAssistant && makesWidgets && linked?.linked === true;

  // The next choice or the one before, round the row, focused when the keys moved between the cards
  const move = (step: number, focus: boolean) => {
    const index = (MAKE_CHOICES.indexOf(choice) + step + MAKE_CHOICES.length) % MAKE_CHOICES.length;
    setKind(MAKE_CHOICES[index]!.kind);
    if (focus) {
      cards.current[index]?.focus();
    }
  };

  // Set up AI in place of this dialog, which comes back once it's set up, or put off
  const linkAi = () => {
    closeMakeDialog();
    openLinkAiDialog({ onLinked: openMakeDialog, onDismiss: openMakeDialog });
  };

  // Enter goes and the arrows move, on the cards
  const onCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      move(step, true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go();
    }
  };

  // In the prompt, Enter goes, Shift+Enter is a new line, and ←/→ move while it's empty
  const onPromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isSubmitEnter(event) && !event.shiftKey) {
      event.preventDefault();
      go();
    } else if (text === '' && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      move(event.key === 'ArrowRight' ? 1 : -1, false);
    }
  };

  const goButtonElement = (
    <Button radius={10} onClick={go} leftSection={goButton.icon && <CustomIconWrapper icon={goButton.icon} size="sm" />} data-testid="make-go">
      {goButton.label}
    </Button>
  );

  return (
    <Stack gap="lg">
      <SimpleGrid cols={{ base: 1, sm: 5 }} spacing={10} role="radiogroup" aria-label={t('What to make')} onKeyDown={onCardKeyDown}>
        {MAKE_CHOICES.map((each, i) => (
          <ChoiceCard
            key={each.kind}
            cardRef={(card) => {
              cards.current[i] = card;
            }}
            choice={each}
            mark={cardMark(each, widgetsFromPrompt, installs)}
            checked={each === choice}
            // The focus starts here when there's no prompt to type in
            autoFocus={each === choice && !canPrompt}
            onClick={() => setKind(each.kind)}
            classes={classes}
          />
        ))}
      </SimpleGrid>

      {hasAssistant ? (
        <PromptBox
          choice={choice}
          assistantMakes={assistantMakes}
          canPrompt={canPrompt}
          offersAiSetup={assistantMakes && linked?.linked === false}
          text={text}
          onText={setText}
          onKeyDown={onPromptKeyDown}
          onLinkAi={linkAi}
          goButton={goButtonElement}
        />
      ) : (
        <Group justify="flex-end">{goButtonElement}</Group>
      )}

      {others.length > 0 && (
        <Group gap={4} mt={-6}>
          {others.map((item) => (
            <OtherItem key={item.title} item={item} />
          ))}
        </Group>
      )}
    </Stack>
  );
}

/**
 * What Go says, and its icon. With a prompt, Go. Without one, Start blank with a plus for a
 * choice that can start blank; for one that can't, an Input or a Viz Brick, what it opens: the
 * docs on widget packages, and Settings → Widgets where there's one, so Go says which, with the
 * docs' book where they're all it opens.
 */
function goButtonOf(question: string, choice: MakeChoice, installs: boolean): { label: string; icon?: string } {
  if (question !== '') {
    return { label: t('Go') };
  }
  if (choice.blank) {
    return { label: t('Start blank'), icon: 'tabler:plus' };
  }
  return installs ? { label: t('Install a widget') } : { label: t('Widget docs'), icon: 'tabler:book' };
}

/**
 * What a card that can't start blank makes or opens, which it says before it's picked: made from
 * a prompt where the assistant can make it now, or else what Go opens without one.
 */
function cardMark(choice: MakeChoice, fromPrompt: boolean, installs: boolean): string | undefined {
  if (choice.blank) return undefined;
  if (fromPrompt) return t('From a prompt');
  return installs ? t('Install a widget') : t('Opens docs');
}

/** Go, which closes the dialog and makes the choice picked, from the prompt's question where there's one. */
function useMakeGo(choice: MakeChoice, question: string, installs: boolean): () => void {
  const ask = useAskAssistant();
  const buildDagboard = useBuildDagboard();
  const navigate = useNavigate();
  const openBeside = useOpenBeside();
  const scope = useScope();
  const { sitePages } = useShellSlots();

  // A new brick's page, whose URL names its kind, so a reload keeps its template; the
  // prompt is asked once, so it goes in the draft, which a reload drops. The page the user is on
  // asks first where it has unsaved changes, a new brick's too, which the draft would replace,
  // and the draft goes only once the user leaves, so Cancel keeps their work and leaves no draft.
  // Without a prompt, the draft is empty: on a new brick's own page, which the navigation keeps,
  // it starts the brick again from its template, as the user agreed to discard their code
  const openBrick = (kind: NewBrickKind | undefined, prompt: string) => {
    leaveThen(() => {
      setBrickDraft(prompt !== '' ? { prompt } : {});
      void navigate({ to: scope.links.function(newFunctionPage(scope)), search: kind === undefined ? {} : { kind }, ignoreBlocker: true });
    });
  };

  return () => {
    closeMakeDialog();
    switch (choice.kind) {
      case 'dagboard':
        if (question !== '') {
          void buildDagboard(question);
        } else {
          // Asked first where the page has unsaved changes, a new dagboard's too, which starts blank
          startNewDagboard(() => void navigate({ to: scope.links.storedDashboard(scope.rootOrg, scope.privateBucket, NEW_PAGE_ID), ignoreBlocker: true }));
        }
        return;
      case 'logic':
        openBrick(undefined, question);
        return;
      case 'link':
        openBrick('link', question !== '' ? linkBrickPrompt(question) : '');
        return;
      case 'input':
      case 'viz':
        // The assistant makes the widget, which its panel shows, as a dagboard's picker asks it
        if (question !== '') {
          ask(newWidgetQuestion(choice.kind === 'input' ? 'input' : 'visualization', question));
          return;
        }
        // The docs on widget packages, under Settings' Widgets where there's one
        openBeside(docsLink(sitePages, WIDGET_DOCS));
        if (installs) {
          openSettings('widgets');
        }
    }
  };
}

interface PromptBoxProps {
  choice: MakeChoice;
  /** Whether the assistant makes the choice, so the prompt says what to describe. */
  assistantMakes: boolean;
  /** Whether the prompt takes text: the assistant makes the choice, and an AI is linked. */
  canPrompt: boolean;
  /** Whether Set up AI shows beside Go: the assistant makes the choice, and no AI is linked. */
  offersAiSetup: boolean;
  text: string;
  onText: (text: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onLinkAi: () => void;
  goButton: ReactNode;
}

/** The prompt, with Set up AI under it while no AI is linked, and Go. */
function PromptBox({ choice, assistantMakes, canPrompt, offersAiSetup, text, onText, onKeyDown, onLinkAi, goButton }: PromptBoxProps) {
  return (
    <Paper radius={16} px={10} py={8} style={{ border: '1px solid var(--app-control-border)' }} data-prompt="make">
      <Textarea
        aria-label={t('Describe the {kind, select, dagboard {dagboard} logic {Logic Brick} link {Link Brick} input {Input Brick} other {Viz Brick}}', { kind: choice.kind })}
        // What the prompt says for a choice the assistant doesn't make yet
        placeholder={assistantMakes ? choice.placeholder : t("The assistant can't make Input and Viz Bricks yet")}
        variant="unstyled"
        autosize
        minRows={2}
        maxRows={6}
        size="md"
        value={canPrompt ? text : ''}
        onChange={(event) => onText(event.currentTarget.value)}
        onKeyDown={onKeyDown}
        disabled={!canPrompt}
        data-autofocus={canPrompt || undefined}
        styles={{ input: { outline: 'none', border: 0, fontSize: rem(15.5), lineHeight: 1.5, paddingInline: 4, background: 'transparent' } }}
      />
      <Group justify="space-between" wrap="nowrap" mt={4} gap="xs">
        {offersAiSetup ? (
          <Group gap={8} wrap="nowrap">
            <Button variant="light" size="compact-sm" radius={8} leftSection={<CustomIconWrapper icon="tabler:cpu" size="sm" />} onClick={onLinkAi}>
              {t('Set up AI')}
            </Button>
            <Text size="xs" c="dimmed" visibleFrom="xs">
              {t('to make it from a prompt')}
            </Text>
          </Group>
        ) : (
          <span />
        )}
        {goButton}
      </Group>
    </Paper>
  );
}

interface ChoiceCardProps {
  choice: MakeChoice;
  /** What it makes or opens, for a choice that can't start blank. */
  mark: string | undefined;
  checked: boolean;
  autoFocus: boolean;
  onClick: () => void;
  classes: ReturnType<typeof useStyles>['classes'];
  cardRef: (card: HTMLButtonElement | null) => void;
}

/** A choice, as a radio of the row: only the picked one is in the tab order, and the arrows reach the others. */
function ChoiceCard({ choice, mark, checked, autoFocus, onClick, classes, cardRef }: ChoiceCardProps) {
  return (
    <UnstyledButton
      ref={cardRef}
      role="radio"
      aria-checked={checked}
      tabIndex={checked ? 0 : -1}
      data-autofocus={autoFocus || undefined}
      data-make={choice.kind}
      className={classes.card}
      onClick={onClick}
    >
      <ThemeIcon size={36} radius={10} variant={checked ? 'filled' : 'light'} aria-hidden style={{ flexShrink: 0 }}>
        <CustomIconWrapper icon={choice.icon} size="sm" />
      </ThemeIcon>
      <Stack gap={2} style={{ flex: 1, alignSelf: 'stretch' }}>
        <Text component="span" className={classes.cardTitle}>
          {choice.title}
        </Text>
        <Text component="span" className={classes.cardHint}>
          {choice.hint}
        </Text>
        {mark !== undefined && (
          <Badge component="span" size="sm" radius="sm" variant="light" color="gray" className={classes.cardMark} data-make-mark>
            {mark}
          </Badge>
        )}
      </Stack>
    </UnstyledButton>
  );
}

/** One of the shell's other things to make, such as the conversion of a notebook or code, in place of this dialog. */
function OtherItem({ item }: { item: SidebarItem }) {
  const navigate = useNavigate();
  const shared = { variant: 'subtle', color: 'gray', size: 'compact-sm', radius: 8, leftSection: <CustomIconWrapper icon={item.icon} size="sm" /> } as const;
  if (item.type === 'anchor') {
    return (
      <Button
        {...shared}
        onClick={() => {
          closeMakeDialog();
          void navigate({ to: item.href, reloadDocument: item.reloadDocument });
        }}
      >
        {item.title}
      </Button>
    );
  }
  return (
    <Button
      {...shared}
      disabled={item.disabled}
      onClick={() => {
        closeMakeDialog();
        item.onClick();
      }}
    >
      {item.title}
    </Button>
  );
}
