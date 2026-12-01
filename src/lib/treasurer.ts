/**
 * Het blok dat de penningmeester in zijn sheet plakt, per tertaal.
 *
 * Die sheet is ouder dan deze app en heeft een vaste indeling: per streeplijst
 * één blok, met per lid een rij en vaste kolommen. De app verzint daar niets
 * bij, hij vult precies die kolommen.
 *
 * Twee dingen die bij het narekenen tellen:
 *  - de zes gewone kolommen zijn *aantallen*; de sheet rekent zelf met eigen
 *    stuksprijzen, die niet dezelfde hoeven te zijn als die van de bar;
 *  - Overig is *geld*. Een BBQ of het eten op een evenement loopt via dezelfde
 *    afrekening, en daar hoort een bedrag, geen aantal.
 *
 * Los van export.ts gehouden, want dat bestand praat met het bestandssysteem
 * en de deelknop van het toestel. Zo blijft dit in gewone Node te testen.
 */

import { csvRow, formatDate, formatDateTime } from './csv';
import { guestsOf, isGuestOfMember } from './guests';
import { LEDGER } from './ledger';
import { centsToPlainNumber } from './money';
import { tertaalLabel, tertaalOf } from './periods';
import { activePeople, paysTonight } from './totals';
import type { AppEvent } from './types';

/** `tertaal` is 1 (jan–apr), 2 (mei–aug) of 3 (sep–dec): het vakje "Periode". */
export type Period = { label: string; from: number; to: number; tertaal: number };

const startOfTertaal = (year: number, tertaal: number) =>
  new Date(year, (tertaal - 1) * 4, 1).getTime();
const endOfTertaal = (year: number, tertaal: number) =>
  new Date(year, tertaal * 4, 1).getTime() - 1;

/** De tertalen waarin in deze lijst daadwerkelijk is geturfd, nieuwste eerst. */
export function periodsInEvent(event: AppEvent): Period[] {
  const seen = new Map<string, Period>();
  for (const entry of event.entries) {
    const year = new Date(entry.createdAt).getFullYear();
    const tertaal = tertaalOf(entry.createdAt);
    const key = `${year}-${tertaal}`;
    if (!seen.has(key)) {
      seen.set(key, {
        label: tertaalLabel(year, tertaal),
        from: startOfTertaal(year, tertaal),
        to: endOfTertaal(year, tertaal),
        tertaal,
      });
    }
  }
  return [...seen.values()].sort((a, b) => b.from - a.from);
}

/**
 * De hele lijst als één periode. Als "Periode" geldt het tertaal waarin het
 * meest is geturfd: een lijst die een paar dagen eerder begon hoort daar bij.
 */
export function wholeEventPeriod(event: AppEvent): Period {
  const times = event.entries.map((entry) => entry.createdAt);
  const from = times.length > 0 ? Math.min(...times) : event.createdAt;
  const to = times.length > 0 ? Math.max(...times) : Date.now();
  const counts = [0, 0, 0];
  for (const time of times) counts[tertaalOf(time) - 1]++;
  return {
    label: 'Hele lijst',
    from,
    to,
    tertaal: times.length > 0 ? counts.indexOf(Math.max(...counts)) + 1 : tertaalOf(from),
  };
}

/**
 * Waar de penningmeester uit kiest. Valt alles in één tertaal, dan valt er niets
 * te kiezen. Anders eerst de hele lijst, en daaronder elk tertaal apart.
 */
export function exportChoices(event: AppEvent): Period[] {
  const periods = periodsInEvent(event);
  if (periods.length === 0) return [wholeEventPeriod(event)];
  return periods.length === 1 ? periods : [wholeEventPeriod(event), ...periods];
}

export function buildTreasurerCsv(event: AppEvent, period: Period): string {
  const rows: string[] = [];
  const columns = LEDGER.filter((entry) => !entry.money);

  const itemById = new Map(event.menu.map((item) => [item.id, item]));
  // Alleen wie op factuur gaat. Gasten die dezelfde avond afrekenen horen niet
  // op de factuur van de penningmeester thuis.
  const invoiced = activePeople(event).filter((person) => !paysTonight(event, person));
  // Op een lopende rekening staat een gast onder zijn lid, en zijn streepjes gaan
  // op de factuur van dat lid: één regel per lid. Een gast zonder lid dat op de
  // factuur staat houdt zijn eigen regel.
  const people = invoiced.filter((person) => !isGuestOfMember(event, person, invoiced));

  rows.push(csvRow(['Lijst', event.name]));
  rows.push(csvRow(['Van', formatDate(period.from)]));
  rows.push(csvRow(['Tot', formatDate(period.to)]));
  rows.push(csvRow(['Periode', period.tertaal]));
  rows.push(csvRow(['Geëxporteerd', formatDateTime(Date.now())]));
  rows.push('');

  rows.push(
    csvRow(['Naam', 'Toevoeging', ...columns.map((column) => column.label), 'Overig', 'Totaal'])
  );

  /**
   * De tweede kolom: waar iemand bij hoort.
   *
   * Voor een gast van buiten is dat meestal de eigen scoutinggroep. Turft
   * iemand mee op een ander, dan hoort dát er ook in, want de penningmeester
   * ziet anders een naam die hij nergens kan plaatsen. Allebei kan.
   */
  const addition = (person: (typeof people)[number]): string => {
    const host = person.guestOf
      ? event.people.find((candidate) => candidate.id === person.guestOf)?.name
      : undefined;
    return [person.note, host ? `gast van ${host}` : null].filter(Boolean).join(' · ');
  };

  /** Hoeveel een gast in deze periode had, om bij het lid te kunnen zeggen waaruit het bestaat. */
  const guestCount = (guestId: string): number =>
    event.entries.reduce(
      (sum, entry) =>
        entry.personId === guestId && entry.createdAt >= period.from && entry.createdAt <= period.to
          ? sum + entry.delta
          : sum,
      0
    );

  const totals = new Map<string, number>();
  let totalOverigCents = 0;
  let totalCents = 0;

  for (const person of people) {
    const counts = new Map<string, number>();
    let overigCents = 0;
    let personCents = 0;
    const guests = guestsOf(event, person.id, invoiced);
    const own = new Set([person.id, ...guests.map((guest) => guest.id)]);

    for (const entry of event.entries) {
      if (!own.has(entry.personId)) continue;
      if (entry.createdAt < period.from || entry.createdAt > period.to) continue;

      const item = itemById.get(entry.itemId);
      const ledger = item?.ledger ?? 'overig';
      // De prijs van het moment van turven, net als overal elders: een latere
      // prijswijziging mag een afgerekend tertaal niet verschuiven.
      const cents = entry.delta * (entry.priceCents ?? item?.priceCents ?? 0);
      personCents += cents;

      if (ledger === 'overig') overigCents += cents;
      else counts.set(ledger, (counts.get(ledger) ?? 0) + entry.delta);
    }

    for (const column of columns) {
      totals.set(column.value, (totals.get(column.value) ?? 0) + (counts.get(column.value) ?? 0));
    }
    totalOverigCents += overigCents;
    totalCents += personCents;

    // Ook wie in deze periode niets had krijgt een regel: de penningmeester
    // plakt het blok naast een vaste namenlijst, en een ontbrekende regel laat
    // alles eronder verschuiven.
    rows.push(
      csvRow([
        person.name,
        // Wat van gasten is staat erbij, zodat de penningmeester ziet waaruit de
        // regel bestaat: "incl. gast Pieter (2)".
        [
          addition(person),
          guests.length > 0
            ? 'incl. ' + guests.map((guest) => `${guest.name} (${guestCount(guest.id)})`).join(', ')
            : null,
        ]
          .filter(Boolean)
          .join(' · '),
        ...columns.map((column) => counts.get(column.value) ?? 0),
        centsToPlainNumber(overigCents),
        centsToPlainNumber(personCents),
      ])
    );
  }

  rows.push('');
  rows.push(
    csvRow([
      'Totaal',
      '',
      ...columns.map((column) => totals.get(column.value) ?? 0),
      centsToPlainNumber(totalOverigCents),
      centsToPlainNumber(totalCents),
    ])
  );

  // Items zonder kolom vallen onder Overig. Dat is een keuze, geen fout, maar
  // de beheerder moet het weten: meestal is er gewoon een nieuw drankje
  // toegevoegd waar nog geen kolom bij staat.
  const unlabelled = event.menu.filter((item) => !item.hidden && !item.ledger);
  if (unlabelled.length > 0) {
    rows.push('');
    rows.push(csvRow(['Let op: deze items tellen als Overig omdat ze geen kolom hebben']));
    for (const item of unlabelled) rows.push(csvRow([item.name]));
  }

  return rows.join('\n');
}
