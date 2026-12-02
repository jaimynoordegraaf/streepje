import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { changeClosed, errorText, loadEvent, loadStamp, type WebGroup, type WebSession } from './api';
import { download, slugify } from './download';
import { MenuEditor, PaymentForm, PeopleEditor } from './Editors';
import { formatDate } from '../../src/lib/csv';
import { buildLogLines, type LogLine } from '../../src/lib/log';
import { buildLogXlsx } from '../../src/lib/log-xlsx';
import { formatCents } from '../../src/lib/money';
import { guestsOf } from '../../src/lib/guests';
import { buildPersonRows } from './person';
import {
  activePeople,
  eventInvoiceCents,
  eventOutstandingCents,
  eventPaidCents,
  eventTotalCents,
  paysTonight,
  peopleForList,
  personItemCount,
  personLines,
  personOutstandingCents,
  personTotalCents,
  removedPeople,
  roundsFor,
} from '../../src/lib/totals';
import { buildTreasurerCsv, periodsInEvent, wholeEventPeriod } from '../../src/lib/treasurer';
import type { AppEvent, Person } from '../../src/lib/types';

type Tab = 'totals' | 'log' | 'export' | 'menu' | 'people';

/** Een klok die elke halve minuut ververst, voor "bijgewerkt x minuten geleden". */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

const clock = (time: number) => {
  const date = new Date(time);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

/** Zo vaak kijkt de pagina of er iets nieuw is, zolang hij in beeld is. */
const CHECK_EVERY_MS = 30_000;
/** Zonder stempel van de server (nog geen migratie 025): na zoveel tijd terug in beeld, ververst hij. */
const REFRESH_AFTER_MS = 60_000;

/** Eén lijst: totalen, logboek en export. Alleen kijken; er staat hier niets wat wijzigt. */
export function ListView({
  group,
  session,
  onBack,
}: {
  group: WebGroup;
  session: WebSession;
  onBack: () => void;
}) {
  const [event, setEvent] = useState<AppEvent | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [refreshFailed, setRefreshFailed] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('totals');
  const [personId, setPersonId] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [closeFailed, setCloseFailed] = useState<string | null>(null);
  const busy = useRef(false);
  // De stempel van de lijst zoals hij bij het laatste ophalen was, en of de server er een kent.
  const stampRef = useRef<string | null>(null);
  const [autoOn, setAutoOn] = useState(false);
  const now = useNow(30_000);

  /**
   * De lijst ophalen. De eerste keer zonder iets op het scherm; daarna op de
   * achtergrond, zodat wat je ziet blijft staan tot er iets nieuws is en een
   * mislukte poging niets weghaalt.
   */
  const load = useCallback(
    async (first: boolean) => {
      if (busy.current) return;
      busy.current = true;
      if (first) {
        setEvent(null);
        setFailed(null);
      } else {
        setRefreshing(true);
      }
      try {
        // De stempel eerst, dan de lijst: verandert er onderweg iets, dan is de
        // stempel bij de volgende controle anders en komt er nog een keer.
        const before = await loadStamp(session.id).catch(() => ({ supported: false as const }));
        setEvent(await loadEvent(session.id));
        stampRef.current = before.supported ? before.stamp : null;
        setAutoOn(before.supported);
        setLoadedAt(Date.now());
        setFailed(null);
        setRefreshFailed(null);
      } catch (error) {
        if (first) setFailed(errorText(error));
        else setRefreshFailed(errorText(error));
      } finally {
        busy.current = false;
        setRefreshing(false);
      }
    },
    [session.id]
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  /**
   * Is er iets nieuw? Dat vraagt de pagina met de stempel (een paar tientallen
   * tekens), en alleen bij een andere stempel haalt hij de lijst opnieuw op. Een
   * mislukte controle, bijvoorbeeld zonder verbinding, doet niets: wat je ziet
   * blijft staan en de volgende controle probeert het opnieuw.
   */
  const check = useCallback(async () => {
    if (busy.current || stampRef.current === null) return;
    try {
      const current = await loadStamp(session.id);
      if (current.supported && current.stamp !== stampRef.current) void load(false);
    } catch {
      // volgende keer weer
    }
  }, [session.id, load]);

  // Alleen kijken zolang de pagina in beeld is: staat het tabblad op de achtergrond
  // of is het scherm uit, dan vraagt hij niets aan de server.
  useEffect(() => {
    if (!autoOn) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void check();
    }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [autoOn, check]);

  // Terug op het tabblad: meteen kijken in plaats van op de teller te wachten. Zonder
  // stempel van de server (nog geen migratie 025) ververst hij na een minuut.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || loadedAt === null) return;
      if (autoOn) void check();
      else if (Date.now() - loadedAt > REFRESH_AFTER_MS) void load(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [autoOn, check, loadedAt, load]);

  /** Afsluiten of weer openen, na bevestiging. */
  async function toggleClosed() {
    if (!event || closing) return;
    const next = !event.closed;
    const sentence = next
      ? `${session.name || 'Deze lijst'} afsluiten?\n\nEen afgesloten lijst neemt op de telefoons geen nieuwe streepjes meer aan. Betalingen en de exports blijven werken, en je kunt hem weer openen.`
      : `${session.name || 'Deze lijst'} weer openen?\n\nDan kunnen er op de telefoons weer streepjes bij.`;
    if (!window.confirm(sentence)) return;
    setClosing(true);
    setCloseFailed(null);
    try {
      await changeClosed(session.id, next);
      await load(false);
    } catch (error) {
      setCloseFailed(errorText(error));
    } finally {
      setClosing(false);
    }
  }

  const title = session.name || 'Lopende rekening';
  // Recht 2 of hoger: het menu en de namen aanpassen. De server controleert het nog eens.
  const mayEdit = group.level >= 2;
  // Recht 3: betalingen vastleggen en de lijst afsluiten of weer openen.
  const canPay = group.level >= 3;
  const closed = event ? event.closed : session.closed;
  const minutes = loadedAt === null ? 0 : Math.floor((now - loadedAt) / 60_000);

  return (
    <>
      <p className="crumbs">
        <button className="link" onClick={onBack}>
          Groepen
        </button>{' '}
        › {group.name} › {title}
      </p>
      <h2>{title}</h2>
      <div className="pills">
        <span className={closed ? 'pill' : 'pill good'}>{closed ? 'Afgesloten' : 'Open'}</span>
        <span className="pill">{session.kind === 'tab' ? 'Lopende rekening' : 'Evenement'}</span>
        {canPay ? (
          <span className="pill tint">Mag ook betalingen, afsluiten en de ledenlijst</span>
        ) : mayEdit ? (
          <span className="pill tint">Mag menu en namen aanpassen</span>
        ) : null}
        {canPay && event ? (
          <button className="btn small" disabled={closing || refreshing} onClick={() => void toggleClosed()}>
            {closing ? 'Bezig…' : closed ? 'Lijst weer openen' : 'Lijst afsluiten'}
          </button>
        ) : null}
      </div>

      {failed ? (
        <div className="card gapTop">
          <p className="alert">{failed}</p>
          <button className="btn" onClick={() => void load(true)}>
            Opnieuw proberen
          </button>
        </div>
      ) : event === null ? (
        <p className="dim gapTop">De lijst ophalen…</p>
      ) : (
        <>
          <p className="refresh small dim">
            Bijgewerkt om {loadedAt ? clock(loadedAt) : '–'}
            {minutes >= 1 ? ` (${minutes} min geleden)` : ''} ·{' '}
            <button className="link" onClick={() => void load(false)} disabled={refreshing}>
              {refreshing ? 'Bezig…' : 'Ververs'}
            </button>
            <br />
            {autoOn ? 'Ververst vanzelf zodra er iets nieuws is. ' : ''}Dit is wat er op de server staat. Een telefoon
            die geen verbinding heeft, stuurt zijn streepjes pas als hij weer online is.
          </p>
          {refreshFailed ? <p className="alert">Verversen mislukte: {refreshFailed}</p> : null}
          {closeFailed ? <p className="alert">{closeFailed}</p> : null}

          {personId ? (
            <PersonView
              event={event}
              personId={personId}
              onBack={() => setPersonId(null)}
              onPick={setPersonId}
              canPay={canPay}
              sessionId={session.id}
              onChanged={() => load(false)}
            />
          ) : (
            <>
              <div className="tabs" role="tablist">
                {(
                  [
                    ['totals', 'Totalen'],
                    ['log', 'Logboek'],
                    ['export', 'Export'],
                    ...(mayEdit
                      ? ([
                          ['menu', 'Menu en prijzen'],
                          ['people', session.kind === 'tab' ? 'Leden' : 'Personen'],
                        ] as [Tab, string][])
                      : []),
                  ] as [Tab, string][]
                ).map(([key, label]) => (
                  <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
                    {label}
                  </button>
                ))}
              </div>
              {tab === 'totals' ? (
                <Totals event={event} onPick={setPersonId} canPay={canPay} />
              ) : tab === 'log' ? (
                <Log event={event} />
              ) : tab === 'menu' && mayEdit ? (
                <MenuEditor event={event} sessionId={session.id} onChanged={() => load(false)} />
              ) : tab === 'people' && mayEdit ? (
                <PeopleEditor event={event} sessionId={session.id} onChanged={() => load(false)} />
              ) : (
                <Export event={event} />
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

/** Wat bij een naam staat: de toevoeging, en bij een gast van wie die is. */
function addition(event: AppEvent, personId: string): string {
  const person = event.people.find((candidate) => candidate.id === personId);
  if (!person) return '';
  const host = person.guestOf ? event.people.find((candidate) => candidate.id === person.guestOf)?.name : undefined;
  return [person.note, host ? `gast van ${host}` : null].filter(Boolean).join(' · ');
}

function Totals({ event, onPick, canPay }: { event: AppEvent; onPick: (personId: string) => void; canPay: boolean }) {
  const [query, setQuery] = useState('');
  const people = useMemo(() => peopleForList(event), [event]);
  const shown = people.filter((person) => person.name.toLowerCase().includes(query.trim().toLowerCase()));
  const removed = removedPeople(event).length;

  return (
    <>
      <div className="cards">
        <Stat label="Eindtotaal" value={formatCents(eventTotalCents(event))} />
        <Stat label="Ontvangen" value={formatCents(eventPaidCents(event))} />
        <Stat label="Openstaand" value={formatCents(eventOutstandingCents(event))} />
        <Stat label="Op factuur" value={formatCents(eventInvoiceCents(event))} />
      </div>

      <div className="tools">
        <div>
          <label className="f" htmlFor="q">
            Zoek een persoon
          </label>
          <input id="q" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Naam" />
        </div>
      </div>

      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Toevoeging</th>
              <th className="num">Consumpties</th>
              <th className="num">Totaal</th>
              <th>Afrekening</th>
              <th className="num">Betaald</th>
              <th className="num">Openstaand</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((person) => {
              const open = personOutstandingCents(event, person);
              return (
                <tr key={person.id}>
                  <td>
                    <button className="link name" onClick={() => onPick(person.id)}>
                      {person.name}
                    </button>
                  </td>
                  <td className="dim">{addition(event, person.id) || '–'}</td>
                  <td className="num">{personItemCount(event, person.id)}</td>
                  <td className="num">{formatCents(personTotalCents(event, person.id))}</td>
                  <td>{paysTonight(event, person) ? 'vanavond' : 'op factuur'}</td>
                  <td className="num">{formatCents(person.paidCents)}</td>
                  <td className="num">
                    {open > 0 ? <span className="pill bad">{formatCents(open)}</span> : <span className="pill good">betaald</span>}
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 ? (
              <tr>
                <td colSpan={7} className="dim">
                  {activePeople(event).length === 0 ? 'Er staat nog niemand op deze lijst.' : 'Niemand gevonden.'}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {removed > 0 ? (
        <p className="note">
          {removed === 1 ? '1 persoon is' : `${removed} personen zijn`} van de lijst gehaald en telt niet mee. De
          streepjes staan nog wel in het logboek.
        </p>
      ) : null}
      <p className="note">
        Klik op een naam om te zien wat die persoon precies heeft gestreept{canPay ? ', en om een betaling vast te leggen' : ''}.
      </p>
      <p className="lock">
        <span aria-hidden="true">🔒</span> Een streep weghalen of iets aanpassen kan hier niet. Dat doe je op de
        telefoon, met de code.
      </p>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card stat">
      <div className="k">{label}</div>
      <div className="v">{value}</div>
    </div>
  );
}

/**
 * Eén persoon, helemaal uitgeschreven: wat er nu op zijn rekening staat, per
 * product, en elke streep en correctie die erbij hoort.
 *
 * Alles rekent met dezelfde functies als het persoonsscherm in de app. De regels
 * onder "Wat er op de rekening staat" zijn wat overblijft na de correcties; het
 * logboek eronder laat zien hoe het zover kwam.
 */
function PersonView({
  event,
  personId,
  onBack,
  onPick,
  canPay,
  sessionId,
  onChanged,
}: {
  event: AppEvent;
  personId: string;
  onBack: () => void;
  onPick: (personId: string) => void;
  canPay: boolean;
  sessionId: string;
  onChanged: () => Promise<void> | void;
}) {
  const person: Person | undefined = event.people.find((candidate) => candidate.id === personId);

  const back = (
    <p className="crumbs">
      <button className="link" onClick={onBack}>
        ← Alle personen
      </button>
    </p>
  );
  if (!person) {
    return (
      <>
        {back}
        <p className="dim">Deze persoon staat niet (meer) op de lijst.</p>
      </>
    );
  }

  const nameOf = (id: string | null | undefined) =>
    (id && event.people.find((candidate) => candidate.id === id)?.name) || 'onbekend';

  const lines = personLines(event, person.id);
  const total = personTotalCents(event, person.id);
  const open = personOutstandingCents(event, person);
  const rounds = roundsFor(event, person.id);
  const guests = guestsOf(event, person.id, activePeople(event));

  const rows = buildPersonRows(event, person);

  const extra = [person.note, person.guestOf ? `gast van ${nameOf(person.guestOf)}` : null].filter(Boolean).join(' · ');

  return (
    <>
      {back}
      <h3 className="personName">{person.name}</h3>
      {extra ? <p className="dim">{extra}</p> : null}
      {person.removedAt ? <p className="alert">Deze persoon is van de lijst gehaald en telt niet meer mee.</p> : null}

      <div className="cards">
        <Stat label="Totaal" value={formatCents(total)} />
        <Stat label="Betaald" value={formatCents(person.paidCents)} />
        <Stat label="Openstaand" value={formatCents(open)} />
        <Stat label="Consumpties" value={String(personItemCount(event, person.id))} />
      </div>

      {canPay ? <PaymentForm key={person.id} event={event} person={person} sessionId={sessionId} onChanged={onChanged} /> : null}

      <h3>Wat er op de rekening staat</h3>
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Aantal</th>
              <th className="num">Stuksprijs</th>
              <th className="num">Bedrag</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={index}>
                <td>{line.item.name}</td>
                <td className="num">{line.quantity}</td>
                <td className="num">{formatCents(line.unitCents)}</td>
                <td className="num">{formatCents(line.lineCents)}</td>
              </tr>
            ))}
            {lines.length === 0 ? (
              <tr>
                <td colSpan={4} className="dim">
                  Er staat niets op de rekening.
                </td>
              </tr>
            ) : (
              <tr>
                <td>
                  <b>Totaal</b>
                </td>
                <td />
                <td />
                <td className="num">
                  <b>{formatCents(total)}</b>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="note">
        Dit is wat overblijft na de correcties, tegen de prijs van het moment van streepen. Een prijswijziging
        verandert niets aan wat al gestreept was.
      </p>

      {rounds.gave > 0 || rounds.received.length > 0 ? (
        <>
          <h3>Rondjes</h3>
          <ul className="plain">
            {rounds.gave > 0 ? (
              <li>
                Gaf <b>{rounds.gave}</b> {rounds.gave === 1 ? 'drankje' : 'drankjes'} aan anderen. Dat staat op zijn rekening.
              </li>
            ) : null}
            {rounds.received.map((round) => (
              <li key={round.giverId}>
                Kreeg <b>{round.quantity}</b> {round.quantity === 1 ? 'drankje' : 'drankjes'} van {nameOf(round.giverId)}. Dat
                staat op diens rekening.
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {guests.length > 0 ? (
        <>
          <h3>Gasten</h3>
          <p>
            {guests.map((guest, index) => (
              <span key={guest.id}>
                {index > 0 ? ', ' : ''}
                <button className="link" onClick={() => onPick(guest.id)}>
                  {guest.name}
                </button>
              </span>
            ))}
          </p>
          <p className="note">Wat gasten streepten staat op hun eigen regel. Op de kwartaalfactuur komt het bij dit lid.</p>
        </>
      ) : null}

      <h3>Alles wat er gestreept is</h3>
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Datum</th>
              <th>Tijd</th>
              <th>Soort</th>
              <th>Item</th>
              <th className="num">Aantal</th>
              <th className="num">Bedrag</th>
              <th>Toestel</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                <td>{formatDate(row.at)}</td>
                <td>{clock(row.at)}</td>
                <td>{row.alert ? <span className="pill bad">{row.kind}</span> : row.kind}</td>
                <td>{row.item || '–'}</td>
                <td className="num">
                  {row.quantity === null ? '–' : (row.quantity > 0 ? '+' : '') + row.quantity}
                </td>
                <td className="num">{row.cents === null ? '–' : formatCents(row.cents)}</td>
                <td className="dim">{row.device || '–'}</td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="dim">
                  Er is nog niets gestreept.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="note">
        {rows.length} {rows.length === 1 ? 'regel' : 'regels'}, nieuwste eerst. Een correctie staat als een min en haalt
        een eerdere streep weg.
      </p>
    </>
  );
}

const PAGE = 50;

function Log({ event }: { event: AppEvent }) {
  const [who, setWho] = useState('');
  const [onlyCorrections, setOnlyCorrections] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const lines = useMemo(() => buildLogLines(event).reverse(), [event]);
  const names = useMemo(() => [...new Set(lines.map((line) => line.person))].sort((a, b) => a.localeCompare(b, 'nl')), [lines]);
  const filtered = lines.filter(
    (line) => (!who || line.person === who) && (!onlyCorrections || line.kind === 'Correctie')
  );

  return (
    <>
      <div className="tools">
        <div>
          <label className="f" htmlFor="who">
            Persoon
          </label>
          <select
            id="who"
            value={who}
            onChange={(e) => {
              setWho(e.target.value);
              setShown(PAGE);
            }}>
            <option value="">Iedereen</option>
            {names.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={onlyCorrections}
            onChange={(e) => {
              setOnlyCorrections(e.target.checked);
              setShown(PAGE);
            }}
          />{' '}
          Alleen correcties
        </label>
      </div>

      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Datum</th>
              <th>Tijd</th>
              <th>Persoon</th>
              <th>Soort</th>
              <th>Item</th>
              <th className="num">Aantal</th>
              <th className="num">Bedrag</th>
              <th>Toestel</th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, shown).map((line, index) => (
              <LogRow key={index} line={line} />
            ))}
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="dim">
                  Niets gevonden.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="note">
        {Math.min(shown, filtered.length)} van {filtered.length} regels, nieuwste eerst.{' '}
        {shown < filtered.length ? (
          <button className="btn small" onClick={() => setShown(shown + PAGE)}>
            Toon meer
          </button>
        ) : null}
      </p>
    </>
  );
}

function LogRow({ line }: { line: LogLine }) {
  const time = new Date(line.at);
  const amount = line.kind === 'Betaling' ? line.paidCents : line.cents;
  const item = [line.item, line.forWho ? `voor ${line.forWho}` : null].filter(Boolean).join(' ');
  return (
    <tr>
      <td>{formatDate(line.at)}</td>
      <td>{`${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`}</td>
      <td>{line.person}</td>
      <td>
        {line.kind === 'Correctie' ? (
          <span className="pill bad">Correctie</span>
        ) : line.kind === 'Betaling' ? (
          <span className="pill good">Betaling</span>
        ) : (
          line.kind
        )}
      </td>
      <td>{item || '–'}</td>
      <td className="num">{line.quantity === null ? '–' : (line.quantity > 0 ? '+' : '') + line.quantity}</td>
      <td className="num">{amount === null ? '–' : formatCents(amount)}</td>
      <td className="dim">{line.device || '–'}</td>
    </tr>
  );
}

function Export({ event }: { event: AppEvent }) {
  const periods = useMemo(() => periodsInEvent(event), [event]);
  const [period, setPeriod] = useState('');
  const [failed, setFailed] = useState<string | null>(null);

  const chosen = periods.find((candidate) => candidate.label === period) ?? null;

  function treasurer() {
    try {
      const picked = chosen ?? (periods.length === 1 ? periods[0] : wholeEventPeriod(event));
      const stamp = picked.label === 'Hele lijst' ? formatDate(picked.from) : slugify(picked.label);
      // Met de BOM erbij, net als in de app, zodat Excel de accenten goed leest.
      download(`penningmeester-${slugify(event.name)}-${stamp}.csv`, `﻿${buildTreasurerCsv(event, picked)}`, 'text/csv;charset=utf-8');
      setFailed(null);
    } catch (error) {
      setFailed(errorText(error));
    }
  }

  function logXlsx() {
    try {
      const bytes = buildLogXlsx(event);
      download(
        `logboek-${slugify(event.name)}-${formatDate(Date.now())}.xlsx`,
        bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      setFailed(null);
    } catch (error) {
      setFailed(errorText(error));
    }
  }

  return (
    <>
      <div className="exp">
        <div className="card">
          <h3>Export penningmeester</h3>
          <p className="dim small">
            Het blok voor de kwartaalsheet: per lid een rij, met de kolommen die de penningmeester kent. Dezelfde
            indeling als in de app.
          </p>
          {periods.length > 1 ? (
            <>
              <label className="f" htmlFor="period">
                Periode
              </label>
              <select id="period" value={period} onChange={(e) => setPeriod(e.target.value)}>
                <option value="">Hele lijst</option>
                {periods.map((candidate) => (
                  <option key={candidate.label} value={candidate.label}>
                    {candidate.label}
                  </option>
                ))}
              </select>
              <div className="gap" />
            </>
          ) : null}
          <button className="btn primary" onClick={treasurer}>
            Download .csv
          </button>
        </div>
        <div className="card">
          <h3>Logboek naar Excel</h3>
          <p className="dim small">
            Het hele logboek, om na te kijken of door te sturen: datum, tijd, persoon, soort, item, aantal, bedragen en
            toestel.
          </p>
          <button className="btn" onClick={logXlsx}>
            Download .xlsx
          </button>
        </div>
      </div>
      {failed ? <p className="alert">{failed}</p> : null}
    </>
  );
}
