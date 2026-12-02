import { useEffect, useMemo, useState } from 'react';

import { errorText, loadEvent, type WebGroup, type WebSession } from './api';
import { download, slugify } from './download';
import { formatDate } from '../../src/lib/csv';
import { buildLogLines, type LogLine } from '../../src/lib/log';
import { buildLogXlsx } from '../../src/lib/log-xlsx';
import { formatCents } from '../../src/lib/money';
import {
  activePeople,
  eventInvoiceCents,
  eventOutstandingCents,
  eventPaidCents,
  eventTotalCents,
  paysTonight,
  peopleForList,
  personItemCount,
  personOutstandingCents,
  personTotalCents,
  removedPeople,
} from '../../src/lib/totals';
import { buildTreasurerCsv, periodsInEvent, wholeEventPeriod } from '../../src/lib/treasurer';
import type { AppEvent } from '../../src/lib/types';

type Tab = 'totals' | 'log' | 'export';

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
  const [tab, setTab] = useState<Tab>('totals');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setEvent(null);
    setFailed(null);
    loadEvent(session.id)
      .then((loaded) => !cancelled && setEvent(loaded))
      .catch((error) => !cancelled && setFailed(errorText(error)));
    return () => {
      cancelled = true;
    };
  }, [session.id, attempt]);

  const title = session.name || 'Lopende rekening';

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
        <span className={session.closed ? 'pill' : 'pill good'}>{session.closed ? 'Afgesloten' : 'Open'}</span>
        <span className="pill">{session.kind === 'tab' ? 'Lopende rekening' : 'Evenement'}</span>
      </div>

      {failed ? (
        <div className="card gapTop">
          <p className="alert">{failed}</p>
          <button className="btn" onClick={() => setAttempt((value) => value + 1)}>
            Opnieuw proberen
          </button>
        </div>
      ) : event === null ? (
        <p className="dim gapTop">De lijst ophalen…</p>
      ) : (
        <>
          <div className="tabs" role="tablist">
            {(
              [
                ['totals', 'Totalen'],
                ['log', 'Logboek'],
                ['export', 'Export'],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'totals' ? <Totals event={event} /> : tab === 'log' ? <Log event={event} /> : <Export event={event} />}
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

function Totals({ event }: { event: AppEvent }) {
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
                    <b>{person.name}</b>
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
