import type { RenderInput } from './field-input-types.ts';

// A field that only shows content, such as a note, takes no value
export const nonInput: RenderInput = ({ field }) => field.component || null;
