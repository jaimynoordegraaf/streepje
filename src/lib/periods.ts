/**
 * Tertalen, en wanneer een lijst vol is.
 *
 * De barploeg begint elk tertaal een nieuwe lopende rekening: januari tot en met
 * april, mei tot en met augustus, september tot en met december. Of eerder, als
 * iemand twee rijen streepjes vol heeft.
 *
 * Bewust zonder Expo of React, zodat dit in gewone Node te proberen is.
 */

import { guestsOf } from './guests';
import { activePeople, personItemCount } from './totals';
import type { AppEvent, Person } from './types';

/** Zoveel streepjes staan er op één rij. */
export const STREPEN_PER_RIJ = 50;
/** Bij zoveel volle rijen bij één naam vraagt de lijst om een nieuwe. */
export const VOLLE_RIJEN = 2;

const TERTAAL_NAMEN = ['jan–apr', 'mei–aug', 'sep–dec'];

/** 1, 2 of 3. */
export function tertaalOf(time: number): number {
  return Math.floor(new Date(time).getMonth() / 4) + 1;
}

/** "jan–apr 2027" */
export function tertaalLabel(year: number, tertaal: number): string {
  return `${TERTAAL_NAMEN[tertaal - 1]} ${year}`;
}

/**
 * Het voorstel voor de naam van een nieuwe lijst.
 *
 * Een week vooruit gekeken: wie eind december de nieuwe lijst klaarzet, bedoelt
 * die van januari. Bestaat de naam al (een volle lijst midden in het tertaal),
 * dan komt er een nummer achter.
 */
export function newTabName(taken: string[], now: number): string {
  const ahead = now + 7 * 24 * 60 * 60 * 1000;
  const base = `Streeplijst ${tertaalLabel(new Date(ahead).getFullYear(), tertaalOf(ahead))}`;
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  let number = 2;
  while (used.has(`${base} (${number})`.toLowerCase())) number++;
  return `${base} (${number})`;
}

/**
 * Wie op deze lopende rekening zijn rijen vol heeft, of null.
 *
 * Geteld zoals de regel in de lijst het laat zien: een lid met zijn gasten erbij.
 */
export function fullPerson(event: AppEvent): Person | null {
  if (event.kind !== 'tab') return null;
  const people = activePeople(event);
  const limit = STREPEN_PER_RIJ * VOLLE_RIJEN;
  return (
    people.find(
      (person) =>
        guestsOf(event, person.id, people).reduce(
          (sum, guest) => sum + personItemCount(event, guest.id),
          personItemCount(event, person.id)
        ) >= limit
    ) ?? null
  );
}
