import { t } from '@microquant/model/core/i18n/locale';
import type { ComponentProps } from 'react';
import Panel from '@microquant/ui-kit/core/common/resizable-panels/Panel.tsx';
import PanelGroup from '@microquant/ui-kit/core/common/resizable-panels/PanelGroup.tsx';
import PanelResizeHandle from '@microquant/ui-kit/core/common/resizable-panels/PanelResizeHandle.tsx';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { InputsSection } from './InputsSection.tsx';
import { OutputsSection } from './OutputsSection.tsx';
import { RunSectionTopbar } from './RunSectionTopbar.tsx';

/**
 * The brick page's run section: the brick's buttons, where the page has the header, the inputs a
 * run takes, and the outputs it gave. Where the navbar takes the header's place, the top bar has
 * the buttons instead.
 */
export function RunSection({
  buttons,
  inputsOf,
  inputs,
  outputs,
}: {
  buttons: ComponentProps<typeof RunSectionTopbar>;
  /**
   * The inputs' start, whose fields start again as it changes, as the page starts on another brick,
   * and not as a save moves it to the brick it saved
   */
  inputsOf: string;
  inputs: ComponentProps<typeof InputsSection>;
  outputs: ComponentProps<typeof OutputsSection>;
}) {
  const navbarInPlace = useLayoutStore((s) => !s.header);
  return (
    <Panel order={4} panelId="run-section-panel">
      <PanelGroup direction="vertical" groupId="run-section-group">
        {!navbarInPlace && <RunSectionTopbar {...buttons} />}

        <Panel
          order={5}
          panelId="inputs-panel"
          defaultSize={33}
          withCard
          withScrollArea
          title={t('Inputs')}
          cardProps={{ withBorder: true }}
        >
          <InputsSection key={inputsOf} {...inputs} />
        </Panel>
        <PanelResizeHandle
          label={t('Resize the inputs and the outputs')}
          orientation="horizontal"
          adjacentPanelIds={{
            top: 'inputs-panel',
            bottom: 'outputs-panel',
          }}
        />
        <Panel
          order={6}
          panelId="outputs-panel"
          withCard
          withScrollArea
          title={t('Outputs')}
          cardProps={{ withBorder: true }}
        >
          <OutputsSection {...outputs} />
        </Panel>
      </PanelGroup>
    </Panel>
  );
}
