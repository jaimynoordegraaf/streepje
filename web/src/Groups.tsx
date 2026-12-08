import { useEffect, useState } from 'react';

import { errorText, loadSessions, type WebGroup, type WebSession } from './api';

/** De groepen van wie is ingelogd, met per groep de lijsten, nieuwste bovenaan. */
export function Groups({
  groups,
  onOpen,
  onRoster,
  onStock,
}: {
  groups: WebGroup[];
  onOpen: (group: WebGroup, session: WebSession) => void;
  onRoster: (group: WebGroup) => void;
  onStock: (group: WebGroup) => void;
}) {
  if (groups.length === 0) {
    return (
      <div className="login">
        <div className="card">
          <h2>Geen groep gekoppeld</h2>
          <p>
            Dit e-mailadres is aan geen enkele groep gekoppeld. Een groepsbeheerder kan dat doen in
            de app, onder Beheer › Groep › Beheer op het web.
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <h2>Je groepen</h2>
      <p className="dim lead">De groepen waar jouw e-mailadres aan gekoppeld is.</p>
      {groups.map((group) => (
        <GroupBlock key={group.id} group={group} onOpen={onOpen} onRoster={onRoster} onStock={onStock} />
      ))}
    </>
  );
}

function GroupBlock({
  group,
  onOpen,
  onRoster,
  onStock,
}: {
  group: WebGroup;
  onOpen: (group: WebGroup, session: WebSession) => void;
  onRoster: (group: WebGroup) => void;
  onStock: (group: WebGroup) => void;
}) {
  const [sessions, setSessions] = useState<WebSession[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSessions(group.id)
      .then((rows) => !cancelled && setSessions(rows))
      .catch((error) => !cancelled && setFailed(errorText(error)));
    return () => {
      cancelled = true;
    };
  }, [group.id]);

  return (
    <section className="grp">
      <h3>
        {group.name}{' '}
        <button className="btn small" onClick={() => onStock(group)}>
          Voorraad
        </button>
        {group.level >= 3 ? (
          <>
            {' '}
            <button className="btn small" onClick={() => onRoster(group)}>
              Ledenlijst
            </button>
          </>
        ) : null}
      </h3>
      {failed ? <p className="alert">{failed}</p> : null}
      {sessions === null && !failed ? <p className="dim">Lijsten ophalen…</p> : null}
      {sessions?.length === 0 ? <p className="dim">Nog geen lijsten in deze groep.</p> : null}
      {sessions?.map((session) => (
        <button key={session.id} className="lcard" onClick={() => onOpen(group, session)}>
          <span>
            <span className="t">{session.name || 'Lopende rekening'}</span>
            <span className="h">
              {session.kind === 'tab' ? 'Lopende rekening' : 'Evenement'}
            </span>
          </span>
          <span className={session.closed ? 'pill' : 'pill good'}>{session.closed ? 'Afgesloten' : 'Open'}</span>
          <span className="go" aria-hidden="true">
            ›
          </span>
        </button>
      ))}
    </section>
  );
}
