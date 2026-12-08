/**
 * Het slot van Beheer voor een knop buiten het ⋯-menu.
 *
 * Een knop op een ander scherm die naar een scherm van Beheer voert, zoals
 * "Logboek van Anne" op het persoonsscherm, mag het slot niet omzeilen. Dit is
 * hetzelfde slot als het item Beheer in het menu (zie beheer-gate.tsx):
 *
 *  - groepsbeheerder: de groepsbeheercode; zonder groep: de correctiecode;
 *  - na een goede code staat alles twee minuten open (het venster van pin.ts),
 *    dus Totalen en dan Logboek vraagt maar één keer;
 *  - een gewoon groepslid krijgt een melding dat het voor groepsbeheerders is.
 *
 * Gebruik: `const { gate, modal } = useAdminGate();` zet `{modal}` ergens in het
 * scherm en roep `gate(() => ...)` aan met wat er na de code moet gebeuren.
 */

import type { ReactElement } from 'react';

import { useBeheerGate } from '@/components/beheer-gate';

export function useAdminGate(what = 'Dit deel'): { gate: (open: () => void) => void; modal: ReactElement } {
  return useBeheerGate(what, 'refuse');
}
