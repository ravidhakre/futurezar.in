import React from 'react';
import { ArrowRight, Lock, ShieldAlert } from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';

export default function LockedFeatureBanner({
  title,
  reason,
  currentState,
  requiredStateLabel,
  actionLabel,
  onAction,
  isSuspendedOrRejected = false,
}) {
  return (
    <Card className="mx-auto max-w-2xl text-center py-10 px-6">
      <div
        className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
          isSuspendedOrRejected ? 'bg-rose-50 text-rose-600' : 'bg-[#EAF7FF] text-[#159BD7]'
        }`}
      >
        {isSuspendedOrRejected ? <ShieldAlert className="h-7 w-7" /> : <Lock className="h-7 w-7" />}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <Badge variant={isSuspendedOrRejected ? 'danger' : 'warning'}>
          Current Status: {currentState}
        </Badge>
        {requiredStateLabel && !isSuspendedOrRejected && (
          <Badge variant="neutral">Unlocks at: {requiredStateLabel}</Badge>
        )}
      </div>
      <h2 className="mt-4 font-display text-xl font-extrabold text-[#16324F]">{title}</h2>
      <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-[#64748B]">{reason}</p>
      {actionLabel && onAction && (
        <div className="mt-6">
          <Button variant={isSuspendedOrRejected ? 'outline' : 'cta'} onClick={onAction}>
            {actionLabel} <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </Card>
  );
}
