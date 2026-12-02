/**
 * Wat er veranderd is aan een menu-item of een persoon, als patch voor de server.
 *
 * Alleen wat de gebruiker echt veranderde gaat mee. Zo overschrijft een wijziging
 * van de naam niet de prijs die intussen op de iPad is aangepast. De server
 * controleert alles nog eens (supabase/027-web-schrijven.sql); dit is voor een
 * duidelijke melding vooraf.
 *
 * Los van het scherm gehouden, zodat het te proeven is (test/leesproef.ts).
 */

import { centsToInput, parsePrice } from '../../src/lib/money';
import type { LedgerCategory, MenuItem, Person } from '../../src/lib/types';

export const MAX_NAME = 60;
export const MAX_NOTE = 80;
/** Zoals de server: hoogstens duizend euro. */
export const MAX_PRICE_CENTS = 100_000;

export type Patch = Record<string, unknown>;
export type Result = { ok: true; patch: Patch } | { ok: false; error: string };

export type ItemForm = {
  name: string;
  price: string;
  category: 'drink' | 'food';
  /** Leeg: geen kolom bij de penningmeester. */
  ledger: '' | LedgerCategory;
};

export type PersonForm = { name: string; note: string };

export function itemForm(item: MenuItem): ItemForm {
  return {
    name: item.name,
    price: centsToInput(item.priceCents),
    category: item.category,
    ledger: item.ledger ?? '',
  };
}

export function personForm(person: Person): PersonForm {
  return { name: person.name, note: person.note ?? '' };
}

/** Controleert een naam, en geeft de nette versie of een melding. */
function cleanName(text: string): { name: string } | { error: string } {
  const name = text.trim();
  if (name === '') return { error: 'Vul een naam in.' };
  if (name.length > MAX_NAME) return { error: `Een naam is hoogstens ${MAX_NAME} tekens.` };
  return { name };
}

/** Een prijs in centen, of een melding. */
export function priceCents(text: string): { cents: number } | { error: string } {
  const cents = parsePrice(text);
  if (cents === null) return { error: 'Vul een bedrag in, bijvoorbeeld 1,50.' };
  if (cents > MAX_PRICE_CENTS) return { error: 'Een prijs is hoogstens € 1000.' };
  return { cents };
}

/** Een betaling is hoogstens € 10.000, zoals de server. */
export const MAX_PAYMENT_CENTS = 1_000_000;

/** Een bedrag voor een betaling of terugboeking, in centen: meer dan nul. */
export function paymentCents(text: string): { cents: number } | { error: string } {
  const cents = parsePrice(text);
  if (cents === null || cents === 0) return { error: 'Vul een bedrag in, bijvoorbeeld 12,50.' };
  if (cents > MAX_PAYMENT_CENTS) return { error: 'Een bedrag is hoogstens € 10.000.' };
  return { cents };
}

/** Een nieuw verzendnummer voor een betaling. Hetzelfde nummer opnieuw sturen telt niet dubbel. */
export function newOp(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Het verzendnummer voor een betaling van dit bedrag aan deze persoon. Een herhaling na
 * een mislukte verzending (bijvoorbeeld zonder verbinding) krijgt hetzelfde nummer: is de
 * eerste toch aangekomen, dan telt de tweede niet nog een keer. Een ander bedrag of een
 * andere persoon is een nieuwe betaling en krijgt een nieuw nummer.
 */
export function opFor(pending: { key: string; op: string } | null, personId: string, cents: number): { key: string; op: string } {
  const key = `${personId}|${cents}`;
  return pending && pending.key === key ? pending : { key, op: newOp() };
}

/** De patch voor een item: alleen de velden die anders zijn. Leeg betekent: niets veranderd. */
export function itemPatch(item: MenuItem, form: ItemForm): Result {
  const patch: Patch = {};

  const name = cleanName(form.name);
  if ('error' in name) return { ok: false, error: name.error };
  if (name.name !== item.name) patch.name = name.name;

  const price = priceCents(form.price);
  if ('error' in price) return { ok: false, error: price.error };
  if (price.cents !== item.priceCents) patch.price_cents = price.cents;

  if (form.category !== item.category) patch.category = form.category;

  const ledger = form.ledger === '' ? null : form.ledger;
  if (ledger !== (item.ledger ?? null)) patch.ledger = ledger;

  return { ok: true, patch };
}

/** De patch voor een persoon: alleen naam en toevoeging, en alleen wat anders is. */
export function personPatch(person: Person, form: PersonForm): Result {
  const patch: Patch = {};

  const name = cleanName(form.name);
  if ('error' in name) return { ok: false, error: name.error };
  if (name.name !== person.name) patch.name = name.name;

  const note = form.note.trim();
  if (note.length > MAX_NOTE) return { ok: false, error: `Een toevoeging is hoogstens ${MAX_NOTE} tekens.` };
  const wanted = note === '' ? null : note;
  if (wanted !== (person.note ?? null)) patch.note = wanted;

  return { ok: true, patch };
}

/** Een nieuw item, gecontroleerd. */
export function newItem(
  form: ItemForm
): { ok: true; name: string; cents: number; category: 'drink' | 'food'; ledger: LedgerCategory | null } | { ok: false; error: string } {
  const name = cleanName(form.name);
  if ('error' in name) return { ok: false, error: name.error };
  const price = priceCents(form.price);
  if ('error' in price) return { ok: false, error: price.error };
  return { ok: true, name: name.name, cents: price.cents, category: form.category, ledger: form.ledger === '' ? null : form.ledger };
}
