import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface Props {
  simulatedOffline?: boolean;
  pendingCount?: number;
}

export const OfflineIndicator: React.FC<Props> = ({ simulatedOffline = false, pendingCount = 0 }) => {
  const isOnline = useOnlineStatus();
  const offline = !isOnline || simulatedOffline;

  if (!offline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2.5 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        Offline Mode — Check-ins are cryptographically cached locally
        {pendingCount > 0 ? ` (${pendingCount} queued)` : ''}.
      </span>
    </div>
  );
};
