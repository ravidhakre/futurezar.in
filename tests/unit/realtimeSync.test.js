import { describe, expect, it, vi } from 'vitest';
import {
  getActiveListenerCount,
  sortByIsoDesc,
  subscribeRealtimeBundle,
} from '../../src/lib/realtimeFirestore';
import { CANDIDATE_WORK_STATUSES } from '../../src/services/superAdminService';

describe('FutureZar Real-Time Engine & Assignment Helpers — Unit Tests', () => {
  it('defines the 3 simplified staff candidate work statuses', () => {
    expect(CANDIDATE_WORK_STATUSES).toEqual(['Pending', 'In Progress', 'Completed']);
  });

  it('sorts timestamped snapshot records descending deterministically', () => {
    const sorted = sortByIsoDesc([
      { id: '1', createdAtIso: '2026-12-10T10:00:00.000Z' },
      { id: '3', createdAtIso: '2026-12-12T10:00:00.000Z' },
      { id: '2', createdAtIso: '2026-12-11T10:00:00.000Z' },
    ]);
    expect(sorted.map((x) => x.id)).toEqual(['3', '2', '1']);
  });

  it('handles empty spec bundles cleanly with zero leaked listeners', () => {
    const onState = vi.fn();
    const unsub = subscribeRealtimeBundle({}, onState);
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({
        loading: false,
        syncStatus: 'live',
      })
    );
    expect(getActiveListenerCount()).toBe(0);
    unsub();
    expect(getActiveListenerCount()).toBe(0);
  });
});
