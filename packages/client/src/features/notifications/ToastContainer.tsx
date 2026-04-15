/**
 * ToastContainer (#58) — Bottom-right toast notification stack.
 * Max 5 toasts, auto-dismiss after 5s, manual close.
 * Level-based styles: success(green), error(red), warning(yellow), info(blue).
 */

import { useNotificationStore } from '../../stores/notificationStore';
import type { NotificationLevel } from '@shared/types';

const LEVEL_STYLES: Record<NotificationLevel, string> = {
  success: 'border-green-500 bg-green-950/90 text-green-200',
  error: 'border-red-500 bg-red-950/90 text-red-200',
  warning: 'border-yellow-500 bg-yellow-950/90 text-yellow-200',
  info: 'border-blue-500 bg-blue-950/90 text-blue-200',
};

const LEVEL_ICONS: Record<NotificationLevel, string> = {
  success: 'V',
  error: 'X',
  warning: '!',
  info: 'i',
};

export function ToastContainer() {
  const toasts = useNotificationStore((s) => s.toasts);
  const dismissToast = useNotificationStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex w-80 items-start gap-3 rounded-lg border-l-4 p-3 shadow-lg backdrop-blur-sm transition-all ${LEVEL_STYLES[toast.level]}`}
        >
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-bold">
            {LEVEL_ICONS[toast.level]}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{toast.title}</p>
            <p className="mt-0.5 truncate text-xs opacity-80">{toast.message}</p>
          </div>
          <button
            onClick={() => dismissToast(toast.id)}
            className="shrink-0 text-xs opacity-60 transition hover:opacity-100"
            aria-label="Dismiss"
          >
            x
          </button>
        </div>
      ))}
    </div>
  );
}
