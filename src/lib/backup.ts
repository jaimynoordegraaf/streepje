/**
 * Het bewaarbestand: alles van dit toestel in één bestand, en weer terug.
 *
 * De bar-iPad heeft meestal geen internet, en wat er op staat is de enige
 * kopie van een seizoen turven tot de penningmeester exporteert. Raakt hij kwijt
 * of gaat hij kapot, dan is dit bestand de weg terug, ook zonder server.
 *
 * Wat erin gaat: elke lijst (turven, mensen, menu, betalingen, hoe hij gedeeld
 * is), het menu en de vaste namen voor nieuwe lijsten, en de groep. Wat er
 * bewust niet in gaat:
 *   - de beheercodes. Het bestand gaat naar de mail of een map in de cloud, en
 *     een code van vier cijfers is uit de opgeslagen controlewaarde terug te
 *     rekenen. Na terugzetten kies je bij de eerste correctie een nieuwe.
 *   - de groepscode (groupPin), om dezelfde reden.
 *   - de voorbeeldlijst van de rondleiding.
 *
 * Terugzetten overschrijft nooit iets. Het voegt toe wat er nog niet is:
 * lijsten, en binnen een lijst die er al is de turven, mensen en menu-items,
 * steeds op id. Twee keer hetzelfde bestand terugzetten verandert dus niets, en
 * een oude kopie kan geen nieuwere stand wegvagen. Dat kan ook niet anders bij
 * turven: het logboek wordt alleen aangevuld, nooit herschreven.
 *
 * Bewust zonder Expo of React, zodat dit in gewone Node te proberen is. Het
 * bestand schrijven, delen en kiezen gebeurt in backup-io.ts.
 */

import type {
  AppEvent,
  Display,
  MenuItem,
  OrderEntry,
  Person,
  SavedPerson,
  Section,
} from './types';

/** Staat bovenaan het bestand, zodat streepje (en een mens) het herkent. */
export const BACKUP_KIND = 'streepje-bewaarbestand';
/** De opbouw van het bestand zelf. Omhoog als die verandert. */
export const BACKUP_FORMAT = 1;

export type BackupGroup = { id: string; name: string; joinCode: string };

/** Wat er van het toestel in het bestand gaat. */
export type BackupState = {
  deviceName: string | null;
  /** De lopende rekening die met "Gebruik deze" is gekozen, en wanneer (store.ts). */
  homeTabId: string | null;
  homeChosenAt: number | null;
  display: Display;
  events: AppEvent[];
  defaultMenu: MenuItem[];
  defaultPeople: SavedPerson[];
  sections: Section[];
  group: BackupGroup | null;
};

export type Backup = {
  kind: typeof BACKUP_KIND;
  format: number;
  /** Uitleg voor wie het bestand opent. */
  uitleg: string;
  createdAt: number;
  appVersion: string | null;
  /** De versie van de opslag van de app (zie `version` in store.ts). */
  storeVersion: number;
  state: BackupState;
};

/** Het bestand maken uit wat er op het toestel staat. */
export function buildBackup(
  state: BackupState,
  options: { now: number; appVersion: string | null; storeVersion: number }
): Backup {
  return {
    kind: BACKUP_KIND,
    format: BACKUP_FORMAT,
    uitleg:
      'Bewaarbestand van streepje. Terugzetten: open streepje, ga naar Beheer en kies ' +
      '"Bewaarbestand terugzetten". Bevat namen en bedragen: bewaar het op een veilige plek.',
    createdAt: options.now,
    appVersion: options.appVersion,
    storeVersion: options.storeVersion,
    state: {
      deviceName: state.deviceName,
      homeTabId: state.homeTabId,
      homeChosenAt: state.homeChosenAt,
      display: state.display,
      events: state.events
        .filter((event) => !event.demo)
        // De basis voor het samenvoegen (details-sync.ts) hoort bij dit toestel
        // en dit moment; een ander toestel leest de server zelf.
        .map((event) => ({ ...event, correctionPin: null, syncBase: undefined, detailsInFlight: undefined })),
      defaultMenu: state.defaultMenu,
      defaultPeople: state.defaultPeople,
      sections: state.sections,
      group: state.group,
    },
  };
}

export type ParseResult = { ok: true; backup: Backup } | { ok: false; reason: string };

const isString = (value: unknown): value is string => typeof value === 'string';
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function looksLikeEvent(value: unknown): boolean {
  if (!isObject(value)) return false;
  return (
    isString(value.id) &&
    isString(value.name) &&
    isArray(value.people) &&
    isArray(value.menu) &&
    isArray(value.entries) &&
    value.entries.every((entry) => isObject(entry) && isString(entry.id)) &&
    value.people.every((person) => isObject(person) && isString(person.id)) &&
    value.menu.every((item) => isObject(item) && isString(item.id))
  );
}

/**
 * Een bestand lezen en controleren.
 *
 * `migrate` brengt de opslag van een oudere app-versie naar de huidige, met
 * dezelfde stappen als de app zelf bij het opstarten zet (store.ts). Zo blijft
 * een bewaarbestand van vandaag ook na latere updates terug te zetten.
 */
export function parseBackup(
  text: string,
  currentStoreVersion: number,
  migrate: (state: unknown, fromVersion: number) => unknown = (state) => state
): ParseResult {
  const broken = { ok: false as const, reason: 'Het bewaarbestand is beschadigd of onvolledig.' };

  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, reason: 'Dit is geen bewaarbestand van streepje.' };
  }
  if (!isObject(data) || data.kind !== BACKUP_KIND) {
    return { ok: false, reason: 'Dit is geen bewaarbestand van streepje.' };
  }
  if (typeof data.format !== 'number' || typeof data.storeVersion !== 'number') return broken;
  if (data.format > BACKUP_FORMAT || data.storeVersion > currentStoreVersion) {
    return {
      ok: false,
      reason: 'Dit bewaarbestand is gemaakt met een nieuwere versie van streepje. Werk de app eerst bij.',
    };
  }
  if (!isObject(data.state)) return broken;

  const state =
    data.storeVersion < currentStoreVersion
      ? (migrate(structuredCloneSafe(data.state), data.storeVersion) as Record<string, unknown>)
      : data.state;
  if (!isObject(state) || !isArray(state.events) || !state.events.every(looksLikeEvent)) return broken;

  const group = isObject(state.group) && isString(state.group.id) && isString(state.group.joinCode)
    ? { id: state.group.id, name: isString(state.group.name) ? state.group.name : 'Groep', joinCode: state.group.joinCode }
    : null;

  return {
    ok: true,
    backup: {
      kind: BACKUP_KIND,
      format: data.format,
      uitleg: isString(data.uitleg) ? data.uitleg : '',
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
      appVersion: isString(data.appVersion) ? data.appVersion : null,
      storeVersion: currentStoreVersion,
      state: {
        deviceName: isString(state.deviceName) ? state.deviceName : null,
        homeTabId: isString(state.homeTabId) ? state.homeTabId : null,
        homeChosenAt: typeof state.homeChosenAt === 'number' ? state.homeChosenAt : null,
        display:
          state.display === 'streepjes' || state.display === 'aantallen' ? state.display : 'bedragen',
        events: state.events as AppEvent[],
        defaultMenu: isArray(state.defaultMenu) ? (state.defaultMenu as MenuItem[]) : [],
        defaultPeople: isArray(state.defaultPeople) ? (state.defaultPeople as SavedPerson[]) : [],
        sections: isArray(state.sections) ? (state.sections as Section[]) : [],
        group,
      },
    },
  };
}

/** JSON-kopie, zodat de migratie het gelezen bestand niet half aanpast als hij faalt. */
function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Wat het bestand bevat, voor de vraag "wil je dit terugzetten?". */
export function describeBackup(backup: Backup): { lists: number; entries: number; people: number } {
  const events = backup.state.events;
  return {
    lists: events.length,
    entries: events.reduce((sum, event) => sum + event.entries.length, 0),
    people: events.reduce((sum, event) => sum + event.people.length, 0),
  };
}

export type RestoreSummary = {
  /** Lijsten die er nog niet waren. */
  listsAdded: number;
  /** Lijsten die er al waren en zijn aangevuld. */
  listsMerged: number;
  entriesAdded: number;
  peopleAdded: number;
  /** Teruggezette gedeelde lijsten: die doen weer mee zodra er internet is. */
  sharedLists: number;
  /** De groep uit het bestand, als dit toestel er nog geen heeft. */
  group: BackupGroup | null;
};

export type RestoreResult = {
  state: Omit<BackupState, 'group'> & { tourSeen: true };
  summary: RestoreSummary;
};

/** Voeg toe wat er nog niet is, op id. Wat er al is blijft zoals het is. */
function addMissing<T extends { id: string }>(local: T[], incoming: T[]): { list: T[]; added: T[] } {
  const known = new Set(local.map((item) => item.id));
  const added = incoming.filter((item) => !known.has(item.id));
  return { list: added.length === 0 ? local : [...local, ...added], added };
}

/** Een lijst uit het bestand zoals hij op dit toestel komt te staan. */
function arriving(event: AppEvent): AppEvent {
  return {
    ...event,
    correctionPin: null,
    demo: undefined,
    // Ook uit een ouder bestand: zonder basis leest de lijst eerst de server, en
    // geldt de vaste regel (details-sync.ts). Een oud bestand haalt zo geen
    // nieuwere betaling weg.
    syncBase: undefined,
    detailsInFlight: undefined,
    // Op de server is dit toestel (nog) geen deelnemer. Eerst weer deelnemen, en
    // beheerder alleen als de server dat zegt: het toestel dat het bestand maakte
    // kan een ander zijn.
    share: event.share ? { ...event.share, role: 'member', rejoin: true } : null,
    // Een afsluiting die op het oude toestel nog wachtte, mag alsnog gaan: dicht
    // maken kan geen kwaad. Een heropening niet. Het bestand kan oud zijn, en een
    // lijst die intussen op de server dicht is, gaat alleen via een beheerder
    // weer open (023, closing.ts). Zonder wachtende wijziging volgt open of dicht
    // gewoon de server zodra er verbinding is (mergeRemoteClosed).
    closedPending: event.closed && event.closedPending === true,
    // Nog de groep in moeten kan alleen een lijst die nergens gedeeld was: die
    // zet dit toestel er dan zelf op. Een gedeelde lijst kan een deelnemer niet
    // bij een groep zetten; dat doet zijn beheerder.
    groupPending: event.share ? false : event.groupPending === true,
  };
}

/**
 * Het bestand samenvoegen met wat er op het toestel staat.
 *
 * `local` is de huidige stand. Het resultaat is de nieuwe stand, plus een
 * samenvatting voor de melding na afloop.
 */
export function mergeBackup(local: BackupState, backup: Backup): RestoreResult {
  const incoming = backup.state;
  const localEvents = local.events;
  const realLocal = localEvents.filter((event) => !event.demo);
  const fresh = realLocal.length === 0;

  let listsAdded = 0;
  let listsMerged = 0;
  let entriesAdded = 0;
  let peopleAdded = 0;
  let sharedLists = 0;

  const byId = new Map(incoming.events.map((event) => [event.id, event]));
  const merged = localEvents.map((event) => {
    const other = byId.get(event.id);
    if (!other || event.demo) return event;

    const entries = addMissing<OrderEntry>(event.entries, other.entries);
    const people = addMissing<Person>(event.people, other.people);
    const menu = addMissing<MenuItem>(event.menu, other.menu);
    if (entries.added.length === 0 && people.added.length === 0 && menu.added.length === 0) {
      return event;
    }

    listsMerged += 1;
    entriesAdded += entries.added.length;
    peopleAdded += people.added.length;

    // Turven die op het andere toestel nog niet verstuurd waren, moeten alsnog
    // naar de server. Versturen is veilig herhaalbaar (zie pushEntries), dus bij
    // twijfel liever een keer te veel.
    const addedIds = new Set(entries.added.map((entry) => entry.id));
    const stillUnsent = (other.unsyncedEntryIds ?? []).filter((id) => addedIds.has(id));

    return {
      ...event,
      entries: [...entries.list].sort((a, b) => a.createdAt - b.createdAt),
      people: people.list,
      menu: menu.list,
      unsyncedEntryIds:
        stillUnsent.length === 0
          ? event.unsyncedEntryIds
          : [...event.unsyncedEntryIds, ...stillUnsent.filter((id) => !event.unsyncedEntryIds.includes(id))],
    };
  });

  const localIds = new Set(localEvents.map((event) => event.id));
  const added = incoming.events
    .filter((event) => !localIds.has(event.id) && !event.demo)
    .map(arriving)
    .sort((a, b) => b.createdAt - a.createdAt);
  for (const event of added) {
    listsAdded += 1;
    entriesAdded += event.entries.length;
    peopleAdded += event.people.length;
    if (event.share) sharedLists += 1;
  }

  const events = [...added, ...merged];
  // De rekening in gebruik is een keuze van dit toestel. Alleen als er hier nog
  // geen is gekozen, komt de keuze uit het bestand mee (met zijn moment, zie
  // pickHomeList in store.ts).
  const takeHome =
    local.homeTabId === null && incoming.homeTabId !== null && events.some((e) => e.id === incoming.homeTabId);
  const homeTabId = takeHome ? incoming.homeTabId : local.homeTabId;
  const homeChosenAt = takeHome ? incoming.homeChosenAt : local.homeChosenAt;

  // De instellingen van het toestel komen alleen mee waar er nog niets eigens
  // staat. Een vers toestel krijgt alles terug; op een toestel dat al in gebruik
  // is, blijft wat daar al ingesteld was.
  //
  // Behalve de naam van het toestel: die hoort bij dit toestel en niet bij de
  // lijsten. Hij staat in het logboek bij elke turf en bij de telefoons van de
  // groep, en twee toestellen met dezelfde naam zijn daar niet uit elkaar te
  // houden. Het bestand onthoudt hem alleen om te zeggen waar het vandaan komt.
  const noOwnNames = local.defaultPeople.length === 0 && local.sections.length === 0;

  return {
    state: {
      deviceName: local.deviceName,
      homeTabId,
      homeChosenAt,
      display: fresh ? incoming.display : local.display,
      events,
      defaultMenu: fresh && incoming.defaultMenu.length > 0 ? incoming.defaultMenu : local.defaultMenu,
      defaultPeople: noOwnNames ? incoming.defaultPeople : local.defaultPeople,
      sections: noOwnNames ? incoming.sections : local.sections,
      tourSeen: true,
    },
    summary: {
      listsAdded,
      listsMerged,
      entriesAdded,
      peopleAdded,
      sharedLists,
      group: local.group ? null : incoming.group,
    },
  };
}
