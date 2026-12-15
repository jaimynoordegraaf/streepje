/**
 * Waar een lijst staat ten opzichte van de groep, in woorden.
 *
 * Delen is geen los begrip meer: een lijst zit in de groep, of nog niet. Wat
 * er overblijft om te zeggen, staat hier, zodat Beheer, het Groep-scherm en het
 * scherm van één lijst hetzelfde zeggen.
 *
 * Bewust zonder Expo of React, zodat dit in gewone Node te proberen is.
 */

import { timeAgo } from './share-status';
import type { AppEvent } from './types';

/**
 * Wat een toestel uit de groeps-QR leest. Een eigen vorm, zodat de app een
 * groepscode nooit verwart met de code van een oude losse lijst. Met de camera
 * van de telefoon zelf gescand, opent hij streepje op het meedoen-scherm.
 */
export const groupJoinUrl = (code: string) => `streepje://groep/meedoen?code=${code}`;

/** Haal een groepscode uit wat er gescand of getypt is. */
export function groupCodeFrom(raw: string): string | null {
  const text = raw.trim();
  const fromUrl = text.match(/code=([A-Z0-9]{4,12})/i);
  if (fromUrl) return fromUrl[1].toUpperCase();
  // Zes tekens voor oude codes, acht voor nieuwe (033).
  if (/^[A-Z0-9]{6}([A-Z0-9]{2})?$/i.test(text)) return text.toUpperCase();
  return null;
}

export type ListPlace =
  /** In de groep van dit toestel. */
  | 'group'
  /** Moet nog de groep in, zodra er verbinding is. */
  | 'pending'
  /** Vroeger met een losse code gedeeld, maar niet in de groep. */
  | 'code'
  /** Staat alleen op dit toestel. */
  | 'local'
  /** Hoort bij een andere groep dan die van dit toestel. */
  | 'other';

export function listPlace(event: AppEvent, groupId: string | null): ListPlace {
  if (event.groupId) return event.groupId === groupId ? 'group' : 'other';
  if (event.groupPending) return 'pending';
  return event.share ? 'code' : 'local';
}

export function placeLabel(place: ListPlace): string {
  switch (place) {
    case 'group':
      return 'In de groep';
    case 'pending':
      return 'Gaat de groep in zodra er verbinding is';
    case 'code':
      return 'Gedeeld met een losse code';
    case 'local':
      return 'Alleen op dit toestel';
    case 'other':
      return 'Hoort bij een andere groep';
  }
}

/**
 * Eén regel voor een lijst op dit toestel: afgesloten, wat er nog wacht, en
 * wanneer de server voor het laatst bereikt is.
 */
export function listStatusLine(event: AppEvent, groupId: string | null, now: number): string {
  const place = listPlace(event, groupId);
  const bits: string[] = [];
  if (event.closed) bits.push('Afgesloten');
  if (place !== 'group') bits.push(placeLabel(place));
  const pending = event.unsyncedEntryIds.length;
  if (event.share && pending > 0) bits.push(`${pending} nog te versturen`);
  if (event.share) {
    const last = event.share.lastSyncedAt;
    bits.push(last === null ? 'nog nooit verbonden' : `laatst verbonden ${timeAgo(last, now)}`);
  }
  return bits.join(' · ');
}

/** Wat de database op Engels terugzegt, in de taal van de app. */
export function groupErrorText(message: string): string | null {
  if (message.includes('last admin of this group')) {
    return 'Dit toestel is de enige groepsbeheerder. Maak eerst een ander toestel groepsbeheerder, anders kan niemand de groep nog beheren.';
  }
  if (message.includes('at least one admin')) {
    return 'Een groep houdt altijd minstens één groepsbeheerder.';
  }
  if (message.includes('not in this group')) {
    return 'Dat toestel zit niet (meer) in de groep.';
  }
  if (message.includes('Use leave_group')) {
    return 'Dit toestel haal je niet weg, dat is de groep verlaten (onderaan dit scherm).';
  }
  if (message.includes('Only a group admin')) {
    return 'Alleen een groepsbeheerder kan dit. Misschien is dit toestel net geen groepsbeheerder meer.';
  }
  if (message.includes('Only an admin may delete')) {
    return 'Alleen een beheerder van deze lijst of een groepsbeheerder kan hem verwijderen.';
  }
  if (message.includes('Too many attempts')) {
    return 'Te vaak geprobeerd vanaf dit toestel. Wacht een uur en probeer het dan opnieuw.';
  }
  if (message.includes('No group with that code')) {
    return 'Geen groep met die code. Let op: de code van een losse lijst werkt hier niet, alleen een groepscode.';
  }
  if (message.includes('Could not find the function') || message.includes('PGRST202')) {
    return 'De server kent dit nog niet. De database moet eerst worden bijgewerkt (migratie 022).';
  }
  return null;
}

/**
 * Staat dit toestel nog in de groep, zoals de server het ziet?
 *
 * - `unknown`    er is nog niet gevraagd;
 * - `failed`     de vraag mislukte (geen verbinding, serverfout): we weten het niet;
 * - `member`     de server antwoordde en dit toestel staat in de ledenlijst;
 * - `not-member` de server antwoordde, maar dit toestel staat er niet in.
 *
 * Het laatste geeft de server nooit als fout, alleen als een lege uitkomst: wie
 * geen lid is, mag niets lezen. Een lid ziet altijd minstens zichzelf. Een
 * gelukt antwoord zonder dit toestel erin betekent dus altijd "geen lid".
 */
export type GroupAccess = 'unknown' | 'failed' | 'member' | 'not-member';

export function groupAccess(
  answered: boolean,
  members: { userId: string }[],
  meId: string | null
): GroupAccess {
  if (!answered) return 'failed';
  return meId !== null && members.some((member) => member.userId === meId) ? 'member' : 'not-member';
}

/** Wat er onder "Wie doet mee" en "Lijsten van de groep" staat als er niets te tonen is. */
export function emptyGroupText(access: GroupAccess, loading: boolean, empty: string): string {
  if (loading || access === 'unknown') return 'Ophalen…';
  if (access === 'not-member') return 'Eerst opnieuw meedoen, zie hierboven.';
  if (access === 'failed') return 'Niet op te halen zonder verbinding.';
  return empty;
}

/** De koptekst en uitleg van het kaartje "Dit toestel doet niet meer mee". */
export const notMemberTitle = (groupName: string) => `Dit toestel doet niet meer mee met ${groupName}`;

export const notMemberText =
  'De server kent dit toestel niet meer als lid van de groep, meestal na een nieuwe aanmelding. Je lijsten op dit toestel staan er nog, en turven die wachten gaan weg zodra je weer meedoet. Groepsbeheer en beheer van lijsten komen hiermee niet terug: dat vraag je aan een groepsbeheerder.';

/**
 * Een groepsbeheerder zonder collega. Raakt zijn toestel de aanmelding kwijt, dan
 * kan niemand de ledenlijst of het koppelen voor het web nog beheren, en moet
 * het in de database worden hersteld. Alleen voor wie zelf groepsbeheerder is,
 * en alleen als er meer toestellen in de groep zitten.
 */
export function singleAdminAdvice(amAdmin: boolean, adminCount: number, memberCount: number): string | null {
  if (!amAdmin || adminCount >= 2 || memberCount < 2) return null;
  return 'Er is één groepsbeheerder. Maak er een tweede van. Raakt één toestel zijn aanmelding kwijt, dan kan niemand de ledenlijst of het koppelen voor het web nog beheren.';
}

export const identityChangeTitle = 'Dit toestel heeft zich opnieuw aangemeld';

export const identityChangeText =
  'Groepsbeheer en beheer van lijsten van vóór die tijd zijn niet meegekomen, want die hangen aan het vorige account van dit toestel. Doet dit toestel nog mee met de groep, dan staat dat hierboven. Staat het oude toestel nog bij Wie doet mee, haal het daar dan weg.';

/**
 * Dezelfde melding bovenaan Beheer, het kleine en het volledige deel. Vooral voor
 * een toestel dat geen groepsbeheerder (meer) is en het Groep-scherm dus niet in
 * kan, maar ook voor een toestel zonder groep, dat het Groep-scherm zonder
 * melding ziet.
 *
 * Het oude toestel weghalen kan een groepsbeheerder bij de toestellen op het
 * Groep-scherm (`remove_group_member`, migratie 032).
 */
export function identityChangeAdvice(inGroup: boolean, groupAdmin = false): string {
  if (inGroup && groupAdmin) {
    return 'Wat dit toestel eerder mocht, hing aan die vorige aanmelding. Het is nu wel weer groepsbeheerder. Staat het oude toestel nog onder Groep, bij Wie doet mee, haal het daar dan weg.';
  }
  if (!inGroup) {
    return 'Wat dit toestel eerder mocht, zoals het beheer van een lijst, hing aan die vorige aanmelding en is niet meegekomen. Voor de server is dit nu een nieuw toestel.';
  }
  return 'Wat dit toestel eerder mocht, zoals groepsbeheer, hing aan die vorige aanmelding en is niet meegekomen. Voor de server is dit nu een nieuw toestel; doet het opnieuw mee, dan staat het twee keer in de groep, als oud en als nieuw toestel. Vraag een groepsbeheerder om dit toestel onder Beheer › Groep opnieuw groepsbeheerder te maken, en het oude toestel weg te halen.';
}

/** De melding bij "Opnieuw meedoen" als de groepscode niet meer klopt. */
export function rejoinErrorText(message: string): string | null {
  if (message.includes('No group with that code')) {
    return 'De groepscode van dit toestel werkt niet meer. Vraag de code of de QR aan een groepsbeheerder.';
  }
  return groupErrorText(message);
}
