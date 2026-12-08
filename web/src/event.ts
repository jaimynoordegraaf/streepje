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

/** Een mislukte aanroep omdat de functie op de server (nog) niet bestaat. */
export function isMissingFunction(error: unknown): boolean {
  const text =
    typeof error === 'object' && error
      ? JSON.stringify(error) + String((error as { message?: unknown }).message ?? '')
      : String(error);
  return /PGRST202|Could not find the function|does not exist/i.test(text);
}

/** De stempel van een lijst, of dat de server er nog geen kent (migratie 025). */
export type Stamp = { supported: true; stamp: string } | { supported: false };

/**
 * Een paar tientallen tekens die veranderen zodra er iets nieuw is in de lijst
 * (zie supabase/025-web-stempel.sql). Zo hoeft de pagina de hele lijst niet
 * steeds op te halen om te weten of er iets is veranderd.
 */
export async function fetchStamp(rpc: Rpc, sessionId: string): Promise<Stamp> {
  const result = await rpc('web_session_stamp', { p_session_id: sessionId });
  if (result.error) {
    if (isMissingFunction(result.error)) return { supported: false };
    throw result.error;
  }
  return { supported: true, stamp: JSON.stringify(result.data) };
}

/** Een fout van de server, of niets. */
function check(result: { error: unknown }): void {
  if (result.error) throw result.error;
}

/** Een item van het menu wijzigen: alleen wat in de patch staat (supabase/027-web-schrijven.sql). */
export async function editMenuItem(rpc: Rpc, sessionId: string, itemId: string, patch: Record<string, unknown>): Promise<void> {
  check(await rpc('web_edit_menu_item', { p_session_id: sessionId, p_item_id: itemId, p_patch: patch }));
}

/** Een item toevoegen. Geeft het id terug. */
export async function addMenuItem(
  rpc: Rpc,
  sessionId: string,
  item: { name: string; cents: number; category: 'drink' | 'food'; ledger: string | null }
): Promise<string> {
  const result = await rpc('web_add_menu_item', {
    p_session_id: sessionId,
    p_name: item.name,
    p_price_cents: item.cents,
    p_category: item.category,
    p_ledger: item.ledger,
  });
  check(result);
  return String(result.data);
}

/** Een persoon wijzigen: naam, toevoeging, of van de lijst halen en terugzetten. */
export async function editPerson(rpc: Rpc, sessionId: string, personId: string, patch: Record<string, unknown>): Promise<void> {
  check(await rpc('web_edit_person', { p_session_id: sessionId, p_person_id: personId, p_patch: patch }));
}

/**
 * Een betaling vastleggen: een bedrag erbij, of eraf bij een negatief bedrag (recht 3).
 * Elk verzoek heeft een eigen nummer: een herhaling van hetzelfde nummer telt niet nog
 * een keer, ook niet als het antwoord de eerste keer wegviel. Geeft het nieuwe totaal terug.
 */
export async function addPayment(rpc: Rpc, sessionId: string, personId: string, cents: number, op: string): Promise<number> {
  const result = await rpc('web_add_payment', { p_session_id: sessionId, p_person_id: personId, p_cents: cents, p_op: op });
  check(result);
  return Number(result.data);
}

/** Een lijst afsluiten of weer openen (recht 3). */
export async function setClosed(rpc: Rpc, sessionId: string, closed: boolean): Promise<void> {
  check(await rpc('web_set_closed', { p_session_id: sessionId, p_closed: closed }));
}

export type RosterData = {
  sections: { id: string; name: string }[];
  members: { id: string; name: string; section_id: string | null; removed_at: string | null }[];
};

/** De ledenlijst en de speltakken van een groep (recht 3). */
export async function fetchRoster(rpc: Rpc, groupId: string): Promise<RosterData> {
  const result = await rpc('web_roster', { p_group_id: groupId });
  check(result);
  const data = (result.data ?? {}) as Partial<RosterData>;
  return { sections: data.sections ?? [], members: data.members ?? [] };
}

export async function addRosterMember(rpc: Rpc, groupId: string, name: string, sectionId: string | null): Promise<string> {
  const result = await rpc('web_roster_add', { p_group_id: groupId, p_name: name, p_section_id: sectionId });
  check(result);
  return String(result.data);
}

export async function editRosterMember(rpc: Rpc, groupId: string, id: string, patch: Record<string, unknown>): Promise<void> {
  check(await rpc('web_roster_edit', { p_group_id: groupId, p_id: id, p_patch: patch }));
}

export async function addSection(rpc: Rpc, groupId: string, name: string): Promise<string> {
  const result = await rpc('web_section_add', { p_group_id: groupId, p_name: name });
  check(result);
  return String(result.data);
}

export async function renameSection(rpc: Rpc, groupId: string, id: string, name: string): Promise<void> {
  check(await rpc('web_section_edit', { p_group_id: groupId, p_id: id, p_name: name }));
}

export async function removeSection(rpc: Rpc, groupId: string, id: string): Promise<void> {
  check(await rpc('web_section_remove', { p_group_id: groupId, p_id: id }));
}

/** Eén regel van het betalingslogboek (supabase/028-web-fase3.sql). */
export type PaymentLogRow = {
  id: number;
  person_id: string;
  delta_cents: number;
  paid_cents_after: number;
  source: 'web' | 'telefoon' | 'sql';
  email: string | null;
  device_name: string | null;
  created_at: string;
};

/** Het betalingslogboek van een lijst, nieuwste eerst (recht 3). Zonder 028 op de server: leeg. */
export async function fetchPaymentLog(rpc: Rpc, sessionId: string): Promise<PaymentLogRow[]> {
  const result = await rpc('web_payment_log', { p_session_id: sessionId });
  if (result.error) {
    if (isMissingFunction(result.error)) return [];
    throw result.error;
  }
  return (result.data ?? []) as PaymentLogRow[];
}

/** Wie een betaling deed, in woorden. */
export function paidBy(row: PaymentLogRow): string {
  if (row.source === 'web') return row.email ?? 'Beheerpagina';
  if (row.source === 'telefoon') return row.device_name ?? 'Een telefoon';
  return 'SQL-editor';
}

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
