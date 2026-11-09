import { useCallback, useEffect } from 'react';

import { useAskAssistant } from '../../core/ai-assistant/hooks/useAskAssistant.ts';
import { useTipsStore } from '../../core/tips/useTipsStore.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import { explainDagboardPrompt } from '../utils/explain-dagboard.ts';
import useAllFunctions from './useAllFunctions.ts';

/** "Explain this dagboard": asks the assistant what the dagboard does and how to use its inputs. */
function useExplainDagboard(): () => void {
  const dashboard = useDagboardContext((s) => s.dashboard);
  const tabsById = useDagboardContext((s) => s.tabsById);
  const outputPanelsById = useDagboardContext((s) => s.outputPanelsById);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const edges = useDagboardContext((s) => s.edges);
  const { data: functions } = useAllFunctions();
  const ask = useAskAssistant();
  return useCallback(() => {
    const docs = Object.fromEntries(
      Object.entries(functions?.items ?? {}).map(([id, fn]) => [id, fn.doc])
    );
    ask(
      explainDagboardPrompt(
        { dashboard, tabsById, outputPanelsById, nodesById, edges },
        docs
      )
    );
  }, [dashboard, tabsById, outputPanelsById, nodesById, edges, functions, ask]);
}

/**
 * Gives the tips and the menus "Explain this dagboard" for the dagboard open now, while `when`: the
 * toolbar's ⋯ where the toolbar shows, else the main menu.
 */
export function useProvideExplainDagboard(when: boolean) {
  const explain = useExplainDagboard();
  const setExplainDagboard = useTipsStore((state) => state.setExplainDagboard);
  useEffect(() => {
    if (!when) return;
    setExplainDagboard(explain);
    return () => setExplainDagboard(undefined);
  }, [when, explain, setExplainDagboard]);
}
