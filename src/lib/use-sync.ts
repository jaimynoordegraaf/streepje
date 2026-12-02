/**
 * Keeps one event in step with its shared copy while a screen is open.
 *
 * Nothing here blocks the interface. If the network is down the app carries on
 * exactly as before -- taps are logged locally and queued -- and the queue is
 * drained the moment the connection returns. That matters because the place
 * you will actually use this, a busy bar or a campsite, is where signal is
 * worst.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { flushLeftovers, sendClosed } from './closing';
import { detailsWorkKey } from './details-sync';
import { useStore } from './store';
import { ensureSignedIn, isSyncConfigured } from './supabase';
import {
  fetchAdmins,
  fetchMembers,
  fetchSession,
  joinSession,
  pushDetails,
  pushEntries,
  SessionGoneError,
  type RemoteSession,
  setMemberName,
  subscribeToSession,
} from './sync';
import type { AppEvent, SessionMember } from './types';

/**
 * De lijst bestaat niet meer op de server: verwijderd, of (bij opnieuw
 * deelnemen na terugzetten) geen lijst meer met die code. Opnieuw proberen heeft
 * dan geen zin.
 */
function isGone(error: unknown): boolean {
  if (error instanceof SessionGoneError) return true;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.includes('No session with that code');
}

/**
 * `gone` is not a kind of `offline`. Offline means keep queueing and keep
 * trying; gone means the shared copy has been deleted and never coming back,
 * so the phone should say so instead of pretending it is still catching up.
 */
export type SyncStatus = 'off' | 'connecting' | 'live' | 'offline' | 'gone';

export function useEventSync(event: AppEvent | undefined) {
  const applyRemoteDetails = useStore((state) => state.applyRemoteDetails);
  const mergeRemoteEntries = useStore((state) => state.mergeRemoteEntries);
  const mergeRemoteClosed = useStore((state) => state.mergeRemoteClosed);
  const markEntriesSynced = useStore((state) => state.markEntriesSynced);
  const dropEntries = useStore((state) => state.dropEntries);
  const noteSynced = useStore((state) => state.noteSynced);
  const setShareRole = useStore((state) => state.setShareRole);
  const clearRejoin = useStore((state) => state.clearRejoin);

  const [status, setStatus] = useState<SyncStatus>('off');
  const [attempt, setAttempt] = useState(0);
  const [detailsPending, setDetailsPending] = useState(false);

  const eventId = event?.id;
  const shared = Boolean(event?.share) && isSyncConfigured;
  const pending = event?.unsyncedEntryIds.length ?? 0;

  /**
   * Wat er aan naam, mensen en menu te versturen is, als kort kenmerk. Leeg als
   * er niets is, en ook zolang de server nog niet gelezen is: eerst lezen, dan
   * sturen (details-sync.ts). Open of dicht hoort er niet bij: dat gaat apart.
   */
  const detailsWork = useMemo(() => (event ? detailsWorkKey(event) : ''), [event]);

  /** Opnieuw ophalen en samenvoegen. Gezet zolang de verbinding er is. */
  const refreshRef = useRef<(() => void) | null>(null);
  /** Er kwam iets binnen terwijl een verzending onderweg was: daarna nog eens ophalen. */
  const refetchAfterPush = useRef(false);
  const pushing = useRef(false);
  const [pushTick, setPushTick] = useState(0);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  // Catch up on what we missed, then listen for what comes next.
  useEffect(() => {
    if (!shared || !eventId) {
      setStatus('off');
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    /** Ask the server whether this phone is an admin, and remember the answer. */
    const refreshRole = () => {
      Promise.all([fetchAdmins(eventId), ensureSignedIn()])
        .then(([admins, me]) => {
          if (!cancelled) setShareRole(eventId, admins.includes(me) ? 'admin' : 'member');
        })
        .catch(() => {
          // Offline: the last answer stands until the connection returns.
        });
    };

    /**
     * De stand van de server overnemen. Turven worden altijd aangevuld. Naam,
     * mensen en menu komen van de server, met daarop wat hier nog niet verstuurd
     * is; is er een verzending onderweg, dan wacht dat tot erna.
     */
    const apply = (remote: RemoteSession) => {
      mergeRemoteClosed(eventId, remote.closed);
      if (!applyRemoteDetails(eventId, remote)) refetchAfterPush.current = true;
      mergeRemoteEntries(eventId, remote.entries);
    };

    const refresh = () => {
      fetchSession(eventId)
        .then((fresh) => {
          if (cancelled) return;
          apply(fresh);
          noteSynced(eventId);
        })
        .catch((error) => {
          console.warn('streepje: ophalen lukte niet', error);
          if (!cancelled) setStatus(isGone(error) ? 'gone' : 'offline');
        });
    };

    const start = async () => {
      setStatus('connecting');
      try {
        // Teruggezet uit een bewaarbestand: op de server doet dit toestel nog
        // niet mee aan de lijst. Eerst weer deelnemen met de code. Voor een lijst
        // in de groep kan een groepslid hem ook zonder lezen, maar zo staat dit
        // toestel ook bij de telefoons van de lijst en kan een beheerder het
        // beheerder maken; zo doet fetchIntoDevice het ook. Lukt het niet (geen
        // internet), dan volgt de volgende poging vanzelf.
        const share = useStore.getState().events.find((candidate) => candidate.id === eventId)?.share;
        if (share?.rejoin) {
          await joinSession(share.joinCode);
          if (cancelled) return;
          const deviceName = useStore.getState().deviceName;
          if (deviceName) await setMemberName(eventId, deviceName).catch(() => {});
          clearRejoin(eventId);
        }

        // Eerst lezen. Pas daarna kan er iets weg (zie detailsWork): zo stuurt
        // een toestel dat lang dicht was nooit zijn oude stand.
        const remote = await fetchSession(eventId);
        if (cancelled) return;
        apply(remote);
        noteSynced(eventId);
        refreshRole();

        unsubscribe = subscribeToSession(eventId, {
          onEntry: (entry) => mergeRemoteEntries(eventId, [entry]),
          // Someone may have made this phone an admin, or stopped it being one.
          onMembersChanged: refreshRole,
          onDetailsChanged: refresh,
        });

        refreshRef.current = refresh;
        if (!cancelled) setStatus('live');
      } catch (error) {
        console.warn('streepje: verbinden lukte niet', error);
        if (!cancelled) setStatus(isGone(error) ? 'gone' : 'offline');
      }
    };

    start();
    return () => {
      cancelled = true;
      refreshRef.current = null;
      unsubscribe?.();
    };
  }, [
    shared,
    eventId,
    attempt,
    applyRemoteDetails,
    mergeRemoteClosed,
    mergeRemoteEntries,
    noteSynced,
    setShareRole,
    clearRejoin,
  ]);

  // Terug uit de achtergrond: wat er intussen op andere toestellen gebeurde,
  // kwam niet binnen. Opnieuw ophalen; offline probeert het zelf al opnieuw.
  useEffect(() => {
    if (!shared || !eventId) return;
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      if (previous === 'background' && next === 'active') refreshRef.current?.();
      previous = next;
    });
    return () => subscription.remove();
  }, [shared, eventId]);

  // Afsluiten of heropenen dat op dit toestel is gedaan. Lukt het niet, dan na
  // een poosje opnieuw; de rest van de synchronisatie wacht er niet op.
  const closedPending = Boolean(event?.closedPending);
  const closedWanted = event?.closed;
  const [closedAttempt, setClosedAttempt] = useState(0);
  useEffect(() => {
    if (status !== 'live' || !eventId || !closedPending) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    sendClosed(eventId).catch((error) => {
      console.warn('streepje: afsluiten versturen lukte niet', error);
      if (!cancelled) timer = setTimeout(() => setClosedAttempt((value) => value + 1), 15000);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [status, eventId, closedPending, closedWanted, closedAttempt]);

  // Weer verbinding: dan ook wat er nog wacht van lijsten die niet openstaan.
  useEffect(() => {
    if (status === 'live') void flushLeftovers();
  }, [status]);

  // Drain the queue of orders logged on this device.
  useEffect(() => {
    if (status !== 'live' || !event || pending === 0) return;

    const queued = new Set(event.unsyncedEntryIds);
    const rows = event.entries.filter((entry) => queued.has(entry.id));
    if (rows.length === 0) return;

    let cancelled = false;
    pushEntries(event.id, rows)
      .then((refused) => {
        if (cancelled) return;
        // A refused removal will never be accepted, so retrying it would only
        // hold up every turf queued behind it. It goes, like on the server.
        const dropped = new Set(refused);
        markEntriesSynced(
          event.id,
          rows.map((row) => row.id).filter((entryId) => !dropped.has(entryId))
        );
        dropEntries(event.id, refused);
        noteSynced(event.id);
      })
      .catch(() => {
        // Left in the queue; the next status change or retry picks it up again.
        if (!cancelled) setStatus('offline');
      });

    return () => {
      cancelled = true;
    };
  }, [status, pending, event, markEntriesSynced, dropEntries, noteSynced]);

  // Wijzigingen aan naam, mensen en menu versturen: één verzending tegelijk.
  // Een verzending blijft bewaard tot de server hem aannam. Mislukt hij, dan
  // gaat precies dezelfde opnieuw, en de server telt hem geen twee keer (026).
  useEffect(() => {
    if (status !== 'live' || !eventId || !detailsWork || pushing.current) return;
    const store = useStore.getState();
    const op = store.beginDetailsPush(eventId);
    const current = useStore.getState().events.find((candidate) => candidate.id === eventId);
    if (!op || !current) return;

    pushing.current = true;
    pushDetails(current, op)
      .then((result) => {
        useStore.getState().settleDetailsPush(eventId, op, result);
        setDetailsPending(false);
        noteSynced(eventId);
        if (refetchAfterPush.current) {
          refetchAfterPush.current = false;
          refreshRef.current?.();
        }
      })
      .catch((error) => {
        console.warn('streepje: wijzigingen versturen lukte niet', error);
        // Blijft bewaard. Weer 'live' na de volgende poging stuurt hem opnieuw.
        setDetailsPending(true);
        setStatus('offline');
      })
      .finally(() => {
        pushing.current = false;
        setPushTick((value) => value + 1);
      });
    // Not cancelled on re-render: the answer must still be settled, or the
    // same edit would go out again on top of itself.
  }, [status, eventId, detailsWork, pushTick, noteSynced]);

  // While offline, try again every 15 seconds.
  useEffect(() => {
    if (status !== 'offline') return;
    const timer = setInterval(retry, 15000);
    return () => clearInterval(timer);
  }, [status, retry]);

  return { status, pending, detailsPending, retry };
}

/**
 * The phones taking part in a shared event.
 *
 * Rides on the same realtime connection as the rest of the sync, so opening
 * the sharing screen does not open a second socket. Empty for an event that is
 * not shared.
 */
export function useSessionMembers(event: AppEvent | undefined): {
  members: SessionMember[];
  /** User ids of the admin phones. */
  admins: string[];
  /** This phone's own id, so the list can point out which row is you. */
  meId: string | null;
  /** Fetch again now, e.g. straight after changing who is an admin. */
  reload: () => void;
} {
  const [members, setMembers] = useState<SessionMember[]>([]);
  const [admins, setAdmins] = useState<string[]>([]);
  const [meId, setMeId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const eventId = event?.id;
  const shared = Boolean(event?.share) && isSyncConfigured;

  useEffect(() => {
    if (!shared || !eventId) {
      setMembers([]);
      setAdmins([]);
      return;
    }

    let cancelled = false;
    const load = () => {
      Promise.all([fetchMembers(eventId), fetchAdmins(eventId)])
        .then(([nextMembers, nextAdmins]) => {
          if (cancelled) return;
          setMembers(nextMembers);
          setAdmins(nextAdmins);
        })
        .catch(() => {
          // Offline is not an error worth shouting about here; the list simply
          // stays as it was until the connection comes back.
        });
    };

    load();
    ensureSignedIn()
      .then((id) => {
        if (!cancelled) setMeId(id);
      })
      .catch(() => {});
    const unsubscribe = subscribeToSession(eventId, { onMembersChanged: load });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [shared, eventId, attempt]);

  return { members, admins, meId, reload };
}
