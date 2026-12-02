/**
 * Mensen, menu en lijstnaam samenvoegen met de server, zonder andermans werk weg
 * te halen (databaserapport #2, migratie 026).
 *
 * Turven worden alleen toegevoegd en kunnen elkaar niet overschrijven. Mensen en
 * menu worden wél gewijzigd. Daarom onthoudt dit toestel per gedeelde lijst wat
 * de server het laatst zei: de *basis*. Daarmee is altijd te zien wat er op dit
 * toestel veranderd is:
 *
 * - Versturen gaat alleen over rijen die van de basis afwijken, en de basis gaat
 *   mee. De database voegt per veld samen. Wat dit toestel niet veranderde,
 *   blijft zoals het op de server staat, en een betaling telt op (026).
 * - Ophalen werkt andersom, met dezelfde regel. Wat hier nog niet verstuurd is,
 *   blijft staan, en de rest komt van de server.
 *
 * Een verzending krijgt een eigen id en blijft bewaard (`DetailsOp`) tot de
 * server hem heeft aangenomen. Valt het antwoord weg, dan gaat precies dezelfde
 * verzending opnieuw, en de server telt hem dan niet nog een keer. Zolang er een
 * verzending onderweg is, wordt er niet samengevoegd. Anders zou de eigen
 * betaling twee keer meetellen: in de stand van de server én als wijziging hier.
 *
 * Zonder basis (een lijst van voor deze versie, of teruggezet uit een
 * bewaarbestand) geldt de vaste regel van 026: de nieuwste betaling wint, wie
 * weggehaald is blijft weggehaald, en verder wint de server.
 *
 * Alleen typen geïmporteerd, zodat dit ook buiten de app te proberen is.
 */

import type { AppEvent, MenuItem, Person } from './types';

/** Wat de server het laatst zei over naam, mensen en menu. */
export type DetailsBase = {
  name: string;
  people: Record<string, Person>;
  menu: Record<string, MenuItem>;
};

/** Eén verzending: elke rij met de basis waarop hij gemaakt is (null: nieuw). */
export type DetailsOp = {
  op: string;
  /** Alleen als de naam hier veranderd is. */
  name?: string;
  people: { row: Person; base: Person | null }[];
  menu: { row: MenuItem; base: MenuItem | null }[];
};

/** Wat de server terugstuurt na een verzending: de rijen zoals ze nu zijn. */
export type DetailsResult = {
  name?: string;
  people: Person[];
  menu: MenuItem[];
};

export type RemoteDetails = {
  name: string;
  people: Person[];
  menu: MenuItem[];
};

// ---------------------------------------------------------- vergelijken ----

const norm = <T>(value: T | undefined): T | null => (value === undefined ? null : value);

const PERSON_FIELDS = [
  'name',
  'note',
  'memberId',
  'billing',
  'guestOf',
  'rosterId',
] as const satisfies readonly (keyof Person)[];

const ITEM_FIELDS = [
  'name',
  'priceCents',
  'category',
  'hidden',
  'ledger',
] as const satisfies readonly (keyof MenuItem)[];

function sameItemField(a: MenuItem, b: MenuItem, field: (typeof ITEM_FIELDS)[number]): boolean {
  // Niet verborgen staat soms als `undefined` en soms als `false` opgeslagen.
  if (field === 'hidden') return Boolean(a.hidden) === Boolean(b.hidden);
  return norm(a[field]) === norm(b[field]);
}

/** Zelfde stand in alles wat naar de server gaat. */
export function samePerson(a: Person, b: Person): boolean {
  return (
    PERSON_FIELDS.every((field) => norm(a[field]) === norm(b[field])) &&
    a.paidCents === b.paidCents &&
    norm(a.paidAt) === norm(b.paidAt) &&
    norm(a.removedAt) === norm(b.removedAt) &&
    norm(a.removedBy) === norm(b.removedBy)
  );
}

export function sameItem(a: MenuItem, b: MenuItem): boolean {
  return ITEM_FIELDS.every((field) => sameItemField(a, b, field));
}

// ---------------------------------------------------------- samenvoegen ----

/**
 * De stand van één persoon: de server, met daarop wat hier sinds `base`
 * veranderd is. Zonder basis de vaste regel.
 */
export function rebasePerson(local: Person, base: Person | null | undefined, server: Person): Person {
  if (!base) {
    const localNewer = local.paidAt !== null && local.paidAt > (server.paidAt ?? -Infinity);
    const removal =
      server.removedAt !== null || local.removedAt === null
        ? { removedAt: server.removedAt, removedBy: server.removedBy }
        : { removedAt: local.removedAt, removedBy: local.removedBy };
    return {
      ...server,
      ...(localNewer ? { paidCents: local.paidCents, paidAt: local.paidAt } : {}),
      ...removal,
    };
  }

  const merged: Person = { ...server };
  for (const field of PERSON_FIELDS) {
    if (norm(local[field]) !== norm(base[field])) {
      (merged as Record<string, unknown>)[field] = local[field];
    }
  }
  // Geld telt op: wat hier bij (of af) ging, komt bovenop de server.
  merged.paidCents = Math.max(0, server.paidCents + local.paidCents - base.paidCents);
  const chosen = norm(local.paidAt) === norm(base.paidAt) ? server.paidAt : local.paidAt;
  merged.paidAt =
    merged.paidCents === 0 ? null : Math.max(chosen ?? -Infinity, server.paidAt ?? -Infinity);
  if (merged.paidAt === -Infinity) merged.paidAt = null;
  if (norm(local.removedAt) !== norm(base.removedAt)) {
    merged.removedAt = local.removedAt;
    merged.removedBy = local.removedBy;
  }
  return merged;
}

export function rebaseItem(local: MenuItem, base: MenuItem | null | undefined, server: MenuItem): MenuItem {
  if (!base) return server;
  const merged: MenuItem = { ...server };
  for (const field of ITEM_FIELDS) {
    if (!sameItemField(local, base, field)) {
      (merged as Record<string, unknown>)[field] = local[field];
    }
  }
  return merged;
}

function rebaseRows<T extends { id: string }>(
  local: T[],
  base: Record<string, T> | undefined,
  server: T[],
  merge: (local: T, base: T | undefined, server: T) => T
): T[] {
  const fromServer = new Map(server.map((row) => [row.id, row]));
  const result: T[] = [];
  for (const row of local) {
    const remote = fromServer.get(row.id);
    if (remote) result.push(merge(row, base?.[row.id], remote));
    // Wel in de basis, niet meer op de server: daar weggehaald.
    else if (!base?.[row.id]) result.push(row);
  }
  const known = new Set(local.map((row) => row.id));
  return [...result, ...server.filter((row) => !known.has(row.id))];
}

const byId = <T extends { id: string }>(rows: T[]): Record<string, T> =>
  Object.fromEntries(rows.map((row) => [row.id, row]));

/** De basis bij een stand die net van de server komt. */
export const baseFrom = (server: RemoteDetails): DetailsBase => ({
  name: server.name,
  people: byId(server.people),
  menu: byId(server.menu),
});

/**
 * De stand van de server overnemen, met daarop wat hier nog niet verstuurd is.
 * Geeft ook de nieuwe basis. Null als er een verzending onderweg is: dan eerst
 * die afmaken (zie boven).
 */
export function rebaseDetails(
  event: Pick<AppEvent, 'name' | 'people' | 'menu' | 'syncBase' | 'detailsInFlight'>,
  server: RemoteDetails
): { name: string; people: Person[]; menu: MenuItem[]; base: DetailsBase } | null {
  if (event.detailsInFlight) return null;
  const base = event.syncBase;
  return {
    name: base && event.name !== base.name ? event.name : server.name,
    people: rebaseRows(event.people, base?.people, server.people, rebasePerson),
    menu: rebaseRows(event.menu, base?.menu, server.menu, rebaseItem),
    base: baseFrom(server),
  };
}

// ------------------------------------------------------------ versturen ----

/**
 * Wat er te versturen is: de verzending die nog onderweg is, of anders een
 * nieuwe met alles wat van de basis afwijkt. Null als er niets is, en ook
 * zolang de server nog niet gelezen is (geen basis): eerst lezen, dan sturen.
 */
export function nextDetailsOp(
  event: Pick<AppEvent, 'name' | 'people' | 'menu' | 'syncBase' | 'detailsInFlight'>,
  newOpId: () => string
): DetailsOp | null {
  if (event.detailsInFlight) return event.detailsInFlight;
  const base = event.syncBase;
  if (!base) return null;
  const people = event.people
    .filter((row) => !base.people[row.id] || !samePerson(row, base.people[row.id]))
    .map((row) => ({ row, base: base.people[row.id] ?? null }));
  const menu = event.menu
    .filter((row) => !base.menu[row.id] || !sameItem(row, base.menu[row.id]))
    .map((row) => ({ row, base: base.menu[row.id] ?? null }));
  const name = event.name !== base.name ? event.name : undefined;
  if (people.length === 0 && menu.length === 0 && name === undefined) return null;
  return { op: newOpId(), ...(name !== undefined ? { name } : {}), people, menu };
}

/** Kort kenmerk van wat er te versturen is, om alleen bij een verandering te reageren. */
export function detailsWorkKey(
  event: Pick<AppEvent, 'name' | 'people' | 'menu' | 'syncBase' | 'detailsInFlight'>
): string {
  if (event.detailsInFlight) return `op:${event.detailsInFlight.op}`;
  const op = nextDetailsOp(event, () => '');
  return op ? JSON.stringify(op) : '';
}

/**
 * Na een geslaagde verzending: wat terugkwam wordt de basis. Is een rij hier
 * intussen weer veranderd, dan blijft die nieuwe wijziging staan, bovenop wat
 * de server nu heeft. Een verstuurde rij die niet terugkwam, nam de server niet
 * aan: die gaat terug naar zijn basis, of weg als hij nieuw was.
 */
export function settleDetails(
  event: Pick<AppEvent, 'name' | 'people' | 'menu' | 'syncBase'>,
  op: DetailsOp,
  result: DetailsResult
): { name: string; people: Person[]; menu: MenuItem[]; base: DetailsBase } {
  const base: DetailsBase = {
    name: event.syncBase?.name ?? event.name,
    people: { ...(event.syncBase?.people ?? {}) },
    menu: { ...(event.syncBase?.menu ?? {}) },
  };

  let name = event.name;
  if (op.name !== undefined) {
    const accepted = result.name ?? base.name;
    if (event.name === op.name) name = accepted;
    base.name = accepted;
  }

  const settle = <T extends { id: string }>(
    current: T[],
    sent: { row: T; base: T | null }[],
    back: T[],
    baseRows: Record<string, T>,
    same: (a: T, b: T) => boolean,
    merge: (local: T, base: T, server: T) => T
  ): T[] => {
    const returned = new Map(back.map((row) => [row.id, row]));
    const sentRows = new Map(sent.map((entry) => [entry.row.id, entry]));
    const out: T[] = [];
    for (const row of current) {
      const entry = sentRows.get(row.id);
      if (!entry) {
        out.push(row);
        continue;
      }
      const server = returned.get(row.id);
      if (server) {
        baseRows[row.id] = server;
        out.push(same(row, entry.row) ? server : merge(row, entry.row, server));
      } else if (entry.base) {
        // Geweigerd: terug naar wat de server had.
        out.push(entry.base);
      }
      // Nieuw en geweigerd: weg.
    }
    return out;
  };

  return {
    name,
    people: settle(event.people, op.people, result.people, base.people, samePerson, rebasePerson),
    menu: settle(event.menu, op.menu, result.menu, base.menu, sameItem, rebaseItem),
    base,
  };
}
