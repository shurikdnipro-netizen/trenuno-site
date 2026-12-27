// Профіль: ім'я, режим фахівця, сповіщення (телефон і Telegram), вхід на іншому телефоні, вихід.
import { useEffect, useState } from 'preact/hooks';
import { acceptInvite } from './Auth';
import { api, config, disablePushHere, enablePush, errText, isIOS, isStandalone, pushState, sb, uploadPhoto, type Profile as P } from './lib';
import { Icon, LangSwitch, PhotoPick, privacyUrl, Sheet, termsUrl, toast } from './ui';
import { lang, t } from './i18n';
import { native } from './platform';
import { DeleteAccount, sendSupport } from './Safety';
import { ClientAbout } from './About';
import { NewsRow } from './News';

export function Profile(props: { me: P; onChanged: () => void }) {
  const { me } = props;
  const [name, setName] = useState(me.full_name);
  const [code, setCode] = useState('');
  return (
    <div class="page">
      <h1>{t("Профіль")}</h1>
      <div class="card form">
        <label>
          {t("Ім'я")}
          <input value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        </label>
        <div class="row between">
          <span>{t("Мова застосунку")}</span>
          <LangSwitch />
        </div>
        {me.role === 'specialist' && (
          <label>
            {t("Хто я")}
            <select
              value={me.spec_mode}
              onChange={async (e) => {
                const { error } = await sb.from('profiles').update({ spec_mode: (e.target as HTMLSelectElement).value }).eq('id', me.id);
                if (error) toast(errText(error));
                else props.onChanged();
              }}
            >
              <option value="both">{t("Тренер і нутриціолог")}</option>
              <option value="trainer">{t("Тренер")}</option>
              <option value="nutri">{t("Нутриціолог")}</option>
            </select>
          </label>
        )}
        {name.trim() !== me.full_name && (
          <button
            class="btn"
            onClick={async () => {
              const { error } = await sb.from('profiles').update({ full_name: name.trim() }).eq('id', me.id);
              if (error) toast(errText(error));
              else {
                toast(t("Збережено"));
                props.onChanged();
              }
            }}
          >
            {t("Зберегти ім'я")}
          </button>
        )}
      </div>

      <Notifications me={me} />

      {me.role === 'client' && (
        <div class="card form">
          <b>{t("Додати ще одного фахівця")}</b>
          <p class="muted small">{t("Наприклад, у вас є тренер і окремо нутриціолог. Введіть код запрошення від нього.")}</p>
          <div class="row">
            <input class="grow" value={code} placeholder={t("Код з 6 символів")} onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
            <button
              class="btn"
              disabled={code.trim().length < 6}
              onClick={async () => {
                try {
                  await acceptInvite(code.trim());
                  toast(t("Фахівця додано"));
                  setCode('');
                  props.onChanged();
                } catch (e) {
                  toast(errText(e));
                }
              }}
            >
              {t("Додати")}
            </button>
          </div>
        </div>
      )}

      {me.role === 'client' && <ClientAbout me={me} />}

      <OtherDevice />

      <HelpCard me={me} />

      <NewsRow />

      <button
        class="btn ghost wide"
        onClick={async () => {
          if (!confirm(me.role === 'client' ? t("Вийти? Щоб увійти знову, знадобиться код входу (див. вище).") : t("Вийти з акаунта?"))) return;
          await disablePushHere().catch(() => {});
          await sb.auth.signOut();
          location.hash = '';
          location.reload();
        }}
      >
        {t("Вийти")}
      </button>
      <p class="muted small center">
        {native ? t("Питання й ідеї: hello@trenuno.com") : t("Trenuno бета · питання й ідеї: hello@trenuno.com")} ·{' '}
        <a href={privacyUrl()} target="_blank" rel="noopener">
          {t("Політика приватності")}
        </a>{' '}
        ·{' '}
        <a href={termsUrl()} target="_blank" rel="noopener">
          {t("Умови користування")}
        </a>
      </p>
      <p class="muted small center">{t("Trenuno не замінює лікаря. Перед зміною тренувань чи харчування порадьтеся з лікарем.")}</p>
      <DeleteAccount me={me} />
    </div>
  );
}

function Notifications(props: { me: P }) {
  const [push, setPush] = useState<string>('…');
  const [tg, setTg] = useState<{ link_code: string; chat_id: number | null } | null>(null);
  const refresh = () => {
    pushState().then(setPush);
    sb.from('tg_links')
      .select('link_code,chat_id')
      .eq('user_id', props.me.id)
      .maybeSingle()
      .then(({ data }) => setTg(data));
  };
  useEffect(refresh, []);
  useEffect(() => {
    const on = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  const needInstall = isIOS() && !isStandalone();
  return (
    <div class="card form">
      <b>
        <Icon n="bell" size={18} /> {t("Сповіщення")}
      </b>
      <div class="row between">
        <span>{t("На цьому телефоні")}</span>
        {push === 'on' ? (
          <span class="ok">{t("✓ увімкнено")}</span>
        ) : push === 'denied' ? (
          <span class="muted small">{t("заборонено в налаштуваннях")}</span>
        ) : push === 'unsupported' || needInstall ? (
          <span class="muted small">{needInstall ? t("спершу додайте на екран Додому") : t("не підтримується")}</span>
        ) : (
          <button
            class="btn small"
            onClick={async () => {
              try {
                await enablePush(props.me.id);
                toast(t("Сповіщення увімкнено"));
              } catch (e) {
                toast(errText(e));
              }
              refresh();
            }}
          >
            {t("Увімкнути")}
          </button>
        )}
      </div>
      {needInstall && <InstallHint compact />}
      {config.bot && tg && (
        <div class="row between">
          <span>{t("У Telegram")}</span>
          {tg.chat_id ? (
            <span class="ok">{t("✓ підключено")}</span>
          ) : (
            <a class="btn small ghost" href={`https://t.me/${config.bot}?start=${tg.link_code}`} target="_blank" rel="noopener">
              {t("Підключити")}
            </a>
          )}
        </div>
      )}
      {config.bot && <p class="muted small">{t("Telegram дублює сповіщення, щоб ви точно нічого не пропустили. Відповідати можна тут, у застосунку.")}</p>}
      <NotifyKinds me={props.me} />
    </div>
  );
}

// Про що повідомляти. Зберігається в user_metadata.notify_off, сервер це враховує.
function NotifyKinds(props: { me: P }) {
  const [off, setOff] = useState<string[] | null>(null);
  useEffect(() => {
    sb.auth.getUser().then(({ data }) => {
      const v = data.user?.user_metadata?.notify_off;
      setOff(Array.isArray(v) ? v.map(String) : []);
    });
  }, []);
  if (!off) return null;
  const kinds: [string, string][] =
    props.me.role === 'specialist'
      ? [
          ['food', t("Клієнт додав їжу")],
          ['weight', t("Клієнт записав вагу")],
          ['workout', t("Клієнт виконав тренування")],
          ['pay', t("Оплати")],
        ]
      : [
          ['plan', t("Нова програма чи меню")],
          ['comment', t("Коментарі до тарілок")],
          ['pay', t("Оплати й нагадування")],
        ];
  async function toggle(k: string, on: boolean) {
    const next = on ? off!.filter((x) => x !== k) : [...off!, k];
    setOff(next);
    const { error } = await sb.auth.updateUser({ data: { notify_off: next } });
    if (error) {
      toast(errText(error));
      setOff(off);
    }
  }
  return (
    <div class="notify-kinds">
      <span class="muted small">{t("Про що повідомляти")}</span>
      <label class="check-row">
        <input type="checkbox" checked disabled />
        <span>{t("Повідомлення в чаті")}</span>
      </label>
      {kinds.map(([k, l]) => (
        <label class="check-row">
          <input type="checkbox" checked={!off.includes(k)} onChange={(e) => toggle(k, (e.target as HTMLInputElement).checked)} />
          <span>{l}</span>
        </label>
      ))}
    </div>
  );
}

export function InstallHint(props: { compact?: boolean }) {
  if (isStandalone()) return null;
  if (isIOS())
    return (
      <div class={props.compact ? 'small' : 'card tip'}>
        {!props.compact && <b>{t("Встановіть Trenuno на телефон")}</b>}
        <ol class="steps">
          <li>
            {t("Натисніть «Поділитися»")} <Icon n="share" size={16} /> {t("внизу Safari.")}
          </li>
          <li>{t("Оберіть «На екран Додому» і «Додати».")}</li>
          <li>{t("Відкрийте Trenuno з іконки. Щоб увійти там, візьміть код у Профіль → «Увійти на іншому телефоні».")}</li>
        </ol>
      </div>
    );
  return props.compact ? null : (
    <div class="card tip">
      <b>{t("Встановіть Trenuno на телефон")}</b>
      <p class="small">{t("У меню браузера ⋮ оберіть «Додати на головний екран» або «Встановити застосунок». Тоді Trenuno відкриватиметься з іконки, як звичайний застосунок.")}</p>
    </div>
  );
}

function OtherDevice() {
  const [c, setC] = useState<{ code: string; expires: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div class="card form">
      <b>{t("Увійти на іншому телефоні чи комп'ютері")}</b>
      <p class="muted small">{t("Отримайте код і введіть його на іншому пристрої в полі «Код». Код діє 24 години й один раз.")}</p>
      {c ? (
        <div class="login-code">
          {c.code.slice(0, 4)} {c.code.slice(4)}
        </div>
      ) : (
        <button
          class="btn ghost"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setC(await api('login-code'));
            } catch (e) {
              toast(errText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("Отримати код входу")}
        </button>
      )}
    </div>
  );
}

// «Потрібна допомога»: лист команді Trenuno з описом і скриншотом (через FormSubmit, як форми сайту).
const HELP_ENDPOINT = 'https://formsubmit.co/ajax/trenuno.team@gmail.com';

function HelpCard(props: { me: P }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="card">
      <b>{t("Потрібна допомога?")}</b>
      <p class="muted small">{t("Щось не виходить або незрозуміло? Опишіть і додайте скриншот, ми відповімо.")}</p>
      <button class="btn ghost" onClick={() => setOpen(true)}>
        {t("Написати нам")}
      </button>
      {open && <HelpSheet me={props.me} onClose={() => setOpen(false)} />}
    </div>
  );
}

function HelpSheet(props: { me: P; onClose: () => void }) {
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!text.trim()) return toast(t("Опишіть, що сталося."));
    setBusy(true);
    try {
      let shot = '';
      if (file) {
        const path = await uploadPhoto(props.me.id, 'support', file);
        const { data } = await sb.storage.from('media').createSignedUrl(path, 60 * 60 * 24 * 30);
        shot = data?.signedUrl || path;
      }
      if (native) {
        await sendSupport({ kind: 'help', text: text.trim(), contact: contact.trim(), shot });
        toast(t("Надіслано! Ми відповімо якнайшвидше."));
        props.onClose();
        return;
      }
      const res = await fetch(HELP_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          _subject: `Trenuno: потрібна допомога (${props.me.role === 'specialist' ? 'фахівець' : 'клієнт'})`,
          _template: 'table',
          _captcha: 'false',
          Імʼя: props.me.full_name,
          Роль: props.me.role,
          'ID користувача': props.me.id,
          Контакт: contact.trim() || '—',
          Повідомлення: text.trim(),
          Скриншот: shot || '—',
          Мова: lang,
          Пристрій: navigator.userAgent,
        }),
      });
      if (!res.ok) throw new Error(t("Не вдалося надіслати. Напишіть нам на hello@trenuno.com."));
      toast(t("Надіслано! Ми відповімо якнайшвидше."));
      props.onClose();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={t("Потрібна допомога")} onClose={props.onClose}>
      <div class="form">
        <label>
          {t("Що сталося?")}
          <textarea rows={4} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} placeholder={t("Наприклад: не можу додати фото тарілки, з'являється помилка…")} autoFocus />
        </label>
        <label>
          {t("Як з вами зв'язатися (Telegram, Viber чи email)")}
          <input value={contact} onInput={(e) => setContact((e.target as HTMLInputElement).value)} placeholder={t("Необов'язково")} />
        </label>
        <PhotoPick class="btn ghost wide" label={file ? t("✓ Скриншот додано") : t("Додати скриншот (необов'язково)")} onPick={setFile} />
        <p class="muted small">{t("Текст і скриншот отримає лише команда Trenuno.")}</p>
        <button class="btn" disabled={busy} onClick={send}>
          {busy ? t("Надсилаємо…") : t("Надіслати")}
        </button>
      </div>
    </Sheet>
  );
}
