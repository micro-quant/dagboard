import type { editor as EditorNs } from 'monaco-editor';

/**
 * Monaco's column, which counts UTF-16 code units, of a syntax error's `column` on `line`, which
 * Python and R count in characters: each character outside the Basic Multilingual Plane before it,
 * such as an emoji, takes two units. A column past the line's end, or on a line the code doesn't
 * have, such as R's end of input, stays as it is past the end.
 */
export function editorColumn(
  model: Pick<EditorNs.ITextModel, 'getLineCount' | 'getLineContent'>,
  line: number,
  column: number
): number {
  if (line < 1 || line > model.getLineCount()) return column;
  const text = model.getLineContent(line);
  let units = 0;
  let characters = 1;
  while (characters < column && units < text.length) {
    units += text.codePointAt(units)! > 0xffff ? 2 : 1;
    characters++;
  }
  return units + 1 + (column - characters);
}
