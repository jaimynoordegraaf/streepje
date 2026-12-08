/**
 * De voorraad van de groep op dit toestel: ophalen, bewaren en versturen.
 *
 * De bar-iPad is vaak offline. Een telling of inkoop gaat daarom eerst in een
 * wachtrij op het toestel (stockOutbox in store.ts) en pas daarna naar de
 * server, zodra dat lukt: hier bij het openen van een voorraadscherm, en bij elke
 * keer dat de groep wordt bijgewerkt (use-group-sync.ts). Elke regel heeft een id
 * van het toestel, dus versturen mag zo vaak als nodig. Zie 031.
 *
 * Het overzicht (de streepjes per periode) rekent de server uit, want daarvoor
 * zijn alle lijsten van de groep nodig, ook afgesloten lijsten die niet op dit
 * toestel staan. Offline blijft het laatst opgehaalde overzicht staan.
 */

import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { describeError } from './errors';
import { countDue, mergeMoves, overviewBounds, tellingenOf, type StockMove } from './stock';
import { newId, useStore, type StoredStock } from './store';
import { isSyncConfigured } from './supabase';
import { fetchStock, fetchStockOverview, pushStockMoves } from './sync';

let flushing: Promise<void> | null = null;

/** De wachtrij van de huidige groep versturen. Eén verzending tegelijk; stil bij een fout. */
export function flushStockOutbox(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    try {
      const { group, stockOutbox } = useStore.getState();
      if (!group || !isSyncConfigured) return;
      const waiting = stockOutbox.filter((entry) => entry.groupId === group.id).map((entry) => entry.move);
      for (let start = 0; start < waiting.length; start += 200) {
        const { done, refused } = await pushStockMoves(group.id, waiting.slice(start, start + 200));
        useStore.getState().settleStockOutbox([...done, ...refused]);
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/**
 * Eerst versturen, dan alles opnieuw lezen, dan de streepjes voor de perioden.
 * Gooit een fout als het niet lukt; wat er al bewaard was, blijft staan.
 */
export async function refreshStock(): Promise<void> {
  const group = useStore.getState().group;
  if (!group || !isSyncConfigured) return;
  await flushStockOutbox().catch(() => {});
  const fresh = await fetchStock(group.id);
  const before = useStore.getState().stock;
  const kept = before && before.groupId === group.id ? before : null;
  const stock: StoredStock = {
    groupId: group.id,
    level: fresh.level,
    products: fresh.products,
    moves: fresh.moves,
    overview: kept?.overview ?? null,
    overviewAt: kept?.overviewAt ?? null,
    fetchedAt: Date.now(),
  };
  useStore.getState().setStock(stock);

  const local = useStore.getState().stockOutbox.filter((entry) => entry.groupId === group.id);
  const bounds = overviewBounds(tellingenOf(mergeMoves(fresh.moves, local.map((entry) => entry.move))));
  const overview = await fetchStockOverview(group.id, bounds);
  const now = useStore.getState().stock;
  if (now && now.groupId === group.id) {
    useStore.getState().setStock({ ...now, overview, overviewAt: Date.now() });
  }
}

/**
 * Nieuwe regels invoeren: eerst in de wachtrij op dit toestel, dan op de
 * achtergrond versturen en opnieuw lezen. Lukt dat niet, dan gaan ze later mee.
 */
export function addStockMoves(moves: Omit<StockMove, 'id' | 'who' | 'source'>[]): void {
  const { group, deviceName } = useStore.getState();
  if (!group) return;
  useStore.getState().queueStockMoves(
    group.id,
    moves.map((move) => ({ ...move, id: newId(), who: deviceName, source: 'app' as const }))
  );
  void refreshStock().catch(() => {});
}

export function useStock() {
  const group = useStore((state) => state.group);
  const stored = useStore((state) => state.stock);
  const outbox = useStore((state) => state.stockOutbox);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groupId = group?.id ?? null;

  const refresh = useCallback(async () => {
    if (!groupId || !isSyncConfigured) return;
    setRefreshing(true);
    try {
      await refreshStock();
      setError(null);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setRefreshing(false);
    }
  }, [groupId]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  const stock = stored && stored.groupId === groupId ? stored : null;
  const pending = useMemo(
    () => outbox.filter((entry) => entry.groupId === groupId).map((entry) => entry.move),
    [outbox, groupId]
  );
  const moves = useMemo(() => mergeMoves(stock?.moves ?? [], pending), [stock?.moves, pending]);
  const tellingen = useMemo(() => tellingenOf(moves), [moves]);
  const products = stock?.products ?? [];

  return {
    group,
    stock,
    products,
    moves,
    tellingen,
    pendingCount: pending.length,
    refresh,
    refreshing,
    error,
  };
}

/**
 * Wat er in Beheer bij de rijen van de voorraad staat, zonder iets op te halen:
 * uit wat dit toestel al weet. Het puntje bij Tellen staat aan rond het eind van
 * een tertaal als er dan nog niet geteld is (stock.ts, countDue).
 */
export function useStockSummary(): {
  lastCountAt: number | null;
  due: boolean;
  boundary: number;
  pendingCount: number;
  productCount: number;
} {
  const group = useStore((state) => state.group);
  const stored = useStore((state) => state.stock);
  const outbox = useStore((state) => state.stockOutbox);
  return useMemo(() => {
    const stock = stored && stored.groupId === group?.id ? stored : null;
    const pending = outbox.filter((entry) => entry.groupId === group?.id).map((entry) => entry.move);
    const tellingen = tellingenOf(mergeMoves(stock?.moves ?? [], pending));
    const { due, boundary } = countDue(tellingen, Date.now());
    return {
      lastCountAt: tellingen.length > 0 ? tellingen[tellingen.length - 1].at : null,
      due,
      boundary,
      pendingCount: pending.length,
      productCount: stock?.products.filter((product) => product.removedAt === null).length ?? 0,
    };
  }, [stored, outbox, group?.id]);
}
