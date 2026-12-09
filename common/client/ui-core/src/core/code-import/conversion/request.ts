// A conversion's request: the code's file and its data files' bytes, or a repo's URL with them,
// the prompt and the org, sent to the backend's code import.
import type {
  CodeImport,
  CodeImportFile,
  CodeImportOperation,
  CodeImportRequest,
  CodeImportResult,
} from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { isSheet } from './kinds.ts';
import type { Convertible } from './picked.ts';

const fileOf = async (file: File): Promise<CodeImportFile> => ({
  name: file.name,
  data: new Uint8Array(await file.arrayBuffer()),
});

/** Converts what the user picked, its code or its repo, in `org` on a backend with orgs. */
export async function convertPicked(
  codeImport: CodeImport,
  picked: Convertible,
  org: string | undefined,
  onOperation: (operation: CodeImportOperation) => void,
  signal: AbortSignal
): Promise<CodeImportResult> {
  if (picked.code === null) {
    if (!codeImport.convertRepo) {
      throw new Error(t('This app converts files of code, not repos.'));
    }
    const repoRequest = {
      repo: picked.repo,
      data: await Promise.all(picked.data.map(fileOf)),
      prompt: picked.prompt.trim(),
      ...(org !== undefined && { org }),
    };
    return codeImport.convertRepo(repoRequest, onOperation, signal);
  }
  return codeImport.convert(
    await codeRequest(picked, picked.code, org),
    onOperation,
    signal
  );
}

/** The request that converts the picked code, in `org` on a backend with orgs. */
export async function codeRequest(
  picked: Convertible,
  code: File,
  org: string | undefined
): Promise<CodeImportRequest> {
  return {
    code: await fileOf(code),
    // A workbook holds its data, and a CSV file is its data
    data: isSheet(code.name) ? [] : await Promise.all(picked.data.map(fileOf)),
    prompt: picked.prompt.trim(),
    // The org the assistant works in, on a backend with orgs
    ...(org !== undefined && { org }),
  };
}
