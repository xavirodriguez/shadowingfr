import React from 'react';

type ProgressTone = 'primary' | 'success' | 'warning' | 'error';

interface LinearProgressProps {
  /** Accessible name describing what is progressing. */
  label: string;
  /** 0–100 for determinate progress; omit for an indeterminate indicator. */
  value?: number;
  tone?: ProgressTone;
  size?: 'sm' | 'md';
  className?: string;
}

const TONE_CLASSES: Record<ProgressTone, string> = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error',
};

export const LinearProgress: React.FC<LinearProgressProps> = ({
  label,
  value,
  tone = 'primary',
  size = 'sm',
  className = '',
}) => {
  const determinate = typeof value === 'number' && Number.isFinite(value);
  const clamped = determinate ? Math.max(0, Math.min(100, value)) : 0;

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={determinate ? Math.round(clamped) : undefined}
      className={`w-full overflow-hidden rounded-full bg-surface-container-highest ${
        size === 'md' ? 'h-2' : 'h-1.5'
      } ${className}`}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-200 ease-out ${
          determinate ? TONE_CLASSES[tone] : `progress-indeterminate ${TONE_CLASSES[tone]}`
        }`}
        style={determinate ? { width: `${clamped}%` } : undefined}
      />
    </div>
  );
};
