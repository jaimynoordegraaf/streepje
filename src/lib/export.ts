/**
 * Turning an event into something you can check outside the app.
 *
 * Two shapes are offered:
 *  - a CSV file, for opening in Excel / Numbers / Google Sheets;
 *  - a short text summary, for pasting into WhatsApp or a message.
 */

import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Share } from 'react-native';

import { csvRow, formatDate, formatDateTime } from './csv';
import { buildLogXlsx } from './log-xlsx';
import { centsToPlainNumber, formatCents } from './money';
import { buildStockCsv, stockCsvName, type PeriodResult } from './stock';
import { useStore } from './store';
import { buildTreasurerCsv, type Period } from './treasurer';
import {
  correctionCount,
  activePeople,
  removedPeople,
  corrections,
  deviceLabel,
  isSettled,
  personOutstandingCents,
  type LocalDevice,
  eventOutstandingCents,
  eventPaidCents,
  eventTotalCents,
  personItemCount,
  personLines,
  personTotalCents,
  eventInvoiceCents,
  paysTonight,
  rounds,
} from './totals';
import type { AppEvent, Person } from './types';

// De CSV-bouwstenen en de datumopmaak staan in csv.ts, zodat de rekenkant van
// een export los van Expo te testen is. Hier opnieuw naar buiten gebracht,
// want half de app haalt formatDate en formatDateTime hiervandaan.
export { formatDate, formatDateTime } from './csv';

export function buildCsv(event: AppEvent, local?: LocalDevice): string {
  const rows: string[] = [];

  rows.push(csvRow(['Evenement', event.name]));
  rows.push(csvRow(['Datum', formatDate(event.createdAt)]));
  rows.push(csvRow(['Geëxporteerd', formatDateTime(Date.now())]));
  rows.push('');

  rows.push(csvRow(['DETAILS']));
  rows.push(csvRow(['Persoon', 'Item', 'Categorie', 'Aantal', 'Stukprijs', 'Regeltotaal']));
  for (const person of activePeople(event)) {
    const lines = personLines(event, person.id);
    if (lines.length === 0) {
      rows.push(csvRow([person.name, '(niets geturfd)', '', 0, '', '0.00']));
      continue;
    }
    for (const line of lines) {
      rows.push(
        csvRow([
          person.name,
          line.item.name,
          line.item.category === 'drink' ? 'drankje' : 'eten',
          line.quantity,
          centsToPlainNumber(line.unitCents),
          centsToPlainNumber(line.lineCents),
        ])
      );
    }
  }
  rows.push('');

  rows.push(csvRow(['OVERZICHT']));
  rows.push(
    csvRow(['Persoon', 'Toevoeging', 'Consumpties', 'Totaal', 'Afrekening', 'Gast van', 'Betaald', 'Openstaand', 'Betaald op'])
  );
  for (const person of activePeople(event)) {
    rows.push(
      csvRow([
        person.name,
        person.note ?? '',
        personItemCount(event, person.id),
        centsToPlainNumber(personTotalCents(event, person.id)),
        paysTonight(event, person) ? 'vanavond' : 'op factuur',
        event.people.find((host) => host.id === person.guestOf)?.name ?? '',
        centsToPlainNumber(person.paidCents),
        centsToPlainNumber(personOutstandingCents(event, person)),
        person.paidAt ? formatDateTime(person.paidAt) : '',
      ])
    );
  }
  rows.push('');

  rows.push(csvRow(['Eindtotaal', '', centsToPlainNumber(eventTotalCents(event))]));
  rows.push(csvRow(['Ontvangen', '', centsToPlainNumber(eventPaidCents(event))]));
  rows.push(csvRow(['Openstaand', '', centsToPlainNumber(eventOutstandingCents(event))]));
  rows.push(csvRow(['Op factuur', '', centsToPlainNumber(eventInvoiceCents(event))]));

  // Every removal, so the paper record shows what was taken off and when.
  // Without this the CSV shows only the net result, and a turf that was
  // removed would be indistinguishable from one never logged at all.
  const removed = corrections(event);
  if (removed.length > 0) {
    const personName = (personId: string) =>
      event.people.find((person) => person.id === personId)?.name ?? 'onbekend';
    const itemName = (itemId: string) =>
      event.menu.find((item) => item.id === itemId)?.name ?? 'onbekend';

    rows.push('');
    rows.push(csvRow(['CORRECTIES']));
    rows.push(csvRow(['Tijd', 'Persoon', 'Item', 'Aantal weggehaald', 'Telefoon']));
    for (const entry of removed) {
      rows.push(
        csvRow([
          formatDateTime(entry.createdAt),
          personName(entry.personId),
          itemName(entry.itemId),
          -entry.delta,
          deviceLabel(entry, local),
        ])
      );
    }
  }


  // De rondjes: wie gaf, wat, en voor wie. De drankjes staan al in de kolommen
  // van de gever hierboven (zij betaalt), dus dit blok verandert geen bedrag. Het
  // laat alleen zien waar het geld vandaan kwam.
  const given = rounds(event);
  if (given.length > 0) {
    const personName = (personId: string) =>
      event.people.find((person) => person.id === personId)?.name ?? 'onbekend';
    const itemName = (itemId: string) =>
      event.menu.find((item) => item.id === itemId)?.name ?? 'onbekend';

    rows.push('');
    rows.push(csvRow(['RONDJES']));
    rows.push(csvRow(['Tijd', 'Gever', 'Item', 'Aantal', 'Bedrag', 'Voor wie']));
    for (const round of given) {
      const who = round.recipientIds.map(personName).join(', ');
      round.items.forEach((line, index) => {
        rows.push(
          csvRow([
            formatDateTime(round.at),
            personName(round.giverId),
            itemName(line.itemId),
            line.quantity,
            // Het bedrag van het hele rondje staat één keer, bij de eerste regel.
            index === 0 ? centsToPlainNumber(round.cents) : '',
            index === 0 ? who : '',
          ])
        );
      });
    }
  }

  // People taken off the event. Their turfs are not deleted and their money
  // no longer counts, so the record has to say who went and who removed them.
  // Without this the total would simply be smaller, with nothing to explain it.
  const gone = removedPeople(event);
  if (gone.length > 0) {
    rows.push('');
    rows.push(csvRow(['VERWIJDERDE PERSONEN']));
    rows.push(csvRow(['Persoon', 'Consumpties', 'Bedrag', 'Verwijderd op', 'Door']));
    for (const person of gone) {
      rows.push(
        csvRow([
          person.name,
          personItemCount(event, person.id),
          centsToPlainNumber(personTotalCents(event, person.id)),
          person.removedAt ? formatDateTime(person.removedAt) : '',
          person.removedBy ?? '',
        ])
      );
    }
  }
  return rows.join('\n');
}

export function buildSummaryText(event: AppEvent): string {
  const lines: string[] = [`${event.name} - ${formatDate(event.createdAt)}`, ''];

  for (const person of activePeople(event)) {
    const total = personTotalCents(event, person.id);
    const detail = consumedText(event, person.id);
    const outstanding = personOutstandingCents(event, person);
    const status = !paysTonight(event, person)
      ? ' (op factuur)'
      : isSettled(event, person)
      ? ' (betaald)'
      : person.paidCents > 0
        ? ` (${formatCents(person.paidCents)} betaald, ${formatCents(outstanding)} open)`
        : '';
    lines.push(`${person.name}: ${formatCents(total)}${status}`);
    if (detail) lines.push(`   ${detail}`);
  }

  lines.push('');
  lines.push(`Totaal: ${formatCents(eventTotalCents(event))}`);
  lines.push(`Openstaand: ${formatCents(eventOutstandingCents(event))}`);

  const removedCount = correctionCount(event);
  if (removedCount > 0) {
    lines.push(`Weggehaald: ${removedCount} ${removedCount === 1 ? 'turfje' : 'turfjes'}`);
  }

  return lines.join('\n');
}

/**
 * "3x Bier, 1x Friet", for a message.
 *
 * One entry per item even when its price changed partway: someone reading what
 * they had does not need the price history. The CSV carries that detail.
 */
function consumedText(event: AppEvent, personId: string): string {
  const byItem = new Map<string, { name: string; quantity: number }>();
  for (const line of personLines(event, personId)) {
    const seen = byItem.get(line.item.id);
    if (seen) seen.quantity += line.quantity;
    else byItem.set(line.item.id, { name: line.item.name, quantity: line.quantity });
  }
  return [...byItem.values()].map((item) => `${item.quantity}x ${item.name}`).join(', ');
}

/**
 * A short message for one person, to send them by WhatsApp or alongside a
 * payment request.
 *
 * Deliberately just their own line rather than the whole event: what someone
 * needs in order to pay is what they owe and what it was for, and sending them
 * everybody else's totals is nobody's business.
 */
export function buildPersonRequest(event: AppEvent, person: Person): string {
  const outstanding = personOutstandingCents(event, person);
  const lines = [`Hoi ${person.name},`, ''];

  if (outstanding === 0) {
    lines.push(`Je staat gelijk voor ${event.name}. Bedankt!`);
    return lines.join('\n');
  }

  lines.push(`Je hebt nog ${formatCents(outstanding)} open van ${event.name}.`);

  const detail = consumedText(event, person.id);
  if (detail) lines.push(detail);

  if (person.paidCents > 0) {
    lines.push('');
    lines.push(`(${formatCents(personTotalCents(event, person.id))} totaal, ${formatCents(person.paidCents)} al betaald)`);
  }

  return lines.join('\n');
}

// De berekening voor de penningmeester staat in treasurer.ts; hier alleen
// het wegschrijven en delen van het bestand.
export { exportChoices, type Period } from './treasurer';

/** Make a safe filename out of the event name, e.g. "BBQ 12 Sept" -> "bbq-12-sept". */
function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'event'
  );
}

/**
 * Write the CSV to a temporary file and hand it to the Android share sheet, so
 * it can go to Drive, Gmail, WhatsApp, or anywhere else you pick.
 */
export async function exportCsv(event: AppEvent): Promise<void> {
  const local = { deviceId: useStore.getState().deviceId, deviceName: useStore.getState().deviceName };
  const filename = `streepje-${slugify(event.name)}-${formatDate(event.createdAt)}.csv`;
  const file = new File(Paths.cache, filename);

  if (file.exists) file.delete();
  file.create();
  // The leading \uFEFF is a byte-order mark; it tells Excel the file is UTF-8
  // so accented names do not come out garbled.
  file.write(`\uFEFF${buildCsv(event)}`);

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Delen is niet beschikbaar op dit apparaat.');
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    dialogTitle: `Exporteren: ${event.name}`,
    UTI: 'public.comma-separated-values-text',
  });
}

/** Hetzelfde als exportCsv, maar dan het blok voor de penningmeester. */
export async function exportTreasurerCsv(event: AppEvent, period: Period): Promise<void> {
  const stamp = period.label === 'Hele lijst' ? formatDate(period.from) : period.label.replace(' ', '-');
  const filename = `penningmeester-${slugify(event.name)}-${stamp}.csv`;
  const file = new File(Paths.cache, filename);

  if (file.exists) file.delete();
  file.create();
  file.write(`﻿${buildTreasurerCsv(event, period)}`);

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Delen is niet beschikbaar op dit apparaat.');
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    dialogTitle: `Penningmeester: ${event.name}`,
    UTI: 'public.comma-separated-values-text',
  });
}

/** Het voorraadbestand van één periode, naar het deelmenu. Zie stock.ts. */
export async function exportStockCsv(groupName: string, result: PeriodResult): Promise<void> {
  const file = new File(Paths.cache, stockCsvName(groupName, result));
  if (file.exists) file.delete();
  file.create();
  file.write(`﻿${buildStockCsv(groupName, result)}`);

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Delen is niet beschikbaar op dit apparaat.');
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    dialogTitle: `Voorraad: ${groupName}`,
    UTI: 'public.comma-separated-values-text',
  });
}

/**
 * Het hele logboek als .xlsx, naar het deelmenu. Altijd alles, ook als het
 * logboekscherm op één persoon staat: gefilterd wordt in Excel zelf, en een
 * bestand dat stilletjes maar één naam bevat is een valkuil.
 */
export async function exportLogXlsx(event: AppEvent): Promise<void> {
  const state = useStore.getState();
  const local = { deviceId: state.deviceId, deviceName: state.deviceName };
  const filename = `logboek-${slugify(event.name)}-${formatDate(Date.now())}.xlsx`;
  const file = new File(Paths.cache, filename);

  if (file.exists) file.delete();
  file.create();
  file.write(buildLogXlsx(event, local));

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Delen is niet beschikbaar op dit apparaat.');
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    dialogTitle: `Logboek: ${event.name}`,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
}

/** Send one person their own amount. */
export async function sharePersonRequest(event: AppEvent, person: Person): Promise<void> {
  await Share.share({ message: buildPersonRequest(event, person) });
}

/** Share the short readable version as plain text. */
export async function shareSummary(event: AppEvent): Promise<void> {
  await Share.share({ message: buildSummaryText(event) });
}
