// Вхід: клієнт за кодом від фахівця (без пароля), фахівець за email і паролем.
import { useState } from 'preact/hooks';
import { api, errText, isIOS, isStandalone, sb } from './lib';
import { Consent, Icon, LangSwitch } from './ui';
import { t } from './i18n';
import { HOME, native } from './platform';

// Вхід за одноразовим ключем, який видав сервер (без листа на пошту).
async function signInWithToken(token: string) {
  const { error } = await sb.auth.verifyOtp({ token_hash: token, type: 'magiclink' });
  if (error) throw new Error(t("Не вдалося увійти: ") + error.message);
}

// Приймає запрошення від імені вже авторизованого користувача.
export async function acceptInvite(code: string): Promise<string> {
  const { data, error } = await sb.rpc('accept_invite', { p_code: code });
  if (error) throw new Error(error.message);
  return data as string;
}

export function Auth(props: { joinCode: string | null; onDone: () => void }) {
  const [tab, setTab] = useState<'code' | 'login' | 'register'>(props.joinCode ? 'code' : 'code');
  return (
    <div class="auth">
      <div class="auth-brand">
        <img src="/app/icon-192.png" alt="" width="56" height="56" />
        <div>
          <b>Trenuno</b>
          <span>{t("тренування, харчування і чат з вашим фахівцем")}</span>
        </div>
        <LangSwitch />
      </div>
      {props.joinCode && isIOS() && !isStandalone() && <IosFirst code={props.joinCode} />}
      {tab === 'code' && <CodeForm joinCode={props.joinCode} onDone={props.onDone} />}
      {tab === 'login' && <LoginForm onDone={props.onDone} />}
      {tab === 'register' && <RegisterForm onDone={props.onDone} />}
      <div class="auth-switch">
        {tab !== 'code' && (
          <button class="link" onClick={() => setTab('code')}>
            {t("Я клієнт: маю код від тренера чи нутриціолога")}
          </button>
        )}
        {tab !== 'login' && (
          <button class="link" onClick={() => setTab('login')}>
            {t("Я фахівець: увійти")}
          </button>
        )}
        {tab !== 'register' && (
          <button class="link" onClick={() => setTab('register')}>
            {native ? t("Я фахівець: зареєструватися") : t("Я фахівець: зареєструватися (бета безкоштовна)")}
          </button>
        )}
      </div>
    </div>
  );
}

// На iPhone краще спершу додати застосунок на екран «Додому», а вже там ввести код.
function IosFirst(props: { code: string }) {
  return (
    <div class="card tip">
      <b>{t("Порада для iPhone")}</b>
      <ol class="steps">
        <li>
          {t("Натисніть «Поділитися»")} <Icon n="share" size={18} /> {t("внизу Safari.")}
        </li>
        <li>{t("Оберіть «На екран Додому» і «Додати».")}</li>
        <li>
          {t("Відкрийте Trenuno з іконки і введіть код")} <b class="code-inline">{props.code}</b>
        </li>
      </ol>
      <p class="muted small">{t("Так працюватимуть сповіщення від фахівця. Або просто продовжуйте тут.")}</p>
    </div>
  );
}

function CodeForm(props: { joinCode: string | null; onDone: () => void }) {
  const [code, setCode] = useState(props.joinCode || '');
  const [name, setName] = useState('');
  const [needName, setNeedName] = useState(Boolean(props.joinCode));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [agree, setAgree] = useState(false);
  const clean = code.toUpperCase().replace(/[\s-]/g, '');
  const isLogin = /^\d{8}$/.test(clean);

  async function submit(e: Event) {
    e.preventDefault();
    setErr('');
    if (!isLogin && !needName) {
      setNeedName(true);
      return;
    }
    if (!isLogin && !name.trim()) {
      setErr(t("Вкажіть, як вас звати."));
      return;
    }
    if (!isLogin && !agree) {
      setErr(t("Позначте згоду з Політикою приватності."));
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ kind: string; token?: string; code?: string }>('code', { code: clean, name: name.trim(), privacy: agree });
      if (r.token) await signInWithToken(r.token);
      if (r.kind === 'invite') {
        await acceptInvite(clean);
        if (name.trim()) await sb.from('profiles').update({ full_name: name.trim() }).eq('id', (await sb.auth.getUser()).data.user!.id);
        sessionStorage.setItem('trenuno-just-joined', '1');
      }
      history.replaceState(null, '', HOME);
      props.onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="card form" onSubmit={submit}>
      <h1>{props.joinCode ? t("Вас запросили в Trenuno") : t("Вхід за кодом")}</h1>
      <p class="muted">
        {props.joinCode
          ? t("Ваш тренер чи нутриціолог надіслав запрошення. Пароль не потрібен.")
          : t("Введіть код запрошення від фахівця (6 символів) або код входу з іншого телефона (8 цифр).")}
      </p>
      <label>
        {t("Код")}
        <input
          class="code-input"
          value={code}
          onInput={(e) => setCode((e.target as HTMLInputElement).value)}
          placeholder={t("Наприклад, K7M2QX")}
          autocomplete="one-time-code"
          autocapitalize="characters"
          required
        />
      </label>
      {needName && !isLogin && (
        <label>
          {t("Як вас звати?")}
          <input
            value={name}
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            placeholder={t("Ім'я та прізвище")}
            autocomplete="name"
            autoFocus
          />
        </label>
      )}
      {needName && !isLogin && <Consent checked={agree} onChange={setAgree} />}
      {err && <p class="err">{err}</p>}
      <button class="btn" disabled={busy}>
        {busy ? t("Заходимо…") : isLogin ? t("Увійти") : needName ? t("Приєднатися") : t("Далі")}
      </button>
    </form>
  );
}

function LoginForm(props: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setErr(errText(error));
    else props.onDone();
  }
  return (
    <form class="card form" onSubmit={submit}>
      <h1>{t("Вхід для фахівця")}</h1>
      <label>
        Email
        <input type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} autocomplete="email" required />
      </label>
      <label>
        {t("Пароль")}
        <input type="password" value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} autocomplete="current-password" required />
      </label>
      {err && <p class="err">{err}</p>}
      <button class="btn" disabled={busy}>
        {busy ? t("Заходимо…") : t("Увійти")}
      </button>
      <p class="muted small">
        {t("Забули пароль? Увійдіть за кодом входу з іншого пристрою (Профіль → «Увійти на іншому телефоні») або напишіть нам на hello@trenuno.com.")}
      </p>
    </form>
  );
}

function RegisterForm(props: { onDone: () => void }) {
  const [f, setF] = useState({ name: '', email: '', password: '', mode: 'both' });
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: string) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });
  async function submit(e: Event) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      if (!agree) throw new Error(t("Позначте згоду з Політикою приватності."));
      await api('register', { ...f, privacy: agree });
      const { error } = await sb.auth.signInWithPassword({ email: f.email.trim(), password: f.password });
      if (error) throw error;
      props.onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form class="card form" onSubmit={submit}>
      <h1>{t("Реєстрація фахівця")}</h1>
      <p class="muted">{native ? t("Клієнтів ви запросите кодом, їм реєстрація не потрібна.") : t("Бета безкоштовна. Клієнтів ви запросите кодом, їм реєстрація не потрібна.")}</p>
      <label>
        {t("Ім'я та прізвище")}
        <input value={f.name} onInput={set('name')} autocomplete="name" required />
      </label>
      <label>
        {t("Хто ви")}
        <select value={f.mode} onChange={set('mode')}>
          <option value="both">{t("Тренер і нутриціолог")}</option>
          <option value="trainer">{t("Тренер")}</option>
          <option value="nutri">{t("Нутриціолог")}</option>
        </select>
      </label>
      <label>
        Email
        <input type="email" value={f.email} onInput={set('email')} autocomplete="email" required />
      </label>
      <label>
        {t("Пароль (від 8 символів)")}
        <input type="password" value={f.password} onInput={set('password')} autocomplete="new-password" minLength={8} required />
      </label>
      <Consent checked={agree} onChange={setAgree} />
      {err && <p class="err">{err}</p>}
      <button class="btn" disabled={busy}>
        {busy ? t("Створюємо…") : t("Зареєструватися")}
      </button>
    </form>
  );
}
