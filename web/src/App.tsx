import { useCallback, useEffect, useState } from 'react';

import { connection, errorText, loadGroups, signOut, type WebGroup, type WebSession } from './api';
import { Groups } from './Groups';
import { ListView } from './ListView';
import { Login } from './Login';
import { Roster } from './Roster';
import { Stock } from './Stock';

/** Was de link uit de mail verlopen of al gebruikt? Supabase meldt dat in het adres. */
function linkProblem(): string | null {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash.includes('error')) return null;
  const params = new URLSearchParams(hash);
  const code = params.get('error_code') ?? '';
  if (code === 'otp_expired') return 'Deze link is verlopen of al gebruikt. Vraag een nieuwe aan.';
  return 'Inloggen met die link lukte niet. Vraag een nieuwe aan.';
}

type State =
  | { kind: 'start' }
  | { kind: 'out' }
  | { kind: 'in'; email: string; groups: WebGroup[] | null; failed: string | null };

export function App() {
  const [state, setState] = useState<State>({ kind: 'start' });
  const [selected, setSelected] = useState<{ group: WebGroup; session: WebSession } | null>(null);
  const [rosterOf, setRosterOf] = useState<WebGroup | null>(null);
  const [stockOf, setStockOf] = useState<WebGroup | null>(null);
  const [notice] = useState<string | null>(linkProblem);

  const refresh = useCallback(async (email: string) => {
    setState({ kind: 'in', email, groups: null, failed: null });
    try {
      const groups = await loadGroups();
      setState({ kind: 'in', email, groups, failed: null });
    } catch (error) {
      setState({ kind: 'in', email, groups: null, failed: errorText(error) });
    }
  }, []);

  useEffect(() => {
    if (!connection.ok) return;
    const { db } = connection;

    db.auth.getSession().then(({ data }) => {
      if (!data.session) setState((current) => (current.kind === 'start' ? { kind: 'out' } : current));
    });

    const { data } = db.auth.onAuthStateChange((event, session) => {
      if (session?.user?.email) {
        const email = session.user.email;
        // Het adres van de link opruimen, zodat de sessie niet in de adresbalk blijft staan.
        if (window.location.hash) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
        // Niet binnen deze functie op Supabase wachten: dat blokkeert het inloggen.
        if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') setTimeout(() => void refresh(email), 0);
      } else if (event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') {
        setSelected(null);
        setRosterOf(null);
        setStockOf(null);
        setState({ kind: 'out' });
      }
    });
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  if (!connection.ok) {
    return (
      <Shell>
        <div className="login">
          <div className="card">
            <h2>Niet ingesteld</h2>
            <p>{connection.reason}</p>
          </div>
        </div>
      </Shell>
    );
  }

  const email = state.kind === 'in' ? state.email : null;

  return (
    <Shell
      email={email}
      onSignOut={() => {
        void signOut();
      }}>
      {state.kind === 'start' ? (
        <p className="dim">Even laden…</p>
      ) : state.kind === 'out' ? (
        <Login notice={notice} />
      ) : state.failed ? (
        <div className="login">
          <div className="card">
            <h2>Het lukte niet</h2>
            <p>{state.failed}</p>
            <button className="btn" onClick={() => void refresh(state.email)}>
              Opnieuw proberen
            </button>
          </div>
        </div>
      ) : state.groups === null ? (
        <p className="dim">Je groepen ophalen…</p>
      ) : selected ? (
        <ListView group={selected.group} session={selected.session} onBack={() => setSelected(null)} />
      ) : rosterOf ? (
        <Roster group={rosterOf} onBack={() => setRosterOf(null)} />
      ) : stockOf ? (
        <Stock group={stockOf} onBack={() => setStockOf(null)} />
      ) : (
        <Groups
          groups={state.groups}
          onOpen={(group, session) => setSelected({ group, session })}
          onRoster={setRosterOf}
          onStock={setStockOf}
        />
      )}
    </Shell>
  );
}

function Shell({
  children,
  email,
  onSignOut,
}: {
  children: React.ReactNode;
  email?: string | null;
  onSignOut?: () => void;
}) {
  return (
    <>
      <header className="top">
        <span className="logo">
          streepje <em>beheer</em>
        </span>
        <span className="sp" />
        {email ? (
          <>
            <span className="dim small email">{email}</span>
            <button className="btn small" onClick={onSignOut}>
              Uitloggen
            </button>
          </>
        ) : null}
      </header>
      <main className="page">{children}</main>
    </>
  );
}
