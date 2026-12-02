/**
 * Een lijst ophalen via de leesfuncties van de server, in stukken.
 *
 * Los van api.ts gehouden, dat de verbinding en de omgeving van de browser
 * kent. Dit krijgt de aanroep van buiten, zodat het ook zonder browser en zonder
 * Supabase te proeven is (zie test/leesproef.ts).
 */

import { toEvent, type EntryRow, type ItemRow, type PersonRow, type SessionRow } from './rows';
import type { AppEvent } from '../../src/lib/types';

/** Een functie van de server aanroepen. Past op `supabase.rpc`. */
export type Rpc = (
  fn: string,
  args: Record<string, unknown>
) => PromiseLike<{ data: unknown; error: unknown }>;

/** Zo veel turven per keer. De server begrenst op 2000; 1000 is ruim onder de rijgrens van de API. */
export const PAGE = 1000;
/** Een rem op het aantal stukken, voor het geval de server steeds hetzelfde terugstuurt. */
const MAX_PAGES = 500;

/** Eén lijst helemaal ophalen: personen, menu en alle turven, in stukken. */
export async function fetchEvent(rpc: Rpc, sessionId: string): Promise<AppEvent> {
  const head = await rpc('web_session', { p_session_id: sessionId });
  if (head.error) throw head.error;
  const body = head.data as {
    session: SessionRow;
    people: PersonRow[];
    items: ItemRow[];
  };

  const entries: EntryRow[] = [];
  let after: { created_at: string; id: string } | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await rpc('web_entries', {
      p_session_id: sessionId,
      p_after_at: after?.created_at ?? null,
      p_after_id: after?.id ?? null,
      p_limit: PAGE,
    });
    if (result.error) throw result.error;
    const rows = (result.data ?? []) as EntryRow[];
    entries.push(...rows);
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1];
  }

  return toEvent(body.session, body.people ?? [], body.items ?? [], entries);
}
