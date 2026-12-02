import { useState, type FormEvent } from 'react';

import { errorText, sendLoginLink } from './api';

/** Inloggen zonder wachtwoord: een e-mailadres, en een link in de mail. */
export function Login({ notice }: { notice: string | null }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!address || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await sendLoginLink(address);
      setSent(address);
    } catch (error) {
      setFailed(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="login">
        <div className="card">
          <h2>Kijk in je mail</h2>
          <p>
            Als dit adres aan een groep gekoppeld is, hebben we een inloglink gestuurd naar{' '}
            <b>{sent}</b>. Open die link op dit toestel.
          </p>
          <p className="dim small">
            Niets gekregen? Kijk bij ongewenste post. Is het adres nog niet gekoppeld, dan kan een
            groepsbeheerder dat doen in de app, onder Beheer › Groep › Beheer op het web.
          </p>
          <button className="btn small" onClick={() => setSent(null)}>
            Ander adres gebruiken
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <h2>Inloggen</h2>
        <p className="dim small">Voor beheerders van een streepje-groep. Je krijgt een link per e-mail.</p>
        {notice ? <p className="alert">{notice}</p> : null}
        <label className="f" htmlFor="email">
          E-mailadres
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        {failed ? <p className="alert">{failed}</p> : null}
        <div className="gap" />
        <button className="btn primary wide" type="submit" disabled={busy}>
          {busy ? 'Bezig…' : 'Stuur mij een inloglink'}
        </button>
      </form>
    </div>
  );
}
