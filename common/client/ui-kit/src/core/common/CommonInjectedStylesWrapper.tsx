import { useMemo, type CSSProperties, type ReactNode } from 'react';
import styled from '@emotion/styled';
import { Box, type BoxProps } from '@mantine/core';

import { scopedCss } from './scoped-css.ts';

type StyledBoxProps = BoxProps & {
  cssString: string;
  id: string;
  children: ReactNode;
};

// We need 100% height and width when using this in WidgetComponent (which is the only place its currently used) because
// without it, the widgets don't scale when resized.
const StyledBox = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'cssString',
})<StyledBoxProps>`
  ${(props) => props.cssString}
`;

export const CommonInjectedStylesWrapper = ({
  cssString,
  children,
  style,
}: {
  cssString: string;
  children: ReactNode;
  style?: CSSProperties;
}) => {
  // Only the rules for the box and what it holds, so the CSS can't style the rest of the page
  const scoped = useMemo(() => scopedCss(cssString), [cssString]);
  return (
    <StyledBox cssString={scoped} style={style} id="styled-box">
      {children}
    </StyledBox>
  );
};
