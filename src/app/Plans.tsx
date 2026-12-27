// Програми тренувань і меню: редактор фахівця (з імпортом з Word) і перегляд для клієнта з відмітками.
import { useEffect, useState } from 'preact/hooks';
import { errText, notify, sb, today, type Check, type Exercise, type MealData, type Plan, type SetLog, type WorkoutData } from './lib';
import { DEMO_MEAL, DEMO_WORKOUT, fileToText, parseDiet, parseWorkout } from './parsers';
import { Icon, Sheet, toast } from './ui';
import { locale, t } from './i18n';

// ===================== Редактор фахівця =====================

export function PlanEditor(props: { linkId: string; kind: 'workout' | 'meal'; plan?: Plan; onClose: () => void; onSaved: () => void }) {
  const isW = props.kind === 'workout';
  const [step, setStep] = useState<'source' | 'edit'>(props.plan ? 'edit' : 'source');
  const [title, setTitle] = useState(props.plan?.title || '');
  const [text, setText] = useState('');
  const [w, setW] = useState<WorkoutData>((props.plan?.data as WorkoutData) || { days: [{ name: t("День 1"), items: [] }] });
  const [m, setM] = useState<MealData>(
    (props.plan?.data as MealData) || { target: null, showKcal: true, meals: [{ name: t("Сніданок"), items: [] }], tips: [] },
  );
  const [busy, setBusy] = useState(false);

  function parse(src: string) {
    if (isW) {
      const d = parseWorkout(src);
      if (!d.days.length) return toast(t("Не знайшли вправ. Перевірте текст або додайте вправи вручну."));
      setW(d);
    } else {
      const d = parseDiet(src);
      if (!d.meals.length) return toast(t("Не знайшли прийомів їжі. Перевірте текст або додайте вручну."));
      setM(d);
    }
    setStep('edit');
  }

  async function onFile(f: File) {
    try {
      const txt = await fileToText(f);
      setText(txt);
      if (!title) setTitle(f.name.replace(/\.(docx?|txt)$/i, ''));
      parse(txt);
    } catch (e) {
      toast(errText(e));
    }
  }

  async function save() {
    setBusy(true);
    try {
      const data = isW
        ? { days: w.days.map((d) => ({ ...d, items: d.items.filter((x) => x.name.trim()) })).filter((d) => d.items.length), note: w.note || '' }
        : { ...m, meals: m.meals.map((x) => ({ ...x, items: x.items.filter((i) => i.name.trim()) })).filter((x) => x.items.length) };
      const empty = isW ? !(data as WorkoutData).days.length : !(data as MealData).meals.length;
      if (empty) throw new Error(isW ? t("Додайте хоча б одну вправу.") : t("Додайте хоча б один прийом їжі."));
      const row = { link_id: props.linkId, kind: props.kind, title: title.trim() || (isW ? t("Програма тренувань") : t("Меню")), data, active: true };
      if (props.plan) {
        const { error } = await sb.from('plans').update(row).eq('id', props.plan.id);
        if (error) throw error;
        notify('plan', props.plan.id);
      } else {
        // Нова програма замінює попередню активну того ж типу (стара лишається в архіві).
        await sb.from('plans').update({ active: false }).eq('link_id', props.linkId).eq('kind', props.kind).eq('active', true);
        const { data: p, error } = await sb.from('plans').insert(row).select().single();
        if (error) throw error;
        notify('plan', p.id);
      }
      toast(isW ? t("Програму надіслано клієнту") : t("Меню надіслано клієнту"));
      props.onSaved();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={props.plan ? t("Редагувати") : isW ? t("Нова програма тренувань") : t("Нове меню")} onClose={props.onClose}>
      {step === 'source' ? (
        <div class="form">
          <p class="muted">{t("Вставте текст програми або завантажте файл Word (.docx). Ми розкладемо його по")} {isW ? t("днях і вправах") : t("прийомах їжі")}{t(", а ви перевірите.")}</p>
          <label class="btn ghost wide">
            <Icon n="file" /> {t("Завантажити Word (.docx)")}
            <input type="file" accept=".docx,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" hidden onChange={(e) => {
              const f = (e.currentTarget as HTMLInputElement).files?.[0];
              if (f) onFile(f);
            }} />
          </label>
          <textarea rows={9} value={text} placeholder={isW ? DEMO_WORKOUT : DEMO_MEAL} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
          <div class="row">
            <button class="btn" disabled={!text.trim()} onClick={() => parse(text)}>
              {t("Розібрати текст")}
            </button>
            <button class="btn ghost" onClick={() => setStep('edit')}>
              {t("Заповнити вручну")}
            </button>
          </div>
          <button class="link small" onClick={() => setText(isW ? DEMO_WORKOUT : DEMO_MEAL)}>
            {t("Показати приклад")}
          </button>
        </div>
      ) : (
        <div class="form">
          <label>
            {t("Назва")}
            <input value={title} placeholder={isW ? t("Наприклад, Схуднення, тиждень 1–4") : t("Наприклад, Меню на тиждень")} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
          </label>
          {isW ? <WorkoutEdit w={w} setW={setW} /> : <MealEdit m={m} setM={setM} />}
          <div class="row sticky-actions">
            <button class="btn" disabled={busy} onClick={save}>
              {busy ? t("Зберігаємо…") : props.plan ? t("Зберегти") : t("Надіслати клієнту")}
            </button>
            {!props.plan && (
              <button class="btn ghost" onClick={() => setStep('source')}>
                {t("Назад")}
              </button>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

const blankEx = (): Exercise => ({ name: '', sets: '', reps: '', kg: '', rest: '', note: '' });

function WorkoutEdit(props: { w: WorkoutData; setW: (w: WorkoutData) => void }) {
  const { w, setW } = props;
  const upd = (fn: (d: WorkoutData) => void) => {
    const c = structuredClone(w);
    fn(c);
    setW(c);
  };
  return (
    <div class="edit-list">
      {w.days.map((d, di) => (
        <div class="edit-block" key={di}>
          <div class="row">
            <input class="day-name" value={d.name} onInput={(e) => upd((c) => (c.days[di].name = (e.target as HTMLInputElement).value))} />
            <button class="icon-btn" aria-label={t("Копіювати день")} title={t("Копіювати день")} onClick={() => upd((c) => c.days.splice(di + 1, 0, { ...structuredClone(d), name: t("День {n}", { n: c.days.length + 1 }) }))}>
              <Icon n="copy" size={18} />
            </button>
            {w.days.length > 1 && (
              <button class="icon-btn" aria-label={t("Видалити день")} onClick={() => confirm(t("Видалити цей день?")) && upd((c) => c.days.splice(di, 1))}>
                <Icon n="trash" size={18} />
              </button>
            )}
          </div>
          {d.items.map((x, xi) => (
            <div class="ex-edit" key={xi}>
              <input class="ex-name" placeholder={t("Вправа")} value={x.name} onInput={(e) => upd((c) => (c.days[di].items[xi].name = (e.target as HTMLInputElement).value))} />
              <div class="ex-nums">
                {(
                  [
                    ['sets', t("Підходи")],
                    ['reps', t("Повтори")],
                    ['kg', t("Кг")],
                    ['rest', t("Відпоч., с")],
                  ] as const
                ).map(([k, l]) => (
                  <label>
                    <span>{l}</span>
                    <input inputMode={k === 'reps' ? 'text' : 'decimal'} value={x[k]} onInput={(e) => upd((c) => (c.days[di].items[xi][k] = (e.target as HTMLInputElement).value))} />
                  </label>
                ))}
              </div>
              <div class="row">
                <input class="ex-note" placeholder={t("Підказка (необов'язково): техніка, посилання на відео")} value={x.note} onInput={(e) => upd((c) => (c.days[di].items[xi].note = (e.target as HTMLInputElement).value))} />
                <button class="icon-btn" aria-label={t("Видалити вправу")} onClick={() => upd((c) => c.days[di].items.splice(xi, 1))}>
                  <Icon n="trash" size={18} />
                </button>
              </div>
            </div>
          ))}
          <button class="link" onClick={() => upd((c) => c.days[di].items.push(blankEx()))}>
            {t("+ Вправа")}
          </button>
        </div>
      ))}
      <button class="btn ghost" onClick={() => upd((c) => c.days.push({ name: t("День {n}", { n: c.days.length + 1 }), items: [blankEx()] }))}>
        {t("+ День")}
      </button>
      <label>
        {t("Загальна порада клієнту")}
        <textarea rows={2} value={w.note || ''} placeholder={t("Наприклад, розминка 10 хв перед кожним тренуванням")} onInput={(e) => upd((c) => (c.note = (e.target as HTMLTextAreaElement).value))} />
      </label>
    </div>
  );
}

function MealEdit(props: { m: MealData; setM: (m: MealData) => void }) {
  const { m, setM } = props;
  const upd = (fn: (d: MealData) => void) => {
    const c = structuredClone(m);
    fn(c);
    setM(c);
  };
  return (
    <div class="edit-list">
      <label class="check-row">
        <input type="checkbox" checked={m.showKcal} onChange={(e) => upd((c) => (c.showKcal = (e.target as HTMLInputElement).checked))} />
        {t("Показувати клієнту калорії")}
      </label>
      {m.showKcal && (
        <label>
          {t("Ціль на день, ккал")}
          <input inputMode="numeric" value={m.target ?? ''} onInput={(e) => upd((c) => (c.target = Number((e.target as HTMLInputElement).value) || null))} />
        </label>
      )}
      {m.meals.map((meal, mi) => (
        <div class="edit-block" key={mi}>
          <div class="row">
            <input class="day-name" value={meal.name} onInput={(e) => upd((c) => (c.meals[mi].name = (e.target as HTMLInputElement).value))} />
            <button class="icon-btn" aria-label={t("Видалити прийом їжі")} onClick={() => confirm(t("Видалити цей прийом їжі?")) && upd((c) => c.meals.splice(mi, 1))}>
              <Icon n="trash" size={18} />
            </button>
          </div>
          {meal.items.map((it, ii) => (
            <div class="row meal-item-edit" key={ii}>
              <input class="grow" placeholder={t("Продукт або страва")} value={it.name} onInput={(e) => upd((c) => (c.meals[mi].items[ii].name = (e.target as HTMLInputElement).value))} />
              <input class="qty" placeholder={t("Кількість")} value={it.qty} onInput={(e) => upd((c) => (c.meals[mi].items[ii].qty = (e.target as HTMLInputElement).value))} />
              {m.showKcal && (
                <input class="kcal" inputMode="numeric" placeholder={t("ккал")} value={it.kcal ?? ''} onInput={(e) => upd((c) => (c.meals[mi].items[ii].kcal = Number((e.target as HTMLInputElement).value) || null))} />
              )}
              <button class="icon-btn" aria-label={t("Видалити")} onClick={() => upd((c) => c.meals[mi].items.splice(ii, 1))}>
                <Icon n="x" size={18} />
              </button>
            </div>
          ))}
          <button class="link" onClick={() => upd((c) => c.meals[mi].items.push({ name: '', qty: '', kcal: null }))}>
            {t("+ Продукт")}
          </button>
        </div>
      ))}
      <button class="btn ghost" onClick={() => upd((c) => c.meals.push({ name: t("Прийом їжі"), items: [{ name: '', qty: '', kcal: null }] }))}>
        {t("+ Прийом їжі")}
      </button>
      <label>
        {t("Поради (кожна з нового рядка)")}
        <textarea rows={3} value={m.tips.join('\n')} placeholder={t("Пити 2 л води на день")} onInput={(e) => upd((c) => (c.tips = (e.target as HTMLTextAreaElement).value.split('\n')))} />
      </label>
    </div>
  );
}

// ===================== Перегляд програми і відмітки =====================

export function useChecks(planId: string | undefined, day: string) {
  const [checks, setChecks] = useState<Check[]>([]);
  useEffect(() => {
    if (!planId) return;
    sb.from('checks')
      .select('*')
      .eq('plan_id', planId)
      .gte('day', new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10))
      .then(({ data }) => setChecks((data || []) as Check[]));
  }, [planId, day]);
  return [checks, setChecks] as const;
}

async function toggleCheck(plan: Plan, clientId: string, day: string, key: string, checks: Check[], setChecks: (c: Check[]) => void) {
  const existing = checks.find((c) => c.day === day && c.item_key === key);
  if (existing) {
    setChecks(checks.filter((c) => c !== existing));
    const { error } = await sb.from('checks').delete().eq('id', existing.id);
    if (error) toast(errText(error));
  } else {
    const temp = { id: 'tmp' + Math.random(), plan_id: plan.id, client_id: clientId, day, item_key: key, created_at: new Date().toISOString() };
    setChecks([...checks, temp]);
    const { data, error } = await sb.from('checks').insert({ plan_id: plan.id, client_id: clientId, day, item_key: key }).select().single();
    if (error) {
      toast(errText(error));
      setChecks(checks);
    } else setChecks([...checks, data as Check]);
  }
}

// Наступний день програми за кількістю завершених тренувань.
export function nextDayIndex(plan: Plan, checks: Check[]): number {
  const n = (plan.data as WorkoutData).days.length || 1;
  const done = checks.filter((c) => c.item_key.endsWith(':done')).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const todayDone = done.find((c) => c.day === today());
  if (todayDone) return Number(todayDone.item_key.slice(1).split(':')[0]) || 0;
  if (!done.length) return 0;
  return ((Number(done[0].item_key.slice(1).split(':')[0]) || 0) + 1) % n;
}

// ===================== Вага й повтори в підходах =====================

export const exKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);

function useSetLogs(clientId: string, names: string[]) {
  const [logs, setLogs] = useState<SetLog[] | null>(null);
  const keyList = [...new Set(names.map(exKey).filter(Boolean))];
  useEffect(() => {
    if (!keyList.length) return setLogs([]);
    sb.from('set_logs')
      .select('*')
      .eq('client_id', clientId)
      .in('exercise', keyList)
      .gte('day', new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10))
      .order('day', { ascending: false })
      .limit(1000)
      .then(({ data }) => setLogs((data || []) as SetLog[]));
  }, [clientId, keyList.join('|')]);
  return [logs, setLogs] as const;
}

const num = (v: number | null | undefined) => (v == null ? '' : String(Number(v)));
const setText = (l: SetLog) => (l.kg != null ? `${num(l.kg)}${l.reps != null ? '×' + l.reps : ' ' + t("кг")}` : l.reps != null ? t("{n} повт.", { n: l.reps }) : '');

// Останнє заняття з цією вправою: до сьогодні (для клієнта) або разом із сьогодні (для фахівця).
function lastSession(logs: SetLog[], ex: string, beforeToday: boolean) {
  const k = exKey(ex);
  const mine = logs.filter((l) => l.exercise === k && (!beforeToday || l.day < today()) && (l.kg != null || l.reps != null));
  if (!mine.length) return null;
  const day = mine[0].day;
  return { day, sets: mine.filter((l) => l.day === day).sort((a, b) => a.set_no - b.set_no) };
}

function LastLine(props: { logs: SetLog[]; ex: string; beforeToday: boolean }) {
  const s = lastSession(props.logs, props.ex, props.beforeToday);
  if (!s) return null;
  const d = s.day === today() ? t("сьогодні") : new Date(s.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  return (
    <div class="ex-last">
      {props.beforeToday ? t("Минулого разу") : t("Останнє")} ({d}): <b>{s.sets.map(setText).filter(Boolean).join(' · ')}</b>
    </div>
  );
}

function SetRows(props: { x: Exercise; clientId: string; planId: string; logs: SetLog[]; setLogs: (l: SetLog[]) => void }) {
  const { x } = props;
  const k = exKey(x.name);
  const d = today();
  const mine = props.logs.filter((l) => l.exercise === k && l.day === d);
  const prev = lastSession(props.logs, x.name, true);
  const planned = Math.min(10, Math.max(parseInt(x.sets) || 3, ...mine.map((l) => l.set_no), prev?.sets.length || 0));
  const [extra, setExtra] = useState(0);
  const n = Math.min(10, planned + extra);
  const planReps = (x.reps.match(/\d+/) || [''])[0];

  async function save(setNo: number, field: 'kg' | 'reps', raw: string) {
    const cur = mine.find((l) => l.set_no === setNo);
    const v = raw.trim() === '' ? null : Number(raw.replace(',', '.'));
    if (v != null && !(v >= 0 && v < 1000)) return toast(t("Перевірте число"));
    const next = { kg: cur?.kg ?? null, reps: cur?.reps ?? null, [field]: field === 'reps' && v != null ? Math.round(v) : v };
    if (cur && num(cur[field]) === num(next[field])) return;
    if (!cur && v == null) return;
    if (next.kg == null && next.reps == null && cur) {
      props.setLogs(props.logs.filter((l) => l !== cur));
      await sb.from('set_logs').delete().eq('id', cur.id);
      return;
    }
    const row = { client_id: props.clientId, plan_id: props.planId, day: d, exercise: k, set_no: setNo, ...next };
    const { data, error } = await sb.from('set_logs').upsert(row, { onConflict: 'client_id,day,exercise,set_no' }).select().single();
    if (error) return toast(errText(error));
    props.setLogs([data as SetLog, ...props.logs.filter((l) => !(l.exercise === k && l.day === d && l.set_no === setNo))]);
  }

  return (
    <div class="sets">
      {Array.from({ length: n }, (_, i) => {
        const no = i + 1;
        const cur = mine.find((l) => l.set_no === no);
        const p = prev?.sets.find((l) => l.set_no === no);
        return (
          <div class="set-row">
            <span class="set-no">{no}</span>
            <input
              inputMode="decimal"
              aria-label={t("Вага, кг (підхід {n})", { n: no })}
              placeholder={num(p?.kg) || x.kg || t("кг")}
              defaultValue={num(cur?.kg)}
              onBlur={(e) => save(no, 'kg', (e.target as HTMLInputElement).value)}
            />
            <span class="muted">{t("кг")} ×</span>
            <input
              inputMode="numeric"
              aria-label={t("Повтори (підхід {n})", { n: no })}
              placeholder={num(p?.reps) || planReps || t("повт.")}
              defaultValue={num(cur?.reps)}
              onBlur={(e) => save(no, 'reps', (e.target as HTMLInputElement).value)}
            />
          </div>
        );
      })}
      {n < 10 && (
        <button class="link small" onClick={() => setExtra(extra + 1)}>
          + {t("ще підхід")}
        </button>
      )}
    </div>
  );
}

export function WorkoutView(props: { plan: Plan; clientId: string; editable: boolean }) {
  const { plan } = props;
  const data = plan.data as WorkoutData;
  const day = today();
  const [checks, setChecks] = useChecks(plan.id, day);
  const [di, setDi] = useState<number | null>(null);
  const next = nextDayIndex(plan, checks);
  const cur = di ?? next;
  const d = data.days[cur] || data.days[0];
  const isDone = (k: string) => checks.some((c) => c.day === day && c.item_key === k);
  const dayDone = isDone(`d${cur}:done`);
  const [logs, setLogs] = useSetLogs(props.clientId, data.days.flatMap((x) => x.items.map((e) => e.name)));
  const [open, setOpen] = useState<Record<string, boolean>>({});

  async function finish() {
    if (dayDone) return;
    await toggleCheck(plan, props.clientId, day, `d${cur}:done`, checks, setChecks);
    notify('workout_done', plan.id);
    toast(t("Супер! Тренування зараховано 💪"));
  }

  // Історія для фахівця: які дні виконано за останні 2 тижні.
  const history = checks
    .filter((c) => c.item_key.endsWith(':done'))
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, 10);

  return (
    <div class="plan">
      <div class="plan-hd">
        <h2>{plan.title}</h2>
        <span class="muted small">{t("оновлено")} {new Date(plan.updated_at).toLocaleDateString(locale())}</span>
      </div>
      {data.note && <p class="card tip">{data.note}</p>}
      {data.days.length > 1 && (
        <div class="chips">
          {data.days.map((x, i) => (
            <button class={'chip' + (i === cur ? ' on' : '')} onClick={() => setDi(i)}>
              {x.name}
              {i === next && data.days.length > 1 && <em class="next-tag">{isDone(`d${i}:done`) ? t("сьогодні") : t("наступне")}</em>}
            </button>
          ))}
        </div>
      )}
      <div class="ex-list">
        {d.items.map((x, xi) => {
          const k = `d${cur}:e${xi}`;
          const on = isDone(k);
          return (
            <div class={'ex' + (on ? ' done' : '')}>
              {props.editable ? (
                <button class={'tick' + (on ? ' on' : '')} aria-label={on ? t("Зняти відмітку") : t("Виконано")} onClick={() => toggleCheck(plan, props.clientId, day, k, checks, setChecks)}>
                  <Icon n="check" size={18} />
                </button>
              ) : (
                <span class={'tick ro' + (on ? ' on' : '')}>
                  <Icon n="check" size={18} />
                </span>
              )}
              <div class="ex-body">
                <b>{x.name}</b>
                <div class="ex-meta">
                  {x.sets && x.reps && (
                    <span>
                      {x.sets} × {x.reps}
                    </span>
                  )}
                  {x.kg && <span>{x.kg} {t("кг")}</span>}
                  {x.rest && <span>{t("відпочинок")} {Number(x.rest) >= 60 && Number(x.rest) % 60 === 0 ? t("{n} хв", { n: Number(x.rest) / 60 }) : t("{n} с", { n: x.rest })}</span>}
                </div>
                {x.note && <Linkify class="ex-note-view" text={x.note} />}
                {logs && x.name.trim() && <LastLine logs={logs} ex={x.name} beforeToday={props.editable} />}
                {props.editable && logs && x.name.trim() && (
                  open[k] || logs.some((l) => l.exercise === exKey(x.name) && l.day === day) ? (
                    <SetRows x={x} clientId={props.clientId} planId={plan.id} logs={logs} setLogs={setLogs} />
                  ) : (
                    <button class="link small" onClick={() => setOpen({ ...open, [k]: true })}>
                      ✎ {t("Записати вагу й повтори")}
                    </button>
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>
      {props.editable ? (
        <button class={'btn wide ' + (dayDone ? 'ghost' : 'coral')} disabled={dayDone} onClick={finish}>
          {dayDone ? t("✓ Тренування виконано") : t("Завершити тренування")}
        </button>
      ) : (
        <div class="card">
          <b>{t("Виконані тренування")}</b>
          {history.length ? (
            <ul class="plain">
              {history.map((c) => (
                <li>
                  {new Date(c.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })}:{' '}
                  {data.days[Number(c.item_key.slice(1).split(':')[0])]?.name || t("день")}
                </li>
              ))}
            </ul>
          ) : (
            <p class="muted small">{t("Поки жодного. Клієнт відмічає вправи й тисне «Завершити тренування».")}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function MealView(props: { plan: Plan; clientId: string; editable: boolean }) {
  const { plan } = props;
  const data = plan.data as MealData;
  const day = today();
  const [checks, setChecks] = useChecks(plan.id, day);
  const isDone = (k: string) => checks.some((c) => c.day === day && c.item_key === k);
  const total = data.meals.reduce((s, m) => s + m.items.reduce((a, i) => a + (i.kcal || 0), 0), 0);
  const eaten = data.meals.reduce((s, m, mi) => s + (isDone(`m${mi}`) ? m.items.reduce((a, i) => a + (i.kcal || 0), 0) : 0), 0);
  const doneToday = data.meals.filter((_, mi) => isDone(`m${mi}`)).length;

  return (
    <div class="plan">
      <div class="plan-hd">
        <h2>{plan.title}</h2>
        <span class="muted small">{t("оновлено")} {new Date(plan.updated_at).toLocaleDateString(locale())}</span>
      </div>
      {data.showKcal && total > 0 && (
        <div class="kcal-bar">
          <div>
            <b>
              {eaten} / {data.target || total}
            </b>{' '}
            {t("ккал сьогодні")}
          </div>
          <div class="bar">
            <i style={{ width: `${Math.min(100, (eaten / (data.target || total)) * 100)}%` }} />
          </div>
        </div>
      )}
      {!props.editable && (
        <p class="muted small">
          {t("Сьогодні клієнт відмітив {a} з {b} прийомів їжі.", { a: doneToday, b: data.meals.length })}
        </p>
      )}
      {data.meals.map((meal, mi) => {
        const on = isDone(`m${mi}`);
        const kc = meal.items.reduce((a, i) => a + (i.kcal || 0), 0);
        return (
          <div class={'meal' + (on ? ' done' : '')}>
            <div class="meal-hd">
              <b>{meal.name}</b>
              {data.showKcal && kc > 0 && <span class="muted small">{kc} {t("ккал")}</span>}
              {props.editable ? (
                <button class={'tick' + (on ? ' on' : '')} aria-label={on ? t("Зняти відмітку") : t("З'їдено")} onClick={() => toggleCheck(plan, props.clientId, day, `m${mi}`, checks, setChecks)}>
                  <Icon n="check" size={18} />
                </button>
              ) : (
                <span class={'tick ro' + (on ? ' on' : '')}>
                  <Icon n="check" size={18} />
                </span>
              )}
            </div>
            <ul class="plain">
              {meal.items.map((i) => (
                <li>
                  {i.name}
                  {i.qty && <span class="muted"> · {i.qty}</span>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {data.tips.filter((x) => x.trim()).length > 0 && (
        <div class="card tip">
          <b>{t("Поради")}</b>
          <ul class="plain">
            {data.tips
              .filter((x) => x.trim())
              .map((x) => (
                <li>{x}</li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// Текст, де посилання стають клікабельними (наприклад, відео техніки).
function Linkify(props: { text: string; class?: string }) {
  const parts = props.text.split(/(https?:\/\/\S+)/g);
  return (
    <div class={props.class}>
      {parts.map((p) =>
        /^https?:\/\//.test(p) ? (
          <a href={p} target="_blank" rel="noopener">
            {/youtu/.test(p) ? t("▶ відео") : t("посилання")}
          </a>
        ) : (
          p
        ),
      )}
    </div>
  );
}
