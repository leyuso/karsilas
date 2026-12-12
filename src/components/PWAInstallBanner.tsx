import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-[#F59E0B]/15 border-b border-[#F59E0B]/35 px-4 py-2 flex items-center justify-center gap-2 text-xs font-medium text-[#FDE68A] shrink-0"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#F59E0B]" strokeWidth={2} />
      <span>Çevrimdışı mod — Önbellekteki veriler gösteriliyor</span>
    </div>
  );
}
