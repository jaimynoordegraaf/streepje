/**
 * Hoe hoog de vaste balk onderin het scherm dat nu voor staat is (BottomBar).
 *
 * De strook "Ongedaan maken" zweeft daar boven, in plaats van over Tegelijk
 * turven en Rondje heen. Zo blijven de knoppen voor de volgende aan de bar
 * bereikbaar terwijl de vorige nog terug kan. 0 betekent: dit scherm heeft geen
 * balk, en de strook ligt op de onderrand.
 */

import { create } from 'zustand';

type FooterHeight = { height: number; setHeight: (height: number) => void };

export const useFooterHeight = create<FooterHeight>((set) => ({
  height: 0,
  setHeight: (height) => set({ height }),
}));
