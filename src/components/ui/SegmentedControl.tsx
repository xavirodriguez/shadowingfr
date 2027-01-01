import React from 'react';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string | number> {
  /** Accessible name for the group of mutually exclusive options. */
  label: string;
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className = '',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-surface-container-high p-1 ${className}`}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            aria-label={option.ariaLabel}
            aria-pressed={selected}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={[
              'state-layer inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-sm px-3 text-label-md whitespace-nowrap transition-colors duration-150',
              'disabled:pointer-events-none disabled:opacity-40',
              selected
                ? 'bg-secondary-container font-semibold text-on-secondary-container'
                : 'text-on-surface-variant',
            ].join(' ')}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
