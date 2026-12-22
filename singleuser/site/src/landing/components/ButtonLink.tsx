import type { ReactNode } from 'react';
import { isExternal } from '../links.ts';
import { Arrow } from './Icon.tsx';

type Variant = 'primary' | 'teal' | 'secondary' | 'light' | 'ghost-dark';

interface ButtonLinkProps {
  href: string;
  children: ReactNode;
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  /** The arrow after the label; off for buttons that sit in a row with an arrowed one. */
  arrow?: boolean;
  className?: string;
}

/** A link styled as a button. Links that leave the site open in a new tab, with an icon saying so. */
export function ButtonLink({ href, children, variant = 'primary', size = 'md', arrow = true, className }: ButtonLinkProps) {
  const external = isExternal(href);
  const classes = ['btn', `btn--${variant}`, size !== 'md' && `btn--${size}`, className].filter(Boolean).join(' ');
  return (
    <a className={classes} href={href} {...(external ? { target: '_blank', rel: 'noopener' } : {})}>
      {children}
      {arrow && <Arrow />}
      {external && <span className="visually-hidden"> (opens in a new tab)</span>}
    </a>
  );
}
