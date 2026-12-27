// «Огляд» у картці клієнта для фахівця: «Обережно», підказки з дією, останні показники, активність за період.
import { useEffect, useState } from 'preact/hooks';
import { errText, firstName, sb, type Link, type MealData, type Profile as P } from './lib';
import { go, Icon, Sheet, Spinner, toast } from './ui';
import { locale, t } from './i18n';
import { localDay } from './Tracking';
import { loadNorms } from './Norms';

interface Note {
  id: string;
  body: string;
  important: boolean;
  created_at: string;
}

interface Data {
  health: string;
  notes: Note[];
  food: { created_at: string; kcal: { total?: { kcal?: number } } | null }[];
  weights: { kg: number; created_at: string }[];
  done: { day: string; created_at: string; plan_id: string | null }[];
  target: number | null;
  lastMsg: string | null;
}

const DAY = 864e5;
const fmtKg = (n: number) => n.toLocaleString(locale(), { maximumFractionDigits: 1 });
const ddmm = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' });

export function SpecOverview(props: { link: Link; client: P }) {
  const cid = props.client.id;
  const base = `client/${cid}/`;
  const name = firstName(props.client.full_name) || t("Клієнт");
  const [d, setD] = useState<Data | null>(null);
  const [period, setPeriod] = useState<7 | 28 | 91>(28);
  const [noteEdit, setNoteEdit] = useState<Note | 'new' | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    const since = new Date(Date.now() - 100 * DAY).toISOString();
    Promise.all([
      sb.from('client_info').select('health').eq('client_id', cid).maybeSingle(),
      sb.from('spec_notes').select('*').eq('link_id', props.link.id).order('created_at', { ascending: false }),
      sb.from('food_logs').select('created_at,kcal').eq('client_id', cid).gte('created_at', since).limit(2000),
      sb.from('weights').select('kg,created_at').eq('client_id', cid).order('created_at', { ascending: true }).limit(1000),
      sb.from('checks').select('day,created_at,plan_id').eq('client_id', cid).like('item_key', '%:done').gte('created_at', since).limit(1000),
      sb.from('plans').select('data').eq('link_id', props.link.id).eq('kind', 'meal').eq('active', true).limit(1),
      sb.from('messages').select('created_at').eq('link_id', props.link.id).eq('sender_id', cid).order('created_at', { ascending: false }).limit(1),
      loadNorms(cid),
    ]).then(([i, nt, f, w, c, pl, m, nm]) => {
      setD({
        health: i.data?.health || '',
        notes: (nt.data || []) as Note[],
        food: (f.data || []) as Data['food'],
        weights: (w.data || []).map((x) => ({ kg: Number(x.kg), created_at: x.created_at })),
        done: (c.data || []) as Data['done'],
        target: nm.kcal || ((pl.data?.[0]?.data as MealData | undefined)?.target as number) || null,
        lastMsg: m.data?.[0]?.created_at || null,
      });
    });
  }, [cid, n]);

  if (!d) return <Spinner />;

  const now = Date.now();
  const important = d.notes.filter((x) => x.important);
  const days = (iso: string) => Math.floor((now - new Date(iso).getTime()) / DAY);

  // ---- Підказки ----
  const tips: { ic: string; title: string; sub: string; btn: string; to: string }[] = [];
  const lastDone = [...d.done].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (lastDone && days(lastDone.created_at) <= 3)
    tips.push({ ic: '🏋️', title: t("{name}: тренування виконано", { name }), sub: ddmm(lastDone.created_at), btn: t("Подивитись"), to: 'workout' });
  const recentW = d.weights.filter((x) => days(x.created_at) <= 21);
  if (recentW.length >= 2 && days(recentW[0].created_at) >= 14) {
    const kgs = recentW.map((x) => x.kg);
    if (Math.max(...kgs) - Math.min(...kgs) < 0.5)
      tips.push({ ic: '⚖️', title: t("Вага стоїть уже {n} дн.", { n: days(recentW[0].created_at) }), sub: `${fmtKg(recentW[0].kg)} → ${fmtKg(recentW[recentW.length - 1].kg)} ${t("кг")}`, btn: t("Прогрес"), to: 'progress' });
  }
  const lastAny = [d.food[d.food.length - 1]?.created_at, d.weights[d.weights.length - 1]?.created_at, lastDone?.created_at, d.lastMsg]
    .filter(Boolean)
    .sort()
    .pop() as string | undefined;
  const quiet = lastAny ? days(lastAny) : days(props.link.created_at);
  if (quiet >= 3) tips.push({ ic: '🔕', title: t("Без звітів {n} дн.", { n: quiet }), sub: lastAny ? t("останній {date}", { date: ddmm(lastAny) }) : t("ще жодного звіту"), btn: t("Написати"), to: 'chat' });

  // ---- Останнє ----
  const y = new Date(now - DAY);
  const yKey = localDay(y.toISOString());
  const yFood = d.food.filter((f) => localDay(f.created_at) === yKey);
  const yKcal = Math.round(yFood.reduce((a, f) => a + (Number(f.kcal?.total?.kcal) || 0), 0));
  const wLast = d.weights[d.weights.length - 1];
  const wWeek = [...d.weights].reverse().find((x) => days(x.created_at) >= 6 && x !== wLast);

  // ---- Активність за період ----
  const buckets = period === 7 ? 7 : period === 28 ? 4 : 13;
  const span = period / buckets; // днів у стовпчику
  const start = now - period * DAY;
  const bucketOf = (iso: string) => Math.min(buckets - 1, Math.floor((new Date(iso).getTime() - start) / (span * DAY)));
  const inP = (iso: string) => new Date(iso).getTime() >= start;
  const gym = new Array(buckets).fill(0);
  const doneDays = new Set<string>();
  for (const x of d.done)
    if (inP(x.created_at) && !doneDays.has(x.day)) {
      doneDays.add(x.day);
      gym[bucketOf(x.created_at)]++;
    }
  const foodSets: Set<string>[] = Array.from({ length: buckets }, () => new Set());
  for (const f of d.food) if (inP(f.created_at)) foodSets[bucketOf(f.created_at)].add(localDay(f.created_at));
  const food = foodSets.map((s) => s.size);
  const foodTotal = food.reduce((a, b) => a + b, 0);
  const wIn = d.weights.filter((x) => inP(x.created_at));
  const wDelta = wIn.length >= 2 ? Math.round((wIn[wIn.length - 1].kg - wIn[0].kg) * 10) / 10 : null;

  return (
    <div class="page ov">
      {(d.health || important.length > 0) && (
        <div class="card caution">
          <b class="caution-hd">⚠️ {t("Обережно")}</b>
          {d.health && (
            <div class="caution-row">
              <span class="pre">{d.health}</span>
              <span class="muted small">{t("Здоров'я · зі слів клієнта")}</span>
            </div>
          )}
          {important.map((x) => (
            <button class="caution-row" onClick={() => setNoteEdit(x)}>
              <span class="pre">{x.body}</span>
              <span class="muted small">
                {t("Нотатка")} · {ddmm(x.created_at)}
              </span>
            </button>
          ))}
        </div>
      )}

      {tips.map((x) => (
        <div class="card hint">
          <span class="tip-ic">{x.ic}</span>
          <span class="grow">
            <b>{x.title}</b>
            <span class="muted small">{x.sub}</span>
          </span>
          <button class="btn small ghost" onClick={() => go(base + x.to)}>
            {x.btn}
          </button>
        </div>
      ))}

      <h2 class="sec">{t("Останнє")}</h2>
      <div class="tiles two">
        <a class="tile" href={'#' + base + 'food'}>
          <span class="muted small">🍽 {t("Харчування · вчора")}</span>
          <b>{yFood.length ? (yKcal ? `≈ ${yKcal} ${t("ккал")}` : t("записів: {n}", { n: yFood.length })) : '—'}</b>
          <span class="muted small">{d.target ? t("норма {n}", { n: d.target }) : yFood.length ? t("записів: {n}", { n: yFood.length }) : t("нічого не записано")}</span>
        </a>
        <a class="tile" href={'#' + base + 'progress'}>
          <span class="muted small">⚖️ {wLast ? t("Вага · {date}", { date: ddmm(wLast.created_at) }) : t("Вага")}</span>
          <b>{wLast ? `${fmtKg(wLast.kg)} ${t("кг")}` : '—'}</b>
          <span class="muted small">{wWeek ? t("тиждень тому {kg}", { kg: fmtKg(wWeek.kg) }) : wLast ? t("перший замір") : t("ще немає")}</span>
        </a>
      </div>

      <h2 class="sec">{t("Активність за період")}</h2>
      <div class="chips">
        {([
          [7, t("7 днів")],
          [28, t("4 тижні")],
          [91, t("3 місяці")],
        ] as [7 | 28 | 91, string][]).map(([v, l]) => (
          <button class={'chip small' + (period === v ? ' on' : '')} onClick={() => setPeriod(v)}>
            {l}
          </button>
        ))}
      </div>
      <div class="card act">
        <div class="act-row">
          <span class="grow">
            <b>🏋️ {t("Тренування")}</b>
            <span class="muted small">{t("днів із тренуванням")}</span>
          </span>
          <b class="act-n">{doneDays.size}</b>
        </div>
        <Bars values={gym} cls="gym" />
        <div class="act-row">
          <span class="grow">
            <b>🍽 {t("Харчування")}</b>
            <span class="muted small">{t("днів із записами з {n}", { n: period })}</span>
          </span>
          <b class="act-n">{foodTotal}</b>
        </div>
        <Bars values={food} cls="food" />
        <div class="act-row">
          <span class="grow">
            <b>⚖️ {t("Вага")}</b>
            <span class="muted small">{wIn.length ? t("замірів: {n}", { n: wIn.length }) : t("замірів не було")}</span>
          </span>
          <b class={'act-n ' + (wDelta === null ? '' : wDelta < 0 ? 'teal-t' : wDelta > 0 ? 'coral-t' : '')}>
            {wDelta === null ? '—' : `${wDelta > 0 ? '+' : wDelta < 0 ? '−' : ''}${fmtKg(Math.abs(wDelta))} ${t("кг")}`}
          </b>
        </div>
      </div>

      <div class="plans-hd">
        <h2 class="sec">{t("Нотатки")}</h2>
        <button class="btn small ghost" onClick={() => setNoteEdit('new')}>
          <Icon n="plus" size={16} /> {t("Нотатка")}
        </button>
      </div>
      <p class="muted small">{t("Бачите лише ви. Важливі показуються вгорі в «Обережно».")}</p>
      {d.notes.map((x) => (
        <button class="card note-row" onClick={() => setNoteEdit(x)}>
          <span class="pre grow">
            {x.important && '⚠️ '}
            {x.body}
          </span>
          <span class="muted small">{ddmm(x.created_at)}</span>
        </button>
      ))}
      {noteEdit && (
        <NoteSheet
          linkId={props.link.id}
          note={noteEdit === 'new' ? null : noteEdit}
          onClose={() => setNoteEdit(null)}
          onSaved={() => {
            setNoteEdit(null);
            setN(n + 1);
          }}
        />
      )}
    </div>
  );
}

function Bars(props: { values: number[]; cls: string }) {
  const max = Math.max(1, ...props.values);
  return (
    <div class={'bars ' + props.cls} style={{ gridTemplateColumns: `repeat(${props.values.length}, 1fr)` }}>
      {props.values.map((v) => (
        <span class="bar-col">
          <span class="bar-v">{v || ''}</span>
          <i style={{ height: `${Math.max(4, (v / max) * 44)}px` }} class={v ? '' : 'zero'} />
        </span>
      ))}
    </div>
  );
}

function NoteSheet(props: { linkId: string; note: Note | null; onClose: () => void; onSaved: () => void }) {
  const [body, setBody] = useState(props.note?.body || '');
  const [imp, setImp] = useState(props.note?.important || false);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!body.trim()) return toast(t("Напишіть нотатку."));
    setBusy(true);
    const row = { body: body.trim().slice(0, 1000), important: imp };
    const { error } = props.note
      ? await sb.from('spec_notes').update(row).eq('id', props.note.id)
      : await sb.from('spec_notes').insert({ ...row, link_id: props.linkId });
    setBusy(false);
    if (error) return toast(errText(error));
    props.onSaved();
  }
  return (
    <Sheet title={props.note ? t("Нотатка") : t("Нова нотатка")} onClose={props.onClose}>
      <div class="form">
        <textarea rows={4} maxLength={1000} value={body} autoFocus onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)} placeholder={t("Наприклад: після травми меніска до січня без бігу, велосипед можна")} />
        <label class="check-row">
          <input type="checkbox" checked={imp} onChange={(e) => setImp((e.target as HTMLInputElement).checked)} />
          <span>{t("Важливо: показувати в «Обережно»")}</span>
        </label>
        <p class="muted small">{t("Клієнт нотатки не бачить.")}</p>
        <button class="btn wide" disabled={busy} onClick={save}>
          {t("Зберегти")}
        </button>
        {props.note && (
          <button
            class="btn ghost wide"
            onClick={async () => {
              if (!confirm(t("Видалити нотатку?"))) return;
              await sb.from('spec_notes').delete().eq('id', props.note!.id);
              props.onSaved();
            }}
          >
            {t("Видалити")}
          </button>
        )}
      </div>
    </Sheet>
  );
}
