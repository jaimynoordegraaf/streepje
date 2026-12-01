/**
 * De twee knoppen van het bewaarbestand: maken en terugzetten.
 *
 * Staan op Beheer (achter de beheercode) en op het lege beginscherm, want daar
 * begint een nieuwe iPad die de oude moet vervangen. Wat het bestand bevat en
 * hoe terugzetten samenvoegt: zie lib/backup.ts.
 */

import { useState } from 'react';
import { Alert } from 'react-native';

import { whenAlertClosed } from '@/components/modals';
import { describeBackup } from '@/lib/backup';
import { exportBackup, pickBackup, restoreBackup, type RestoreOutcome } from '@/lib/backup-io';
import { formatDateTime } from '@/lib/csv';
import { describeError } from '@/lib/errors';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** De melding na terugzetten, in gewone woorden. */
function outcomeText(outcome: RestoreOutcome): string {
  if (outcome.listsAdded === 0 && outcome.listsMerged === 0) {
    return 'Alles uit dit bestand stond hier al. Er is niets veranderd.';
  }

  const parts: string[] = [];
  const what = [
    outcome.listsAdded > 0 ? count(outcome.listsAdded, 'lijst teruggezet', 'lijsten teruggezet') : null,
    outcome.listsMerged > 0 ? count(outcome.listsMerged, 'bestaande lijst aangevuld', 'bestaande lijsten aangevuld') : null,
  ].filter(Boolean);
  parts.push(`${what.join(', ')}, met ${count(outcome.entriesAdded, 'turf', 'turven')} erbij.`);

  if (outcome.listsAdded > 0) {
    parts.push(
      'De beheercodes gaan niet mee in het bestand. Kies bij de eerste correctie op een lijst een nieuwe.'
    );
  }
  if (outcome.sharedLists > 0) {
    parts.push(
      'Lijsten die op de server stonden, doen weer mee zodra er internet is. Wat op de server is afgesloten, blijft dicht. Dit toestel is daar deelnemer; beheerder van een lijst wordt het alleen als een andere beheertelefoon dat regelt.'
    );
  }
  if (outcome.group) {
    parts.push(
      outcome.groupJoined
        ? `Weer in de groep ${outcome.group.name}.`
        : `Dit toestel zat in de groep ${outcome.group.name}. Doe weer mee via Beheer, Groep, met de groepscode ${outcome.group.joinCode}.`
    );
  }
  return parts.join('\n\n');
}

export function useBackupActions() {
  const [busy, setBusy] = useState(false);

  const makeBackup = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await exportBackup();
    } catch (error) {
      Alert.alert('Bewaarbestand maken mislukt', describeError(error));
    } finally {
      setBusy(false);
    }
  };

  const restoreFromFile = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const backup = await pickBackup();
      if (!backup) return;

      const { lists, entries } = describeBackup(backup);
      const made = backup.createdAt ? `Gemaakt op ${formatDateTime(backup.createdAt)}` : 'Bewaarbestand';
      const where = backup.state.deviceName ? ` op "${backup.state.deviceName}"` : '';

      Alert.alert(
        'Bewaarbestand terugzetten?',
        `${made}${where}: ${count(lists, 'lijst', 'lijsten')}, ${count(entries, 'turf', 'turven')}.\n\n` +
          'Terugzetten voegt toe wat hier nog niet staat. Wat al op dit toestel staat, blijft zoals het is.',
        [
          { text: 'Annuleren', style: 'cancel' },
          {
            text: 'Terugzetten',
            onPress: () => {
              setBusy(true);
              restoreBackup(backup)
                .then((outcome) => whenAlertClosed(() => Alert.alert('Teruggezet', outcomeText(outcome))))
                .catch((error) =>
                  whenAlertClosed(() => Alert.alert('Terugzetten mislukt', describeError(error)))
                )
                .finally(() => setBusy(false));
            },
          },
        ]
      );
    } catch (error) {
      Alert.alert('Bewaarbestand openen mislukt', describeError(error));
    } finally {
      setBusy(false);
    }
  };

  return { busy, makeBackup, restoreFromFile };
}
