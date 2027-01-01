import React from 'react';

export type ButtonVariant =
  | 'filled'
  | 'tonal'
  | 'outlined'
  | 'text'
  | 'ghost'
  | 'outlined-neutral'
  | 'danger'
  | 'danger-text'
  | 'danger-tonal';
export type ButtonSize = 'sm' | 'md';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  filled: 'bg-primary text-on-primary shadow-e1',
  tonal: 'bg-secondary-container text-on-secondary-container',
  outlined: 'border border-outline bg-transparent text-primary',
  text: 'bg-transparent text-primary',
  ghost: 'bg-transparent text-on-surface-variant hover:text-on-surface',
  'outlined-neutral': 'border border-outline-variant bg-transparent text-on-surface-variant hover:text-on-surface',
  danger: 'bg-error text-on-error shadow-e1',
  'danger-text': 'bg-transparent text-error',
  'danger-tonal': 'bg-error-container text-on-error-container',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-label-md [&_svg]:size-4',
  md: 'h-11 px-4 text-label-lg sm:h-10 [&_svg]:size-[1.125rem]',
};

export function buttonClassName(
  variant: ButtonVariant = 'filled',
  size: ButtonSize = 'md',
  className = '',
): string {
  return [
    'state-layer inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-colors duration-150',
    'disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className,
  ]
    .filter(Boolean)
    .join(' ');
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'filled',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}) => (
  <button type={type} className={buttonClassName(variant, size, className)} {...rest}>
    {children}
  </button>
);
