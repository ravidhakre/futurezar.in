/**
 * FutureZar — Reusable Cloud Firestore Real-Time Subscription Engine (`onSnapshot`)
 *
 * Architecture & Safety Invariants:
 * 1. Uses native Firestore `onSnapshot()` — NEVER polling or `setInterval`.
 * 2. Tracks active listener count (`getActiveListenerCount()`) to guarantee zero leaks
 *    after component unmount, user logout, or role/query-scope transitions.
 * 3. Preserves latest available snapshot data during temporary offline disconnects
 *    and automatically resynchronizes when connectivity returns.
 * 4. Every query adheres strictly to Firestore Security Rules and logged-in user scope.
 */

import { useEffect, useState } from 'react';
import { onSnapshot } from 'firebase/firestore';

const activeListeners = new Set();

export function getActiveListenerCount() {
  return activeListeners.size;
}

export function serializeSnapshotTimestamp(val) {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  return null;
}

export function mapSnapshotDoc(snap) {
  const data = snap.data() || {};
  return {
    id: snap.id,
    ...data,
    createdAtIso: serializeSnapshotTimestamp(data.createdAt),
    updatedAtIso: serializeSnapshotTimestamp(data.updatedAt),
    assignedAtIso: serializeSnapshotTimestamp(data.assignedAt),
    submittedAtIso: serializeSnapshotTimestamp(data.submittedAt),
    acceptedAtIso: serializeSnapshotTimestamp(data.acceptedAt),
  };
}

export function sortByIsoDesc(items, field = 'createdAtIso') {
  return [...items].sort((a, b) => String(b[field] || '').localeCompare(String(a[field] || '')));
}

function isBrowserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Low-level tracked Firestore document listener with automatic cleanup tracking.
 */
export function subscribeTrackedDoc(docRef, { map = (snap) => (snap.exists() ? mapSnapshotDoc(snap) : null), onData, onError }) {
  let closed = false;
  let hasEmitted = false;
  let lastFromCache = null;
  let lastExists = null;
  const token = Symbol('doc-listener');
  activeListeners.add(token);

  const rawUnsub = onSnapshot(
    docRef,
    { includeMetadataChanges: true },
    (snap) => {
      if (closed) return;
      const fromCache = Boolean(snap.metadata?.fromCache);
      const hasPendingWrites = Boolean(snap.metadata?.hasPendingWrites);
      const exists = snap.exists();
      // Skip metadata-only duplicate snapshots when cache state and pending writes haven't changed
      if (hasEmitted && fromCache === lastFromCache && exists === lastExists && hasPendingWrites) {
        return;
      }
      hasEmitted = true;
      lastFromCache = fromCache;
      lastExists = exists;
      onData(map(snap), {
        exists,
        fromCache,
        hasPendingWrites,
      });
    },
    (err) => {
      if (closed) return;
      onError?.(err);
    }
  );

  return () => {
    if (closed) return;
    closed = true;
    activeListeners.delete(token);
    try {
      rawUnsub();
    } catch {
      // Ignore already-closed listener
    }
  };
}

/**
 * Low-level tracked Firestore collection/query listener with automatic cleanup tracking.
 */
export function subscribeTrackedQuery(
  firestoreQuery,
  { map = mapSnapshotDoc, sort = null, onData, onError }
) {
  let closed = false;
  let hasEmitted = false;
  let lastFromCache = null;
  const token = Symbol('query-listener');
  activeListeners.add(token);

  const rawUnsub = onSnapshot(
    firestoreQuery,
    { includeMetadataChanges: true },
    (snap) => {
      if (closed) return;
      const fromCache = Boolean(snap.metadata?.fromCache);
      const hasPendingWrites = Boolean(snap.metadata?.hasPendingWrites);
      // Skip redundant metadata-only snapshot callbacks when zero documents changed and cache state is unchanged
      if (
        hasEmitted &&
        fromCache === lastFromCache &&
        !hasPendingWrites &&
        typeof snap.docChanges === 'function' &&
        snap.docChanges().length === 0
      ) {
        return;
      }
      hasEmitted = true;
      lastFromCache = fromCache;
      let items = snap.docs.map(map);
      if (typeof sort === 'function') {
        items = sort(items);
      }
      onData(items, {
        fromCache,
        hasPendingWrites,
      });
    },
    (err) => {
      if (closed) return;
      onError?.(err);
    }
  );

  return () => {
    if (closed) return;
    closed = true;
    activeListeners.delete(token);
    try {
      rawUnsub();
    } catch {
      // Ignore already-closed listener
    }
  };
}

/**
 * Subscribes to multiple named Firestore docs/queries atomically under one lifecycle handle.
 *
 * Spec item shape:
 *   { type: 'collection', query, map?, sort?, initialValue? }
 *   { type: 'doc', ref, map?, initialValue? }
 */
export function subscribeRealtimeBundle(specs, onStateChange) {
  const entries = Object.entries(specs || {}).filter(([, spec]) => Boolean(spec));
  const data = {};
  const settled = new Set();
  const fromCacheFlags = {};
  const errors = {};
  let unsubscribed = false;

  for (const [key, spec] of entries) {
    data[key] = spec.initialValue !== undefined ? spec.initialValue : spec.type === 'doc' ? null : [];
  }

  let emitTimer = null;
  const flushEmit = () => {
    emitTimer = null;
    if (unsubscribed) return;
    const allSettled = entries.length === 0 || settled.size >= entries.length;
    const anyLiveServer = Object.values(fromCacheFlags).some((isCache) => isCache === false);
    const anyFromCache = Object.values(fromCacheFlags).some((isCache) => isCache === true);
    const errorCount = Object.keys(errors).length;

    let syncStatus = 'connecting';
    if (isBrowserOffline()) {
      syncStatus = 'offline';
    } else if (entries.length === 0) {
      syncStatus = 'live';
    } else if (errorCount >= entries.length && entries.length > 0) {
      syncStatus = 'error';
    } else if (allSettled) {
      syncStatus = anyLiveServer || !anyFromCache ? 'live' : 'offline';
    }

    onStateChange({
      data: { ...data },
      loading: !allSettled,
      syncStatus,
      errors: { ...errors },
      lastSyncedAt: new Date().toISOString(),
    });
  };

  // Coalesce burst snapshots from multi-listener bundles into a single React commit per animation frame (~16ms)
  const emit = (immediate = false) => {
    if (unsubscribed) return;
    if (immediate || entries.length <= 1) {
      if (emitTimer) {
        clearTimeout(emitTimer);
        emitTimer = null;
      }
      flushEmit();
      return;
    }
    if (!emitTimer) {
      emitTimer = setTimeout(flushEmit, 16);
    }
  };

  if (entries.length === 0) {
    emit(true);
    return () => {
      unsubscribed = true;
    };
  }

  const unsubs = [];

  for (const [key, spec] of entries) {
    if (spec.type === 'doc') {
      const unsub = subscribeTrackedDoc(spec.ref, {
        map: spec.map,
        onData: (val, meta) => {
          data[key] = val;
          fromCacheFlags[key] = meta.fromCache;
          delete errors[key];
          settled.add(key);
          emit();
        },
        onError: (err) => {
          errors[key] = err?.code || err?.message || 'error';
          settled.add(key);
          emit();
        },
      });
      unsubs.push(unsub);
    } else {
      const unsub = subscribeTrackedQuery(spec.query, {
        map: spec.map,
        sort: spec.sort,
        onData: (items, meta) => {
          data[key] = items;
          fromCacheFlags[key] = meta.fromCache;
          delete errors[key];
          settled.add(key);
          emit();
        },
        onError: (err) => {
          errors[key] = err?.code || err?.message || 'error';
          settled.add(key);
          emit();
        },
      });
      unsubs.push(unsub);
    }
  }

  const handleOnline = () => emit();
  const handleOffline = () => emit();
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }

  return () => {
    unsubscribed = true;
    if (emitTimer) {
      clearTimeout(emitTimer);
      emitTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
    for (const unsub of unsubs) {
      unsub();
    }
  };
}

/**
 * React hook for subscribing to a reactive bundle of Firestore real-time listeners.
 * Automatically unsubscribes on unmount or when `deps` change (logout, role switch, etc.).
 */
export function useRealtimeBundle(buildSpecs, initialData, deps = []) {
  const [state, setState] = useState(() => ({
    data: initialData,
    loading: true,
    syncStatus: isBrowserOffline() ? 'offline' : 'connecting',
    errors: {},
    lastSyncedAt: null,
  }));

  useEffect(() => {
    const specs = typeof buildSpecs === 'function' ? buildSpecs() : null;
    if (!specs || Object.keys(specs).length === 0) {
      setState({
        data: initialData,
        loading: false,
        syncStatus: isBrowserOffline() ? 'offline' : 'live',
        errors: {},
        lastSyncedAt: null,
      });
      return undefined;
    }

    setState((prev) => ({
      ...prev,
      loading: true,
      syncStatus: isBrowserOffline() ? 'offline' : 'connecting',
    }));

    const unsub = subscribeRealtimeBundle(specs, (nextState) => {
      setState((prev) => ({
        ...nextState,
        data: { ...initialData, ...prev.data, ...nextState.data },
      }));
    });

    return () => {
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}
