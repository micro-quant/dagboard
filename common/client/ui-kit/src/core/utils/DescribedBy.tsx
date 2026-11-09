// A Mantine input inside the Input.Wrapper of a group of inputs, such as a number and its unit,
// shows the group's error under the group, and its field should point at that text. Mantine's
// Input sets its field's aria-describedby from the context of its own wrapper, dropping one passed
// to it, so the group's error id goes in that context, through the input's inputContainer.
import { useContext, type ReactNode } from 'react';
import { InputWrapperContext } from '@mantine/core';

function DescribedBy({ ids, children }: { ids: string; children: ReactNode }) {
  const wrapper = useContext(InputWrapperContext);
  const describedBy = [wrapper.describedBy, ids].filter(Boolean).join(' ');
  return (
    <InputWrapperContext.Provider value={{ ...wrapper, describedBy }}>
      {children}
    </InputWrapperContext.Provider>
  );
}

/**
 * An inputContainer for a Mantine input whose field the texts with ids `ids` describe too, besides
 * its own description and error, or the field as it is, for no ids.
 */
export const describedBy =
  (ids: string | undefined) =>
  (children: ReactNode): ReactNode =>
    ids ? <DescribedBy ids={ids}>{children}</DescribedBy> : children;
