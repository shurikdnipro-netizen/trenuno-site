// Точка входу застосунку trenuno.com/app/.
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Auth } from './Auth';
import { Client } from './Client';
import { initSupabase, refreshNativePush, registerSW, sb, type Profile } from './lib';
import { Specialist } from './Specialist';
import { BigPhoto, PhotoSource, Spinner, Toasts } from './ui';
import { HOME, native } from './platform';
import { lang, t } from './i18n';

type State = { kind: 'loading' } | { kind: 'not-ready' } | { kind: 'error'; msg: string } | { kind: 'auth' } | { kind: 'in'; me: Profile };

function App() {
  const [st, setSt] = useState<State>({ kind: 'loading' });
  const joinCode = new URLSearchParams(location.search).get('join');

  async function load() {
    try {
      if (!sb) {
        const cfg = await initSupabase();
        if (!cfg.ready) return setSt({ kind: 'not-ready' });
      }
      const { data } = await sb.auth.getSession();
      if (!data.session) return setSt({ kind: 'auth' });
      const { data: me, error } = await sb.from('profiles').select('*').eq('id', data.session.user.id).maybeSingle();
      if (error) throw error;
      if (!me) {
        await sb.auth.signOut();
        return setSt({ kind: 'auth' });
      }
      // Відкрили посилання-запрошення, вже маючи акаунт: додаємо фахівця.
      if (joinCode && me.role === 'client') {
        await sb.rpc('accept_invite', { p_code: joinCode });
        history.replaceState(null, '', HOME);
      }
      // Мова потрібна серверу для сповіщень і Telegram.
      if (data.session.user.user_metadata?.lang !== lang) sb.auth.updateUser({ data: { lang } }).catch(() => {});
      setSt({ kind: 'in', me: me as Profile });
      refreshNativePush();
    } catch (e) {
      console.error(e);
      setSt({ kind: 'error', msg: (e as Error).message || String(e) });
    }
  }

  useEffect(() => {
    load();
    registerSW();
    // Натиснули на сповіщення, коли застосунок уже відкритий.
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.type === 'open' && e.data.url) {
        const u = new URL(e.data.url);
        location.hash = u.hash;
      }
    });
  }, []);

  useEffect(() => {
    if (!sb) return;
    const { data } = sb.auth.onAuthStateChange((ev) => {
      if (ev === 'SIGNED_OUT') setSt({ kind: 'auth' });
    });
    return () => data.subscription.unsubscribe();
  }, [st.kind === 'loading']);

  let body;
  if (st.kind === 'loading') body = <div class="boot"><Spinner /></div>;
  else if (st.kind === 'not-ready')
    body = (
      <div class="boot">
        <img src="/app/icon-192.png" width="64" height="64" alt="" />
        <h1>{native ? 'Trenuno' : t("Trenuno бета")}</h1>
        <p class="muted">{t("Ми саме налаштовуємо застосунок. Зазирніть трохи пізніше.")}</p>
      </div>
    );
  else if (st.kind === 'error')
    body = (
      <div class="boot">
        <h1>{t("Не вдалося завантажити")}</h1>
        <p class="muted">{t("Перевірте інтернет і спробуйте ще раз.")}</p>
        <button class="btn" onClick={() => location.reload()}>
          {t("Спробувати ще раз")}
        </button>
        <p class="muted small">{st.msg}</p>
      </div>
    );
  else if (st.kind === 'auth') body = <Auth joinCode={joinCode} onDone={() => { setSt({ kind: 'loading' }); load(); }} />;
  else if (st.me.role === 'specialist') body = <Specialist me={st.me} onChanged={load} />;
  else body = <Client me={st.me} onChanged={load} />;

  return (
    <>
      {body}
      <Toasts />
      <BigPhoto />
      <PhotoSource />
    </>
  );
}

render(<App />, document.getElementById('app')!);
