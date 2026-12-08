/**
 * Het slot op wat een groepsbeheerder doet: Beheer openen, een lijst van een
 * ander toestel verwijderen, en groepsbeheerders aanwijzen of intrekken.
 *
 * Net als bij de correctiecode van een lijst: een telefoon van een beheerder,
 * plus een code die alleen op die telefoon staat. De database kijkt zelf of het
 * toestel groepsbeheerder is (022), dus een aangepaste app komt er niet verder
 * mee; de code houdt iemand tegen die even een telefoon van een beheerder in
 * handen heeft. Na een goede code staat het twee minuten open, zoals bij
 * corrigeren (pin.ts), voor Beheer en voor de acties van de groep samen.
 *
 * De eerste keer: heeft het toestel al een correctiecode (de bar-iPad), dan
 * wordt die ook de groepsbeheercode. Er komt dan geen tweede code bij om te
 * onthouden of door te geven. Zonder correctiecode kiest het toestel een nieuwe.
 *
 * Wordt dit vanuit een Alert-knop aangeroepen, ga dan via `whenAlertClosed`:
 * een venster dat opent terwijl een Alert nog wegglijdt, verschijnt op iOS niet.
 */

import { useState, type ReactNode } from 'react';

import { PinModal } from '@/components/pin-modal';
import { groupPinKey } from '@/lib/beheer-access';
import { correctionsUnlocked, isAdminDevice, unlockCorrections, type PinRecord } from '@/lib/pin';
import { useCodeList, useStore } from '@/lib/store';

type Mode = 'verify' | 'adopt' | 'set';

export function useGroupPinGate(
  title: string,
  /** Een zin vooraf in het venster: waar de code voor is. */
  intro?: string
): {
  gate: (then: () => void) => void;
  modal: ReactNode;
} {
  const group = useStore((state) => state.group);
  const groupPin = useStore((state) => state.groupPin);
  const setGroupPin = useStore((state) => state.setGroupPin);
  const codeList = useCodeList();
  const [asking, setAsking] = useState<{ mode: Mode; then: () => void } | null>(null);
  // Een eigen sleutel naast die van de lijsten, voor het open venster en voor de
  // rem op raden.
  const key = groupPinKey(group?.id);
  // De correctiecode die de eerste keer de groepsbeheercode wordt.
  const adoptable: PinRecord | null =
    codeList && isAdminDevice(codeList) && codeList.correctionPin ? codeList.correctionPin : null;

  const gate = (then: () => void) => {
    if (correctionsUnlocked(key)) return then();
    setAsking({ mode: groupPin ? 'verify' : adoptable ? 'adopt' : 'set', then });
  };

  const done = () => {
    unlockCorrections(key);
    const then = asking?.then;
    setAsking(null);
    then?.();
  };

  const lead = intro ? `${intro} ` : '';

  const modal = (
    <PinModal
      visible={asking !== null}
      mode={asking?.mode === 'set' ? 'set' : 'verify'}
      eventId={key}
      record={asking?.mode === 'adopt' ? adoptable : groupPin}
      title={title}
      explanation={
        asking?.mode === 'set'
          ? `${lead}Kies een groepsbeheercode voor dit toestel. Die is vanaf nu nodig voor Beheer, om lijsten van de groep te verwijderen en om groepsbeheerders aan te wijzen. Hij blijft op dit toestel.`
          : asking?.mode === 'adopt'
            ? `${lead}Voer de correctiecode van dit toestel in. Die wordt vanaf nu ook de groepsbeheercode: voor Beheer, lijsten van de groep verwijderen en groepsbeheerders aanwijzen.`
            : `${lead}Voer de groepsbeheercode van dit toestel in.`
      }
      onCancel={() => setAsking(null)}
      onVerified={() => {
        if (asking?.mode === 'adopt' && adoptable) setGroupPin(adoptable);
        done();
      }}
      onSet={(record) => {
        setGroupPin(record);
        done();
      }}
    />
  );

  return { gate, modal };
}
