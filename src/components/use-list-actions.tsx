/**
 * Afsluiten, heropenen en de volgende lijst starten, op één plek.
 *
 * Beheer, Deze lijst, Alle lijsten en de lijst zelf bieden hetzelfde aan, en
 * horen hetzelfde te vragen:
 *
 *  - alleen op een beheertoestel (de knoppen staan er anders niet);
 *  - afsluiten vraagt één keer of je het zeker weet;
 *  - heropenen vraagt de correctiecode, want daarna kan er weer gestreept worden
 *    op wat misschien al is afgerekend;
 *  - een knop die niet achter de beheercode staat (op de lijst zelf) vraagt
 *    eerst de code: geef daar `{ code: true }` mee.
 *
 * Na een goede code staat alles twee minuten open (het venster van pin.ts).
 *
 * Gebruik: zet `{modals}` ergens in het scherm en roep de functies aan.
 */

import { useRouter } from 'expo-router';
import { useState, type ReactElement } from 'react';
import { Alert } from 'react-native';

import { whenAlertClosed } from '@/components/modals';
import { NewTabModal, type NewTabChoice } from '@/components/new-tab-modal';
import { PinModal } from '@/components/pin-modal';
import { flushLeftovers } from '@/lib/closing';
import { usePending } from '@/lib/pending';
import { newTabName } from '@/lib/periods';
import { correctionsUnlocked, isAdminDevice, unlockCorrections } from '@/lib/pin';
import { useEvent, useStore } from '@/lib/store';
import { useGroupSync } from '@/lib/use-group-sync';

type Options = { code?: boolean };

export function useListActions(eventId: string | undefined): {
  close: (options?: Options) => void;
  reopen: () => void;
  startNext: (options?: Options) => void;
  modals: ReactElement | null;
} {
  const router = useRouter();
  const event = useEvent(eventId);
  const setEventClosed = useStore((state) => state.setEventClosed);
  const setCorrectionPin = useStore((state) => state.setCorrectionPin);
  const startNextTab = useStore((state) => state.startNextTab);
  const { shareIntoGroup } = useGroupSync();
  // Wat er na de code moet gebeuren.
  const [asking, setAsking] = useState<{ title: string; then: () => void } | null>(null);
  // Met de naam die op het moment van openen is voorgesteld.
  const [starting, setStarting] = useState<string | null>(null);

  /** Eerst de code, tenzij die net al is ingevoerd. */
  const withCode = (title: string, then: () => void) => {
    if (!event) return;
    if (correctionsUnlocked(event.id)) return then();
    setAsking({ title, then });
  };

  const unlocked = () => {
    const then = asking?.then;
    if (event) unlockCorrections(event.id);
    setAsking(null);
    // Een volgend venster pas als dit weg is (iOS, zie whenAlertClosed).
    if (then) whenAlertClosed(then);
  };

  /** Omzetten, en meteen proberen te versturen (zonder verbinding gaat het later). */
  const setClosed = (id: string, closed: boolean) => {
    // Wat nog in de bedenktijd stond is gezet toen de lijst open was.
    usePending.getState().commitAll();
    setEventClosed(id, closed);
    void flushLeftovers();
  };

  const confirmClose = () => {
    if (!event) return;
    Alert.alert(
      `${event.name} afsluiten?`,
      'Daarna kan er niet meer gestreept worden en kan er niemand meer bij. Alles blijft te zien, en betalen en exporteren blijven werken. Heropenen kan alleen met de correctiecode.',
      [
        { text: 'Annuleren', style: 'cancel' },
        { text: 'Afsluiten', onPress: () => setClosed(event.id, true) },
      ]
    );
  };

  const close = (options?: Options) => {
    if (options?.code) withCode('Lijst afsluiten', confirmClose);
    else confirmClose();
  };

  const reopen = () => {
    if (!event) return;
    withCode('Lijst heropenen', () => setClosed(event.id, false));
  };

  const startNext = (options?: Options) => {
    const open = () =>
      setStarting(
        newTabName(
          useStore.getState().events.map((candidate) => candidate.name),
          Date.now()
        )
      );
    if (options?.code) withCode('Nieuwe lijst starten', open);
    else open();
  };

  const make = (choice: NewTabChoice) => {
    if (!event) return;
    setStarting(null);
    usePending.getState().commitAll();
    const id = startNextTab(event.id, choice);
    if (!id) return;
    if (choice.closePrevious) setClosed(event.id, true);
    // Op de achtergrond: op de bar-iPad is geen verbinding de gewone toestand.
    void shareIntoGroup(id);
    // Naar het beginscherm, waar de nieuwe lijst nu open staat.
    router.dismissTo('/');
  };

  const modals = event ? (
    <>
      <PinModal
        visible={asking !== null}
        mode={event.correctionPin ? 'verify' : 'set'}
        eventId={event.id}
        record={event.correctionPin}
        title={asking?.title ?? 'Correctiecode'}
        explanation={
          event.correctionPin
            ? 'Voer de correctiecode in om verder te gaan.'
            : 'Er is nog geen correctiecode voor deze lijst. Kies er een. Die is ook nodig om te heropenen en om een streep weg te halen.'
        }
        onCancel={() => setAsking(null)}
        onVerified={unlocked}
        onSet={(record) => {
          setCorrectionPin(event.id, record);
          unlocked();
        }}
      />
      <NewTabModal
        visible={starting !== null}
        initialName={starting ?? ''}
        previousName={event.name}
        hasCode={Boolean(event.correctionPin)}
        canClose={!event.closed && isAdminDevice(event)}
        onCancel={() => setStarting(null)}
        onSubmit={make}
      />
    </>
  ) : null;

  return { close, reopen, startNext, modals };
}
