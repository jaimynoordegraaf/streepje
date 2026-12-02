/**
 * Van databaserijen naar de typen van de app.
 *
 * Een kopie van wat `src/lib/sync.ts` in de app doet (toPerson, toItem, toEntry).
 * Daar kan het niet vandaan komen, want sync.ts hangt aan Expo en aan de opslag
 * van de telefoon. Verandert er een kolom in de database, dan moeten allebei mee.
 *
 * Alles hierna rekent met de gedeelde code uit `src/lib`: totalen, logboek en
 * exports komen zo uit dezelfde functies als op de telefoon.
 */

import type {
  AppEvent,
  Category,
  LedgerCategory,
  ListKind,
  MenuItem,
  OrderEntry,
  Person,
} from '../../src/lib/types';

export type PersonRow = {
  id: string;
  name: string;
  note: string | null;
  paid_cents: number | null;
  paid_at: string | null;
  removed_at: string | null;
  removed_by: string | null;
  member_id: string | null;
  billing: 'invoice' | 'tonight';
  guest_of: string | null;
  roster_id?: string | null;
};

export type ItemRow = {
  id: string;
  name: string;
  price_cents: number;
  category: string;
  hidden: boolean | null;
  ledger: LedgerCategory | null;
};

export type EntryRow = {
  id: string;
  person_id: string;
  item_id: string;
  delta: number;
  device_id: string;
  device_name: string | null;
  price_cents: number | null;
  for_person_id?: string | null;
  round_id?: string | null;
  created_at: string;
};

export type SessionRow = {
  id: string;
  name: string;
  kind: string;
  closed: boolean;
  created_at: string;
  group_id?: string | null;
};

const toPerson = (row: PersonRow): Person => ({
  id: row.id,
  name: row.name,
  note: row.note ?? undefined,
  paidCents: row.paid_cents ?? 0,
  paidAt: row.paid_at ? Date.parse(row.paid_at) : null,
  removedAt: row.removed_at ? Date.parse(row.removed_at) : null,
  removedBy: row.removed_by ?? null,
  memberId: row.member_id ?? null,
  billing: row.billing === 'invoice' ? 'invoice' : 'tonight',
  guestOf: row.guest_of ?? null,
  rosterId: row.roster_id ?? null,
});

const toItem = (row: ItemRow): MenuItem => ({
  id: row.id,
  name: row.name,
  priceCents: row.price_cents,
  category: row.category as Category,
  hidden: row.hidden ?? false,
  ledger: row.ledger ?? undefined,
});

const toEntry = (row: EntryRow): OrderEntry => ({
  id: row.id,
  personId: row.person_id,
  itemId: row.item_id,
  delta: row.delta,
  deviceId: row.device_id,
  deviceName: row.device_name,
  priceCents: row.price_cents ?? null,
  forPersonId: row.for_person_id ?? null,
  roundId: row.round_id ?? null,
  createdAt: Date.parse(row.created_at),
});

/** Een lijst zoals de app hem kent, uit wat de server teruggaf. Alleen om te lezen. */
export function toEvent(
  session: SessionRow,
  people: PersonRow[],
  items: ItemRow[],
  entries: EntryRow[]
): AppEvent {
  return {
    id: session.id,
    name: session.name,
    kind: (session.kind === 'tab' ? 'tab' : 'event') as ListKind,
    createdAt: Date.parse(session.created_at),
    people: people.map(toPerson),
    menu: items.map(toItem),
    entries: entries.map(toEntry).sort((a, b) => a.createdAt - b.createdAt),
    unsyncedEntryIds: [],
    closed: session.closed,
    groupId: session.group_id ?? null,
    share: null,
    correctionPin: null,
  };
}
