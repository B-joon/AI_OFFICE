/**
 * Banner (#58) — Fixed top banner for persistent system alerts.
 * Shows 1 banner at a time. Priority: error > warning > info.
 * Auto-dismiss on status recovery (e.g. WS reconnected).
 */

import { useNotificationStore } from '../../stores/notificationStore';
import type { NotificationLevel } from '@shared/types';

const BANNER_STYLES: Record<NotificationLevel, string> = {
  error: 'bg-red-600 text-white',
  warning: 'bg-yellow-500 text-yellow-950',
  info: 'bg-blue-600 text-white',
  success: 'bg-green-600 text-white',
};

export function Banner() {
  const banner = useNotificationStore((s) => s.banner);
  const clearBanner = useNotificationStore((s) => s.clearBanner);

  if (banner === null) return null;

  return (
    <div
      className={`fixed top-0 right-0 left-0 z-50 flex items-center justify-center gap-3 px-4 py-2 text-sm font-medium shadow-md ${BANNER_STYLES[banner.level]}`}
    >
      <span>{banner.message}</span>
      <button
        onClick={clearBanner}
        className="ml-2 rounded px-2 py-0.5 text-xs opacity-80 transition hover:opacity-100"
        aria-label="Dismiss banner"
      >
        x
      </button>
    </div>
  );
}
