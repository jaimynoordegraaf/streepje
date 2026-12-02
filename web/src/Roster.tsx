import { useCallback, useEffect, useState } from 'react';

import { errorText, loadRoster, rosterAdd, rosterChange, sectionAdd, sectionRemove, sectionRename, type WebGroup } from './api';
import { Feedback, useAction } from './Editors';
import type { RosterData } from './event';
import { MAX_NAME } from './edit';

type Member = RosterData['members'][number];
type Section = RosterData['sections'][number];

/**
 * De ledenlijst van de groep: de namen waaruit de barploeg op de telefoon kiest, met
 * hun speltak. Alleen namen en speltakken, geen telefoonnummers of adressen. Voor wie
 * recht 3 heeft; de server controleert dat nog eens (supabase/028-web-fase3.sql).
 */
export function Roster({ group, onBack }: { group: WebGroup; onBack: () => void }) {
  const [data, setData] = useState<RosterData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await loadRoster(group.id));
      setFailed(null);
    } catch (error) {
      setFailed(errorText(error));
    }
  }, [group.id]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Wat elke wijziging daarna doet: melden en de lijst opnieuw ophalen. */
  const changed = async (done: string) => {
    setNotice(done);
    await load();
  };

  const sectionName = (id: string | null) => data?.sections.find((section) => section.id === id)?.name ?? '';
  const active = (data?.members ?? []).filter((member) => member.removed_at === null);
  const removed = (data?.members ?? []).filter((member) => member.removed_at !== null);
  const shown = active.filter((member) => member.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <>
      <p className="crumbs">
        <button className="link" onClick={onBack}>
          Groepen
        </button>{' '}
        › {group.name} › Ledenlijst
      </p>
      <h2>Ledenlijst</h2>
      <p className="dim small">
        De namen waaruit de barploeg op de telefoon kiest. Alleen namen en speltak: geen telefoonnummers of adressen. Een
        naam die je weghaalt, verdwijnt uit de keuzelijst maar blijft kloppen op rekeningen waar hij al op staat, en is
        terug te zetten.
      </p>

      {failed ? (
        <div className="card gapTop">
          <p className="alert">{failed}</p>
          <button className="btn" onClick={() => void load()}>
            Opnieuw proberen
          </button>
        </div>
      ) : data === null ? (
        <p className="dim gapTop">De ledenlijst ophalen…</p>
      ) : (
        <>
          {notice ? (
            <p className="notice" role="status">
              ✓ {notice}
            </p>
          ) : null}

          <h3>Speltakken</h3>
          <div className="tablewrap">
            <table>
              <tbody>
                {data.sections.map((section) => (
                  <SectionRow
                    key={`${section.id}|${section.name}`}
                    section={section}
                    count={active.filter((member) => member.section_id === section.id).length}
                    groupId={group.id}
                    onChanged={changed}
                  />
                ))}
                {data.sections.length === 0 ? (
                  <tr>
                    <td className="dim">Er zijn nog geen speltakken.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <AddSection groupId={group.id} onChanged={changed} />

          <h3>Namen</h3>
          <div className="tools">
            <div>
              <label className="f" htmlFor="roster-q">
                Zoek een naam
              </label>
              <input id="roster-q" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Naam" />
            </div>
          </div>
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Naam</th>
                  <th>Speltak</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((member) => (
                  <MemberRow
                    key={`${member.id}|${member.name}|${member.section_id ?? ''}`}
                    member={member}
                    sections={data.sections}
                    groupId={group.id}
                    onChanged={changed}
                  />
                ))}
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="dim">
                      {active.length === 0 ? 'Er staan nog geen namen op de ledenlijst.' : 'Niemand gevonden.'}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <p className="note">
            {active.length} {active.length === 1 ? 'naam' : 'namen'}
            {data.sections.length > 0 ? ` · zonder speltak: ${active.filter((m) => m.section_id === null).length}` : ''}
          </p>

          <AddMember groupId={group.id} sections={data.sections} onChanged={changed} />

          {removed.length > 0 ? (
            <>
              <h3>Weggehaald uit de keuzelijst</h3>
              <div className="tablewrap">
                <table>
                  <tbody>
                    {removed.map((member) => (
                      <RemovedMember
                        key={member.id}
                        member={member}
                        sectionName={sectionName(member.section_id)}
                        groupId={group.id}
                        onChanged={changed}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      )}
    </>
  );
}

function SectionRow({
  section,
  count,
  groupId,
  onChanged,
}: {
  section: Section;
  count: number;
  groupId: string;
  onChanged: (done: string) => Promise<void>;
}) {
  const [name, setName] = useState(section.name);
  const { busy, message, setMessage, run } = useAction(onChanged);
  const dirty = name.trim() !== '' && name.trim() !== section.name;

  function remove() {
    const extra = count > 0 ? ` De ${count} ${count === 1 ? 'naam' : 'namen'} die erbij hoor${count === 1 ? 't' : 'en'} blijven staan, zonder speltak.` : '';
    if (!window.confirm(`De speltak ${section.name} weghalen?${extra}`)) return;
    void run(() => sectionRemove(groupId, section.id), 'Speltak weggehaald.');
  }

  return (
    <tr>
      <td>
        <input
          type="text"
          value={name}
          maxLength={MAX_NAME}
          aria-label={`Naam van speltak ${section.name}`}
          onChange={(e) => {
            setName(e.target.value);
            setMessage(null);
          }}
          className="cell"
        />
      </td>
      <td className="num dim">{count}</td>
      <td className="actions">
        <button className="btn small primary" disabled={busy || !dirty} onClick={() => void run(() => sectionRename(groupId, section.id, name), 'Opgeslagen.')}>
          {busy ? 'Bezig…' : 'Opslaan'}
        </button>{' '}
        <button className="btn small" disabled={busy} onClick={remove}>
          Weghalen
        </button>{' '}
        <Feedback message={message} />
      </td>
    </tr>
  );
}

function AddSection({ groupId, onChanged }: { groupId: string; onChanged: (done: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const { busy, message, setMessage, run } = useAction(onChanged);

  function add() {
    if (name.trim() === '') return setMessage({ kind: 'error', text: 'Vul een naam in.' });
    void run(async () => {
      await sectionAdd(groupId, name);
      setName('');
    }, `${name.trim()} is een speltak.`);
  }

  return (
    <div className="tools gapTop">
      <div>
        <label className="f" htmlFor="new-section">
          Een speltak toevoegen
        </label>
        <input id="new-section" type="text" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="shrink">
        <button className="btn" onClick={add} disabled={busy}>
          {busy ? 'Bezig…' : 'Toevoegen'}
        </button>
      </div>
      <Feedback message={message} />
    </div>
  );
}

function MemberRow({
  member,
  sections,
  groupId,
  onChanged,
}: {
  member: Member;
  sections: Section[];
  groupId: string;
  onChanged: (done: string) => Promise<void>;
}) {
  const [name, setName] = useState(member.name);
  const [sectionId, setSectionId] = useState(member.section_id ?? '');
  const { busy, message, setMessage, run } = useAction(onChanged);

  const patch: Record<string, unknown> = {};
  if (name.trim() !== member.name) patch.name = name.trim();
  if (sectionId !== (member.section_id ?? '')) patch.section_id = sectionId === '' ? null : sectionId;
  const dirty = name.trim() !== '' && Object.keys(patch).length > 0;

  function remove() {
    if (!window.confirm(`${member.name} uit de keuzelijst halen? Wat er al op rekeningen staat blijft kloppen.`)) return;
    void run(() => rosterChange(groupId, member.id, { removed: true }), 'Weggehaald.');
  }

  return (
    <tr>
      <td>
        <input
          type="text"
          value={name}
          maxLength={MAX_NAME}
          aria-label={`Naam van ${member.name}`}
          onChange={(e) => {
            setName(e.target.value);
            setMessage(null);
          }}
          className="cell"
        />
      </td>
      <td>
        <select
          value={sectionId}
          aria-label={`Speltak van ${member.name}`}
          onChange={(e) => {
            setSectionId(e.target.value);
            setMessage(null);
          }}
          className="cell auto">
          <option value="">Geen speltak</option>
          {sections.map((section) => (
            <option key={section.id} value={section.id}>
              {section.name}
            </option>
          ))}
        </select>
      </td>
      <td className="actions">
        <button className="btn small primary" disabled={busy || !dirty} onClick={() => void run(() => rosterChange(groupId, member.id, patch), 'Opgeslagen.')}>
          {busy ? 'Bezig…' : 'Opslaan'}
        </button>{' '}
        <button className="btn small" disabled={busy} onClick={remove}>
          Weghalen
        </button>{' '}
        <Feedback message={message} />
      </td>
    </tr>
  );
}

function RemovedMember({
  member,
  sectionName,
  groupId,
  onChanged,
}: {
  member: Member;
  sectionName: string;
  groupId: string;
  onChanged: (done: string) => Promise<void>;
}) {
  const { busy, message, run } = useAction(onChanged);
  return (
    <tr>
      <td>
        <b>{member.name}</b>
      </td>
      <td className="dim">{sectionName || '–'}</td>
      <td className="actions">
        <button className="btn small" disabled={busy} onClick={() => void run(() => rosterChange(groupId, member.id, { removed: false }), 'Teruggezet.')}>
          Terugzetten
        </button>{' '}
        <Feedback message={message} />
      </td>
    </tr>
  );
}

function AddMember({
  groupId,
  sections,
  onChanged,
}: {
  groupId: string;
  sections: Section[];
  onChanged: (done: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [sectionId, setSectionId] = useState('');
  const { busy, message, setMessage, run } = useAction(onChanged);

  function add() {
    if (name.trim() === '') return setMessage({ kind: 'error', text: 'Vul een naam in.' });
    void run(async () => {
      await rosterAdd(groupId, name, sectionId === '' ? null : sectionId);
      setName('');
    }, `${name.trim()} staat op de ledenlijst.`);
  }

  return (
    <div className="card gapTop">
      <h3>Een naam toevoegen</h3>
      <div className="tools">
        <div>
          <label className="f" htmlFor="new-member">
            Naam
          </label>
          <input id="new-member" type="text" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="f" htmlFor="new-member-section">
            Speltak
          </label>
          <select id="new-member-section" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            <option value="">Geen speltak</option>
            {sections.map((section) => (
              <option key={section.id} value={section.id}>
                {section.name}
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
      <p className="dim small">Staat de naam er al maar is hij weggehaald, dan wordt hij teruggezet in plaats van dubbel toegevoegd.</p>
      <Feedback message={message} />
    </div>
  );
}
