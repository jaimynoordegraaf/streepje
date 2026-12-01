/**
 * Afsluiten en heropenen bij de server krijgen.
 *
 * Open of dicht is het enige van een lijst dat niet met de rest meereist. Een
 * toestel stuurt het alleen als het daar zelf is omgezet (`closedPending`);
 * anders geldt wat de server zegt. Zo kan een telefoon met een oude stand een
 * afgesloten lijst niet ongemerkt heropenen. De database bewaakt dat ook (023).
 *
 * Op de bar-iPad is geen verbinding de gewone toestand: de wens blijft bewaard
 * en gaat zodra het kan.
 */

import { useStore } from './store';
import { ensureSignedIn, isSyncConfigured } from './supabase';
import { fetchAdmins, joinSession, pushClosed, pushEntries, setMemberName } from './sync';

/** Stuur een wachtende afsluiting of heropening van één lijst. Doet niets als er niets wacht. */
export async function sendClosed(eventId: string): Promise<void> {
  const event = useStore.getState().events.find((candidate) => candidate.id === eventId);
  if (!isSyncConfigured || !event?.share || !event.closedPending || event.demo) return;

  const wanted = event.closed;
  if (await pushClosed(eventId, wanted)) {
    useStore.getState().settleClosed(eventId, wanted);
    return;
  }

  const [admins, me] = await Promise.all([fetchAdmins(eventId), ensureSignedIn()]);
  if (!admins.includes(me)) {
    // Dit toestel is intussen geen beheerder meer: de server heeft gelijk.
    useStore.getState().dropClosedChange(eventId, !wanted);
    return;
  }
  throw new Error('De server nam het afsluiten of heropenen niet aan. Is migratie 023 gedraaid?');
}

let flushing = false;

/**
 * Wat er nog wacht van lijsten die dicht zijn of net omgezet.
 *
 * Een lijst verstuurt zijn eigen wachtrij zolang hij openstaat (use-sync.ts).
 * Na het starten van een nieuwe lijst staat de oude niet meer open, en zouden de
 * turven van de laatste avond en het afsluiten zelf op de iPad blijven liggen.
 */
export async function flushLeftovers(): Promise<void> {
  if (!isSyncConfigured || flushing) return;
  flushing = true;
  try {
    for (const event of useStore.getState().events) {
      if (!event.share || event.demo) continue;
      if (!event.closed && !event.closedPending) continue;
      try {
        // Teruggezet uit een bewaarbestand: eerst weer deelnemen, zoals
        // use-sync.ts dat doet bij een lijst die openstaat. Een dichte lijst
        // gaat zelden open, en dan bleven zijn laatste turven hier liggen.
        if (event.share.rejoin) {
          await joinSession(event.share.joinCode);
          const { deviceName } = useStore.getState();
          if (deviceName) await setMemberName(event.id, deviceName).catch(() => {});
          useStore.getState().clearRejoin(event.id);
        }
        const queued = new Set(event.unsyncedEntryIds);
        const rows = event.entries.filter((entry) => queued.has(entry.id));
        if (rows.length > 0) {
          const refused = new Set(await pushEntries(event.id, rows));
          const store = useStore.getState();
          store.markEntriesSynced(
            event.id,
            rows.map((row) => row.id).filter((id) => !refused.has(id))
          );
          store.dropEntries(event.id, [...refused]);
        }
        await sendClosed(event.id);
      } catch {
        // Geen bereik, of deze lijst staat niet meer op de server. Wat wacht
        // blijft wachten; de volgende keer opnieuw.
      }
    }
  } finally {
    flushing = false;
  }
}
