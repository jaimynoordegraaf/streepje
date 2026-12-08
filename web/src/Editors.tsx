import { useEffect, useRef, useState } from 'react';

import { changeItem, changePerson, createItem, errorText, loadPaymentLog, recordPayment } from './api';
import { paidBy, type PaymentLogRow } from './event';
import {
  itemForm,
  itemPatch,
  newItem,
  personForm,
  personPatch,
  MAX_NAME,
  MAX_NOTE,
  opFor,
  paymentCents,
  type ItemForm,
  type PersonForm,
} from './edit';
import { LEDGER } from '../../src/lib/ledger';
import { formatDateTime } from '../../src/lib/csv';
import { centsToInput, formatCents } from '../../src/lib/money';
import { activePeople, peopleForList, personOutstandingCents, personTotalCents, removedPeople } from '../../src/lib/totals';
import type { AppEvent, LedgerCategory, MenuItem, Person } from '../../src/lib/types';

/** Het resultaat van een actie, om bij de knop te tonen. */
type Message = { kind: 'ok' | 'error'; text: string } | null;

/** Wat een wijziging daarna doet: melden wat er gebeurde, en de lijst opnieuw ophalen. */
type Changed = (done: string) => Promise<void> | void;

/** Wat de pagina doet na een wijziging: de lijst opnieuw ophalen. */
type Refresh = () => Promise<void> | void;

export function Feedback({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <span className={message.kind === 'error' ? 'alert small' : 'dim small'} role="status">
      {message.text}
    </span>
  );
}

/** Voert een wijziging uit en vertaalt een mislukking naar een melding. */
export function useAction(onChanged: Changed) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function run(action: () => Promise<void>, done: string) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'ok', text: done });
      await onChanged(done);
    } catch (error) {
      setMessage({ kind: 'error', text: errorText(error) });
    } finally {
      setBusy(false);
    }
  }
  return { busy, message, setMessage, run };
}

const LEDGER_OPTIONS: { value: '' | LedgerCategory; label: string }[] = [
  { value: '', label: 'Geen kolom (Overig)' },
  ...LEDGER.map((entry) => ({ value: entry.value, label: entry.money ? 'Overig (geld)' : entry.label })),
];

/* ------------------------------------------------------------- betalingen -- */

/**
 * Een betaling vastleggen of terugboeken bij één persoon (recht 3).
 *
 * Een betaling is een bedrag erbij, geen nieuwe stand: een betaling die de bar-iPad intussen
 * zelf vastlegde telt gewoon mee. Elk verzoek krijgt een eigen nummer, en een herhaling na een
 * mislukte verzending (zonder verbinding) houdt hetzelfde nummer, zodat een betaling die toch
 * was aangekomen niet dubbel telt. Er wordt altijd eerst om bevestiging gevraagd, met naam en bedrag.
 */
export function PaymentForm({
  event,
  person,
  sessionId,
  onChanged,
}: {
  event: AppEvent;
  person: Person;
  sessionId: string;
  onChanged: Refresh;
}) {
  const outstanding = personOutstandingCents(event, person);
  const [amount, setAmount] = useState(outstanding > 0 ? centsToInput(outstanding) : '');
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef<{ key: string; op: string } | null>(null);
  const { busy, message, setMessage, run } = useAction(async (done) => {
    setNotice(done);
    await onChanged();
  });

  function submit(sign: 1 | -1) {
    const parsed = paymentCents(amount);
    if ('error' in parsed) return setMessage({ kind: 'error', text: parsed.error });
    const cents = sign * parsed.cents;
    const sentence =
      sign > 0
        ? `Een betaling van ${formatCents(parsed.cents)} vastleggen voor ${person.name}?\n\nDit komt bij wat al betaald was (nu ${formatCents(person.paidCents)}).`
        : `${formatCents(parsed.cents)} terugboeken bij ${person.name}?\n\nDit gaat af van wat al betaald was (nu ${formatCents(person.paidCents)}).`;
    if (!window.confirm(sentence)) return;

    setNotice(null);
    pending.current = opFor(pending.current, person.id, cents);
    const op = pending.current.op;
    void run(
      async () => {
        await recordPayment(sessionId, person.id, cents, op);
        pending.current = null;
        setAmount('');
      },
      sign > 0 ? `Betaling vastgelegd: ${formatCents(parsed.cents)}.` : `Teruggeboekt: ${formatCents(parsed.cents)}.`
    );
  }

  return (
    <div className="card gapTop">
      <h3>Betaling</h3>
      <p className="dim small">
        Betaald: {formatCents(person.paidCents)} · openstaand: {formatCents(outstanding)}
        {person.paidAt ? ` · laatste betaling ${new Date(person.paidAt).toLocaleDateString('nl-NL')}` : ''}. Een betaling komt
        erbij bij wat al betaald was; ook een betaling die een telefoon intussen zelf vastlegde telt mee. Elke wijziging van
        het betaalde bedrag komt in het logboek hieronder.
      </p>
      <div className="tools">
        <div className="narrow">
          <label className="f" htmlFor="payment-amount">
            Bedrag (€)
          </label>
          <input id="payment-amount" type="text" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setMessage(null); }} />
        </div>
        <div className="shrink">
          <button className="btn primary" disabled={busy} onClick={() => submit(1)}>
            {busy ? 'Bezig…' : 'Betaling vastleggen'}
          </button>{' '}
          <button className="btn" disabled={busy} onClick={() => submit(-1)}>
            Terugboeken
          </button>
        </div>
      </div>
      {notice ? (
        <p className="notice" role="status">
          ✓ {notice}
        </p>
      ) : null}
      <Feedback message={message} />
      <PaymentHistory sessionId={sessionId} personId={person.id} version={`${person.paidCents}|${person.paidAt ?? ''}`} />
    </div>
  );
}

/**
 * Wie wanneer wat betaalde of terugboekte bij deze persoon, ook vanaf een telefoon.
 * `version` verandert als het betaalde bedrag verandert, en dan haalt dit zich opnieuw op.
 */
function PaymentHistory({ sessionId, personId, version }: { sessionId: string; personId: string; version: string }) {
  const [rows, setRows] = useState<PaymentLogRow[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPaymentLog(sessionId)
      .then((all) => {
        if (cancelled) return;
        setRows(all.filter((row) => row.person_id === personId));
        setFailed(null);
      })
      .catch((error) => !cancelled && setFailed(errorText(error)));
    return () => {
      cancelled = true;
    };
  }, [sessionId, personId, version]);

  return (
    <>
      <h3 className="gapTop">Betalingslogboek</h3>
      {failed ? <p className="alert">{failed}</p> : null}
      {rows === null && !failed ? <p className="dim small">Ophalen…</p> : null}
      {rows && rows.length === 0 ? (
        <p className="dim small">
          Nog niets in het logboek. Het houdt bij wat er verandert vanaf het moment dat het is ingesteld; betalingen van
          daarvoor staan er niet in.
        </p>
      ) : null}
      {rows && rows.length > 0 ? (
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Wanneer</th>
                <th className="num">Bedrag</th>
                <th className="num">Betaald daarna</th>
                <th>Door</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{formatDateTime(Date.parse(row.created_at))}</td>
                  <td className="num">
                    {row.delta_cents < 0 ? (
                      <span className="pill bad">{formatCents(row.delta_cents)}</span>
                    ) : (
                      `+${formatCents(row.delta_cents)}`
                    )}
                  </td>
                  <td className="num">{formatCents(row.paid_cents_after)}</td>
                  <td className="dim">{paidBy(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ menu -- */

/** Het menu en de prijzen van een lijst aanpassen. */
export function MenuEditor({
  event,
  sessionId,
  onChanged,
}: {
  event: AppEvent;
  sessionId: string;
  onChanged: Refresh;
}) {
  const used = (item: MenuItem) =>
    event.entries.reduce((sum, entry) => (entry.itemId === item.id ? sum + entry.delta : sum), 0);
  const shown = event.menu.filter((item) => !item.hidden);
  const hidden = event.menu.filter((item) => item.hidden);

  const [notice, setNotice] = useState<string | null>(null);
  const changed: Changed = (done) => {
    setNotice(done);
    return onChanged();
  };
  return (
    <>
      <p className="dim small">
        Een nieuwe prijs geldt voor wat je vanaf nu streept. Wat al gestreept is houdt zijn eigen prijs. Een item
        weghalen verbergt het alleen: wat al gestreept is blijft kloppen en blijft in de exports staan.
      </p>
      {notice ? (
        <p className="notice" role="status">
          ✓ {notice}
        </p>
      ) : null}
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Kolom</th>
              <th>Soort</th>
              <th className="num">Prijs (€)</th>
              <th className="num">Gestreept</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((item) => (
              <ItemRow
                key={`${item.id}|${item.name}|${item.priceCents}|${item.category}|${item.ledger ?? ''}`}
                item={item}
                count={used(item)}
                sessionId={sessionId}
                onChanged={changed}
              />
            ))}
            {shown.length === 0 ? (
              <tr>
                <td colSpan={6} className="dim">
                  Er staat niets op het menu.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <AddItem sessionId={sessionId} onChanged={changed} />

      {hidden.length > 0 ? (
        <>
          <h3>Weggehaald uit het menu</h3>
          <div className="tablewrap">
            <table>
              <tbody>
                {hidden.map((item) => (
                  <HiddenRow key={item.id} item={item} count={used(item)} sessionId={sessionId} onChanged={changed} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}

function ItemRow({
  item,
  count,
  sessionId,
  onChanged,
}: {
  item: MenuItem;
  count: number;
  sessionId: string;
  onChanged: Changed;
}) {
  const [form, setForm] = useState<ItemForm>(() => itemForm(item));
  const { busy, message, setMessage, run } = useAction(onChanged);

  const result = itemPatch(item, form);
  const dirty = result.ok && Object.keys(result.patch).length > 0;
  const set = <K extends keyof ItemForm>(key: K, value: ItemForm[K]) => {
    setForm({ ...form, [key]: value });
    setMessage(null);
  };

  function save() {
    if (!result.ok) return setMessage({ kind: 'error', text: result.error });
    if (!dirty) return;
    void run(() => changeItem(sessionId, item.id, result.patch), 'Opgeslagen.');
  }

  function hide() {
    if (!window.confirm(`${item.name} van het menu halen? Wat al gestreept is blijft staan.`)) return;
    void run(() => changeItem(sessionId, item.id, { hidden: true }), 'Weggehaald.');
  }

  return (
    <tr>
      <td>
        <input
          type="text"
          value={form.name}
          maxLength={MAX_NAME}
          aria-label={`Naam van ${item.name}`}
          onChange={(e) => set('name', e.target.value)}
          className="cell"
        />
      </td>
      <td>
        <select
          value={form.ledger}
          aria-label={`Kolom van ${item.name}`}
          onChange={(e) => set('ledger', e.target.value as ItemForm['ledger'])}
          className="cell auto">
          {LEDGER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </td>
      <td>
        <select
          value={form.category}
          aria-label={`Soort van ${item.name}`}
          onChange={(e) => set('category', e.target.value as ItemForm['category'])}
          className="cell auto">
          <option value="drink">Drankje</option>
          <option value="food">Eten</option>
        </select>
      </td>
      <td className="num">
        <input
          type="text"
          inputMode="decimal"
          value={form.price}
          aria-label={`Prijs van ${item.name}`}
          onChange={(e) => set('price', e.target.value)}
          className="cell price"
        />
      </td>
      <td className="num">{count}</td>
      <td className="actions">
        <button className="btn small primary" onClick={save} disabled={busy || !dirty}>
          {busy ? 'Bezig…' : 'Opslaan'}
        </button>{' '}
        <button className="btn small" onClick={hide} disabled={busy}>
          Weghalen
        </button>{' '}
        <Feedback message={message} />
      </td>
    </tr>
  );
}

function HiddenRow({
  item,
  count,
  sessionId,
  onChanged,
}: {
  item: MenuItem;
  count: number;
  sessionId: string;
  onChanged: Changed;
}) {
  const { busy, message, run } = useAction(onChanged);
  return (
    <tr>
      <td>
        <b>{item.name}</b>
      </td>
      <td className="dim">{formatCents(item.priceCents)}</td>
      <td className="dim">{count} gestreept</td>
      <td className="actions">
        <button
          className="btn small"
          disabled={busy}
          onClick={() => void run(() => changeItem(sessionId, item.id, { hidden: false }), 'Teruggezet.')}>
          Terugzetten
        </button>{' '}
        <Feedback message={message} />
      </td>
    </tr>
  );
}

function AddItem({ sessionId, onChanged }: { sessionId: string; onChanged: Changed }) {
  const empty: ItemForm = { name: '', price: '', category: 'drink', ledger: '' };
  const [form, setForm] = useState<ItemForm>(empty);
  const { busy, message, setMessage, run } = useAction(onChanged);

  function add() {
    const item = newItem(form);
    if (!item.ok) return setMessage({ kind: 'error', text: item.error });
    void run(async () => {
      await createItem(sessionId, { name: item.name, cents: item.cents, category: item.category, ledger: item.ledger });
      setForm(empty);
    }, `${item.name} staat op het menu.`);
  }

  return (
    <div className="card gapTop">
      <h3>Een item toevoegen</h3>
      <div className="tools">
        <div>
          <label className="f" htmlFor="new-name">
            Naam
          </label>
          <input id="new-name" type="text" value={form.name} maxLength={MAX_NAME} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="narrow">
          <label className="f" htmlFor="new-price">
            Prijs (€)
          </label>
          <input id="new-price" type="text" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
        </div>
        <div>
          <label className="f" htmlFor="new-category">
            Soort
          </label>
          <select id="new-category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as ItemForm['category'] })}>
            <option value="drink">Drankje</option>
            <option value="food">Eten</option>
          </select>
        </div>
        <div>
          <label className="f" htmlFor="new-ledger">
            Kolom penningmeester
          </label>
          <select id="new-ledger" value={form.ledger} onChange={(e) => setForm({ ...form, ledger: e.target.value as ItemForm['ledger'] })}>
            {LEDGER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="shrink">
          <button className="btn primary" onClick={add} disabled={busy}>
            {busy ? 'Bezig…' : 'Toevoegen'}
          </button>
        </div>
      </div>
      <Feedback message={message} />
    </div>
  );
}

/* -------------------------------------------------------------- personen -- */

/** De namen op een lijst: hernoemen, een toevoeging aanpassen, weghalen en terugzetten. */
export function PeopleEditor({
  event,
  sessionId,
  onChanged,
}: {
  event: AppEvent;
  sessionId: string;
  onChanged: Refresh;
}) {
  const people = peopleForList(event);
  const removed = removedPeople(event);

  const [notice, setNotice] = useState<string | null>(null);
  const changed: Changed = (done) => {
    setNotice(done);
    return onChanged();
  };
  return (
    <>
      <p className="dim small">
        Iemand van de lijst halen haalt geen streepjes weg: de persoon is terug te zetten en alles blijft in het
        logboek staan. Streepjes weghalen kan hier niet; dat doe je op de telefoon, met de code.
      </p>
      {notice ? (
        <p className="notice" role="status">
          ✓ {notice}
        </p>
      ) : null}
      <div className="tablewrap">
        <table>
          <thead>
            <tr>
              <th>Naam</th>
              <th>Toevoeging</th>
              <th className="num">Totaal</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <PersonRow
                key={`${person.id}|${person.name}|${person.note ?? ''}`}
                event={event}
                person={person}
                sessionId={sessionId}
                onChanged={changed}
              />
            ))}
            {activePeople(event).length === 0 ? (
              <tr>
                <td colSpan={4} className="dim">
                  Er staat nog niemand op deze lijst.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {removed.length > 0 ? (
        <>
          <h3>Van de lijst gehaald</h3>
          <div className="tablewrap">
            <table>
              <tbody>
                {removed.map((person) => (
                  <RemovedRow key={person.id} event={event} person={person} sessionId={sessionId} onChanged={changed} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}

function PersonRow({
  event,
  person,
  sessionId,
  onChanged,
}: {
  event: AppEvent;
  person: Person;
  sessionId: string;
  onChanged: Changed;
}) {
  const [form, setForm] = useState<PersonForm>(() => personForm(person));
  const { busy, message, setMessage, run } = useAction(onChanged);

  const result = personPatch(person, form);
  const dirty = result.ok && Object.keys(result.patch).length > 0;

  function save() {
    if (!result.ok) return setMessage({ kind: 'error', text: result.error });
    if (!dirty) return;
    void run(() => changePerson(sessionId, person.id, result.patch), 'Opgeslagen.');
  }

  function remove() {
    if (!window.confirm(`${person.name} van de lijst halen? De streepjes blijven in het logboek staan.`)) return;
    void run(() => changePerson(sessionId, person.id, { removed: true }), 'Van de lijst gehaald.');
  }

  return (
    <tr>
      <td>
        <input
          type="text"
          value={form.name}
          maxLength={MAX_NAME}
          aria-label={`Naam van ${person.name}`}
          onChange={(e) => {
            setForm({ ...form, name: e.target.value });
            setMessage(null);
          }}
          className="cell"
        />
      </td>
      <td>
        <input
          type="text"
          value={form.note}
          maxLength={MAX_NOTE}
          aria-label={`Toevoeging bij ${person.name}`}
          onChange={(e) => {
            setForm({ ...form, note: e.target.value });
            setMessage(null);
          }}
          className="cell"
        />
      </td>
      <td className="num">{formatCents(personTotalCents(event, person.id))}</td>
      <td className="actions">
        <button className="btn small primary" onClick={save} disabled={busy || !dirty}>
          {busy ? 'Bezig…' : 'Opslaan'}
        </button>{' '}
        <button className="btn small" onClick={remove} disabled={busy}>
          Van de lijst halen
        </button>{' '}
        <Feedback message={message} />
      </td>
    </tr>
  );
}

function RemovedRow({
  event,
  person,
  sessionId,
  onChanged,
}: {
  event: AppEvent;
  person: Person;
  sessionId: string;
  onChanged: Changed;
}) {
  const { busy, message, run } = useAction(onChanged);
  return (
    <tr>
      <td>
        <b>{person.name}</b>
      </td>
      <td className="dim">{person.note ?? '–'}</td>
      <td className="num">{formatCents(personTotalCents(event, person.id))}</td>
      <td className="actions">
        <button
          className="btn small"
          disabled={busy}
          onClick={() => void run(() => changePerson(sessionId, person.id, { removed: false }), 'Teruggezet.')}>
          Terugzetten
        </button>{' '}
        <Feedback message={message} />
      </td>
    </tr>
  );
}
