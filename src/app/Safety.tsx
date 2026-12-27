// Безпека й акаунт: скарга, від'єднання від фахівця, видалення акаунта.
// Цього вимагають App Store (правила 1.2 і 5.1.1(v)) та Google Play, але працює це і в браузері.
import { createPortal } from 'preact/compat';
import { useState } from 'preact/hooks';
import { api, disablePushHere, errText, sb, type Profile as P } from './lib';
import { go, Icon, Sheet, toast } from './ui';
import { t } from './i18n';
import { HOME, native } from './platform';

// Звернення до команди Trenuno через наш сервер (зберігається в базі й надсилається на пошту).
export async function sendSupport(b: { kind: 'help' | 'report'; text: string; contact?: string; shot?: string; link_id?: string }) {
  await api('support', { ...b, device: `${native ? `${native.platform} ${native.version}` : 'web'} · ${navigator.userAgent}` });
}

// Меню в шапці чату: поскаржитися, а клієнт ще може від'єднатися від фахівця.
export function ReportButton(props: { linkId: string; name: string; canLeave?: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function report() {
    if (!text.trim()) return toast(t("Опишіть, що сталося."));
    setBusy(true);
    try {
      await sendSupport({ kind: 'report', text: text.trim(), link_id: props.linkId });
      toast(t("Скаргу надіслано. Ми розглянемо її протягом 24 годин."));
      setText('');
      setOpen(false);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    if (!confirm(t("Від'єднатися від {name}? Спільний чат, програми й меню буде видалено, і ця людина більше не бачитиме ваших даних.", { name: props.name }))) return;
    const { data, error } = await sb.from('links').delete().eq('id', props.linkId).select('id');
    if (error || !data?.length) return toast(error ? errText(error) : t("Помилка. Спробуйте ще раз."));
    go('');
    location.reload();
  }

  return (
    <>
      <button type="button" class="icon-btn" aria-label={t("Скарга і безпека")} title={t("Скарга і безпека")} onClick={() => setOpen(true)}>
        <Icon n="flag" size={18} />
      </button>
      {/* Портал: шапка чату має власний шар, і вікно опинилося б під нижнім меню. */}
      {open && createPortal(
        <Sheet title={t("Скарга і безпека")} onClose={() => setOpen(false)}>
          <div class="form">
            <label>
              {t("Що не так?")}
              <textarea rows={3} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} placeholder={t("Образи, погрози, небажані фото, шахрайство…")} />
            </label>
            <p class="muted small">{t("Скаргу побачить лише команда Trenuno. {name} про неї не дізнається.", { name: props.name })}</p>
            <button class="btn" disabled={busy} onClick={report}>
              {busy ? t("Надсилаємо…") : t("Поскаржитися")}
            </button>
            {props.canLeave && (
              <button class="btn ghost" onClick={leave}>
                {t("Від'єднатися і заблокувати")}
              </button>
            )}
          </div>
        </Sheet>,
        document.body,
      )}
    </>
  );
}

export function DeleteAccount(props: { me: P }) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  async function del() {
    setBusy(true);
    try {
      await disablePushHere().catch(() => {});
      await api('delete-account', { confirm: true });
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      history.replaceState(null, '', HOME);
      location.reload();
    } catch (e) {
      toast(errText(e));
      setBusy(false);
    }
  }
  return (
    <div class="center">
      <button class="link small danger" onClick={() => setOpen(true)}>
        {t("Видалити акаунт")}
      </button>
      {open && (
        <Sheet title={t("Видалити акаунт")} onClose={() => setOpen(false)}>
          <div class="form">
            <p>
              {props.me.role === 'specialist'
                ? t("Буде видалено ваш акаунт, усіх клієнтів зі списку, чати, програми, меню й оплати. Клієнти збережуть свої фото тарілок і вагу.")
                : t("Буде видалено ваш акаунт, чати, програми, фото, вагу й усю історію. Ваш фахівець їх більше не бачитиме.")}
            </p>
            <p>
              <b>{t("Відновити дані буде неможливо.")}</b>
            </p>
            <label class="consent">
              <input type="checkbox" checked={sure} onChange={(e) => setSure((e.target as HTMLInputElement).checked)} />
              <span>{t("Розумію, видалити назавжди")}</span>
            </label>
            <button class="btn danger" disabled={!sure || busy} onClick={del}>
              {busy ? t("Видаляємо…") : t("Видалити акаунт")}
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
