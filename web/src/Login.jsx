import { useRef, useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { api, saveToken } from './api.js';

export default function Login({ onLogin }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useRef(null);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { token } = await api('/login', { method: 'POST', body: { password } });
      saveToken(token);
      onLogin();
    } catch (err) {
      setError(err.message === 'offline' ? 'PC offline. Try again when it is on.' : err.message);
      // feedback: a short sideways shake, skipped under reduced motion
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
        form.current?.animate([{ translate: '0' }, { translate: '-6px' }, { translate: '5px' }, { translate: '-3px' }, { translate: '0' }], { duration: 320, easing: 'ease-out' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-start justify-center bg-background-full px-4 pt-[20dvh]">
      <form ref={form} onSubmit={submit} className="flex w-full max-w-80 flex-col gap-4 rounded-3xl border border-border-button-default bg-background-primary-default p-6 shadow-xs">
        <h1 className="text-title-1-semibold text-text-primary">Dashboard</h1>
        <Input type="password" label="Password" autoFocus autoComplete="current-password" value={password} onChange={setPassword} />
        <Button type="submit" disabled={busy || !password}>{busy ? 'Checking…' : 'Log in'}</Button>
        {error && <p className="text-body-regular text-text-error-primary" role="alert">{error}</p>}
      </form>
    </main>
  );
}
