export function formatCurrency(amount) {
  if (typeof amount !== 'number' || Number.isNaN(amount)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatNumber(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return '0';
  return new Intl.NumberFormat('en-IN').format(value);
}

export function getStatusVariant(status = '') {
  const normalized = status.toLowerCase();
  if (
    ['active', 'approved', 'completed', 'paid', 'verified', 'open', 'present', 'online', 'resolved'].some((k) =>
      normalized.includes(k)
    )
  ) {
    return 'success';
  }
  if (
    ['pending', 'review', 'in progress', 'scheduled', 'processing', 'onboarding', 'under review', 'partial'].some((k) =>
      normalized.includes(k)
    )
  ) {
    return 'warning';
  }
  if (
    ['rejected', 'flagged', 'overdue', 'absent', 'closed', 'paused', 'critical', 'escalated'].some((k) =>
      normalized.includes(k)
    )
  ) {
    return 'danger';
  }
  return 'info';
}
