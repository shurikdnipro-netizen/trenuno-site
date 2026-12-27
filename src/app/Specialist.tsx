// Кабінет фахівця: клієнти, запрошення, картка клієнта (чат, програма, меню, прогрес), стрічка звітів.
import { useEffect, useState } from 'preact/hooks';
import { Chat } from './Chat';
import { api, errText, firstName, notify, pushState, sb, whenLabel, type Check, type FoodLog, type Link, type Package, type Payment, type Plan, type Profile as P, type Weight } from './lib';
import { MealView, PlanEditor, WorkoutView } from './Plans';
import { InstallHint, Profile } from './Profile';
import { ClientInfoCard } from './About';
import { SpecOverview } from './SpecOverview';
import { WorkoutSection } from './WorkoutStats';
import { MeasuresPanel } from './Measures';
import { FormsPanel } from './Forms';
import { FoodDiary, mealLabel, WeightPanel } from './Tracking';
import { fmtMoney, PackagePanel, payStatus, PaymentsPanel, pkgLeft, TariffPanel } from './Payments';
import { Avatar, Empty, go, Icon, Photo, Sheet, Spinner, toast, useHash } from './ui';
import { locale, t } from './i18n';
import { native } from './platform';
import { ReportButton } from './Safety';

interface ClientRow {
  link: Link;
  client: P;
  last?: { body: string; at: string; mine: boolean };
  unread: number;
  pay?: Payment;
  // нове після того, як фахівець востаннє відкривав картку клієнта
  upd: { food: number; weight: number; done: number };
}

function useClients(me: P, tick: number) {
  const [rows, setRows] = useState<ClientRow[] | null>(null);
  useEffect(() => {
    (async () => {
      const { data: links } = await sb.from('links').select('*').eq('specialist_id', me.id).order('created_at', { ascending: false });
      const ls = (links || []) as Link[];
      if (!ls.length) return setRows([]);
      const ids = ls.map((l) => l.client_id);
      const since = new Date(Date.now() - 14 * 864e5).toISOString();
      const [{ data: profs }, { data: msgs }, { data: pays }, { data: fl }, { data: wl }, { data: cl }] = await Promise.all([
        sb.from('profiles').select('*').in('id', ids),
        sb.from('messages').select('link_id,sender_id,body,photo_path,created_at,read_at').in('link_id', ls.map((l) => l.id)).order('created_at', { ascending: false }).limit(500),
        sb.from('payments').select('*').in('link_id', ls.map((l) => l.id)).is('paid_at', null).order('due_date'),
        sb.from('food_logs').select('client_id,created_at').in('client_id', ids).gte('created_at', since).limit(1000),
        sb.from('weights').select('client_id,created_at').in('client_id', ids).gte('created_at', since).limit(500),
        sb.from('checks').select('client_id,created_at').in('client_id', ids).gte('created_at', since).like('item_key', '%:done').limit(500),
      ]);
      const out = ls.map((link) => {
        const client = (profs || []).find((p) => p.id === link.client_id) as P;
        const mm = (msgs || []).filter((m) => m.link_id === link.id);
        const l = mm[0];
        return {
          link,
          client: client || { id: link.client_id, full_name: t("Клієнт"), role: 'client', spec_mode: 'both' },
          last: l ? { body: l.body || t("📷 Фото"), at: l.created_at, mine: l.sender_id === me.id } : undefined,
          unread: mm.filter((m) => m.sender_id !== me.id && !m.read_at).length,
          upd: (() => {
            const from = link.spec_seen_at || link.created_at;
            const n = (xs: { client_id: string; created_at: string }[] | null) => (xs || []).filter((x) => x.client_id === link.client_id && x.created_at > from).length;
            return { food: n(fl), weight: n(wl), done: n(cl) };
          })(),
          pay: (() => {
            const mine = ((pays || []) as Payment[]).filter((p) => p.link_id === link.id);
            return mine.find((p) => p.client_paid_at) || mine[0];
          })(),
        } as ClientRow;
      });
      out.sort((a, b) => (b.last?.at || b.link.created_at).localeCompare(a.last?.at || a.link.created_at));
      setRows(out);
    })();
  }, [me.id, tick]);
  return rows;
}

export function Specialist(props: { me: P; onChanged: () => void }) {
  const { me } = props;
  const route = useHash();
  const [tick, setTick] = useState(0);
  const rows = useClients(me, tick);

  // Нові повідомлення від будь-кого → оновити список і лічильники.
  useEffect(() => {
    const ch = sb
      .channel('spec-inbox')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => setTick((n) => n + 1))
      .subscribe();
    const read = () => setTick((n) => n + 1);
    addEventListener('trenuno-read', read);
    return () => {
      sb.removeChannel(ch);
      removeEventListener('trenuno-read', read);
    };
  }, []);

  const unread = (rows || []).reduce((s, r) => s + r.unread, 0);
  const [section, cid, tab] = route;

  // Посилання зі сповіщення #chat/<link> → картка клієнта.
  if (section === 'chat' && cid && rows) {
    const r = rows.find((x) => x.link.id === cid);
    if (r) go(`client/${r.client.id}/chat`);
  }

  let body;
  if (section === 'client' && cid) {
    const r = rows?.find((x) => x.client.id === cid);
    body = !rows ? <Spinner /> : r ? <ClientCard me={me} row={r} tab={tab || 'overview'} /> : <Empty>{t("Клієнта не знайдено.")}</Empty>;
  } else if (section === 'feed') body = <Feed me={me} rows={rows} />;
  else if (section === 'profile') body = <Profile me={me} onChanged={props.onChanged} />;
  else body = <Clients me={me} rows={rows} onChanged={() => setTick(tick + 1)} />;

  const inCard = section === 'client';
  return (
    <div class={'shell' + (inCard ? ' in-card' : '')}>
      <main>{body}</main>
      {!inCard && (
        <nav class="tabbar">
          <a href="#" class={!section || section === 'clients' ? 'on' : ''}>
            <Icon n="users" />
            {t("Клієнти")}{unread > 0 && <em>{unread}</em>}
          </a>
          <a href="#feed" class={section === 'feed' ? 'on' : ''}>
            <Icon n="feed" />
            {t("Звіти")}
          </a>
          <a href="#profile" class={section === 'profile' ? 'on' : ''}>
            <Icon n="user" />
            {t("Профіль")}
          </a>
        </nav>
      )}
    </div>
  );
}

// ---------- Список клієнтів ----------
const hasUpd = (r: ClientRow) => r.unread > 0 || r.upd.food + r.upd.weight + r.upd.done > 0;

function Clients(props: { me: P; rows: ClientRow[] | null; onChanged: () => void }) {
  const [inviting, setInviting] = useState(false);
  const [filter, setFilter] = useState<'all' | 'upd'>('all');
  return (
    <div class="page">
      <div class="page-hd">
        <h1>{t("Клієнти")}</h1>
        <button class="btn coral" onClick={() => setInviting(true)}>
          <Icon n="plus" /> {t("Запросити")}
        </button>
      </div>
      <InstallHint />
      {props.rows && <FirstSteps me={props.me} rows={props.rows} onInvite={() => setInviting(true)} onChanged={props.onChanged} />}
      {props.rows && props.rows.length > 0 && <Summary rows={props.rows} />}
      {!props.rows ? (
        <Spinner />
      ) : !props.rows.length ? (
        <Empty icon="👋">
          <b>{t("Запросіть першого клієнта")}</b>
          <br />
          {t("Натисніть «Запросити», і ми дамо посилання, яке можна переслати у Viber чи Telegram. Клієнту не потрібні ні пароль, ні реєстрація.")}
        </Empty>
      ) : (
        <div class="list">
          <div class="chips filter">
            <button class={'chip small' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>
              {t("Всі")} {props.rows.length}
            </button>
            <button class={'chip small' + (filter === 'upd' ? ' on' : '')} onClick={() => setFilter('upd')}>
              {t("Є оновлення")} {props.rows.filter(hasUpd).length}
            </button>
          </div>
          {filter === 'upd' && !props.rows.some(hasUpd) && <p class="muted small center">{t("Нових записів від клієнтів немає.")}</p>}
          {props.rows.filter((r) => filter === 'all' || hasUpd(r)).map((r) => (
            <a class="list-row" href={`#client/${r.client.id}/${r.unread ? 'chat' : r.pay && ['marked', 'overdue', 'today'].includes(payStatus(r.pay)) ? 'pay' : 'overview'}`}>
              <Avatar name={r.client.full_name} />
              <div class="grow">
                <div class="row between">
                  <b>
                    {r.client.full_name || t("Без імені")}
                    {r.link.demo && <span class="demo-tag">{t("Демо")}</span>}
                  </b>
                  {r.last && <span class="muted small">{whenLabel(r.last.at)}</span>}
                </div>
                <div class="muted small one-line">{r.last ? (r.last.mine ? t("Ви: ") : '') + r.last.body : t("Приєднався(-лась) ") + whenLabel(r.link.created_at)}</div>
                <PayLine p={r.pay} />
                {hasUpd(r) && (
                  <div class="upd-line">
                    <span>{t("Є оновлення")}</span>
                    {r.unread > 0 && <i title={t("Чат")}>💬</i>}
                    {r.upd.food > 0 && <i title={t("Їжа")}>🍽{r.upd.food > 1 ? r.upd.food : ''}</i>}
                    {r.upd.weight > 0 && <i title={t("Вага")}>⚖️</i>}
                    {r.upd.done > 0 && <i title={t("Тренування")}>🏋️{r.upd.done > 1 ? r.upd.done : ''}</i>}
                  </div>
                )}
              </div>
              {r.unread > 0 && <em class="badge">{r.unread}</em>}
            </a>
          ))}
        </div>
      )}
      <PendingInvites me={props.me} key={String(inviting)} />
      {inviting && (
        <InviteSheet
          me={props.me}
          onClose={() => {
            setInviting(false);
            props.onChanged();
          }}
        />
      )}
    </div>
  );
}

// ---------- Ранкове зведення: хто що записав, хто пропав, хто не заплатив ----------
interface Act { food: number; weight: number; done: number; last: string | null }

function Summary(props: { rows: ClientRow[] }) {
  const [data, setData] = useState<{ act: Record<string, Act>; pk: Package[]; waiting: number } | null>(null);
  const ids = props.rows.map((r) => r.client.id);
  const links = props.rows.map((r) => r.link.id);
  useEffect(() => {
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    Promise.all([
      sb.from('food_logs').select('client_id,created_at,comment').in('client_id', ids).gte('created_at', since).limit(1000),
      sb.from('weights').select('client_id,created_at').in('client_id', ids).gte('created_at', since).limit(500),
      sb.from('checks').select('client_id,created_at').in('client_id', ids).gte('created_at', since).like('item_key', '%:done').limit(500),
      sb.from('messages').select('sender_id,created_at').in('link_id', links).in('sender_id', ids).gte('created_at', since).limit(1000),
      sb.from('packages').select('*').in('link_id', links).eq('active', true),
    ]).then(([f, w, c, m, pk]) => {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      y.setHours(0, 0, 0, 0);
      const from = y.toISOString();
      const act: Record<string, Act> = {};
      const a = (id: string) => (act[id] ||= { food: 0, weight: 0, done: 0, last: null });
      const seen = (id: string, at: string) => {
        const x = a(id);
        if (!x.last || at > x.last) x.last = at;
      };
      let waiting = 0;
      for (const x of f.data || []) {
        seen(x.client_id, x.created_at);
        if (x.created_at >= from) a(x.client_id).food++;
        if (x.created_at >= from && !x.comment) waiting++;
      }
      for (const x of w.data || []) {
        seen(x.client_id, x.created_at);
        if (x.created_at >= from) a(x.client_id).weight++;
      }
      for (const x of c.data || []) {
        seen(x.client_id, x.created_at);
        if (x.created_at >= from) a(x.client_id).done++;
      }
      for (const x of m.data || []) seen(x.sender_id, x.created_at);
      setData({ act, pk: (pk.data || []) as Package[], waiting });
    });
  }, [ids.join(',')]);
  if (!data) return null;

  const days = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
  const nm = (r: ClientRow) => firstName(r.client.full_name) || t("Клієнт");
  const wrote = props.rows.filter((r) => {
    const x = data.act[r.client.id];
    return x && x.food + x.weight + x.done > 0;
  });
  const quiet = props.rows
    .filter((r) => days(r.link.created_at) >= 3)
    .map((r) => ({ r, last: data.act[r.client.id]?.last || null }))
    .filter((x) => !x.last || days(x.last) >= 3)
    .sort((a, b) => (a.last || '').localeCompare(b.last || ''));
  const pay = props.rows.filter((r) => r.pay && ['marked', 'overdue', 'today'].includes(payStatus(r.pay)));
  const low = props.rows
    .map((r) => ({ r, p: data.pk.find((p) => p.link_id === r.link.id) }))
    .filter((x) => x.p && pkgLeft(x.p) <= 1);
  const empty = !wrote.length && !quiet.length && !pay.length && !low.length && !data.waiting;

  return (
    <div class="card summary">
      <div class="row between">
        <b>☀️ {t("Зведення")}</b>
        <span class="muted small">{t("вчора й сьогодні")}</span>
      </div>
      {empty && <p class="muted small">{t("Усе спокійно: нових звітів поки немає, боргів і закінчених пакетів теж.")}</p>}
      {wrote.length > 0 && (
        <div class="sum-sec">
          <div class="sum-hd">{t("Записали")}</div>
          {wrote.map((r) => {
            const x = data.act[r.client.id];
            return (
              <a class="sum-row" href={`#client/${r.client.id}/${x.food ? 'food' : x.done ? 'workout' : 'progress'}`}>
                <b>{nm(r)}</b>
                <span>
                  {x.food > 0 && `🍽 ${x.food} `}
                  {x.weight > 0 && '⚖️ '}
                  {x.done > 0 && `✅ ${x.done > 1 ? x.done : ''}`}
                </span>
              </a>
            );
          })}
          {data.waiting > 0 && (
            <a class="sum-row" href="#feed">
              <span class="coral-t">{t("Чекають коментаря: {n}", { n: data.waiting })}</span>
              <span>→</span>
            </a>
          )}
        </div>
      )}
      {quiet.length > 0 && (
        <div class="sum-sec">
          <div class="sum-hd">{t("Давно без звітів")}</div>
          {quiet.map(({ r, last }) => (
            <a class="sum-row" href={`#client/${r.client.id}/chat`}>
              <b>{nm(r)}</b>
              <span class="muted">{last ? t("{n} дн. тому", { n: days(last) }) : t("ще жодного звіту")}</span>
            </a>
          ))}
        </div>
      )}
      {pay.length > 0 && (
        <div class="sum-sec">
          <div class="sum-hd">{t("Оплата")}</div>
          {pay.map((r) => {
            const st = payStatus(r.pay!);
            return (
              <a class="sum-row" href={`#client/${r.client.id}/pay`}>
                <b>{nm(r)}</b>
                <span class={st === 'marked' ? 'teal-t' : 'coral-t'}>
                  {st === 'marked' ? t("відмітив(-ла) {sum}", { sum: fmtMoney(r.pay!) }) : st === 'today' ? t("сьогодні {sum}", { sum: fmtMoney(r.pay!) }) : t("прострочено {sum}", { sum: fmtMoney(r.pay!) })}
                </span>
              </a>
            );
          })}
        </div>
      )}
      {low.length > 0 && (
        <div class="sum-sec">
          <div class="sum-hd">{t("Пакет закінчується")}</div>
          {low.map(({ r, p }) => (
            <a class="sum-row" href={`#client/${r.client.id}/pay`}>
              <b>{nm(r)}</b>
              <span class="coral-t">{pkgLeft(p!) === 0 ? t("занять не лишилось") : t("лишилось 1 заняття")}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

// Рядок про оплату в списку клієнтів: лише коли треба щось зробити.
function PayLine(props: { p?: Payment }) {
  const p = props.p;
  if (!p) return null;
  const s = payStatus(p);
  if (s === 'marked') return <div class="pay-line marked">💳 {t("Клієнт відмітив оплату {sum}", { sum: fmtMoney(p) })}</div>;
  if (s === 'overdue') return <div class="pay-line late">💳 {t("Оплата {sum} прострочена", { sum: fmtMoney(p) })}</div>;
  if (s === 'today') return <div class="pay-line late">💳 {t("Сьогодні оплата {sum}", { sum: fmtMoney(p) })}</div>;
  return null;
}

function inviteText(me: P, code: string) {
  const url = `https://trenuno.com/j/${code}`;
  const who = me.spec_mode === 'nutri' ? t("харчування") : me.spec_mode === 'trainer' ? t("тренування") : t("тренування і харчування");
  return {
    url,
    text: t("Привіт! Це {name}. Тепер ведемо {who} в застосунку Trenuno: програма, меню і чат в одному місці. Відкрийте посилання, пароль не потрібен: {url}", { name: firstName(me.full_name), who, url }),
  };
}

function InviteSheet(props: { me: P; onClose: () => void }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    const { data, error } = await sb.rpc('create_invite', { p_client_name: name.trim() });
    setBusy(false);
    if (error) toast(errText(error));
    else setCode(data as string);
  }
  const inv = code ? inviteText(props.me, code) : null;
  return (
    <Sheet title={t("Запросити клієнта")} onClose={props.onClose}>
      {!inv ? (
        <div class="form">
          <label>
            {t("Ім'я клієнта")}
            <input value={name} placeholder={t("Наприклад, Олена Коваль")} onInput={(e) => setName((e.target as HTMLInputElement).value)} autoFocus />
          </label>
          <p class="muted small">{t("Ми створимо особисте посилання. Клієнт відкриє його на телефоні й одразу потрапить до вас, без пароля.")}</p>
          <button class="btn" disabled={busy} onClick={create}>
            {busy ? t("Створюємо…") : t("Створити запрошення")}
          </button>
        </div>
      ) : (
        <div class="form">
          <div class="invite-code">{code}</div>
          <p class="center">
            <a href={inv.url} target="_blank" rel="noopener">
              {inv.url.replace('https://', '')}
            </a>
          </p>
          <textarea rows={4} readOnly value={inv.text} />
          <div class="share-grid">
            <a class="btn" href={`viber://forward?text=${encodeURIComponent(inv.text)}`}>
              Viber
            </a>
            <a class="btn" href={`https://t.me/share/url?url=${encodeURIComponent(inv.url)}&text=${encodeURIComponent(inv.text.replace(inv.url, '').trim())}`} target="_blank" rel="noopener">
              Telegram
            </a>
            <button
              class="btn ghost"
              onClick={async () => {
                await navigator.clipboard.writeText(inv.text);
                toast(t("Скопійовано"));
              }}
            >
              <Icon n="copy" size={18} /> {t("Копіювати")}
            </button>
            {(native || 'share' in navigator) && (
              <button class="btn ghost" onClick={() => (native ? native.share(inv.text) : navigator.share({ text: inv.text })).catch(() => {})}>
                <Icon n="share" size={18} /> {t("Інше")}
              </button>
            )}
          </div>
          <p class="muted small">{t("Код діє 30 днів і лише для однієї людини. Якщо клієнт уже має Trenuno, він може ввести код у Профілі.")}</p>
        </div>
      )}
    </Sheet>
  );
}

function PendingInvites(props: { me: P }) {
  const [items, setItems] = useState<{ code: string; client_name: string; created_at: string }[]>([]);
  const [n, setN] = useState(0);
  useEffect(() => {
    sb.from('invites')
      .select('code,client_name,created_at')
      .eq('specialist_id', props.me.id)
      .is('used_by', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .then(({ data }) => setItems(data || []));
  }, [n]);
  const [show, setShow] = useState<string | null>(null);
  if (!items.length) return null;
  return (
    <div class="card">
      <b>{t("Чекаємо, поки приєднаються")}</b>
      {items.map((i) => (
        <div class="row between inv-row">
          <span>
            {i.client_name || t("Без імені")} · <code>{i.code}</code>
          </span>
          <span class="row">
            <button class="link small" onClick={() => setShow(i.code)}>
              {t("Надіслати ще раз")}
            </button>
            <button
              class="icon-btn"
              aria-label={t("Скасувати запрошення")}
              onClick={async () => {
                if (!confirm(t("Скасувати це запрошення?"))) return;
                await sb.from('invites').delete().eq('code', i.code);
                setN(n + 1);
              }}
            >
              <Icon n="trash" size={16} />
            </button>
          </span>
        </div>
      ))}
      {show && (
        <Sheet title={t("Запрошення")} onClose={() => setShow(null)}>
          <ShareBlock me={props.me} code={show} />
        </Sheet>
      )}
    </div>
  );
}

function ShareBlock(props: { me: P; code: string }) {
  const inv = inviteText(props.me, props.code);
  return (
    <div class="form">
      <div class="invite-code">{props.code}</div>
      <textarea rows={4} readOnly value={inv.text} />
      <div class="share-grid">
        <a class="btn" href={`viber://forward?text=${encodeURIComponent(inv.text)}`}>
          Viber
        </a>
        <a class="btn" href={`https://t.me/share/url?url=${encodeURIComponent(inv.url)}&text=${encodeURIComponent(inv.text.replace(inv.url, '').trim())}`} target="_blank" rel="noopener">
          Telegram
        </a>
        <button
          class="btn ghost"
          onClick={async () => {
            await navigator.clipboard.writeText(inv.text);
            toast(t("Скопійовано"));
          }}
        >
          {t("Копіювати")}
        </button>
      </div>
    </div>
  );
}

// ---------- Картка клієнта ----------
const TAB_IC: Record<string, string> = { overview: '👤', chat: '💬', workout: '🏋️', food: '🍽', progress: '📈', forms: '📋', pay: '💳' };

// Вік, зріст і остання вага під ім'ям клієнта.
function ClientFacts(props: { clientId: string }) {
  const [line, setLine] = useState('');
  useEffect(() => {
    Promise.all([
      sb.from('client_info').select('birth_year,height_cm').eq('client_id', props.clientId).maybeSingle(),
      sb.from('weights').select('kg').eq('client_id', props.clientId).order('created_at', { ascending: false }).limit(1),
    ]).then(([i, w]) => {
      const by = i.data?.birth_year;
      const parts = [
        by ? t("{n} р.", { n: new Date().getFullYear() - by }) : '',
        i.data?.height_cm ? `${i.data.height_cm} ${t("см")}` : '',
        w.data?.[0] ? `${Number(w.data[0].kg).toLocaleString(locale())} ${t("кг")}` : '',
      ].filter(Boolean);
      setLine(parts.join(' · '));
    });
  }, [props.clientId]);
  return line ? <span class="muted small one-line">{line}</span> : null;
}
function ClientCard(props: { me: P; row: ClientRow; tab: string }) {
  const { me, row } = props;
  useEffect(() => {
    sb.rpc('mark_client_seen', { p_link: row.link.id }).then(() => dispatchEvent(new Event('trenuno-read')));
  }, [row.link.id]);
  const mode = me.spec_mode;
  const tabs: [string, string][] = [['overview', t("Огляд")], ['chat', t("Чат")]];
  if (mode !== 'nutri') tabs.push(['workout', t("Тренування")]);
  if (mode !== 'trainer') tabs.push(['food', t("Харчування")]);
  tabs.push(['progress', t("Прогрес")], ['forms', t("Анкети")], ['pay', t("Оплата")]);
  const tab = tabs.some(([k]) => k === props.tab) ? props.tab : 'overview';
  const base = `#client/${row.client.id}/`;
  return (
    <div class="card-page">
      <header class="card-hd">
        <a href="#" class="icon-btn" aria-label={t("Назад")}>
          <Icon n="back" />
        </a>
        <Avatar name={row.client.full_name} size={36} />
        <div class="grow card-who">
          <b class="one-line">
            {row.client.full_name || t("Клієнт")}
            {row.link.demo && <span class="demo-tag">{t("Демо")}</span>}
          </b>
          <ClientFacts clientId={row.client.id} />
        </div>
        <ReportButton linkId={row.link.id} name={row.client.full_name || t("Клієнт")} />
        <ClientMenu row={row} />
      </header>
      <nav class="tiles-nav" style={{ gridTemplateColumns: `repeat(${tabs.length > 5 ? Math.ceil(tabs.length / 2) : tabs.length}, 1fr)` }}>
        {tabs.map(([k, l]) => {
          const n = k === 'chat' ? row.unread : k === 'food' ? row.upd.food : k === 'progress' ? row.upd.weight : k === 'workout' ? row.upd.done : 0;
          const warn = k === 'pay' && row.pay && ['marked', 'overdue', 'today'].includes(payStatus(row.pay));
          return (
            <a href={base + k} class={k === tab ? 'on' : ''}>
              <span class="tn-ic">{TAB_IC[k]}</span>
              <span class="tn-l">{l}</span>
              {n > 0 && <em>{n}</em>}
              {warn && <em>!</em>}
            </a>
          );
        })}
      </nav>
      {tab === 'overview' && <SpecOverview link={row.link} client={row.client} />}
      {tab === 'chat' && <Chat linkId={row.link.id} clientId={row.client.id} meId={me.id} otherName={firstName(row.client.full_name)} />}
      {tab === 'workout' && <WorkoutSection row={row} program={<PlansTab row={row} kind="workout" />} />}
      {tab === 'food' && (
        <div class="page">
          <PlansTab row={row} kind="meal" />
          <h2 class="sec">{t("Щоденник харчування")}</h2>
          <FoodDiary clientId={row.client.id} asSpecialist />
        </div>
      )}
      {tab === 'pay' && (
        <div class="page">
          <TariffPanel linkId={row.link.id} />
          <PackagePanel linkId={row.link.id} />
          <PaymentsPanel linkId={row.link.id} clientName={row.client.full_name} />
        </div>
      )}
      {tab === 'forms' && (
        <div class="page">
          <FormsPanel row={row} />
        </div>
      )}
      {tab === 'progress' && (
        <div class="page">
          <ClientInfoCard clientId={row.client.id} />
          <MeasuresPanel clientId={row.client.id} asSpecialist linkId={row.link.id} clientName={row.client.full_name} />
          <WeightPanel clientId={row.client.id} asSpecialist />
        </div>
      )}
    </div>
  );
}

function ClientMenu(props: { row: ClientRow }) {
  return (
    <button
      class="icon-btn"
      aria-label={t("Видалити клієнта")}
      title={t("Видалити клієнта")}
      onClick={async () => {
        if (props.row.link.demo) {
          if (!confirm(t("Видалити демо-клієнта? Його вигадані дані зникнуть."))) return;
          try {
            await api('demo', { remove: true });
            go('');
            location.reload();
          } catch (e) {
            toast(errText(e));
          }
          return;
        }
        if (!confirm(t("Від'єднати {name}? Чат, програми й меню для нього буде видалено.", { name: props.row.client.full_name || t("клієнта") }))) return;
        const { error } = await sb.from('links').delete().eq('id', props.row.link.id);
        if (error) toast(errText(error));
        else {
          go('');
          location.reload();
        }
      }}
    >
      <Icon n="trash" size={18} />
    </button>
  );
}

function PlansTab(props: { row: ClientRow; kind: 'workout' | 'meal' }) {
  const isW = props.kind === 'workout';
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  const [picking, setPicking] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    sb.from('plans')
      .select('*')
      .eq('link_id', props.row.link.id)
      .eq('kind', props.kind)
      .order('created_at', { ascending: false })
      .then(({ data }) => setPlans((data || []) as Plan[]));
  }, [props.row.link.id, n]);
  if (!plans) return <Spinner />;
  const active = plans.find((p) => p.active);
  const old = plans.filter((p) => !p.active);
  return (
    <div>
      {isW && <PerWeek row={props.row} />}
      <div class="plans-hd">
        <h2 class="sec">{isW ? t("Програма тренувань") : t("Меню")}</h2>
        <div class="row">
          {active && (
            <button class="btn small ghost" onClick={() => setEditing(active)}>
              <Icon n="edit" size={16} /> {t("Змінити")}
            </button>
          )}
          <button class="btn small" onClick={() => setEditing('new')}>
            <Icon n="plus" size={16} /> {active ? t("Нова") : isW ? t("Створити програму") : t("Створити меню")}
          </button>
        </div>
      </div>
      <div class="row tpl-row">
        <button class="btn small ghost" onClick={() => setPicking(true)}>
          📚 {t("З бібліотеки шаблонів")}
        </button>
        {active && (
          <button
            class="btn small ghost"
            onClick={async () => {
              const title = prompt(t("Назва шаблону"), active.title || '');
              if (title === null) return;
              const { data: u } = await sb.auth.getUser();
              const { error } = await sb.from('templates').insert({ specialist_id: u.user!.id, kind: props.kind, title: title.trim().slice(0, 120), data: active.data });
              toast(error ? errText(error) : t("Збережено в бібліотеку"));
            }}
          >
            ⭐ {t("Зберегти як шаблон")}
          </button>
        )}
      </div>
      {active ? (
        isW ? (
          <WorkoutView plan={active} clientId={props.row.client.id} editable={false} />
        ) : (
          <MealView plan={active} clientId={props.row.client.id} editable={false} />
        )
      ) : (
        <Empty icon={isW ? '🏋️' : '🥗'}>
          {isW ? t("Програми ще немає. Вставте текст чи файл Word, і ми розкладемо його по днях і вправах.") : t("Меню ще немає. Вставте текст чи файл Word, і ми розкладемо його по прийомах їжі.")}
        </Empty>
      )}
      {old.length > 0 && (
        <details class="archive">
          <summary>{t("Історія (")}{old.length})</summary>
          {old.map((p) => (
            <div class="row between">
              <span>
                {p.title} <span class="muted small">· {new Date(p.created_at).toLocaleDateString(locale())}</span>
              </span>
              <button
                class="link small"
                onClick={async () => {
                  await sb.from('plans').update({ active: false }).eq('link_id', props.row.link.id).eq('kind', props.kind);
                  await sb.from('plans').update({ active: true }).eq('id', p.id);
                  setN(n + 1);
                }}
              >
                {t("Повторити")}
              </button>
            </div>
          ))}
        </details>
      )}
      {picking && (
        <TemplatePicker
          kind={props.kind}
          linkId={props.row.link.id}
          clientName={firstName(props.row.client.full_name)}
          onClose={() => setPicking(false)}
          onUsed={() => {
            setPicking(false);
            setN(n + 1);
          }}
        />
      )}
      {editing && (
        <PlanEditor
          linkId={props.row.link.id}
          kind={props.kind}
          plan={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setN(n + 1);
          }}
        />
      )}
    </div>
  );
}

// Скільки тренувань на тиждень домовились і скільки виконано цього тижня.
function PerWeek(props: { row: ClientRow }) {
  const [n, setN] = useState<number | null>(props.row.link.per_week ?? null);
  const [done, setDone] = useState<number | null>(null);
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // понеділок
    sb.from('checks')
      .select('day')
      .eq('client_id', props.row.client.id)
      .like('item_key', '%:done')
      .gte('created_at', d.toISOString())
      .then(({ data }) => setDone(new Set((data || []).map((x) => x.day)).size));
  }, [props.row.client.id]);
  async function save(v: number | null) {
    const { error } = await sb.rpc('set_per_week', { p_link: props.row.link.id, p_n: v });
    if (error) return toast(errText(error));
    setN(v);
    props.row.link.per_week = v;
    setEdit(false);
  }
  return (
    <>
      <button class="card per-week" onClick={() => setEdit(true)}>
        <span class="grow">
          <b>{t("Тренувань на тиждень")}</b>
          <span class="muted small">
            {n ? t("Цього тижня виконано {d} з {n}", { d: done ?? '…', n }) : t("Скільки тренувань домовились")}
          </span>
        </span>
        <span class={n ? 'pw-n' : 'teal-t'}>{n ? `${done ?? '…'} / ${n}` : t("Вказати")}</span>
      </button>
      {edit && (
        <Sheet title={t("Тренувань на тиждень")} onClose={() => setEdit(false)}>
          <div class="chips pw-chips">
            {[1, 2, 3, 4, 5, 6, 7].map((v) => (
              <button class={'chip' + (n === v ? ' on' : '')} onClick={() => save(v)}>
                {v}
              </button>
            ))}
          </div>
          {n && (
            <button class="link" onClick={() => save(null)}>
              {t("Не вказувати")}
            </button>
          )}
        </Sheet>
      )}
    </>
  );
}

// Бібліотека шаблонів фахівця: видати клієнту готову програму чи меню.
function TemplatePicker(props: { kind: 'workout' | 'meal'; linkId: string; clientName: string; onClose: () => void; onUsed: () => void }) {
  const [list, setList] = useState<{ id: string; title: string; data: unknown; created_at: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    sb.from('templates').select('id,title,data,created_at').eq('kind', props.kind).order('created_at', { ascending: false }).then(({ data }) => setList(data || []));
  useEffect(() => {
    load();
  }, []);
  async function use(tp: { title: string; data: unknown }) {
    setBusy(true);
    await sb.from('plans').update({ active: false }).eq('link_id', props.linkId).eq('kind', props.kind);
    const { data, error } = await sb.from('plans').insert({ link_id: props.linkId, kind: props.kind, title: tp.title, data: tp.data, active: true }).select('id').single();
    setBusy(false);
    if (error) return toast(errText(error));
    notify('plan', data.id);
    toast(t("Видано: {name}", { name: props.clientName }));
    props.onUsed();
  }
  return (
    <Sheet title={t("Бібліотека шаблонів")} onClose={props.onClose}>
      {!list ? (
        <Spinner />
      ) : !list.length ? (
        <p class="muted">{t("Тут поки порожньо. Відкрийте програму чи меню будь-якого клієнта і натисніть «Зберегти як шаблон», щоб потім видавати їх іншим одним дотиком.")}</p>
      ) : (
        <div class="tpl-list">
          {list.map((tp) => (
            <div class="row between tpl-item">
              <span class="grow">
                <b>{tp.title || t("Без назви")}</b>
                <span class="muted small"> · {new Date(tp.created_at).toLocaleDateString(locale())}</span>
              </span>
              <button class="btn small" disabled={busy} onClick={() => use(tp)}>
                {t("Видати")}
              </button>
              <button
                class="icon-btn"
                aria-label={t("Видалити шаблон")}
                onClick={async () => {
                  if (!confirm(t("Видалити шаблон «{name}»? Клієнтів, яким його видано, це не зачепить.", { name: tp.title }))) return;
                  await sb.from('templates').delete().eq('id', tp.id);
                  load();
                }}
              >
                <Icon n="trash" size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

// ---------- Стрічка звітів: тарілки, вага, тренування всіх клієнтів ----------
type FeedItem =
  | { kind: 'food'; at: string; client: string; f: FoodLog }
  | { kind: 'weight'; at: string; client: string; w: Weight }
  | { kind: 'done'; at: string; client: string; c: Check };

function Feed(props: { me: P; rows: ClientRow[] | null }) {
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'food' | 'weight' | 'done'>('all');
  useEffect(() => {
    if (!props.rows) return;
    const ids = props.rows.map((r) => r.client.id);
    if (!ids.length) return setItems([]);
    const since = new Date(Date.now() - 7 * 864e5).toISOString();
    Promise.all([
      sb.from('food_logs').select('*').in('client_id', ids).gte('created_at', since).order('created_at', { ascending: false }).limit(100),
      sb.from('weights').select('*').in('client_id', ids).gte('created_at', since).order('created_at', { ascending: false }).limit(100),
      sb.from('checks').select('*').in('client_id', ids).gte('created_at', since).like('item_key', '%:done').order('created_at', { ascending: false }).limit(100),
    ]).then(([f, w, c]) => {
      const out: FeedItem[] = [
        ...((f.data || []) as FoodLog[]).map((x) => ({ kind: 'food' as const, at: x.created_at, client: x.client_id, f: x })),
        ...((w.data || []) as Weight[]).map((x) => ({ kind: 'weight' as const, at: x.created_at, client: x.client_id, w: x })),
        ...((c.data || []) as Check[]).map((x) => ({ kind: 'done' as const, at: x.created_at, client: x.client_id, c: x })),
      ];
      out.sort((a, b) => b.at.localeCompare(a.at));
      setItems(out);
    });
  }, [props.rows?.length]);
  const nameOf = (id: string) => props.rows?.find((r) => r.client.id === id)?.client.full_name || t("Клієнт");
  const shown = (items || []).filter((i) => filter === 'all' || i.kind === filter);
  return (
    <div class="page">
      <h1>{t("Звіти за тиждень")}</h1>
      <div class="chips">
        {(
          [
            ['all', t("Усе")],
            ['food', t("🍽 Тарілки")],
            ['weight', t("⚖️ Вага")],
            ['done', t("✅ Тренування")],
          ] as const
        ).map(([k, l]) => (
          <button class={'chip' + (filter === k ? ' on' : '')} onClick={() => setFilter(k)}>
            {l}
          </button>
        ))}
      </div>
      {!items ? (
        <Spinner />
      ) : !shown.length ? (
        <Empty icon="📋">{t("Тут з'являться фото тарілок, вага й виконані тренування ваших клієнтів.")}</Empty>
      ) : (
        <div class="feed">
          {shown.map((i) => (
            <a class="feed-row" href={`#client/${i.client}/${i.kind === 'food' ? 'food' : i.kind === 'weight' ? 'progress' : 'workout'}`}>
              <Avatar name={nameOf(i.client)} size={36} />
              <div class="grow">
                <div class="row between">
                  <b>{nameOf(i.client)}</b>
                  <span class="muted small">{whenLabel(i.at)}</span>
                </div>
                {i.kind === 'food' && (
                  <div>
                    🍽 {mealLabel(i.f.meal)}
                    {i.f.kcal && <span class="muted"> · ≈ {i.f.kcal.total.kcal} {t("ккал")}</span>}
                    {i.f.note && <span class="muted"> · {i.f.note}</span>}
                    {i.f.comment ? <span class="ok small"> {t("· прокоментовано")}</span> : <span class="coral-t small"> {t("· чекає коментаря")}</span>}
                  </div>
                )}
                {i.kind === 'weight' && <div>⚖️ {i.w.kg} {t("кг")}</div>}
                {i.kind === 'done' && <div>{t("✅ Виконав(-ла) тренування")}</div>}
              </div>
              {i.kind === 'food' && <Photo path={i.f.photo_path} class="thumb" onOpen={() => go(`client/${i.client}/food`)} />}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- Перші кроки для нового фахівця ----------
function FirstSteps(props: { me: P; rows: ClientRow[]; onInvite: () => void; onChanged: () => void }) {
  const [hidden, setHidden] = useState(() => localStorage.getItem('trenuno-steps-hidden') === '1');
  const [open, setOpen] = useState(false);
  const [plans, setPlans] = useState<number | null>(null);
  const [notif, setNotif] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const links = props.rows.map((r) => r.link.id);
  useEffect(() => {
    if (hidden) return;
    (links.length ? sb.from('plans').select('id', { count: 'exact', head: true }).in('link_id', links) : Promise.resolve({ count: 0 })).then((r) => setPlans(r.count || 0));
    Promise.all([pushState(), sb.from('tg_links').select('chat_id').eq('user_id', props.me.id).maybeSingle()]).then(([p, tg]) => setNotif(p === 'on' || !!tg.data?.chat_id));
  }, [links.join(','), hidden]);
  if (hidden || plans === null || notif === null) return null;

  const real = props.rows.filter((r) => !r.link.demo);
  const demo = props.rows.find((r) => r.link.demo);
  const steps: { done: boolean; label: string; action: () => void; btn: string }[] = [
    { done: real.length > 0, label: t("Запросіть першого клієнта"), btn: t("Запросити"), action: props.onInvite },
    {
      done: !!demo || localStorage.getItem('trenuno-demo-seen') === '1',
      label: t("Подивіться демо-клієнта з прикладом звітів"),
      btn: t("Додати демо"),
      action: async () => {
        setBusy(true);
        try {
          const r = await api<{ client_id: string }>('demo');
          localStorage.setItem('trenuno-demo-seen', '1');
          props.onChanged();
          go(`client/${r.client_id}/progress`);
        } catch (e) {
          toast(errText(e));
        }
        setBusy(false);
      },
    },
    {
      done: plans > 0,
      label: props.me.spec_mode === 'nutri' ? t("Складіть перше меню") : props.me.spec_mode === 'trainer' ? t("Складіть першу програму") : t("Складіть першу програму або меню"),
      btn: t("Відкрити клієнта"),
      action: () => {
        const r = real[0] || demo;
        if (r) go(`client/${r.client.id}/${props.me.spec_mode === 'nutri' ? 'food' : 'workout'}`);
        else toast(t("Спершу запросіть клієнта або додайте демо."));
      },
    },
    { done: notif, label: t("Увімкніть сповіщення, щоб не пропускати звіти"), btn: t("Налаштувати"), action: () => go('profile') },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done)!;
  return (
    <div class="card steps">
      <button class="steps-hd" onClick={() => setOpen(!open)}>
        <b class="grow">{t("Перші кроки")}</b>
        <span class="muted small">
          {done} / {steps.length}
        </span>
        <span class={'chev' + (open ? ' up' : '')}>⌄</span>
      </button>
      <div class="steps-bar">
        {steps.map((s) => (
          <i class={s.done ? 'on' : ''} />
        ))}
      </div>
      {!open ? (
        <div class="row between">
          <span class="small">
            <span class="muted">{t("Далі:")}</span> <b>{next.label}</b>
          </span>
          <button class="btn small" disabled={busy} onClick={next.action}>
            {next.btn}
          </button>
        </div>
      ) : (
        <>
          {steps.map((s) => (
            <div class={'step' + (s.done ? ' done' : '')}>
              <span class="step-ic">{s.done ? '✓' : ''}</span>
              <span class="grow">{s.label}</span>
              {!s.done && (
                <button class="btn small ghost" disabled={busy} onClick={s.action}>
                  {s.btn}
                </button>
              )}
            </div>
          ))}
          <button
            class="link"
            onClick={() => {
              localStorage.setItem('trenuno-steps-hidden', '1');
              setHidden(true);
            }}
          >
            {t("Сховати перші кроки")}
          </button>
        </>
      )}
    </div>
  );
}
