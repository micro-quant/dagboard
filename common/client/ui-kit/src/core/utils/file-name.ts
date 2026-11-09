// What a file name can't hold on Windows, macOS or Linux, and control characters
// eslint-disable-next-line no-control-regex -- control characters are what it replaces
const NOT_IN_FILE_NAME = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g;

/**
 * `name` as the start of a file's name: letters and digits of any script kept, what
 * a file name can't hold made `_`, and without the dots and spaces that a file name can't start or
 * end with. It's empty when nothing of `name` can be kept.
 */
export function fileNameBase(name: string): string {
  return name
    .replace(NOT_IN_FILE_NAME, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
}
