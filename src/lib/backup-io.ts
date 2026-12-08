/**
 * Het bewaarbestand schrijven, delen, kiezen en terugzetten.
 *
 * Wat erin gaat en hoe terugzetten samenvoegt staat in backup.ts; hier zit
 * alleen wat het toestel nodig heeft. Schrijven en kiezen gaan via
 * expo-file-system, dat de app al had voor de exports: de bestandskiezer zit er
 * sinds SDK 54 in, op Android én iOS. Er komt dus geen nieuwe native code bij,
 * en dit kan als gewone update naar de telefoons.
 */

import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { buildBackup, mergeBackup, parseBackup, type Backup, type RestoreSummary } from './backup';
import { formatDate } from './csv';
import { usePending } from './pending';
import { migrateStoredState, STORE_VERSION, useStore } from './store';
import { isSyncConfigured } from './supabase';
import { refreshGroupAdmin } from './beheer-access';
import { joinGroup } from './sync';
import { appVersion } from './version';

/** Groter dan dit is geen bewaarbestand van streepje; een seizoen is een paar MB. */
const MAX_BYTES = 50 * 1024 * 1024;

/** Alles van dit toestel in een bestand, naar het deelmenu. */
export async function exportBackup(): Promise<void> {
  // Strepen in bedenktijd eerst vastzetten, anders ontbreken de laatste
  // seconden in het bestand. Dat gebeurt ook als de app naar de achtergrond gaat.
  usePending.getState().commitAll();

  const state = useStore.getState();
  const now = Date.now();
  const backup = buildBackup(state, { now, appVersion: appVersion(), storeVersion: STORE_VERSION });

  const file = new File(Paths.cache, `streepje-bewaarbestand-${formatDate(now)}.json`);
  if (file.exists) file.delete();
  file.create();
  file.write(JSON.stringify(backup));

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Delen is niet beschikbaar op dit apparaat.');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    dialogTitle: 'Bewaarbestand van streepje',
    UTI: 'public.json',
  });
  // Of het bestand echt ergens bewaard is, vertelt het deelmenu niet. Wel dat
  // het is aangeboden, en dat is wat "laatst gemaakt" zegt.
  state.setLastBackupAt(now);
}

/**
 * Een bewaarbestand kiezen en lezen. Null als er niets is gekozen.
 *
 * Geen filter op soort bestand: Drive, mail en Bestanden geven een .json niet
 * overal hetzelfde type mee, en een filter dat het juiste bestand verbergt is
 * erger dan het lezen controleren. Dat doet parseBackup.
 */
export async function pickBackup(): Promise<Backup | null> {
  const picked = await File.pickFileAsync();
  if (picked.canceled) return null;

  const file = picked.result;
  // Een bestand uit Drive komt op Android binnen als content://-adres; of de
  // grootte daar te lezen is hangt van de aanbieder af. Dan maar zonder deze
  // controle: parseBackup keurt het bestand daarna toch.
  let size = 0;
  try {
    size = file.size ?? 0;
  } catch {
    size = 0;
  }
  if (size > MAX_BYTES) throw new Error('Dit bestand is te groot voor een bewaarbestand van streepje.');

  const parsed = parseBackup(await file.text(), STORE_VERSION, migrateStoredState);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.backup;
}

export type RestoreOutcome = RestoreSummary & {
  /** De groep uit het bestand, als die er weer bij is gezet. */
  groupJoined: boolean;
};

/** Het bestand samenvoegen met wat er staat, en de groep weer opzoeken. */
export async function restoreBackup(backup: Backup): Promise<RestoreOutcome> {
  usePending.getState().commitAll();

  const state = useStore.getState();
  const { state: next, summary } = mergeBackup(state, backup);
  state.applyRestore(next);

  // De groep geeft toegang tot alle lijsten van de barploeg. Weer deelnemen gaat
  // met de code uit het bestand; zonder internet lukt dat niet, en dan zegt de
  // melding hoe het later met de hand kan.
  let groupJoined = false;
  if (summary.group && isSyncConfigured) {
    try {
      const group = await joinGroup(summary.group.joinCode);
      useStore.getState().setGroup(group);
      groupJoined = true;
      // Een nieuw toestel is nog geen groepsbeheerder: een andere groepsbeheerder
      // maakt het er een, bij Beheer › Groep. Even nakijken wat de server zegt.
      void refreshGroupAdmin();
    } catch {
      groupJoined = false;
    }
  }
  return { ...summary, groupJoined };
}
