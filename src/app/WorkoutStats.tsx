// «Тренування» в картці клієнта для фахівця: Програма / Історія / Статистика, сторінка вправи, звіт картинкою.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { errText, firstName, notify, sb, today, uploadPhoto, type Check, type Plan, type SetLog, type WorkoutData } from './lib';
import { Empty, Icon, Sheet, Spinner, toast } from './ui';
import { locale, t } from './i18n';
import { exKey } from './Plans';

interface Rec {
  ex: string;
  kg: number;
  reps: number;
  prev: number;
  day: string;
}
interface Comment {
  id: string;
  plan_id: string | null;
  day: string;
  body: string;
  created_at: string;
}
export interface Workout {
  key: string;
  day: string;
  plan_id: string;
  idx: number;
  name: string;
  sets: SetLog[];
  tonnage: number;
  records: Rec[];
  comments: Comment[];
}
interface WData {
  workouts: Workout[]; // новіші спершу
  sets: SetLog[];
  plans: Plan[];
  names: Record<string, string>;
  records: Rec[];
}
type Row = { link: { id: string }; client: { id: string; full_name: string } };

// ---------- дати ----------
const D = (s: string) => new Date(s + 'T12:00:00');
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s: string, n: number) => {
  const d = D(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const monday = (s: string) => addDays(s, -((D(s).getDay() + 6) % 7));
const short = (s: string) => D(s).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' }).replace(/\.$/, '');
const kgf = (n: number) => Math.round(n).toLocaleString(locale());
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const monthName = (ym: string) =>
  cap(D(ym + '-01').toLocaleDateString(locale(), ym.slice(0, 4) === today().slice(0, 4) ? { month: 'long' } : { month: 'long', year: 'numeric' }));
const setT = (s: SetLog) => (Number(s.kg) || 0) * (Number(s.reps) || 0);

function useWorkoutData(row: Row, n: number): WData | null {
  const [d, setD] = useState<WData | null>(null);
  const cid = row.client.id;
  useEffect(() => {
    const since = addDays(today(), -400);
    Promise.all([
      sb.from('checks').select('id,plan_id,client_id,day,item_key,created_at').eq('client_id', cid).like('item_key', '%:done').gte('day', since).limit(2000),
      sb.from('set_logs').select('*').eq('client_id', cid).gte('day', since).order('day', { ascending: true }).limit(5000),
      sb.from('plans').select('*').eq('link_id', row.link.id).eq('kind', 'workout'),
      sb.from('workout_comments').select('id,plan_id,day,body,created_at').eq('client_id', cid).gte('day', since).order('created_at', { ascending: true }),
    ]).then(([c, s, p, wc]) => setD(build((c.data || []) as Check[], (s.data || []) as SetLog[], (p.data || []) as Plan[], (wc.data || []) as Comment[])));
  }, [cid, n]);
  return d;
}

export function build(checks: Check[], sets: SetLog[], plans: Plan[], comments: Comment[]): WData {
  const names: Record<string, string> = {};
  for (const p of plans) for (const dd of (p.data as WorkoutData).days || []) for (const e of dd.items || []) if (e.name?.trim()) names[exKey(e.name)] = e.name.trim();
  // Рекорди: найбільша вага у вправі, більша за всі попередні дні.
  const best: Record<string, { kg: number; reps: number }> = {};
  const records: Rec[] = [];
  const byDay: Record<string, SetLog[]> = {};
  for (const s of sets) (byDay[s.day] ||= []).push(s);
  for (const day of Object.keys(byDay).sort()) {
    const top: Record<string, { kg: number; reps: number }> = {};
    for (const s of byDay[day]) {
      const kg = Number(s.kg) || 0;
      const reps = Number(s.reps) || 0;
      if (!kg) continue;
      const c = top[s.exercise];
      if (!c || kg > c.kg || (kg === c.kg && reps > c.reps)) top[s.exercise] = { kg, reps };
    }
    for (const [ex, v] of Object.entries(top)) {
      const b = best[ex];
      if (b && v.kg > b.kg) records.push({ ex, kg: v.kg, reps: v.reps, prev: b.kg, day });
      if (!b || v.kg > b.kg) best[ex] = v;
    }
  }
  const seen = new Set<string>();
  const workouts: Workout[] = [];
  for (const c of [...checks].sort((a, b) => b.day.localeCompare(a.day) || b.created_at.localeCompare(a.created_at))) {
    const idx = Number(c.item_key.slice(1).split(':')[0]) || 0;
    const key = `${c.day}|${c.plan_id}|${idx}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const plan = plans.find((p) => p.id === c.plan_id);
    const days = plan ? (plan.data as WorkoutData).days : [];
    const ws = (byDay[c.day] || []).filter((s) => !s.plan_id || s.plan_id === c.plan_id);
    workouts.push({
      key,
      day: c.day,
      plan_id: c.plan_id,
      idx,
      name: days[idx]?.name || plan?.title || t("Тренування"),
      sets: ws,
      tonnage: ws.reduce((a, s) => a + setT(s), 0),
      records: records.filter((r) => r.day === c.day),
      comments: comments.filter((m) => m.day === c.day && (!m.plan_id || m.plan_id === c.plan_id)),
    });
  }
  return { workouts, sets, plans, names, records };
}

const exName = (d: WData, ex: string) => d.names[ex] || cap(ex);
// Без відгуку лише свіжі тренування (2 тижні), щоб не накопичувався довгий хвіст.
const waits = (w: Workout) => !w.comments.length && w.day >= addDays(today(), -14);

// ===================== Розділ =====================

export function WorkoutSection(props: { row: Row; program: ComponentChildren }) {
  const [sub, setSub] = useState<'program' | 'history' | 'stats'>('program');
  const [n, setN] = useState(0);
  const d = useWorkoutData(props.row, n);
  return (
    <div class="page">
      <div class="subtabs">
        <button class={sub === 'program' ? 'on' : ''} onClick={() => setSub('program')}>
          {t("Програма")}
        </button>
        <button class={sub === 'history' ? 'on' : ''} onClick={() => setSub('history')}>
          {t("Історія")}
          {d && d.workouts.length > 0 && <span class="sub-n"> · {d.workouts.length}</span>}
          {d && d.workouts.some(waits) && <i class="sub-dot" />}
        </button>
        <button class={sub === 'stats' ? 'on' : ''} onClick={() => setSub('stats')}>
          {t("Статистика")}
        </button>
      </div>
      {sub === 'program' && props.program}
      {sub !== 'program' && !d && <Spinner />}
      {sub === 'history' && d && <History row={props.row} d={d} onChanged={() => setN(n + 1)} />}
      {sub === 'stats' && d && <Stats row={props.row} d={d} />}
    </div>
  );
}

// ===================== Історія =====================

function History(props: { row: Row; d: WData; onChanged: () => void }) {
  const { d } = props;
  const [filter, setFilter] = useState<'all' | 'wait'>('all');
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [fb, setFb] = useState<Workout | null>(null);
  const nWait = d.workouts.filter(waits).length;
  const list = filter === 'wait' ? d.workouts.filter(waits) : d.workouts;
  const groups: { ym: string; items: Workout[] }[] = [];
  for (const w of list) {
    const ym = w.day.slice(0, 7);
    if (groups[groups.length - 1]?.ym !== ym) groups.push({ ym, items: [] });
    groups[groups.length - 1].items.push(w);
  }
  return (
    <>
      <button class="btn ghost wide" onClick={() => setAdding(true)}>
        <Icon n="plus" size={18} /> {t("Додати минуле тренування")}
      </button>
      <p class="muted small">{t("Тренування було без телефона або клієнт забув відмітити? Додайте його, і статистика перерахується.")}</p>
      <div class="chips">
        <button class={'chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>
          {t("Усі")}
        </button>
        <button class={'chip' + (filter === 'wait' ? ' on' : '')} onClick={() => setFilter('wait')}>
          {t("Чекає відгуку")} {nWait > 0 && <b class="coral-t">{nWait}</b>}
        </button>
      </div>
      {!list.length && <Empty icon="🏋️">{filter === 'wait' ? t("Усі свіжі тренування вже з відгуком.") : t("Виконаних тренувань ще немає.")}</Empty>}
      {groups.map((g) => (
        <>
          <h3 class="sec small-h">
            {monthName(g.ym)} · {t("тренувань: {n}", { n: g.items.length })}
          </h3>
          {g.items.map((w) => {
            const byEx: Record<string, SetLog[]> = {};
            for (const s of w.sets) (byEx[s.exercise] ||= []).push(s);
            return (
              <div class="card wk">
                <button class="wk-row" onClick={() => setOpen(open === w.key ? null : w.key)}>
                  <span class="wk-date">
                    <b>{D(w.day).getDate()}</b>
                    <small>{D(w.day).toLocaleDateString(locale(), { weekday: 'short' })}</small>
                  </span>
                  <span class="grow">
                    <b>{w.name}</b>
                    <span class="muted small">
                      {w.sets.length ? `${t("підходів: {n}", { n: w.sets.length })}${w.tonnage ? ` · ${kgf(w.tonnage)} ${t("кг")}` : ''}` : t("без записаних ваг")}
                    </span>
                    <span class="row wk-tags">
                      {w.records.length > 0 && <em class="tag rec">🏆 {t("Рекорд")}</em>}
                      {waits(w) && <em class="tag wait">{t("Чекає відгуку")}</em>}
                      {w.comments.length > 0 && <em class="tag ok">✓ {t("Відгук є")}</em>}
                    </span>
                  </span>
                </button>
                {open === w.key && (
                  <div class="wk-more">
                    {Object.entries(byEx).map(([ex, ss]) => (
                      <div class="wk-ex">
                        <b>{exName(d, ex)}</b>
                        <span class="muted small">
                          {ss
                            .sort((a, b) => a.set_no - b.set_no)
                            .map((s) => `${s.reps ?? '–'} × ${s.kg != null ? Number(s.kg).toLocaleString(locale()) : '–'}`)
                            .join(' · ')}{' '}
                          {t("кг")}
                        </span>
                      </div>
                    ))}
                    {w.records.map((r) => (
                      <div class="small">
                        🏆 {exName(d, r.ex)}: {r.reps} × {r.kg.toLocaleString(locale())} {t("кг")} <span class="muted">({t("було {n} кг", { n: r.prev.toLocaleString(locale()) })})</span>
                      </div>
                    ))}
                    {w.comments.map((c) => (
                      <div class="wk-cm small">💬 {c.body}</div>
                    ))}
                    <button class="btn small" onClick={() => setFb(w)}>
                      {w.comments.length ? t("Ще відгук") : t("Написати відгук")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </>
      ))}
      {adding && <AddPast row={props.row} plans={d.plans} onClose={() => setAdding(false)} onSaved={() => (setAdding(false), props.onChanged())} />}
      {fb && <Feedback row={props.row} w={fb} onClose={() => setFb(null)} onSaved={() => (setFb(null), props.onChanged())} />}
    </>
  );
}

function AddPast(props: { row: Row; plans: Plan[]; onClose: () => void; onSaved: () => void }) {
  const active = props.plans.find((p) => p.active) || props.plans[0];
  const days = active ? (active.data as WorkoutData).days : [];
  const [day, setDay] = useState(addDays(today(), -1));
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const { error } = await sb.rpc('spec_log_workout', { p_plan: active!.id, p_day: day, p_idx: idx });
    setBusy(false);
    if (error) return toast(errText(error));
    toast(t("Тренування додано"));
    props.onSaved();
  }
  return (
    <Sheet title={t("Минуле тренування")} onClose={props.onClose}>
      {!active ? (
        <p class="muted">{t("Спершу створіть програму тренувань.")}</p>
      ) : (
        <div class="form">
          <label>
            <span class="muted small">{t("Дата")}</span>
            <input type="date" value={day} max={today()} min={addDays(today(), -90)} onInput={(e) => setDay((e.target as HTMLInputElement).value)} />
          </label>
          <span class="muted small">{t("Який день програми")}</span>
          <div class="chips wrap">
            {days.map((x, i) => (
              <button class={'chip' + (i === idx ? ' on' : '')} onClick={() => setIdx(i)}>
                {x.name || t("День {n}", { n: i + 1 })}
              </button>
            ))}
          </div>
          <button class="btn wide" disabled={busy || !day} onClick={save}>
            {t("Додати")}
          </button>
        </div>
      )}
    </Sheet>
  );
}

function Feedback(props: { row: Row; w: Workout; onClose: () => void; onSaved: () => void }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    const text = body.trim().slice(0, 1000);
    if (!text) return toast(t("Напишіть відгук."));
    setBusy(true);
    try {
      const { data: u } = await sb.auth.getUser();
      const me = u.user!.id;
      const r1 = await sb.from('workout_comments').insert({ client_id: props.row.client.id, plan_id: props.w.plan_id, day: props.w.day, author_id: me, body: text });
      if (r1.error) throw r1.error;
      // Клієнт отримує відгук у чат зі сповіщенням.
      const head = t("Відгук на тренування {d} «{name}»:", { d: short(props.w.day), name: props.w.name });
      const r2 = await sb.from('messages').insert({ link_id: props.row.link.id, sender_id: me, body: `💬 ${head}\n${text}` }).select('id').single();
      if (!r2.error && r2.data) notify('message', r2.data.id);
      toast(t("Відгук надіслано в чат"));
      props.onSaved();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={t("Відгук на тренування")} onClose={props.onClose}>
      <div class="form">
        <p class="muted small">
          {short(props.w.day)} · {props.w.name}
        </p>
        <div class="chips wrap">
          {[t("Супер, так тримати! 💪"), t("Добре! Наступного разу можна додати вагу."), t("Стеж за технікою, не поспішай.")].map((q) => (
            <button class="chip" onClick={() => setBody(body ? body + ' ' + q : q)}>
              {q}
            </button>
          ))}
        </div>
        <textarea rows={4} maxLength={1000} value={body} autoFocus onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)} placeholder={t("Що вийшло добре, що поправити")} />
        <p class="muted small">{t("Клієнт отримає відгук у чат.")}</p>
        <button class="btn wide" disabled={busy} onClick={save}>
          {t("Надіслати")}
        </button>
      </div>
    </Sheet>
  );
}

// ===================== Статистика =====================

function Stats(props: { row: Row; d: WData }) {
  const { d } = props;
  const t0 = today();
  const [ym, setYm] = useState(t0.slice(0, 7));
  const [ex, setEx] = useState<string | null>(null);
  const [report, setReport] = useState(false);
  const name = firstName(props.row.client.full_name);
  if (!d.workouts.length)
    return <Empty icon="📊">{t("Статистика з'явиться після першого виконаного тренування. Вагу й повтори клієнт записує у вправах.")}</Empty>;

  const wk0 = monday(t0);
  const inRange = (w: { day: string }, a: string, b: string) => w.day >= a && w.day <= b;
  const thisW = d.workouts.filter((w) => inRange(w, wk0, t0));
  const prevW = d.workouts.filter((w) => inRange(w, addDays(wk0, -7), addDays(wk0, -1)));
  const ton = (l: Workout[]) => l.reduce((a, w) => a + w.tonnage, 0);
  const diff = ton(thisW) - ton(prevW);
  const recW = d.records.filter((r) => inRange(r, wk0, t0));

  // 8 тижнів: тренування і тоннаж.
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(wk0, -7 * (7 - i)));
  const wkStat = weeks.map((m) => {
    const l = d.workouts.filter((w) => inRange(w, m, addDays(m, 6)));
    return { m, n: l.length, ton: ton(l) };
  });
  const maxTon = Math.max(1, ...wkStat.map((w) => w.ton));
  const avg = Math.round((wkStat.reduce((a, w) => a + w.n, 0) / 8) * 10) / 10;
  let streak = 0;
  for (let i = 7; i >= 0; i--) {
    if (wkStat[i].n > 0) streak++;
    else if (i === 7) continue; // поточний тиждень ще може бути попереду
    else break;
  }
  const wdCount = [0, 0, 0, 0, 0, 0, 0];
  for (const w of d.workouts.filter((w) => w.day >= weeks[0])) wdCount[(D(w.day).getDay() + 6) % 7]++;
  const topWd = wdCount.indexOf(Math.max(...wdCount));
  const wdName = (i: number) => cap(D(addDays(wk0, i)).toLocaleDateString(locale(), { weekday: 'long' }));

  // Календар місяця.
  const first = ym + '-01';
  const start = monday(first);
  const nextYm = iso(new Date(D(first).getFullYear(), D(first).getMonth() + 1, 1)).slice(0, 7);
  const prevYm = iso(new Date(D(first).getFullYear(), D(first).getMonth() - 1, 1)).slice(0, 7);
  const monthW = d.workouts.filter((w) => w.day.startsWith(ym));
  const prevMonthN = d.workouts.filter((w) => w.day.startsWith(prevYm)).length;
  const dayTon: Record<string, number> = {};
  const dayHas = new Set(monthW.map((w) => w.day));
  for (const w of monthW) dayTon[w.day] = (dayTon[w.day] || 0) + w.tonnage;
  const maxDay = Math.max(1, ...Object.values(dayTon));
  const cells: string[] = [];
  for (let c = start; c < nextYm + '-01' || cells.length % 7; c = addDays(c, 1)) cells.push(c);
  const recM = d.records.filter((r) => r.day.startsWith(ym));

  // Вправи: остання дата й найкращий підхід останнього разу.
  const exList = Object.entries(
    d.sets.reduce<Record<string, SetLog[]>>((a, s) => ((a[s.exercise] ||= []).push(s), a), {}),
  )
    .map(([k, ss]) => {
      const last = ss.reduce((a, s) => (s.day > a ? s.day : a), '');
      const ls = ss.filter((s) => s.day === last);
      const top = ls.reduce((a, s) => ((Number(s.kg) || 0) > (Number(a.kg) || 0) ? s : a), ls[0]);
      return { k, last, top, ton: ls.reduce((a, s) => a + setT(s), 0) };
    })
    .sort((a, b) => b.last.localeCompare(a.last));

  return (
    <>
      <div class="row end">
        <button class="btn small ghost" onClick={() => setReport(true)}>
          <Icon n="share" size={16} /> {t("Звіт для клієнта")}
        </button>
      </div>

      <div class="card wk-sum">
        <span class="muted small">
          {t("Цей тиждень")} · {short(wk0)}–{short(addDays(wk0, 6))}
        </span>
        <div class="tiles three">
          <div>
            <b class="big">{thisW.length}</b>
            <span class="muted small">{t("тренувань")}</span>
          </div>
          <div>
            <b class="big">{kgf(ton(thisW))}</b>
            <span class="muted small">{t("кг тоннаж")}</span>
            {prevW.length > 0 && <span class={'small ' + (diff >= 0 ? 'teal-t' : 'coral-t')}>{(diff >= 0 ? '+' : '−') + kgf(Math.abs(diff))}</span>}
          </div>
          <div>
            <b class="big">{recW.length}</b>
            <span class="muted small">{t("рекордів")}</span>
          </div>
        </div>
        <span class="muted small">{t("Тоннаж: вага × повтори в усіх підходах. Порівняння з минулим тижнем.")}</span>
      </div>

      <div class="card">
        <b>{t("Тоннаж за 8 тижнів")}</b>
        <div class="bars" style={{ gridTemplateColumns: 'repeat(8, 1fr)' }}>
          {wkStat.map((w) => (
            <div class="bar-col">
              <span class="bar-v">{w.ton ? (w.ton >= 1000 ? (Math.round(w.ton / 100) / 10).toLocaleString(locale()) + t(" т") : kgf(w.ton)) : ''}</span>
              <i class={w.ton ? '' : 'zero'} style={{ height: `${w.ton ? 8 + (w.ton / maxTon) * 72 : 4}px` }} />
              <span class="bar-v">{short(w.m)}</span>
            </div>
          ))}
        </div>
      </div>

      <div class="card cal">
        <div class="row between">
          <b>{t("Активність")}</b>
          <span class="row">
            <button class="icon-btn" aria-label={t("Попередній місяць")} onClick={() => setYm(prevYm)}>
              <Icon n="back" size={18} />
            </button>
            <span class="small">{monthName(ym)}</span>
            <button class="icon-btn" aria-label={t("Наступний місяць")} disabled={ym >= t0.slice(0, 7)} onClick={() => setYm(nextYm)}>
              <Icon n="next" size={18} />
            </button>
          </span>
        </div>
        <div class="row cal-hd">
          <b class="big">{new Set(monthW.map((w) => w.day)).size}</b>
          <span class="muted small">
            {t("днів із тренуванням")}
            {prevMonthN || monthW.length ? (
              <span class={monthW.length >= prevMonthN ? ' teal-t' : ' coral-t'}> · {(monthW.length >= prevMonthN ? '+' : '−') + Math.abs(monthW.length - prevMonthN)} {t("до минулого місяця")}</span>
            ) : null}
          </span>
        </div>
        <div class="cal-grid">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <span class="cal-wd">{D(addDays(wk0, i)).toLocaleDateString(locale(), { weekday: 'narrow' })}</span>
          ))}
          <span class="cal-wd">{t("тиж")}</span>
          {cells.map((c, i) => {
            const inM = c.startsWith(ym);
            const lvl = !dayHas.has(c) ? 0 : dayTon[c] ? 1 + Math.min(2, Math.floor((dayTon[c] / maxDay) * 2.99)) : 1;
            const cell = (
              <span class={`cal-d l${inM ? lvl : 0}${inM ? '' : ' out'}${c === t0 ? ' today' : ''}${recM.some((r) => r.day === c) ? ' rec' : ''}`}>{D(c).getDate()}</span>
            );
            if (i % 7 !== 6) return cell;
            const wn = d.workouts.filter((w) => inRange(w, addDays(c, -6), c)).length;
            return (
              <>
                {cell}
                <span class={'cal-w' + (wn ? ' on' : '')}>{wn}</span>
              </>
            );
          })}
        </div>
        <span class="muted small">{t("Темніше — більший тоннаж. 🏆 — день із рекордом.")}</span>
      </div>

      <div class="tiles three">
        <div class="tile">
          <b>{t("{n} тиж.", { n: streak })}</b>
          <span class="muted small">{t("поспіль з тренуваннями")}</span>
        </div>
        <div class="tile">
          <b>{avg.toLocaleString(locale())}</b>
          <span class="muted small">{t("тренувань на тиждень, у середньому")}</span>
        </div>
        <div class="tile">
          <b>{wdCount[topWd] ? wdName(topWd) : '—'}</b>
          <span class="muted small">{t("найчастіший день")}</span>
        </div>
      </div>

      {recM.length > 0 && (
        <>
          <h3 class="sec small-h">
            🏆 {t("Рекорди")} · {monthName(ym)}
          </h3>
          <div class="recs">
            {[...recM].reverse().map((r) => (
              <button class="card rec-card" onClick={() => setEx(r.ex)}>
                <span class="muted small">{short(r.day)}</span>
                <span>{exName(d, r.ex)}</span>
                <b class="big">
                  {r.kg.toLocaleString(locale())} {t("кг")} × {r.reps}
                </b>
                <span class="teal-t small">
                  +{(Math.round((r.kg - r.prev) * 10) / 10).toLocaleString(locale())} {t("кг")} · {t("було {n} кг", { n: r.prev.toLocaleString(locale()) })}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <h3 class="sec small-h">{t("Вправи")}</h3>
      {!exList.length && <p class="muted small">{t("Клієнт ще не записував вагу й повтори.")}</p>}
      {exList.map((e) => (
        <button class="card ex-row" onClick={() => setEx(e.k)}>
          <span class="grow">
            <b>{exName(d, e.k)}</b>
            <span class="muted small">
              {e.top?.kg != null ? `${e.top.reps ?? '–'} × ${Number(e.top.kg).toLocaleString(locale())} ${t("кг")}` : ''}
              {e.ton ? ` · ${kgf(e.ton)} ${t("кг")}` : ''}
            </span>
          </span>
          <span class="muted small">{short(e.last)}</span>
        </button>
      ))}

      {ex && <ExerciseSheet d={d} ex={ex} onClose={() => setEx(null)} />}
      {report && <Report row={props.row} d={d} onClose={() => setReport(false)} />}
    </>
  );
}

// ===================== Вправа =====================

function ExerciseSheet(props: { d: WData; ex: string; onClose: () => void }) {
  const { d, ex } = props;
  const [mode, setMode] = useState<'kg' | 'reps' | 'ton'>('kg');
  const ss = d.sets.filter((s) => s.exercise === ex);
  const days = [...new Set(ss.map((s) => s.day))].sort();
  const per = days.map((day) => {
    const l = ss.filter((s) => s.day === day);
    return {
      day,
      kg: Math.max(0, ...l.map((s) => Number(s.kg) || 0)),
      reps: Math.max(0, ...l.map((s) => Number(s.reps) || 0)),
      ton: l.reduce((a, s) => a + setT(s), 0),
      n: l.length,
    };
  });
  const best = ss.reduce<SetLog | null>((a, s) => (!a || (Number(s.kg) || 0) > (Number(a.kg) || 0) || (Number(s.kg) === Number(a.kg) && (s.reps || 0) > (a.reps || 0)) ? s : a), null);
  const recs = d.records.filter((r) => r.ex === ex);
  const last = per[per.length - 1];
  const prev = per[per.length - 2];
  const pts = per.slice(-20);
  const val = (p: (typeof per)[number]) => p[mode];
  const W = 320;
  const H = 130;
  const min = Math.min(...pts.map(val));
  const max = Math.max(...pts.map(val));
  const x = (i: number) => (pts.length < 2 ? W / 2 : 14 + (i * (W - 28)) / (pts.length - 1));
  const y = (v: number) => 14 + (1 - (max === min ? 0.5 : (v - min) / (max - min))) * (H - 40);
  return (
    <Sheet title={exName(d, ex)} onClose={props.onClose}>
      <div class="ex-sheet">
        {best && (
          <div class="card rec-top">
            <span class="muted small">🏆 {t("Рекорд за весь час")}</span>
            <b class="big">
              {Number(best.kg || 0).toLocaleString(locale())} {t("кг")} × {best.reps ?? '–'}
            </b>
            <span class="muted small">
              {short(best.day)}
              {recs.length ? ` · ${t("було {n} кг", { n: recs[recs.length - 1].prev.toLocaleString(locale()) })}` : ''}
            </span>
          </div>
        )}
        {last && (
          <div class="tiles two">
            <div class="tile">
              <span class="muted small">{t("Тоннаж")}</span>
              <b>
                {kgf(last.ton)} {t("кг")}
              </b>
              {prev && <span class={'small ' + (last.ton >= prev.ton ? 'teal-t' : 'coral-t')}>{(last.ton >= prev.ton ? '+' : '−') + kgf(Math.abs(last.ton - prev.ton))}</span>}
            </div>
            <div class="tile">
              <span class="muted small">{t("Підходів")}</span>
              <b>{last.n}</b>
              {prev && <span class="muted small">{t("минулого разу {n}", { n: prev.n })}</span>}
            </div>
          </div>
        )}
        <p class="muted small">{t("Останнє тренування {d}. Порівняння з попереднім.", { d: last ? short(last.day) : '—' })}</p>
        <div class="subtabs">
          {(
            [
              ['kg', t("Вага")],
              ['reps', t("Повтори")],
              ['ton', t("Тоннаж")],
            ] as const
          ).map(([k, l]) => (
            <button class={mode === k ? 'on' : ''} onClick={() => setMode(k)}>
              {l}
            </button>
          ))}
        </div>
        {pts.length > 0 && (
          <svg viewBox={`0 0 ${W} ${H}`} class="wchart" role="img" aria-label={t("Графік")}>
            {pts.length > 1 && (
              <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(val(p)).toFixed(1)}`).join(' ')} fill="none" stroke="var(--teal)" stroke-width="2.5" stroke-linejoin="round" />
            )}
            {pts.map((p, i) => (
              <>
                <circle cx={x(i)} cy={y(val(p))} r="3.5" fill="var(--teal)" />
                {(i === 0 || i === pts.length - 1 || val(p) === max) && (
                  <text x={x(i)} y={y(val(p)) - 8} text-anchor="middle" class="wlab">
                    {kgf(val(p))}
                  </text>
                )}
              </>
            ))}
            <text x="14" y={H - 4} class="wlab">
              {short(pts[0].day)}
            </text>
            <text x={W - 14} y={H - 4} text-anchor="end" class="wlab">
              {short(pts[pts.length - 1].day)}
            </text>
          </svg>
        )}
        <p class="muted small">{mode === 'kg' ? t("Найбільша вага в підході за кожне тренування.") : mode === 'reps' ? t("Найбільше повторів у підході.") : t("Вага × повтори за тренування.")}</p>
      </div>
    </Sheet>
  );
}

// ===================== Звіт картинкою =====================

function Report(props: { row: Row; d: WData; onClose: () => void }) {
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const name = firstName(props.row.client.full_name);
  useEffect(() => {
    let u = '';
    drawReport(props.d, name, period).then((f) => {
      setFile(f);
      u = URL.createObjectURL(f);
      setUrl(u);
    });
    return () => u && URL.revokeObjectURL(u);
  }, [period]);

  async function toChat() {
    if (!file) return;
    setBusy(true);
    try {
      const { data: u } = await sb.auth.getUser();
      const photo_path = await uploadPhoto(props.row.client.id, 'chat', file);
      const body = period === 'week' ? t("Ваш звіт за тиждень 💪") : t("Ваш звіт за місяць 💪");
      const { data, error } = await sb.from('messages').insert({ link_id: props.row.link.id, sender_id: u.user!.id, body, photo_path }).select('id').single();
      if (error) throw error;
      notify('message', data.id);
      toast(t("Звіт надіслано в чат"));
      props.onClose();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function share() {
    if (!file) return;
    const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
    if (nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: file.name });
        return;
      } catch {
        /* скасовано */
      }
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
  }
  return (
    <Sheet title={t("Звіт: {name}", { name })} onClose={props.onClose}>
      <div class="form">
        <p class="muted small">{t("Тренування, тоннаж і рекорди за період. Картинка 9:16 для чату, Instagram чи Telegram.")}</p>
        <div class="subtabs">
          <button class={period === 'week' ? 'on' : ''} onClick={() => setPeriod('week')}>
            {t("Тиждень")}
          </button>
          <button class={period === 'month' ? 'on' : ''} onClick={() => setPeriod('month')}>
            {t("Місяць")}
          </button>
        </div>
        {url ? <img class="report-img" src={url} alt={t("Звіт")} /> : <Spinner />}
        <button class="btn wide" disabled={busy || !file} onClick={toChat}>
          {t("Надіслати в чат")}
        </button>
        <button class="btn ghost wide" disabled={!file} onClick={share}>
          <Icon n="share" size={18} /> {t("Поділитися або зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

async function drawReport(d: WData, name: string, period: 'week' | 'month'): Promise<File> {
  const t0 = today();
  const a = period === 'week' ? monday(t0) : t0.slice(0, 7) + '-01';
  const b = period === 'week' ? addDays(a, 6) : t0;
  const list = d.workouts.filter((w) => w.day >= a && w.day <= b);
  const recs = d.records.filter((r) => r.day >= a && r.day <= b);
  const ton = list.reduce((s, w) => s + w.tonnage, 0);
  const W = 1080;
  const H = 1920;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const F = (w: number, px: number) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  g.fillStyle = '#F8FAFC';
  g.fillRect(0, 0, W, H);
  const grad = g.createLinearGradient(0, 0, W, 560);
  grad.addColorStop(0, '#0D9488');
  grad.addColorStop(1, '#10B981');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, 560);
  g.fillStyle = '#fff';
  g.font = F(600, 40);
  g.fillText('Trenuno', 80, 110);
  g.font = F(800, 84);
  g.fillText(name || t("Клієнт"), 80, 260);
  g.font = F(500, 46);
  const title = period === 'week' ? `${t("Тиждень")} ${short(a)}–${short(b)}` : monthName(t0.slice(0, 7));
  g.fillText(title, 80, 340);
  // три великі числа
  const box = (x: number, big: string, small: string) => {
    g.fillStyle = '#fff';
    roundRect(g, x, 420, 290, 250, 36);
    g.fill();
    g.fillStyle = '#1E293B';
    g.font = F(800, big.length > 6 ? 62 : 84);
    g.fillText(big, x + 34, 540);
    g.fillStyle = '#64748B';
    g.font = F(500, 34);
    g.fillText(small, x + 34, 610);
  };
  box(80, String(list.length), t("тренувань"));
  box(395, kgf(ton), t("кг тоннаж"));
  box(710, String(recs.length), t("рекордів"));
  let y = 790;
  g.fillStyle = '#1E293B';
  if (recs.length) {
    g.font = F(700, 48);
    g.fillText('🏆 ' + t("Рекорди"), 80, y);
    y += 30;
    for (const r of recs.slice(-4).reverse()) {
      y += 80;
      g.font = F(600, 40);
      g.fillStyle = '#1E293B';
      g.fillText(clip(g, exName(d, r.ex), 560), 80, y);
      g.fillStyle = '#0D9488';
      g.font = F(700, 40);
      const s = `${r.kg.toLocaleString(locale())} ${t("кг")} × ${r.reps}`;
      g.fillText(s, W - 80 - g.measureText(s).width, y);
    }
    y += 110;
  }
  g.fillStyle = '#1E293B';
  g.font = F(700, 48);
  g.fillText(t("Тренування"), 80, y);
  y += 30;
  for (const w of list.slice(0, recs.length ? 7 : 10)) {
    y += 80;
    g.fillStyle = '#64748B';
    g.font = F(500, 36);
    g.fillText(short(w.day), 80, y);
    g.fillStyle = '#1E293B';
    g.font = F(600, 40);
    g.fillText(clip(g, w.name, 520), 230, y);
    if (w.tonnage) {
      g.fillStyle = '#64748B';
      g.font = F(500, 36);
      const s = `${kgf(w.tonnage)} ${t("кг")}`;
      g.fillText(s, W - 80 - g.measureText(s).width, y);
    }
  }
  if (!list.length) {
    y += 80;
    g.fillStyle = '#64748B';
    g.font = F(500, 40);
    g.fillText(t("За цей період тренувань ще немає."), 80, y);
  }
  g.fillStyle = '#F97316';
  g.font = F(700, 44);
  g.fillText(t("Так тримати! 💪"), 80, H - 120);
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
  return new File([blob], `trenuno-${period}-${t0}.png`, { type: 'image/png' });
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function clip(g: CanvasRenderingContext2D, s: string, max: number) {
  if (g.measureText(s).width <= max) return s;
  while (s.length > 1 && g.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s + '…';
}
