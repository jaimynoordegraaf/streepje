/**
 * Het verhaal van één persoon: elke streep, correctie, rondje en betaling.
 *
 * Los van het scherm gehouden, zodat het te proeven is (test/leesproef.ts). De
 * bedragen komen van dezelfde plek als overal: de prijs van het moment van
 * streepen, en anders de prijs in het menu.
 */

import { deviceLabel } from '../../src/lib/totals';
import type { AppEvent, Person } from '../../src/lib/types';

/** Eén regel uit het verhaal van een persoon. */
export type PersonRow = {
  at: number;
  kind: string;
  item: string;
  quantity: number | null;
  /** Null waar er voor deze persoon geen bedrag is: het geld van een rondje staat bij de gever. */
  cents: number | null;
  device: string;
  /** Een correctie valt op. */
  alert?: boolean;
};

export function buildPersonRows(event: AppEvent, person: Person): PersonRow[] {
  const nameOf = (id: string | null | undefined) =>
    (id && event.people.find((candidate) => candidate.id === id)?.name) || 'onbekend';
  const itemOf = (id: string) => event.menu.find((item) => item.id === id)?.name ?? 'onbekend item';
  const menuPrice = new Map(event.menu.map((item) => [item.id, item.priceCents]));

  const rows: PersonRow[] = [];
  for (const entry of event.entries) {
    const mine = entry.personId === person.id;
    const forMe = entry.forPersonId === person.id;
    if (!mine && !forMe) continue;

    const unit = entry.priceCents ?? menuPrice.get(entry.itemId) ?? 0;
    const inRound = Boolean(entry.roundId) && entry.delta > 0;
    const receivedRound = inRound && forMe && !mine;
    const gaveRound = inRound && mine && Boolean(entry.forPersonId) && entry.forPersonId !== person.id;

    rows.push({
      at: entry.createdAt,
      kind:
        entry.delta < 0
          ? 'Correctie'
          : receivedRound
            ? `Rondje van ${nameOf(entry.personId)}`
            : gaveRound
              ? `Rondje voor ${nameOf(entry.forPersonId)}`
              : inRound
                ? 'Rondje'
                : 'Turf',
      item: itemOf(entry.itemId),
      quantity: entry.delta,
      cents: receivedRound ? null : entry.delta * unit,
      device: deviceLabel(entry),
      alert: entry.delta < 0,
    });
  }

  if (person.paidAt && person.paidCents > 0) {
    rows.push({ at: person.paidAt, kind: 'Betaling', item: '', quantity: null, cents: person.paidCents, device: '' });
  }
  if (person.removedAt) {
    rows.push({
      at: person.removedAt,
      kind: 'Van de lijst gehaald',
      item: '',
      quantity: null,
      cents: null,
      device: person.removedBy ?? '',
    });
  }

  // Nieuwste eerst; bij dezelfde tijd houden ze hun volgorde.
  return rows.sort((a, b) => b.at - a.at);
}
