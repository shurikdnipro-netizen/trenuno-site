// Нагадування про оплату. Гроші йдуть напряму фахівцю (картка, рахунок ФОП, банка monobank),
// застосунок лише нагадує клієнту і показує фахівцю, хто оплатив, а хто ні.
import { useEffect, useState } from 'preact/hooks';
import { dayLabel, errText, notify, sb, today, type Package, type Payment } from './lib';
import { Empty, Icon, Sheet, Spinner, toast } from './ui';
import { lang, locale, t } from './i18n';
import { money } from './i18n-core';

const PAYINFO_KEY = 'trenuno-payinfo';
const CURRENCIES: Payment['currency'][] = ['UAH', 'USD', 'EUR'];
const CUR_LABEL: Record<string, string> = { UAH: 'грн', USD: '$', EUR: '€' };

export const fmtMoney = (p: Pick<Payment, 'amount' | 'currency'>) => money(p.amount, p.currency, lang);

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export type PayStatus = 'paid' | 'marked' | 'overdue' | 'today' | 'soon' | 'later';
export function payStatus(p: Payment): PayStatus {
  if (p.paid_at) return 'paid';
  if (p.client_paid_at) return 'marked';
  const d = today();
  if (p.due_date < d) return 'overdue';
  if (p.due_date === d) return 'today';
  if (p.due_date <= addDays(d, 3)) return 'soon';
  return 'later';
}

function dueText(iso: string): string {
  return new Date(iso + 'T12:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
}

function StatusChip(props: { p: Payment; asSpecialist: boolean }) {
  const s = payStatus(props.p);
  if (s === 'paid') return <span class="pay-chip ok">✓ {t("Оплачено")}</span>;
  if (s === 'marked')
    return <span class="pay-chip marked">{props.asSpecialist ? t("Клієнт відмітив оплату") : t("Чекає підтвердження")}</span>;
  if (s === 'overdue') return <span class="pay-chip late">{t("Прострочено")}</span>;
  if (s === 'today') return <span class="pay-chip late">{t("Сьогодні")}</span>;
  return <span class="pay-chip">{t("Очікується")}</span>;
}

// Реквізити: посилання (https) клікабельні, весь текст можна скопіювати.
function PayInfo(props: { text: string }) {
  if (!props.text) return null;
  const parts = props.text.split(/(https:\/\/[^\s]+)/g);
  return (
    <div class="pay-info">
      <div class="pay-info-text">
        {parts.map((x) =>
          /^https:\/\//.test(x) ? (
            <a href={x} target="_blank" rel="noopener noreferrer">
              {x}
            </a>
          ) : (
            x
          ),
        )}
      </div>
      <button
        class="btn ghost small"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(props.text);
            toast(t("Скопійовано"));
          } catch {
            toast(t("Не вдалося скопіювати. Виділіть текст вручну."));
          }
        }}
      >
        {t("Копіювати")}
      </button>
    </div>
  );
}

// ---------- Фахівець: вкладка «Оплата» в картці клієнта ----------
export function PaymentsPanel(props: { linkId: string; clientName: string }) {
  const [items, setItems] = useState<Payment[] | null>(null);
  const [n, setN] = useState(0);
  const [edit, setEdit] = useState<Payment | 'new' | null>(null);
  useEffect(() => {
    sb.from('payments')
      .select('*')
      .eq('link_id', props.linkId)
      .order('due_date', { ascending: false })
      .limit(60)
      .then(({ data }) => setItems((data || []) as Payment[]));
  }, [props.linkId, n]);
  // Оновити позначки оплат у списку клієнтів.
  useEffect(() => {
    if (n) dispatchEvent(new Event('trenuno-read'));
  }, [n]);

  async function confirm(p: Payment, paid: boolean) {
    const { data, error } = await sb.rpc('confirm_payment', { p_id: p.id, p_paid: paid });
    if (error) return toast(errText(error));
    if (paid) {
      notify('payment_confirmed', p.id);
      if (data) {
        notify('payment_new', data as string);
        toast(t("Оплату підтверджено. Наступна оплата — {date}.", { date: dueText(nextMonth(p.due_date)) }));
      } else toast(t("Оплату підтверджено"));
    }
    setN(n + 1);
  }
  async function remove(p: Payment) {
    if (!window.confirm(t("Видалити це нагадування про оплату?"))) return;
    const { error } = await sb.from('payments').delete().eq('id', p.id);
    if (error) toast(errText(error));
    else setN(n + 1);
  }

  if (!items) return <Spinner />;
  const open = items.filter((p) => !p.paid_at).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const paid = items.filter((p) => p.paid_at);
  return (
    <div class="pay">
      <button class="btn coral wide" onClick={() => setEdit('new')}>
        <Icon n="plus" /> {t("Нагадування про оплату")}
      </button>
      <p class="muted small">
        {t("Клієнт отримає сповіщення за день до оплати і в сам день. Гроші йдуть напряму вам, застосунок лише нагадує.")}
      </p>
      {!items.length && <Empty icon="💳">{t("Оплат ще немає. Вкажіть суму, дату і свої реквізити, а нагадування застосунок надішле сам.")}</Empty>}
      {open.map((p) => (
        <div class={'card pay-card ' + payStatus(p)}>
          <div class="row between">
            <b class="pay-sum">{fmtMoney(p)}</b>
            <StatusChip p={p} asSpecialist />
          </div>
          <div class="muted small">
            {t("до {date}", { date: dueText(p.due_date) })}
            {p.repeat_monthly && ' · ' + t("щомісяця")}
            {p.title && ' · ' + p.title}
          </div>
          {p.client_paid_at && (
            <p class="small">{t("Клієнт відмітив оплату {when}. Перевірте надходження і підтвердьте.", { when: dayLabel(p.client_paid_at).toLowerCase() })}</p>
          )}
          <div class="row">
            <button class="btn small" onClick={() => confirm(p, true)}>
              ✓ {t("Оплачено")}
            </button>
            <button class="btn ghost small" onClick={() => setEdit(p)}>
              {t("Змінити")}
            </button>
            <button class="icon-btn" aria-label={t("Видалити")} onClick={() => remove(p)}>
              <Icon n="trash" size={18} />
            </button>
          </div>
        </div>
      ))}
      {paid.length > 0 && <h2 class="sec">{t("Історія оплат")}</h2>}
      {paid.map((p) => (
        <div class="pay-row">
          <div class="grow">
            <b>{fmtMoney(p)}</b>
            <span class="muted small"> · {t("до {date}", { date: dueText(p.due_date) })}{p.title && ' · ' + p.title}</span>
            <div class="muted small">✓ {t("Оплачено {when}", { when: dayLabel(p.paid_at!).toLowerCase() })}</div>
          </div>
          <button
            class="link small"
            onClick={() => window.confirm(t("Скасувати відмітку «Оплачено»?")) && confirm(p, false)}
          >
            {t("Скасувати")}
          </button>
        </div>
      ))}
      {edit && (
        <PaymentSheet
          linkId={props.linkId}
          p={edit === 'new' ? null : edit}
          last={items[0]}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            setN(n + 1);
          }}
        />
      )}
    </div>
  );
}

function nextMonth(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const nd = new Date(Date.UTC(y, m, Math.min(d, last)));
  return nd.toISOString().slice(0, 10);
}

function PaymentSheet(props: { linkId: string; p: Payment | null; last?: Payment; onClose: () => void; onSaved: () => void }) {
  const p = props.p;
  const base = p || props.last;
  const [amount, setAmount] = useState(p ? String(p.amount) : base ? String(base.amount) : '');
  const [currency, setCurrency] = useState<Payment['currency']>(base?.currency || 'UAH');
  const [due, setDue] = useState(p ? p.due_date : today());
  const [title, setTitle] = useState(p ? p.title : '');
  const [info, setInfo] = useState(() => {
    if (base) return base.pay_info;
    try {
      return localStorage.getItem(PAYINFO_KEY) || '';
    } catch {
      return '';
    }
  });
  const [repeat, setRepeat] = useState(p ? p.repeat_monthly : base ? base.repeat_monthly : true);
  const [busy, setBusy] = useState(false);

  async function save() {
    const sum = Number(amount.replace(',', '.').replace(/\s/g, ''));
    if (!(sum > 0)) return toast(t("Вкажіть суму."));
    if (!due) return toast(t("Вкажіть дату оплати."));
    setBusy(true);
    const row = { amount: sum, currency, due_date: due, title: title.trim(), pay_info: info.trim(), repeat_monthly: repeat };
    try {
      localStorage.setItem(PAYINFO_KEY, row.pay_info);
    } catch {}
    const res = p
      ? await sb.from('payments').update(row).eq('id', p.id).select().single()
      : await sb.from('payments').insert({ ...row, link_id: props.linkId }).select().single();
    setBusy(false);
    if (res.error) return toast(errText(res.error));
    if (!p) notify('payment_new', res.data.id);
    toast(p ? t("Збережено") : t("Нагадування створено"));
    props.onSaved();
  }

  return (
    <Sheet title={p ? t("Змінити оплату") : t("Нагадування про оплату")} onClose={props.onClose}>
      <div class="form">
        <label>
          {t("Сума")}
          <div class="row pay-amount">
            <input inputMode="decimal" placeholder="1500" value={amount} onInput={(e) => setAmount((e.target as HTMLInputElement).value)} />
            <div class="chips">
              {CURRENCIES.map((c) => (
                <button type="button" class={'chip small' + (c === currency ? ' on' : '')} onClick={() => setCurrency(c)}>
                  {CUR_LABEL[c]}
                </button>
              ))}
            </div>
          </div>
        </label>
        <label>
          {t("Дата оплати")}
          <input type="date" value={due} onInput={(e) => setDue((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          {t("За що (необов'язково)")}
          <input placeholder={t("Напр.: супровід на місяць")} maxLength={120} value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          {t("Реквізити або посилання для оплати")}
          <textarea
            rows={3}
            maxLength={600}
            placeholder={t("Номер картки, IBAN ФОП або посилання на банку monobank")}
            value={info}
            onInput={(e) => setInfo((e.target as HTMLTextAreaElement).value)}
          />
        </label>
        <label class="consent">
          <input type="checkbox" checked={repeat} onChange={(e) => setRepeat((e.target as HTMLInputElement).checked)} />
          <span>{t("Повторювати щомісяця (після «Оплачено» з'явиться наступна оплата)")}</span>
        </label>
        <button class="btn" disabled={busy} onClick={save}>
          {busy ? t("Зберігаємо…") : t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

// ---------- Клієнт: картка на «Сьогодні» і сторінка «Оплати» ----------
export function ClientPayments(props: { links: { id: string; name: string }[]; compact?: boolean }) {
  const [items, setItems] = useState<Payment[] | null>(null);
  const [n, setN] = useState(0);
  const ids = props.links.map((l) => l.id);
  useEffect(() => {
    if (!ids.length) return setItems([]);
    sb.from('payments')
      .select('*')
      .in('link_id', ids)
      .order('due_date', { ascending: false })
      .limit(60)
      .then(({ data }) => setItems((data || []) as Payment[]));
  }, [ids.join(','), n]);

  async function mark(p: Payment) {
    const { error } = await sb.rpc('client_mark_paid', { p_id: p.id });
    if (error) return toast(errText(error));
    notify('payment_marked', p.id);
    toast(t("Дякуємо! Фахівець отримав сповіщення."));
    setN(n + 1);
  }

  if (!items) return props.compact ? null : <Spinner />;
  const nameOf = (lid: string) => props.links.find((l) => l.id === lid)?.name || '';
  let open = items.filter((p) => !p.paid_at).sort((a, b) => a.due_date.localeCompare(b.due_date));
  // На «Сьогодні» — лише найближчі (до 7 днів) і прострочені.
  if (props.compact) open = open.filter((p) => p.due_date <= addDays(today(), 7));
  const paid = items.filter((p) => p.paid_at);
  if (props.compact && !open.length) return null;

  const cards = open.map((p) => (
    <div class={'card pay-card ' + payStatus(p)}>
      <div class="row between">
        <b class="pay-sum">💳 {fmtMoney(p)}</b>
        <StatusChip p={p} asSpecialist={false} />
      </div>
      <div class="muted small">
        {t("Оплата до {date}", { date: dueText(p.due_date) })}
        {props.links.length > 1 && ' · ' + nameOf(p.link_id)}
        {p.title && ' · ' + p.title}
      </div>
      {p.client_paid_at ? (
        <p class="small">{t("Ви відмітили оплату. Чекаємо підтвердження від фахівця.")}</p>
      ) : (
        <>
          <PayInfo text={p.pay_info} />
          <button class="btn wide" onClick={() => mark(p)}>
            ✓ {t("Я оплатив(-ла)")}
          </button>
        </>
      )}
    </div>
  ));

  if (props.compact)
    return (
      <>
        {cards}
        <a class="muted small pay-all" href="#pay">
          {t("Усі оплати")} →
        </a>
      </>
    );

  return (
    <div class="pay">
      {!items.length && <Empty icon="💳">{t("Тут з'являться нагадування про оплату від вашого фахівця.")}</Empty>}
      {cards}
      {paid.length > 0 && <h2 class="sec">{t("Історія оплат")}</h2>}
      {paid.map((p) => (
        <div class="pay-row">
          <div class="grow">
            <b>{fmtMoney(p)}</b>
            <span class="muted small"> · {t("до {date}", { date: dueText(p.due_date) })}{p.title && ' · ' + p.title}</span>
            <div class="muted small">✓ {t("Оплачено {when}", { when: dayLabel(p.paid_at!).toLowerCase() })}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ===================== Пакет занять =====================
// Фахівець продає, напр., 12 тренувань; заняття списуються вручну або автоматично,
// коли клієнт натискає «Завершити тренування».

export const pkgLeft = (p: Package) => Math.max(0, p.total - p.used);

export function PackagePanel(props: { linkId: string }) {
  const [pkg, setPkg] = useState<Package | null | undefined>(undefined);
  const [n, setN] = useState(0);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    sb.from('packages')
      .select('*')
      .eq('link_id', props.linkId)
      .eq('active', true)
      .maybeSingle()
      .then(({ data }) => setPkg((data as Package) || null));
  }, [props.linkId, n]);
  useEffect(() => {
    if (n) dispatchEvent(new Event('trenuno-read'));
  }, [n]);

  async function upd(patch: Partial<Package>) {
    if (!pkg) return;
    setPkg({ ...pkg, ...patch });
    const { error } = await sb.from('packages').update(patch).eq('id', pkg.id);
    if (error) toast(errText(error));
    setN(n + 1);
  }

  if (pkg === undefined) return null;
  return (
    <div class="pkg-wrap">
      {pkg ? (
        <div class={'card pkg' + (pkgLeft(pkg) <= 1 ? ' low' : '')}>
          <div class="row between">
            <b>🎟 {pkg.title || t("Пакет занять")}</b>
            {pkgLeft(pkg) === 0 && <span class="pay-chip late">{t("Закінчився")}</span>}
          </div>
          <div class="pkg-count">
            {t("Залишилось {left} з {total}", { left: pkgLeft(pkg), total: pkg.total })}
          </div>
          <div class="pkg-bar">
            <i style={{ width: `${Math.min(100, (pkg.used / pkg.total) * 100)}%` }} />
          </div>
          <div class="row">
            <button class="btn small" disabled={pkg.used >= pkg.total} onClick={() => upd({ used: pkg.used + 1 })}>
              − {t("Списати заняття")}
            </button>
            <button class="btn ghost small" disabled={pkg.used <= 0} onClick={() => upd({ used: pkg.used - 1 })}>
              {t("Повернути")}
            </button>
          </div>
          <label class="consent">
            <input type="checkbox" checked={pkg.auto_deduct} onChange={(e) => upd({ auto_deduct: (e.target as HTMLInputElement).checked })} />
            <span>{t("Списувати автоматично, коли клієнт завершує тренування")}</span>
          </label>
          <button class="link small" onClick={() => setCreating(true)}>
            + {t("Новий пакет")}
          </button>
        </div>
      ) : (
        <button class="btn ghost wide" onClick={() => setCreating(true)}>
          🎟 {t("Пакет занять")}
        </button>
      )}
      {creating && (
        <PackageSheet
          linkId={props.linkId}
          last={pkg || undefined}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            setN(n + 1);
          }}
        />
      )}
    </div>
  );
}

function PackageSheet(props: { linkId: string; last?: Package; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(props.last?.title || '');
  const [total, setTotal] = useState(props.last ? String(props.last.total) : '12');
  const [auto, setAuto] = useState(props.last ? props.last.auto_deduct : true);
  const [busy, setBusy] = useState(false);
  async function save() {
    const n = parseInt(total);
    if (!(n >= 1 && n <= 500)) return toast(t("Вкажіть кількість занять."));
    setBusy(true);
    const { error } = await sb.from('packages').insert({ link_id: props.linkId, title: title.trim(), total: n, auto_deduct: auto });
    setBusy(false);
    if (error) return toast(errText(error));
    toast(t("Пакет створено"));
    props.onSaved();
  }
  return (
    <Sheet title={t("Новий пакет занять")} onClose={props.onClose}>
      <div class="form">
        {props.last && <p class="muted small">{t("Поточний пакет закриється, залишок у ньому не перенесеться.")}</p>}
        <label>
          {t("Кількість занять")}
          <input inputMode="numeric" value={total} onInput={(e) => setTotal((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          {t("Назва (необов'язково)")}
          <input placeholder={t("Напр.: 12 персональних тренувань")} maxLength={80} value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
        </label>
        <label class="consent">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto((e.target as HTMLInputElement).checked)} />
          <span>{t("Списувати автоматично, коли клієнт завершує тренування")}</span>
        </label>
        <button class="btn" disabled={busy} onClick={save}>
          {busy ? t("Зберігаємо…") : t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

// Клієнт: скільки занять лишилось.
export function ClientPackages(props: { linkIds: string[] }) {
  const [items, setItems] = useState<Package[]>([]);
  useEffect(() => {
    if (!props.linkIds.length) return;
    sb.from('packages')
      .select('*')
      .in('link_id', props.linkIds)
      .eq('active', true)
      .then(({ data }) => setItems((data || []) as Package[]));
  }, [props.linkIds.join(',')]);
  return (
    <>
      {items.map((p) => (
        <div class={'card pkg mini' + (pkgLeft(p) <= 1 ? ' low' : '')}>
          <b>🎟 {t("Залишилось {left} з {total} занять", { left: pkgLeft(p), total: p.total })}</b>
          {p.title && <span class="muted small"> · {p.title}</span>}
        </div>
      ))}
    </>
  );
}
