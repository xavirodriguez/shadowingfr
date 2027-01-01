import React from 'react';
import { X } from 'lucide-react';

export type MessageTone = 'info' | 'success' | 'warning' | 'error';

interface InlineMessageProps {
  tone: MessageTone;
  children: React.ReactNode;
  icon?: React.ReactNode;
  role?: 'status' | 'alert';
  className?: string;
  onDismiss?: () => void;
  dismissLabel?: string;
}

const TONE_CLASSES: Record<MessageTone, string> = {
  info: 'bg-primary-container text-on-primary-container',
  success: 'bg-success-container text-on-success-container',
  warning: 'bg-warning-container text-on-warning-container',
  error: 'bg-error-container text-on-error-container',
};

export const InlineMessage: React.FC<InlineMessageProps> = ({
  tone,
  children,
  icon,
  role,
  className = '',
  onDismiss,
  dismissLabel = 'Fermer le message',
}) => (
  <div
    role={role ?? (tone === 'error' ? 'alert' : 'status')}
    className={`flex items-start justify-between gap-3 rounded-lg px-4 py-3 text-body-md [&_svg]:shrink-0 ${TONE_CLASSES[tone]} ${className}`}
  >
    <div className="flex min-w-0 items-start gap-2.5">
      {icon ? <span className="mt-0.5 flex [&_svg]:size-[1.125rem]">{icon}</span> : null}
      <div className="min-w-0">{children}</div>
    </div>
    {onDismiss ? (
      <button
        type="button"
        aria-label={dismissLabel}
        onClick={onDismiss}
        className="state-layer -my-1.5 -mr-2 inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full [&_svg]:size-4"
      >
        <X />
      </button>
    ) : null}
  </div>
);
