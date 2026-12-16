// A brick's code, read-only, in the code editor's view, highlighted in its language.
import type { RuntimeEnvironmentId } from '@microquant/api-core';

import { listingOrg } from '../../../../core/tenant/scope.ts';
import { useScopeIfAny } from '../../../../core/tenant/TenantProvider.tsx';
import {
  editorLanguage,
  languageOf,
} from '../../../../functions/brick-language.ts';
import MonacoEditor from '../../../../functions/components/editor/MonacoEditor.tsx';
import useRuntimes from '../../../../functions/hooks/useRuntimes.ts';
import { runtimeName } from '../../../../functions/utils/fn-utils.ts';

export default function CodeView({
  code,
  runtime,
  isLoading,
}: {
  code: string;
  /** The brick's runtime, whose language the code is highlighted in */
  runtime: RuntimeEnvironmentId | undefined;
  isLoading: boolean;
}) {
  // Outside an org's pages, such as a test's, the code shows in Python's colours
  const scope = useScopeIfAny();
  const { data: runtimes = [] } = useRuntimes(
    scope === null ? '' : listingOrg(scope),
    '*',
    '*'
  );
  const language = editorLanguage(languageOf(runtimeName(runtime), runtimes));
  return (
    <MonacoEditor
      code={code}
      language={language}
      isLoading={isLoading}
      readOnly
      preview
    />
  );
}
