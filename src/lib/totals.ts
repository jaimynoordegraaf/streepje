/**
 * Pure calculation helpers. They take data in and give numbers back; they never
 * touch the store or the screen, which makes them easy to reason about.
 *
 * Everything here derives from the order log, so a total is always the sum of
 * entries rather than a number someone remembered to keep up to date.
 */

import type { AppEvent, MenuItem, OrderEntry, Person } from './types';

export type Line = {
  item: MenuItem;
  quantity: number;
  /** What one of these cost when it was turfed. */
  unitCents: number;
  lineCents: number;
};

/**
 * How many of each item one person has had: itemId -> quantity.
 *
 * Build this once per screen and read from it, rather than calling
 * `quantityFor` in a loop over the menu.
 */
export function quantities(event: AppEvent, personId: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const entry of event.entries) {
    if (entry.personId !== personId) continue;
    result[entry.itemId] = (result[entry.itemId] ?? 0) + entry.delta;
  }
  return result;
}

/**
 * Quantity of a single item for one person.
 *
 * Clamped at zero: corrections can in principle out-number orders if two
 * devices both correct the same mistake while offline, and a negative count
 * would be nonsense on screen.
 */
export function quantityFor(event: AppEvent, personId: string, itemId: string): number {
  let total = 0;
  for (const entry of event.entries) {
    if (entry.personId === personId && entry.itemId === itemId) total += entry.delta;
  }
  return Math.max(0, total);
}

/**
 * The price of every turf one person still has, oldest first: itemId -> prices.
 *
 * Each turf keeps the price it was charged at, so a menu change only affects
 * what is turfed afterwards.
 *
 * How many remain is the plain sum of the deltas, exactly as before, so the
 * count never depends on the order entries arrived in. Which ones remain is
 * the oldest: a correction takes off the most recent turf, the one a slip of
 * the finger just added. That matters once prices differ -- a correction
 * priced at today's price would not cancel a turf made at last month's, and
 * would leave a few cents behind on someone's tab.
 *
 * Ties on time fall back to the entry id, so every phone keeps the same turfs
 * and arrives at the same total.
 */
function remainingPrices(event: AppEvent, personId: string): Map<string, number[]> {
  const menuPrice = new Map(event.menu.map((item) => [item.id, item.priceCents]));
  const net = new Map<string, number>();
  const turfs = new Map<string, { at: number; id: string; price: number }[]>();

  for (const entry of event.entries) {
    if (entry.personId !== personId) continue;
    net.set(entry.itemId, (net.get(entry.itemId) ?? 0) + entry.delta);
    if (entry.delta <= 0) continue;

    // Entries from before prices were recorded count at the menu price, which
    // is what they were always counted at.
    const price = entry.priceCents ?? menuPrice.get(entry.itemId) ?? 0;
    const list = turfs.get(entry.itemId) ?? [];
    for (let i = 0; i < entry.delta; i++) list.push({ at: entry.createdAt, id: entry.id, price });
    turfs.set(entry.itemId, list);
  }

  const result = new Map<string, number[]>();
  for (const [itemId, list] of turfs) {
    // Clamped at zero, as the counts always were.
    const keep = Math.max(0, net.get(itemId) ?? 0);
    if (keep === 0) continue;
    list.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    result.set(itemId, list.slice(0, keep).map((turf) => turf.price));
  }
  return result;
}

/**
 * Every item one person consumed, with the money each line adds up to.
 *
 * One line per item per price. Three beers at 2.50 and one at 2.75 are two
 * lines, because a single line with one unit price would be wrong for one of
 * them, and an invoice has to show what was actually charged.
 */
export function personLines(event: AppEvent, personId: string): Line[] {
  const remaining = remainingPrices(event, personId);
  const lines: Line[] = [];
  for (const item of event.menu) {
    const prices = remaining.get(item.id);
    if (!prices) continue;
    const byPrice = new Map<number, number>();
    for (const price of prices) byPrice.set(price, (byPrice.get(price) ?? 0) + 1);
    for (const [unitCents, quantity] of byPrice) {
      lines.push({ item, quantity, unitCents, lineCents: quantity * unitCents });
    }
  }
  return lines;
}

export function personTotalCents(event: AppEvent, personId: string): number {
  const remaining = remainingPrices(event, personId);
  let total = 0;
  for (const item of event.menu) {
    for (const price of remaining.get(item.id) ?? []) total += price;
  }
  return total;
}

/**
 * What each item has cost one person so far: itemId -> cents.
 *
 * For a running amount beside an item, where splitting by price would be
 * clutter. The lines above are the place for that detail.
 */
export function itemCents(event: AppEvent, personId: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [itemId, prices] of remainingPrices(event, personId)) {
    result[itemId] = prices.reduce((sum, price) => sum + price, 0);
  }
  return result;
}

/**
 * How many things one person has had in total, regardless of price.
 *
 * Telt wat iemand dronk, niet wat hij betaalt: een drankje uit een rondje telt
 * bij de ontvanger (`forPersonId`), ook al staat het geld op de gever. Het
 * bedrag volgt de gever, zie `personTotalCents`.
 */
export function personItemCount(event: AppEvent, personId: string): number {
  const counts: Record<string, number> = {};
  for (const entry of event.entries) {
    if ((entry.forPersonId ?? entry.personId) !== personId) continue;
    counts[entry.itemId] = (counts[entry.itemId] ?? 0) + entry.delta;
  }
  return Object.values(counts).reduce((sum, quantity) => sum + Math.max(0, quantity), 0);
}

/** Eén rondje: wie gaf, wat, voor wie, en wat het kostte. */
export type Round = {
  id: string;
  at: number;
  giverId: string;
  deviceName: string | null;
  /** Per drankje hoeveel, in de volgorde van het menu. */
  items: { itemId: string; quantity: number }[];
  /**
   * Wie een drankje kreeg, elk één keer, de gever zelf meegeteld als hij meedronk.
   * Leeg bij een rondje zonder namen: zo boekt de app ze sinds de plus en min.
   */
  recipientIds: string[];
  cents: number;
};

/**
 * De rondjes van een lijst, oudste eerst.
 *
 * In de opslag zijn het losse regels (één per drankje), zodat niets in het log
 * hoeft te veranderen. Hier worden ze weer bij elkaar gezocht, voor het
 * logboek en de export.
 */
export function rounds(event: AppEvent): Round[] {
  const menuPrice = new Map(event.menu.map((item) => [item.id, item.priceCents]));
  const menuOrder = new Map(event.menu.map((item, index) => [item.id, index]));
  const byId = new Map<string, Round>();
  const counts = new Map<string, Map<string, number>>();

  for (const entry of event.entries) {
    if (!entry.roundId || entry.delta <= 0) continue;
    let round = byId.get(entry.roundId);
    if (!round) {
      round = {
        id: entry.roundId,
        at: entry.createdAt,
        giverId: entry.personId,
        deviceName: entry.deviceName,
        items: [],
        recipientIds: [],
        cents: 0,
      };
      byId.set(entry.roundId, round);
      counts.set(entry.roundId, new Map());
    }
    round.at = Math.min(round.at, entry.createdAt);
    const perItem = counts.get(entry.roundId)!;
    perItem.set(entry.itemId, (perItem.get(entry.itemId) ?? 0) + entry.delta);
    const recipient = entry.forPersonId;
    if (recipient && !round.recipientIds.includes(recipient)) round.recipientIds.push(recipient);
    round.cents += entry.delta * (entry.priceCents ?? menuPrice.get(entry.itemId) ?? 0);
  }

  for (const [id, round] of byId) {
    round.items = [...counts.get(id)!]
      .map(([itemId, quantity]) => ({ itemId, quantity }))
      .sort((a, b) => (menuOrder.get(a.itemId) ?? 0) - (menuOrder.get(b.itemId) ?? 0));
  }
  return [...byId.values()].sort((a, b) => a.at - b.at);
}

/**
 * Wat een persoon met rondjes te maken had, om onder zijn naam te zetten:
 * hoeveel hij gaf aan anderen, en wat hij van wie kreeg. Zonder bedragen: het
 * geld staat bij de gever.
 */
export function roundsFor(
  event: AppEvent,
  personId: string
): { gave: number; received: { giverId: string; quantity: number; itemIds: string[] }[] } {
  let gave = 0;
  const received = new Map<string, { giverId: string; quantity: number; itemIds: string[] }>();
  for (const entry of event.entries) {
    if (!entry.roundId || entry.delta <= 0) continue;
    // Zonder namen (null) is het gegeven, niet zelf gedronken.
    const recipient = entry.forPersonId ?? null;
    if (entry.personId === personId && recipient !== personId) gave += entry.delta;
    if (recipient === personId && entry.personId !== personId) {
      const known = received.get(entry.personId) ?? {
        giverId: entry.personId,
        quantity: 0,
        itemIds: [] as string[],
      };
      known.quantity += entry.delta;
      for (let i = 0; i < entry.delta; i++) known.itemIds.push(entry.itemId);
      received.set(entry.personId, known);
    }
  }
  return { gave, received: [...received.values()] };
}

/** People still part of the event. Removed ones are kept, but do not count. */
export function activePeople(event: AppEvent): Person[] {
  return event.people.filter((person) => person.removedAt === null);
}

/**
 * Een naam om op te sorteren: zonder hoofdletters en zonder accenten, dus Zoë
 * staat bij de Z en Émile bij de E.
 *
 * Bewust een eigen vergelijking en niet `localeCompare('nl')`. Wat een toestel
 * onder een taalcode verstaat, hangt af van de ICU-gegevens van dat toestel: Hermes
 * op Android en iOS kunnen hoofdletters, accenten en leestekens verschillend
 * rangschikken, en dezelfde lijst moet op de iPad en op een Galaxy dezelfde
 * volgorde hebben.
 */
function nameKey(name: string): string {
  let text = name.trim().toLowerCase();
  // Ontbinden en de losse accenten weghalen. Mocht een toestel `normalize` niet
  // kennen, dan blijft de naam zoals hij is: dat is nog steeds op alfabet.
  try {
    if (typeof text.normalize === 'function') {
      text = text.normalize('NFD').replace(/[̀-ͯ]/g, '');
    }
  } catch {
    // laten staan
  }
  // Letters die niet in een grondletter en een accent uiteenvallen.
  return text
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/đ/g, 'd');
}

/** Naam-voor-naam op alfabet, gelijk op elk toestel. Gelijke namen blijven in volgorde. */
export function compareNames(a: string, b: string): number {
  const left = nameKey(a);
  const right = nameKey(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * De namen zoals ze in de lijst staan: eerst wie in deze lijst streepjes heeft
 * (het hele seizoen, alle regels van de lijst), op alfabet, daarna wie nog niets
 * heeft, ook op alfabet.
 *
 * Veel leden komen één keer per jaar en anderen elke week; zo staan de
 * regelmatigen bij elkaar en vind je de rest ook nog op alfabet.
 *
 * Telt wat iemand dronk, niet wat hij betaalt (zie `personItemCount`): een
 * drankje uit een rondje telt bij wie het kreeg.
 *
 * Dit is een momentopname. Het scherm bepaalt de volgorde als de lijst opent en
 * houdt hem dan vast (zie `use-list-order.ts`), zodat een naam niet onder je
 * vinger verschuift terwijl je turft.
 */
export function peopleForList(event: AppEvent): Person[] {
  // Eén ronde langs alle regels in plaats van `personItemCount` per persoon.
  const perPerson = new Map<string, Map<string, number>>();
  for (const entry of event.entries) {
    const who = entry.forPersonId ?? entry.personId;
    const items = perPerson.get(who) ?? new Map<string, number>();
    items.set(entry.itemId, (items.get(entry.itemId) ?? 0) + entry.delta);
    perPerson.set(who, items);
  }
  const keyed = activePeople(event).map((person, index) => {
    // Zoals `personItemCount`: per drankje op nul afgekapt, dus een correctie
    // die de enige streep weghaalt zet iemand weer bij "nog niets".
    let drinks = 0;
    for (const quantity of perPerson.get(person.id)?.values() ?? []) drinks += Math.max(0, quantity);
    return { person, index, drinker: drinks > 0 };
  });
  return keyed
    .sort(
      (a, b) =>
        Number(b.drinker) - Number(a.drinker) ||
        compareNames(a.person.name, b.person.name) ||
        a.index - b.index
    )
    .map((each) => each.person);
}

/** People taken off the event, newest removal last. */
export function removedPeople(event: AppEvent): Person[] {
  return event.people
    .filter((person) => person.removedAt !== null)
    .sort((a, b) => (a.removedAt ?? 0) - (b.removedAt ?? 0));
}

/** Items still offered. Hidden ones keep their price for past turfs. */
export function activeMenu(event: AppEvent): MenuItem[] {
  return event.menu.filter((item) => !item.hidden);
}

export function eventTotalCents(event: AppEvent): number {
  return activePeople(event).reduce((sum, person) => sum + personTotalCents(event, person.id), 0);
}

/**
 * Does this person pay at the end of the evening?
 *
 * Only a guest at an event does. Everyone on a tab, and every member at an
 * event, is invoiced by the treasurer instead -- so for them there is nothing
 * to collect tonight: no amount owing, no "paid" badge, no payment buttons.
 * Checked against the list as well as the person, so a row an older app added
 * to a tab with the default "tonight" is still treated as invoiced.
 */
export function paysTonight(event: AppEvent, person: Person): boolean {
  return event.kind === 'event' && person.billing === 'tonight';
}

/**
 * What one person still has to pay tonight. Never negative: overpaying is not
 * a debt. Zero for anyone on the invoice, whose total is the treasurer's to
 * collect, not the bar's.
 */
export function personOutstandingCents(event: AppEvent, person: Person): number {
  if (!paysTonight(event, person)) return 0;
  return Math.max(0, personTotalCents(event, person.id) - person.paidCents);
}

/**
 * Settled when nothing is left owing tonight, which changes again if they
 * order more. Never true for someone on the invoice: they have not paid, they
 * simply do not pay here.
 */
export function isSettled(event: AppEvent, person: Person): boolean {
  return paysTonight(event, person) && personOutstandingCents(event, person) === 0;
}

/** Money actually collected at the bar. */
export function eventPaidCents(event: AppEvent): number {
  return activePeople(event)
    .filter((person) => paysTonight(event, person))
    .reduce((sum, person) => sum + person.paidCents, 0);
}

/**
 * Money still to come in tonight.
 *
 * Summed per person rather than taken from the grand total, so someone who
 * overpaid cannot quietly cancel out what somebody else still owes.
 */
export function eventOutstandingCents(event: AppEvent): number {
  return activePeople(event).reduce(
    (sum, person) => sum + personOutstandingCents(event, person),
    0
  );
}

/** What goes onto the treasurer's invoice rather than being paid at the bar. */
export function eventInvoiceCents(event: AppEvent): number {
  return activePeople(event)
    .filter((person) => !paysTonight(event, person))
    .reduce((sum, person) => sum + personTotalCents(event, person.id), 0);
}

/**
 * Every removal, newest last.
 *
 * Corrections are ordinary rows with a negative delta, so they were always in
 * the data -- they were simply never shown. Surfacing them is half of what
 * makes removals safe: the PIN stops a casual removal, and this makes any
 * removal that does happen impossible to hide.
 */
export function corrections(event: AppEvent, personId?: string): OrderEntry[] {
  return event.entries
    .filter((entry) => entry.delta < 0 && (personId === undefined || entry.personId === personId))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** How many individual turfs have been taken off, across the whole event. */
export function correctionCount(event: AppEvent): number {
  return corrections(event).reduce((sum, entry) => sum - entry.delta, 0);
}

/** Who this phone is, so its own older entries can still be recognised. */
export type LocalDevice = {
  deviceId: string;
  deviceName: string | null;
};

/**
 * How to name the phone that logged an entry, for someone reading the record.
 *
 * Normally this is the name that phone carried at the time, copied onto the
 * entry when it was written, so a later rename cannot revise history.
 *
 * Entries written before naming existed carry nothing. Where such an entry
 * came from the phone doing the reading, its current name is used instead:
 * inferred rather than recorded, but far more use than a fragment of an id.
 * Anything else falls back to that fragment, which at least tells two phones
 * apart.
 */
export function deviceLabel(entry: OrderEntry, local?: LocalDevice): string {
  if (entry.deviceName && entry.deviceName.trim() !== '') return entry.deviceName;

  if (local && entry.deviceId === local.deviceId) {
    return local.deviceName && local.deviceName.trim() !== ''
      ? local.deviceName
      : 'deze telefoon';
  }

  return `telefoon ${entry.deviceId.slice(0, 6)}`;
}
