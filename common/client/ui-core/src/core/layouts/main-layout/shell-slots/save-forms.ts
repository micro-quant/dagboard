// The edition's fields of the save forms: where a dagboard or a brick is saved, and what a brick
// runs in.
import type { ComboboxItem, ComboboxItemGroup } from '@mantine/core';

/** A field that an edition adds to the save forms: a pick among options in groups. */
export interface SavePicker {
  /** The field's label. */
  label: string;
  options: ComboboxItemGroup<ComboboxItem, string>[];
  /**
   * What's wrong with the value picked, if anything, which the brick's save form says under the
   * field. Without it, any value goes.
   */
  isValid?: (value: string | null) => string | undefined;
}

/**
 * The edition's fields of the save forms. Their hooks are called when a form opens, and on each of
 * its renders.
 */
export interface SavePickers {
  /**
   * Where a dagboard or a brick is saved: each option's value is `org.bucket`. Without it the forms
   * have no such field, and save to the scope's private bucket.
   */
  useWhere?: () => SavePicker;
  /**
   * What a brick runs in, in the brick editor's save form: each option's value is the runtime's
   * `org.bucket/name`. Without it the form has no such field: a brick keeps its runtime, or gets the
   * first one the runtime catalogue lists.
   */
  useRuntime?: () => SavePicker;
}
