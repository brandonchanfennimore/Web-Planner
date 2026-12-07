import { useState } from 'react';
import { api, saveToken } from './api.js';

export default function Login({ onLogin }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { token } = await api('/login', { method: 'POST', body: { password } });
      saveToken(token);
      onLogin();
    } catch (err) {
      setError(err.message === 'offline' ? 'PC offline. Try again when it is on.' : err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="login" onSubmit={submit}>
      <h1>Dashboard</h1>
      <input type="password" autoFocus autoComplete="current-password" placeholder="Password" aria-label="Password"
        value={password} onChange={(e) => setPassword(e.target.value)} />
      <button disabled={busy || !password}>{busy ? 'Checking…' : 'Log in'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
