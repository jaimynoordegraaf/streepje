/**
 * De verbinding met Supabase.
 *
 * De pagina leest alleen, en alleen via de functies uit `supabase/024-web-beheer.sql`
 * (web_groups, web_sessions, web_session, web_entries). Ze krijgt geen rechten op
 * de tabellen zelf en ziet nooit een groepscode of lijstcode.
 *
 * Sleutels: alleen de URL en de publishable sleutel (sb_publishable_...). Die zijn
 * bedoeld om in een pagina te staan. Een secret- of service_role-sleutel zou elke
 * beveiliging omzeilen, dus die weigert deze pagina bij het opstarten.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import {
  addMenuItem,
  addPayment,
  addRosterMember,
  addSection,
  editMenuItem,
  editPerson,
  editRosterMember,
  fetchEvent,
  fetchPaymentLog,
  fetchRoster,
  fetchStamp,
  removeSection,
  renameSection,
  setClosed,
  type PaymentLogRow,
  type RosterData,
  type Stamp,
} from './event';
import type { SessionRow } from './rows';
import { addStock, fetchStock, fetchStockOverview, saveProduct, type StockData } from './voorraad';
import type { StockMove, StockOverviewPeriod, StockProduct } from '../../src/lib/stock';
import type { AppEvent } from '../../src/lib/types';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** Is dit een sleutel die nooit in een pagina mag staan? */
export function isForbiddenKey(value: string): boolean {
  if (value.startsWith('sb_secret_')) return true;
  const parts = value.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload?.role === 'service_role';
    } catch {
      return false;
    }
  }
  return false;
}

export type Setup = { ok: true; db: SupabaseClient } | { ok: false; reason: string };

function setup(): Setup {
  if (!url || !key) {
    return {
      ok: false,
      reason:
        'Deze pagina is nog niet ingesteld: de gegevens van de server ontbreken (zie web/README.md).',
    };
  }
  if (isForbiddenKey(key)) {
    return {
      ok: false,
      reason:
        'Deze pagina is ingesteld met een geheime sleutel. Dat mag nooit. Gebruik de publishable sleutel (sb_publishable_...).',
    };
  }
  return {
    ok: true,
    db: createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // De link uit de mail komt hier binnen, met de sessie in het adres.
        detectSessionInUrl: true,
      },
    }),
  };
}

export const connection = setup();

function db(): SupabaseClient {
  if (!connection.ok) throw new Error(connection.reason);
  return connection.db;
}

export type WebGroup = { id: string; name: string; level: number };
export type WebSession = { id: string; name: string; kind: string; closed: boolean; createdAt: number };

/** Het adres waar de link uit de mail naartoe terug moet komen: deze pagina zelf. */
export function returnUrl(): string {
  return window.location.origin + window.location.pathname;
}

/**
 * Een inloglink per e-mail. De pagina zegt daarna altijd hetzelfde, ook voor een
 * adres dat nergens aan gekoppeld is, zodat niemand hier kan uitproberen welke
 * adressen bekend zijn.
 */
export async function sendLoginLink(email: string): Promise<void> {
  const { error } = await db().auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: { emailRedirectTo: returnUrl(), shouldCreateUser: true },
  });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  await db().auth.signOut();
}

/** Na het inloggen: de uitnodiging(en) voor dit adres claimen, en de groepen ophalen. */
export async function loadGroups(): Promise<WebGroup[]> {
  const claim = await db().rpc('claim_web_access');
  if (claim.error) throw claim.error;
  const { data, error } = await db().rpc('web_groups');
  if (error) throw error;
  return ((data ?? []) as WebGroup[]).map((group) => ({
    id: group.id,
    name: group.name,
    level: group.level,
  }));
}

export async function loadSessions(groupId: string): Promise<WebSession[]> {
  const { data, error } = await db().rpc('web_sessions', { p_group_id: groupId });
  if (error) throw error;
  return ((data ?? []) as SessionRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    closed: row.closed,
    createdAt: Date.parse(row.created_at),
  }));
}

/** Eén lijst helemaal ophalen: personen, menu en alle turven, in stukken. */
export function loadEvent(sessionId: string): Promise<AppEvent> {
  return fetchEvent((fn, args) => db().rpc(fn, args), sessionId);
}

/** Het menu en de personen wijzigen. De server controleert het recht en de waarden nog eens. */
export const changeItem = (sessionId: string, itemId: string, patch: Record<string, unknown>) =>
  editMenuItem((fn, args) => db().rpc(fn, args), sessionId, itemId, patch);
export const createItem = (sessionId: string, item: Parameters<typeof addMenuItem>[2]) =>
  addMenuItem((fn, args) => db().rpc(fn, args), sessionId, item);
export const changePerson = (sessionId: string, personId: string, patch: Record<string, unknown>) =>
  editPerson((fn, args) => db().rpc(fn, args), sessionId, personId, patch);

/** Betalingen, afsluiten en de ledenlijst (recht 3). De server controleert het recht en de waarden nog eens. */
export const recordPayment = (sessionId: string, personId: string, cents: number, op: string) =>
  addPayment((fn, args) => db().rpc(fn, args), sessionId, personId, cents, op);
export const changeClosed = (sessionId: string, closed: boolean) =>
  setClosed((fn, args) => db().rpc(fn, args), sessionId, closed);
export const loadRoster = (groupId: string): Promise<RosterData> => fetchRoster((fn, args) => db().rpc(fn, args), groupId);
export const rosterAdd = (groupId: string, name: string, sectionId: string | null) =>
  addRosterMember((fn, args) => db().rpc(fn, args), groupId, name, sectionId);
export const rosterChange = (groupId: string, id: string, patch: Record<string, unknown>) =>
  editRosterMember((fn, args) => db().rpc(fn, args), groupId, id, patch);
export const sectionAdd = (groupId: string, name: string) => addSection((fn, args) => db().rpc(fn, args), groupId, name);
export const sectionRename = (groupId: string, id: string, name: string) =>
  renameSection((fn, args) => db().rpc(fn, args), groupId, id, name);
export const sectionRemove = (groupId: string, id: string) => removeSection((fn, args) => db().rpc(fn, args), groupId, id);

export const loadPaymentLog = (sessionId: string): Promise<PaymentLogRow[]> =>
  fetchPaymentLog((fn, args) => db().rpc(fn, args), sessionId);

/** De voorraad van de groep (031). De server controleert het recht nog eens. */
export const loadStock = (groupId: string): Promise<StockData> => fetchStock((fn, args) => db().rpc(fn, args), groupId);
export const loadStockOverview = (groupId: string, bounds: number[]): Promise<StockOverviewPeriod[]> =>
  fetchStockOverview((fn, args) => db().rpc(fn, args), groupId, bounds);
export const stockAdd = (groupId: string, moves: StockMove[]): Promise<void> =>
  addStock((fn, args) => db().rpc(fn, args), groupId, moves);
export const stockSaveProduct = (groupId: string, id: string, patch: Record<string, unknown>): Promise<StockProduct> =>
  saveProduct((fn, args) => db().rpc(fn, args), groupId, id, patch);

/** De stempel van een lijst: verandert als er iets nieuw is. Zie event.ts. */
export function loadStamp(sessionId: string): Promise<Stamp> {
  return fetchStamp((fn, args) => db().rpc(fn, args), sessionId);
}

/** Een melding van de server in gewoon Nederlands. */
export function errorText(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error && 'message' in error
        ? String((error as { message: unknown }).message)
        : String(error);
  if (/rate limit|too many/i.test(message)) {
    return 'Er zijn net te veel inloglinks gevraagd. Wacht een paar minuten en probeer het dan opnieuw.';
  }
  if (/No access/i.test(message)) return 'Je hebt hier geen recht (meer) voor.';
  if (/No such (item|person)/i.test(message)) return 'Dit staat niet meer op de lijst. Ververs de pagina.';
  if (/name is 1 to 60/i.test(message)) return 'Een naam is 1 tot 60 tekens.';
  if (/note is at most/i.test(message)) return 'Een toevoeging is hoogstens 80 tekens.';
  if (/price is between/i.test(message)) return 'Een prijs ligt tussen € 0 en € 1000.';
  if (/Cannot change/i.test(message)) return 'Dit kan hier niet gewijzigd worden.';
  if (/cannot go below zero/i.test(message)) return 'Er is niet zoveel betaald: het totaal kan niet onder nul.';
  if (/amount is at most/i.test(message)) return 'Een bedrag is hoogstens € 10.000.';
  if (/needs a unique number/i.test(message)) return 'Er ging iets mis met dit verzoek. Ververs de pagina en probeer het opnieuw.';
  if (/Name already exists/i.test(message)) return 'Deze naam staat er al.';
  if (/No such (member|section|person)/i.test(message)) return 'Dit staat niet meer op de lijst. Ververs de pagina.';
  if (/Stock row refused/i.test(message)) return 'De server nam dit niet aan. Controleer de getallen en probeer het opnieuw.';
  if (/stock_read|stock_overview|stock_add|stock_save_product/i.test(message) && /Could not find the function|PGRST202/i.test(message)) {
    return 'De server is nog niet ingesteld voor de voorraad (migratie 031 ontbreekt).';
  }
  if (/Could not find the function|PGRST202/i.test(message)) {
    return 'De server is hier nog niet op ingesteld (migratie 024 ontbreekt).';
  }
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
    return 'Geen verbinding met de server. Controleer je internet en probeer het opnieuw.';
  }
  return message;
}
