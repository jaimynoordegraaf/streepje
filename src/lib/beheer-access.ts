/**
 * Wat dit toestel achter Beheer mag: lijsten starten, en het menu, de
 * ledenlijst en de totalen beheren.
 *
 * Eén vraag, op één plek, zodat het menu, de Beheer-pagina, de lege schermen en
 * de rondleiding hetzelfde antwoord geven. Vier antwoorden:
 *
 *  - 'group-admin': in een groep, en de server zei het laatst dat dit toestel
 *    groepsbeheerder is. Volledig Beheer, achter de groepsbeheercode.
 *  - 'member': in een groep, en geen groepsbeheerder. Alleen het kleine deel van
 *    Beheer (naam en weergave, Alle lijsten, rondleiding, updates), zonder code.
 *    Ook een toestel zonder groep dat geen beheerder is van zijn lopende rekening
 *    (een oude lijst die met een losse code gedeeld is) is 'member'.
 *  - 'unknown': in een groep, maar nog nooit nagekeken. Telt overal als
 *    'member', zodat wifi uitzetten het slot niet opent.
 *  - 'own': zonder groep. Zoals het altijd was: de eigen lijst met de eigen
 *    correctiecode (zie `useCodeList`).
 *
 * Waarom de groep en niet de lijst: een toestel dat zelf een lopende rekening
 * start, is daar beheerder van, kiest zelf een code en kwam zo in Beheer, met de
 * totalen en de export van iedereen. Wie groepsbeheerder is, beslist de server
 * (group_admins, 019 en 022), en dat kan een toestel niet zelf regelen.
 *
 * Dit is een slot in de app. Wat op de server gevaarlijk is (turven weghalen,
 * betalingen, een lijst verwijderen), weigert de database zelf al; dat verandert
 * hier niet.
 */

import { useStore, pickCodeList } from '@/lib/store';
import { isSyncConfigured } from '@/lib/supabase';
import { fetchGroupStanding } from '@/lib/sync';
import { isAdminDevice, UNLOCK_SECONDS } from '@/lib/pin';

export type BeheerAccess = 'group-admin' | 'member' | 'unknown' | 'own';

type AccessState = Parameters<typeof pickCodeList>[0] & {
  group: { id: string } | null;
  groupAdmin: { groupId: string; admin: boolean } | null;
};

export function beheerAccessFor(state: AccessState): BeheerAccess {
  if (state.group) {
    const known = state.groupAdmin;
    if (!known || known.groupId !== state.group.id) return 'unknown';
    return known.admin ? 'group-admin' : 'member';
  }
  const list = pickCodeList(state);
  if (list && !isAdminDevice(list)) return 'member';
  return 'own';
}

export function useBeheerAccess(): BeheerAccess {
  return useStore(beheerAccessFor);
}

/** Hetzelfde, op het moment van een tik. */
export function currentBeheerAccess(): BeheerAccess {
  return beheerAccessFor(useStore.getState());
}

export function canStartLists(a: BeheerAccess): boolean {
  return a === 'group-admin' || a === 'own';
}

export function canManage(a: BeheerAccess): boolean {
  return a === 'group-admin' || a === 'own';
}

/** De sleutel van de groepsbeheercode, voor het open venster en de rem op raden (pin.ts). */
export function groupPinKey(groupId: string | undefined): string {
  return `groep:${groupId ?? ''}`;
}

/**
 * Vraag de server of dit toestel groepsbeheerder is, en onthoud het antwoord.
 *
 * Met `waitMs` wacht dit hooguit zo lang: voor een tik op Beheer, waar niemand
 * op een trage verbinding wil staan wachten. Het antwoord wordt ook daarna nog
 * bewaard als het later binnenkomt. Geen verbinding: stil, het oude antwoord
 * blijft staan.
 */
export async function refreshGroupAdmin(waitMs = 0): Promise<void> {
  const group = useStore.getState().group;
  if (!group || !isSyncConfigured) return;
  const check = fetchGroupStanding(group.id).then(
    ({ admin, member }) => useStore.getState().setGroupAdmin(group.id, admin, member),
    () => {}
  );
  if (waitMs <= 0) return check;
  await Promise.race([check, new Promise<void>((resolve) => setTimeout(resolve, waitMs))]);
}

/**
 * Of iemand door de deur van Beheer is gekomen.
 *
 * De schermen achter Beheer (totalen, logboek, groep, ...) zijn ook direct te
 * openen, bijvoorbeeld via een link naar de app. Daarom kijken ze zelf of je
 * binnen bent (zie `withBeheer`), niet alleen het menu.
 *
 * Binnen ben je zolang er een scherm van Beheer openstaat, of korter dan het
 * venster van de code geleden binnengekomen (pin.ts, twee minuten). Wie Beheer
 * helemaal verlaat, is erbuiten. De tijd-uit van vijf minuten (lib/beheer.ts)
 * zet je er ook buiten.
 */
let enteredAt: number | null = null;
let openScreens = 0;

export function enterBeheer(): void {
  enteredAt = Date.now();
}

export function leaveBeheer(): void {
  enteredAt = null;
}

/** Een scherm van Beheer gaat open; geeft terug wat er bij het sluiten moet gebeuren. */
export function holdBeheerOpen(): () => void {
  openScreens += 1;
  return () => {
    openScreens = Math.max(0, openScreens - 1);
    // Een tel later: wie van het ene scherm van Beheer naar het volgende gaat,
    // of een scherm dat even opnieuw wordt opgebouwd, staat niet ineens buiten.
    setTimeout(() => {
      if (openScreens === 0) leaveBeheer();
    }, 0);
  };
}

/**
 * Of dit toestel nu volledig Beheer mag zien.
 *
 * Een toestel zonder groep en zonder lijst met een code heeft niets te
 * beschermen en mag erin, zoals altijd: een nieuwe iPad moet een groep kunnen
 * maken of een bewaarbestand terugzetten.
 */
export function beheerEntered(): boolean {
  const state = useStore.getState();
  const access = beheerAccessFor(state);
  if (access === 'member' || access === 'unknown') return false;
  if (access === 'own' && !pickCodeList(state)) return true;
  if (enteredAt === null) return false;
  return openScreens > 0 || Date.now() - enteredAt < UNLOCK_SECONDS * 1000;
}
