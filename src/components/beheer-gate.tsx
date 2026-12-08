/**
 * De deur van Beheer, en de controle op de schermen erachter.
 *
 * `useBeheerGate` is het slot: het item Beheer in het ⋯-menu en knoppen buiten
 * het menu die naar een scherm van Beheer voeren (zoals "Logboek van Anne")
 * gaan er allemaal doorheen. Wat er gebeurt hangt af van `beheerAccessFor`:
 *
 *  - groepsbeheerder: de groepsbeheercode (group-pin.tsx);
 *  - zonder groep: de correctiecode van `useCodeList`, zoals altijd;
 *  - gewoon groepslid, of nog niet nagekeken: geen code. Het menu opent dan het
 *    kleine deel van Beheer; een knop naar een ander scherm zegt dat het voor
 *    groepsbeheerders is.
 *
 * Weet het toestel nog niet of het groepsbeheerder is, dan vraagt het dat eerst
 * aan de server, hooguit een paar seconden.
 *
 * `withBeheer` zet om een scherm van Beheer een controle: wie er niet via de
 * deur kwam (een link naar de app), ziet in plaats daarvan een korte uitleg.
 */

import { Stack } from 'expo-router';
import { useEffect, useRef, useState, type ComponentType, type ReactElement } from 'react';
import { Alert } from 'react-native';

import { useGroupPinGate } from '@/components/group-pin';
import { whenAlertClosed } from '@/components/modals';
import { PinModal } from '@/components/pin-modal';
import { EmptyState, Screen } from '@/components/ui';
import {
  beheerEntered,
  currentBeheerAccess,
  enterBeheer,
  holdBeheerOpen,
  refreshGroupAdmin,
} from '@/lib/beheer-access';
import { correctionBlock, correctionsUnlocked, unlockCorrections } from '@/lib/pin';
import { pickCodeList, useCodeList, useStore } from '@/lib/store';

/** Hoe lang een tik op Beheer op de server wacht als het toestel het nog niet weet. */
const ASK_SERVER_MS = 4000;

export function useBeheerGate(
  what = 'Dit deel',
  /**
   * Wat een gewoon groepslid krijgt. 'open': gewoon openen (de Beheer-pagina
   * laat dan zelf het kleine deel zien). 'refuse': een melding, voor knoppen
   * die naar een scherm voeren dat alleen voor beheer is.
   */
  member: 'open' | 'refuse' = 'refuse'
): { gate: (open: () => void) => void; modal: ReactElement } {
  const codeList = useCodeList();
  const setCorrectionPin = useStore((state) => state.setCorrectionPin);
  const groupGate = useGroupPinGate('Groepsbeheercode', `${what} is alleen voor groepsbeheerders.`);
  // Zonder groep: wat er na de correctiecode open moet, en of die nog gekozen moet worden.
  const [asking, setAsking] = useState<{ mode: 'verify' | 'set'; open: () => void } | null>(null);
  // Een tweede tik terwijl de server nog wordt gevraagd, telt niet.
  const checking = useRef(false);

  const entered = (open: () => void) => {
    enterBeheer();
    open();
  };

  const decide = (open: () => void) => {
    const access = currentBeheerAccess();
    if (access === 'member' || access === 'unknown') {
      if (member === 'open') return open();
      Alert.alert(
        'Alleen voor groepsbeheerders',
        access === 'unknown'
          ? 'Dit toestel weet nog niet of het groepsbeheerder is. Dat lukt alleen met verbinding: probeer het zo nog eens.'
          : `${what} is alleen voor groepsbeheerders, zoals de bar-iPad. Een groepsbeheerder kan dit toestel er een maken, bij Beheer › Groep.`
      );
      return;
    }
    if (access === 'group-admin') {
      // Na de code via whenAlertClosed: het venster van de code glijdt nog weg.
      groupGate.gate(() => {
        enterBeheer();
        whenAlertClosed(open);
      });
      return;
    }
    // Zonder groep, zoals altijd: de correctiecode van de eigen lijst.
    const list = pickCodeList(useStore.getState());
    if (!list) return entered(open);
    const block = correctionBlock(list);
    if (block.allowed && correctionsUnlocked(list.id)) return entered(open);
    setAsking({ mode: !block.allowed && block.reason === 'no-pin' ? 'set' : 'verify', open });
  };

  const gate = (open: () => void) => {
    if (currentBeheerAccess() !== 'unknown') return decide(open);
    if (checking.current) return;
    checking.current = true;
    void refreshGroupAdmin(ASK_SERVER_MS).finally(() => {
      checking.current = false;
      decide(open);
    });
  };

  /** De code is goed: venster sluiten, en pas daarna het scherm openen (iOS, zie whenAlertClosed). */
  const unlocked = () => {
    const open = asking?.open;
    if (codeList) unlockCorrections(codeList.id);
    setAsking(null);
    enterBeheer();
    if (open) whenAlertClosed(open);
  };

  const modal = (
    <>
      <PinModal
        visible={asking !== null && codeList !== undefined}
        mode={asking?.mode ?? 'verify'}
        eventId={codeList?.id ?? ''}
        record={codeList?.correctionPin}
        title="Correctiecode"
        explanation={
          asking?.mode === 'set'
            ? `${what} is alleen voor de beheerder en vraagt een code. Er is nog geen code voor deze lijst: kies er een. Die is ook nodig om een streep weg te halen. Bewaar hem goed: hij staat alleen op deze telefoon en een vergeten code is niet te herstellen.`
            : `Voer de code in om verder te gaan. ${what} is alleen voor de beheerder.`
        }
        onCancel={() => setAsking(null)}
        onVerified={unlocked}
        onSet={(record) => {
          if (codeList) setCorrectionPin(codeList.id, record);
          unlocked();
        }}
      />
      {groupGate.modal}
    </>
  );

  return { gate, modal };
}

/**
 * Houd Beheer open zolang dit scherm bestaat. Voor de Beheer-pagina en de
 * schermen erachter: wie Beheer helemaal verlaat, moet daarna weer door de deur.
 */
export function useHoldBeheerOpen(): void {
  useEffect(() => holdBeheerOpen(), []);
}

/**
 * Een scherm dat alleen achter de deur van Beheer hoort.
 *
 * Gekeken bij het openen, niet bij elke render: een scherm dat open is, valt
 * niet halverwege dicht als het venster van de code verloopt. Daar is de
 * tijd-uit van vijf minuten voor (lib/beheer.ts).
 */
export function withBeheer<P extends object>(Inner: ComponentType<P>): ComponentType<P> {
  function Guarded(props: P) {
    const [allowed] = useState(beheerEntered);
    useHoldBeheerOpen();
    if (!allowed) {
      return (
        <Screen>
          <Stack.Screen options={{ title: 'Beheer' }} />
          <EmptyState
            title="Alleen via Beheer"
            hint="Dit scherm is voor beheerders. Open het via Beheer in het menu achter de drie puntjes."
          />
        </Screen>
      );
    }
    return <Inner {...props} />;
  }
  Guarded.displayName = `withBeheer(${Inner.displayName ?? Inner.name ?? 'Scherm'})`;
  return Guarded;
}
