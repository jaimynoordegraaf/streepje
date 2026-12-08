/**
 * Wat dit toestel achter Beheer mag: lijsten starten, en het menu, de
 * ledenlijst en de totalen beheren.
 *
 * Nog een stub: elk toestel mag alles, zoals het nu ook werkt. De sessie
 * Beheer-slot vult de inhoud in (alleen groepsbeheerders in een groep) en houdt
 * deze API. De lege schermen vragen het hier, zodat een knop nooit naar iets
 * leidt dat het toestel niet mag; zonder recht staat er uitleg wie het doet.
 *
 * 'unknown' (nog nooit nagekeken, en offline) telt overal als 'member'.
 */

export type BeheerAccess = 'group-admin' | 'member' | 'unknown' | 'own';

export function useBeheerAccess(): BeheerAccess {
  return 'own';
}

export function canStartLists(a: BeheerAccess): boolean {
  return a === 'group-admin' || a === 'own';
}

export function canManage(a: BeheerAccess): boolean {
  return a === 'group-admin' || a === 'own';
}
