import { describe, expect, it, vi } from 'vitest';
import {
  getActiveListenerCount,
  sortByIsoDesc,
  subscribeRealtimeBundle,
} from '../../src/lib/realtimeFirestore';
import { CANDIDATE_WORK_STATUSES } from '../../src/services/superAdminService';
import { clearStorageStatusCache, createBackblazeB2StorageAdapter } from '../../src/services/videoStorageAdapter';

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

  it('caches default /api/health status for 30s with in-flight dedupe and supports cache invalidation', async () => {
    clearStorageStatusCache();
    const origFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          ok: true,
          configured: true,
          b2Configured: true,
          firebaseConfigured: true,
          uploadPolicyLoaded: true,
          maxFileSizeBytes: 10 * 1024 * 1024 * 1024,
        }),
      };
    });
    try {
      const adapterA = createBackblazeB2StorageAdapter({ apiBaseUrl: 'https://cache-test.workers.dev' });
      const adapterB = createBackblazeB2StorageAdapter({ apiBaseUrl: 'https://cache-test.workers.dev' });
      const [resA, resB] = await Promise.all([adapterA.checkStatus(), adapterB.checkStatus()]);
      expect(resA.configured).toBe(true);
      expect(resB.configured).toBe(true);
      expect(fetchCalls).toBe(1); // In-flight deduplication + shared cache

      const resC = await adapterA.checkStatus();
      expect(resC.configured).toBe(true);
      expect(fetchCalls).toBe(1); // Served from 30s cache

      clearStorageStatusCache();
      await adapterA.checkStatus();
      expect(fetchCalls).toBe(2); // Re-fetched after explicit invalidation
    } finally {
      clearStorageStatusCache();
      globalThis.fetch = origFetch;
    }
  });
});
