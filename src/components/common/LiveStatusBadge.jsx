import React from 'react';
import { WifiOff } from 'lucide-react';

export default function LiveStatusBadge({ status = 'live', className = '' }) {
  if (!status) return null;

  if (status === 'offline') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 ${className}`}
        title="Connection offline — showing latest synchronized records. Updates will sync automatically once reconnected."
      >
        <WifiOff className="h-3 w-3" />
        <span>Offline</span>
      </span>
    );
  }

  if (status === 'connecting') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/30 bg-[#EAF7FF] px-2.5 py-1 text-[11px] font-bold text-[#159BD7] ${className}`}
        title="Connecting to Cloud Firestore real-time stream..."
      >
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#159BD7]" />
        <span>Connecting</span>
      </span>
    );
  }

  if (status === 'error') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 ${className}`}
        title="Real-time sync encountered an error — retrying automatically."
      >
        <span className="h-2 w-2 rounded-full bg-rose-500" />
        <span>Sync Issue</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 ${className}`}
      title="Connected to Cloud Firestore real-time stream (auto-updating without refresh)"
    >
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
      </span>
      <span>Live</span>
    </span>
  );
}
