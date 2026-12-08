/**
 * De voorraad van een groep, voor de webpagina: de aanroepen van
 * `supabase/031-voorraad.sql`. Los van api.ts gehouden met een meegegeven `rpc`,
 * zodat de proef (test/voorraadproef.ts) dezelfde code tegen PGlite draait.
 *
 * Rekenen gebeurt in de gedeelde code van de app (src/lib/stock.ts), zodat de
 * pagina en de app hetzelfde verschil en dezelfde export geven.
 */

import {
  moveFromRow,
  moveToRow,
  overviewFromRows,
  productFromRow,
  type StockMove,
  type StockOverviewPeriod,
  type StockProduct,
} from '../../src/lib/stock';
import type { Rpc } from './event';

export type StockData = { level: number; products: StockProduct[]; moves: StockMove[] };

export async function fetchStock(rpc: Rpc, groupId: string): Promise<StockData> {
  const { data, error } = await rpc('stock_read', { p_group_id: groupId });
  if (error) throw error;
  const body = (data ?? {}) as { level?: number; products?: Record<string, unknown>[]; moves?: Record<string, unknown>[] };
  return {
    level: Number(body.level ?? 0),
    products: (body.products ?? []).map(productFromRow),
    moves: (body.moves ?? []).map(moveFromRow),
  };
}

export async function fetchStockOverview(rpc: Rpc, groupId: string, bounds: number[]): Promise<StockOverviewPeriod[]> {
  if (bounds.length < 2) return [];
  const { data, error } = await rpc('stock_overview', {
    p_group_id: groupId,
    p_bounds: bounds.map((at) => new Date(at).toISOString()),
  });
  if (error) throw error;
  return overviewFromRows(data);
}

/** Regels toevoegen. Een regel die de server weigert, is een fout op de pagina. */
export async function addStock(rpc: Rpc, groupId: string, moves: StockMove[]): Promise<void> {
  const { data, error } = await rpc('stock_add', { p_group_id: groupId, p_rows: moves.map(moveToRow) });
  if (error) throw error;
  const refused = ((data ?? {}) as { refused?: string[] }).refused ?? [];
  if (refused.length > 0) throw new Error('Stock row refused');
}

export async function saveProduct(
  rpc: Rpc,
  groupId: string,
  id: string,
  patch: Record<string, unknown>
): Promise<StockProduct> {
  const { data, error } = await rpc('stock_save_product', { p_group_id: groupId, p_id: id, p_patch: patch });
  if (error) throw error;
  return productFromRow(data as Record<string, unknown>);
}

/** Een nieuw id voor een regel of product, zoals het toestel er een maakt. */
export function newStockId(): string {
  return crypto.randomUUID();
}

/** Een regel van de pagina: wie het is, zet de server er zelf bij (het e-mailadres). */
export function webMove(move: Omit<StockMove, 'id' | 'who' | 'source'>): StockMove {
  return { ...move, id: newStockId(), who: null, source: 'web' };
}
