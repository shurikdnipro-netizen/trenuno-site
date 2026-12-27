// Кабінет фахівця: клієнти, запрошення, картка клієнта (чат, програма, меню, прогрес), стрічка звітів.
import { useEffect, useState } from 'preact/hooks';
import { Chat } from './Chat';
import { errText, firstName, sb, whenLabel, type Check, type FoodLog, type Link, type Package, type Payment, type Plan, type Profile as P, type Weight } from './lib';
import { MealView, PlanEditor, WorkoutView } from './Plans';
import { InstallHint, Profile } from './Profile';
import { ClientInfoCard } from './About';
import { FoodDiary, mealLabel, WeightPanel } from './Tracking';
import { fmtMoney, PackagePanel, payStatus, PaymentsPanel, pkgLeft } from './Payments';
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
}

function useClients(me: P, tick: number) {
  const [rows, setRows] = useState<ClientRow[] | null>(null);
  useEffect(() => {
    (async () => {
      const { data: links } = await sb.from('links').select('*').eq('specialist_id', me.id).order('created_at', { ascending: false });
      const ls = (links || []) as Link[];
      if (!ls.length) return setRows([]);
      const ids = ls.map((l) => l.client_id);
      const [{ data: profs }, { data: msgs }, { data: pays }] = await Promise.all([
        sb.from('profiles').select('*').in('id', ids),
        sb.from('messages').select('link_id,sender_id,body,photo_path,created_at,read_at').in('link_id', ls.map((l) => l.id)).order('created_at', { ascending: false }).limit(500),
        sb.from('payments').select('*').in('link_id', ls.map((l) => l.id)).is('paid_at', null).order('due_date'),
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
    body = !rows ? <Spinner /> : r ? <ClientCard me={me} row={r} tab={tab || 'chat'} /> : <Empty>{t("Клієнта не знайдено.")}</Empty>;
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
function Clients(props: { me: P; rows: ClientRow[] | null; onChanged: () => void }) {
  const [inviting, setInviting] = useState(false);
  return (
    <div class="page">
      <div class="page-hd">
        <h1>{t("Клієнти")}</h1>
        <button class="btn coral" onClick={() => setInviting(true)}>
          <Icon n="plus" /> {t("Запросити")}
        </button>
      </div>
      <InstallHint />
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
          {props.rows.map((r) => (
            <a class="list-row" href={`#client/${r.client.id}/${r.pay && !r.unread && ['marked', 'overdue', 'today'].includes(payStatus(r.pay)) ? 'pay' : 'chat'}`}>
              <Avatar name={r.client.full_name} />
              <div class="grow">
                <div class="row between">
                  <b>{r.client.full_name || t("Без імені")}</b>
                  {r.last && <span class="muted small">{whenLabel(r.last.at)}</span>}
                </div>
                <div class="muted small one-line">{r.last ? (r.last.mine ? t("Ви: ") : '') + r.last.body : t("Приєднався(-лась) ") + whenLabel(r.link.created_at)}</div>
                <PayLine p={r.pay} />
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
              <span class="coral-t">{t("Чекають коментаря: {n} фото", { n: data.waiting })}</span>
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
function ClientCard(props: { me: P; row: ClientRow; tab: string }) {
  const { me, row } = props;
  const mode = me.spec_mode;
  const tabs: [string, string][] = [['chat', t("Чат")]];
  if (mode !== 'nutri') tabs.push(['workout', t("Тренування")]);
  if (mode !== 'trainer') tabs.push(['food', t("Харчування")]);
  tabs.push(['progress', t("Прогрес")], ['pay', t("Оплата")]);
  const tab = tabs.some(([k]) => k === props.tab) ? props.tab : 'chat';
  const base = `#client/${row.client.id}/`;
  return (
    <div class="card-page">
      <header class="card-hd">
        <a href="#" class="icon-btn" aria-label={t("Назад")}>
          <Icon n="back" />
        </a>
        <Avatar name={row.client.full_name} size={36} />
        <b class="grow one-line">{row.client.full_name || t("Клієнт")}</b>
        <ReportButton linkId={row.link.id} name={row.client.full_name || t("Клієнт")} />
        <ClientMenu row={row} />
      </header>
      <nav class="seg">
        {tabs.map(([k, l]) => (
          <a href={base + k} class={k === tab ? 'on' : ''} ref={(el) => { if (k === tab) el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }}>
            {l}
            {k === 'chat' && row.unread > 0 && <em>{row.unread}</em>}
            {k === 'pay' && row.pay && ['marked', 'overdue', 'today'].includes(payStatus(row.pay)) && <em>!</em>}
          </a>
        ))}
      </nav>
      {tab === 'chat' && <Chat linkId={row.link.id} clientId={row.client.id} meId={me.id} otherName={firstName(row.client.full_name)} />}
      {tab === 'workout' && <PlansTab row={row} kind="workout" />}
      {tab === 'food' && (
        <div class="page">
          <PlansTab row={row} kind="meal" />
          <h2 class="sec">{t("Щоденник харчування")}</h2>
          <FoodDiary clientId={row.client.id} asSpecialist />
        </div>
      )}
      {tab === 'pay' && (
        <div class="page">
          <PackagePanel linkId={row.link.id} />
          <PaymentsPanel linkId={row.link.id} clientName={row.client.full_name} />
        </div>
      )}
      {tab === 'progress' && (
        <div class="page">
          <ClientInfoCard clientId={row.client.id} />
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
    <div class={isW ? 'page' : ''}>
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
          <summary>{t("Архів (")}{old.length})</summary>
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
                {t("Зробити активною")}
              </button>
            </div>
          ))}
        </details>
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
