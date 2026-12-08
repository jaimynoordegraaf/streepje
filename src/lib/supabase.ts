/**
 * The connection to Supabase.
 *
 * Credentials come from environment variables, so they live in a .env file
 * that is not committed rather than being typed into the source. Expo exposes
 * any variable starting with EXPO_PUBLIC_ to the app.
 *
 * If they are missing the app still runs -- it simply stays local-only, and the
 * sharing screens explain what to set up. That keeps a missing key from
 * crashing an app someone is holding at a bar.
 */

import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;

// Supabase is replacing the old "anon" key with a "publishable" key
// (sb_publishable_...). Both go in the same place and both work, so either
// variable name is accepted and the newer one wins when both are set.
const anonKey =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const isSyncConfigured = Boolean(url && anonKey);

/**
 * Storage is only attached when there is a real device or browser to store in.
 * Expo can also render the app in plain Node to pre-build web pages, and there
 * AsyncStorage reaches for window.localStorage and throws -- which took the
 * whole dev server down until this guard was added.
 */
const canPersistSession = typeof window !== 'undefined';

export const supabase = isSyncConfigured
  ? createClient(url as string, anonKey as string, {
      auth: {
        storage: canPersistSession ? AsyncStorage : undefined,
        persistSession: canPersistSession,
        autoRefreshToken: canPersistSession,
        // Only relevant to websites, where the session arrives in the address bar.
        detectSessionInUrl: false,
      },
    })
  : null;

/**
 * Op de achtergrond niet blijven verversen.
 *
 * Supabase raadt voor React Native aan het verversen van de inlogsleutel te
 * stoppen zodra de app niet in beeld is en weer te starten als hij terugkomt.
 * iOS bevriest een app op een willekeurig moment; gebeurt dat midden in een
 * verversing, dan kan de server de nieuwe sleutel al hebben uitgegeven terwijl
 * de telefoon alleen de oude nog kent. Bij het volgende openen weigert de server
 * die, en dan begint het toestel stil met een nieuw anoniem account. Dat is
 * vermoedelijk hoe de gewone iPhone zijn groep kwijtraakte (een vermoeden: het
 * is niet bewezen, maar dit is de aanbevolen manier en raakt verder niets).
 */
if (supabase && canPersistSession) {
  const auth = supabase.auth;
  const follow = (state: string) => {
    if (state === 'active') void auth.startAutoRefresh();
    else void auth.stopAutoRefresh();
  };
  follow(AppState.currentState);
  AppState.addEventListener('change', follow);
}

const LAST_USER_KEY = 'streepje.last-user-id';
const CHANGE_KEY = 'streepje.identity-change';

/** Dit toestel kreeg een ander anoniem account dan het vorige keer had. */
export type IdentityChange = { from: string; to: string; at: number };

/**
 * Onthoud welk account dit toestel heeft, en noteer het als dat wisselt.
 *
 * Een nieuw account betekent dat groepsbeheer en beheer van lijsten niet
 * meekomen: die hangen aan het oude id. Zonder deze notitie merkt niemand het
 * tot er iets niet lukt. Stil bij elke fout: dit mag een aanmelding nooit stuk
 * maken.
 */
async function rememberUser(id: string): Promise<void> {
  try {
    const previous = await AsyncStorage.getItem(LAST_USER_KEY);
    if (previous === id) return;
    await AsyncStorage.setItem(LAST_USER_KEY, id);
    if (previous) {
      const change: IdentityChange = { from: previous, to: id, at: Date.now() };
      await AsyncStorage.setItem(CHANGE_KEY, JSON.stringify(change));
    }
  } catch {
    // Geen opslag: dan valt er niets te onthouden.
  }
}

/** De laatste wisseling van account op dit toestel, tot hij is weggetikt. */
export async function readIdentityChange(): Promise<IdentityChange | null> {
  try {
    const raw = await AsyncStorage.getItem(CHANGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<IdentityChange>;
    if (typeof value.from !== 'string' || typeof value.to !== 'string' || typeof value.at !== 'number') {
      return null;
    }
    return { from: value.from, to: value.to, at: value.at };
  } catch {
    return null;
  }
}

/**
 * Alleen in de ontwikkelversie: een wisseling noteren zonder echt een account kwijt
 * te raken, om de melding te kunnen bekijken. Het "oude" id is nep.
 */
export async function fakeIdentityChangeForDev(): Promise<void> {
  if (!__DEV__) return;
  const current = (await AsyncStorage.getItem(LAST_USER_KEY)) ?? 'geen';
  const change: IdentityChange = { from: '00000000-test-oud', to: current, at: Date.now() };
  await AsyncStorage.setItem(CHANGE_KEY, JSON.stringify(change));
}

export async function clearIdentityChange(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CHANGE_KEY);
  } catch {
    // Zie hierboven.
  }
}

/** De aanmelding die nu loopt, zodat gelijktijdige vragen er één delen. */
let signingIn: Promise<string> | null = null;

async function signIn(): Promise<string> {
  if (!supabase) throw new Error('Delen is niet ingesteld in deze versie.');

  const { data } = await supabase.auth.getSession();
  if (data.session) {
    await rememberUser(data.session.user.id);
    return data.session.user.id;
  }

  const { data: created, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  if (!created.session) throw new Error('Kon geen anonieme sessie starten.');
  await rememberUser(created.session.user.id);
  return created.session.user.id;
}

/**
 * Every device signs in anonymously the first time it shares or joins.
 *
 * This is not a login: nobody types anything. It just gives the device an
 * identity the database can check, so a session's rows are readable only by
 * the devices that were actually invited to it.
 *
 * Meerdere schermen vragen dit tegelijk, vooral als er nog niets is. Zonder
 * deze gedeelde belofte begon elk van hen een eigen aanmelding, en maakte de
 * server evenveel accounts aan als er vragen waren (gezien: twee binnen 42 ms).
 * Er blijft er één in de opslag staan, en wat het toestel met de andere deed
 * (meedoen, lijsten maken) hoort dan bij een account dat het niet meer heeft.
 */
export function ensureSignedIn(): Promise<string> {
  if (!supabase) return Promise.reject(new Error('Delen is niet ingesteld in deze versie.'));
  if (!signingIn) {
    signingIn = signIn().finally(() => {
      signingIn = null;
    });
  }
  return signingIn;
}
