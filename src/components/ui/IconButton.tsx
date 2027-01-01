import React from 'react';

export type IconButtonVariant = 'standard' | 'filled' | 'tonal' | 'outlined' | 'danger';
export type IconButtonSize = 'sm' | 'md';

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  standard: 'bg-transparent text-on-surface-variant hover:text-on-surface',
  filled: 'bg-primary text-on-primary shadow-e1',
  tonal: 'bg-secondary-container text-on-secondary-container',
  outlined: 'border border-outline-variant bg-transparent text-on-surface-variant',
  danger: 'bg-transparent text-on-surface-variant hover:text-error',
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: 'h-10 w-10 [&_svg]:size-4',
  md: 'h-11 w-11 [&_svg]:size-5 sm:h-10 sm:w-10',
};

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name is mandatory: icon-only buttons have no visible label. */
  'aria-label': string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
}

export const IconButton: React.FC<IconButtonProps> = ({
  variant = 'standard',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}) => (
  <button
    type={type}
    className={[
      'state-layer inline-flex shrink-0 cursor-pointer select-none items-center justify-center rounded-full transition-colors duration-150',
      'disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0',
      VARIANT_CLASSES[variant],
      SIZE_CLASSES[size],
      className,
    ]
      .filter(Boolean)
      .join(' ')}
    {...rest}
  >
    {children}
  </button>
);
