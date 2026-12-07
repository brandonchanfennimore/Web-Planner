// Talks to the bot's web.js through /api (Vite proxy locally, Vercel rewrite in production).
import { useCallback, useEffect, useState } from 'react';
import { toast as notify } from '@/components/base/toast/toast';
import { iconText, stripMarkdown } from './text.js';

const KEY = 'token';
export const getToken = () => localStorage.getItem(KEY);
export const saveToken = (t) => localStorage.setItem(KEY, t);

// Small messages in the corner (BoardUI Toaster, mounted by App). First line = title, the rest = description.
export function toast(text, error = false) {
  const [title, ...rest] = stripMarkdown(text).split('\n');
  notify(iconText(title), { status: error ? 'error' : 'neutral', description: rest.length ? iconText(rest.join('\n')) : undefined });
}

// Throws Error('offline') when the PC can't be reached, Error(<server message>) otherwise.
// Any change (non-GET) tells every module to reload.
export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(getToken() && { authorization: `Bearer ${getToken()}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('offline');
  }
  // Tunnel down: Vercel answers with its own error page, not our JSON
  if ([502, 503, 504].includes(res.status) || !res.headers.get('content-type')?.includes('application/json')) throw new Error('offline');
  const data = await res.json();
  if (res.status === 401 && path !== '/login') {
    localStorage.removeItem(KEY);
    window.dispatchEvent(new Event('logout'));
  }
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  if (method !== 'GET') window.dispatchEvent(new Event('refresh'));
  return data;
}

// GET path on mount, every 60 s, and after any change. Keeps the last data while offline.
export function useData(path) {
  const [state, setState] = useState({ data: null, error: null });
  const reload = useCallback(() => {
    api(path).then((data) => setState({ data, error: null }), (error) => setState((s) => ({ ...s, error })));
  }, [path]);
  useEffect(() => {
    reload();
    const timer = setInterval(reload, 60_000);
    window.addEventListener('refresh', reload);
    return () => { clearInterval(timer); window.removeEventListener('refresh', reload); };
  }, [reload]);
  return { ...state, offline: state.error?.message === 'offline', reload };
}

// Runs a change and shows the server's message (or error) as a toast. Returns true if it worked.
export async function act(path, method = 'POST', body) {
  try {
    const { message } = await api(path, { method, body });
    if (message) toast(message);
    return true;
  } catch (err) {
    toast(err.message === 'offline' ? 'PC offline. Nothing changed.' : err.message, true);
    return false;
  }
}
