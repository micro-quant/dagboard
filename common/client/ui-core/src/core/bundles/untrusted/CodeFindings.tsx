// What checks of code from outside found, for the trust dialog: at once, the static
// findings of a scan that reads the Logic Bricks without running them, and, when an AI key is set
// and the user agrees to send the code, the AI vendor's review, shown as its opinion. It names the
// files it checks as Logic Bricks, as files once a widget's script or stylesheet is among them, or as
// a widget package's files, before it's installed. Neither
// enables or blocks trusting: the user decides. Only a backend with CodeReview has them. Like the
// dialog, it shows no Iconify icon.
import { useBackend } from '../../backend/BackendProvider.tsx';
import { Findings } from './CodeFindings/Findings.tsx';
import type { CodeFindingsProps } from './CodeFindings/props.ts';

export {
  dagboardsDescription,
  type CheckedFile,
  type FindingsWords,
} from './CodeFindings/props.ts';

export function CodeFindings(props: CodeFindingsProps) {
  const { codeReview } = useBackend();
  if (!codeReview || props.files.length === 0) return null;
  return <Findings codeReview={codeReview} {...props} />;
}
