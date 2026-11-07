// Why a backend would refuse what the user picked, within its limits: a repo's URL it wouldn't
// take, code it doesn't convert, too many or too large data files, two files of one name, and of
// files given at once, what a conversion needs that its pick asks for.
import type { CodeImportLimits } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { codeTypesOf, either } from './code-types.ts';
import { codeExtensionsOf, endsIn, isSheet, isTable, isWorkbook, takes } from './kinds.ts';
import { pickedOf, type Picked } from './picked.ts';
import { problemOfRepo, repoLabel } from './repo.ts';
import { megabytes } from './sizes.ts';

/**
 * Why the picked files, or the repo's URL, can't be converted, if they can't. A workbook's data
 * files aren't sent, nor a CSV file's.
 */
export function problemOf(
  { code, repo = '', data: picked }: Picked,
  limits: CodeImportLimits
): string | undefined {
  const { maxDataFiles, maxFileBytes, maxRequestBytes } = limits;
  if (!code && repo.trim() !== '') {
    const problem = problemOfRepo(repo);
    if (problem) return problem;
  }
  if (code && !endsIn(code.name, codeExtensionsOf(limits))) {
    return t("{name} can't be converted. Choose {types}.", {
      name: code.name,
      types: either(codeTypesOf(limits).map(({ named }) => named)),
    });
  }
  const data = code && isSheet(code.name) ? [] : picked;
  if (data.length > maxDataFiles) {
    return t(
      '{count} data files is too many. Remove some, to keep {max} at most.',
      { count: data.length, max: maxDataFiles }
    );
  }
  const files = code ? [code, ...data] : data;
  const large = files.find(({ size }) => size > maxFileBytes);
  if (large) {
    return t('{name} is {size}, over the {max} limit for a file.', {
      name: large.name,
      size: megabytes(large.size),
      max: megabytes(maxFileBytes, false),
    });
  }
  const names = new Set<string>();
  for (const { name } of files) {
    if (names.has(name)) {
      return t('Two files are named {name}. Remove one.', { name });
    }
    names.add(name);
  }
  const total = files.reduce((sum, { size }) => sum + size, 0);
  if (maxRequestBytes !== undefined && total > maxRequestBytes) {
    return t(
      'The files are {size} in all, over the {max} limit. Remove some.',
      { size: megabytes(total), max: megabytes(maxRequestBytes, false) }
    );
  }
  return undefined;
}

/**
 * Why files given at once can't be converted, if they can't: what problemOf says, and what a
 * conversion needs that its pick asks for, the code beside the data, and a workbook or a CSV file
 * alone. With a repo's URL, the files are the data the repo's code reads.
 */
export function problemOfFiles(
  files: File[],
  limits: CodeImportLimits,
  repo = ''
): string | undefined {
  if (repo.trim() !== '') {
    const code = files.find(({ name }) => takes(name, limits));
    if (code) {
      return t(
        'A conversion takes a repo or a file of code: remove {name} or {repo}.',
        { name: code.name, repo: repoLabel(repo) }
      );
    }
    return problemOf({ code: null, repo, data: files, prompt: '' }, limits);
  }
  const { code, data } = pickedOf(files, '', limits);
  const readers = either(
    codeTypesOf(limits)
      .filter(({ extensions }) => !extensions.some(isSheet))
      .map(({ noun }) => noun)
  );
  if (!code) {
    if (data.length === 0) return undefined;
    return t('{name} is a data file: add the {readers} that reads it.', {
      name: data[0]!.name,
      readers,
    });
  }
  const other = data.find(({ name }) => takes(name, limits));
  if (other) {
    return t(
      'A conversion takes one file of code at a time: remove {other} or {name}.',
      { other: other.name, name: code.name }
    );
  }
  if (isWorkbook(code.name) && data.length > 0) {
    return t(
      'A workbook holds its data, so it takes no data files: remove {name}.',
      { name: data[0]!.name }
    );
  }
  if (isTable(code.name) && data.length > 0) {
    const table = data.find(({ name }) => isTable(name));
    return table
      ? t(
          'A conversion takes one CSV file at a time, or the code that reads them: remove {name}, or add the {readers} that reads them.',
          { name: table.name, readers }
        )
      : t(
          'A CSV file converts alone, or with the code that reads it: remove {name}, or add the {readers} that reads them.',
          { name: data[0]!.name, readers }
        );
  }
  return problemOf({ code, data, prompt: '' }, limits);
}
