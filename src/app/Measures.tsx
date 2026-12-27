// Заміри тіла: вага з ціллю й орієнтовним прогнозом, обхвати (ліва/права окремо), свої показники,
// фото прогресу і картка «До / після» (лише за згодою клієнта).
import { useEffect, useState } from 'preact/hooks';
import { errText, firstName, notify, photoUrls, sb, today, uploadPhoto } from './lib';
import { Icon, Photo, PhotoPick, Sheet, Spinner, toast } from './ui';
import { locale, t } from './i18n';

const KINDS: [string, string][] = [
  ['chest', 'Груди'],
  ['waist', 'Талія'],
  ['belly', 'Живіт'],
  ['hips', 'Сідниці'],
  ['shoulders', 'Плечі'],
  ['neck', 'Шия'],
  ['biceps_l', 'Біцепс · ліва'],
  ['biceps_r', 'Біцепс · права'],
  ['thigh_l', 'Стегно · ліве'],
  ['thigh_r', 'Стегно · праве'],
  ['calf_l', 'Гомілка · ліва'],
  ['calf_r', 'Гомілка · права'],
];
const DEFAULT_KINDS = ['chest', 'waist', 'belly', 'hips', 'biceps_l', 'biceps_r', 'thigh_l', 'thigh_r'];
const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];

interface Custom {
  key: string;
  name: string;
  unit: string;
}
interface Prefs {
  kinds: string[];
  custom: Custom[];
  goal_kg: number | null;
  remind_dow: number | null;
}
interface M {
  id: string;
  day: string;
  kind: string;
  value: number;
}
interface Data {
  weights: { day: string; kg: number }[];
  ms: M[];
  prefs: Prefs;
  photos: { id: string; day: string; photo_path: string }[];
  shareOk: boolean;
}

const D = (s: string) => new Date(s + 'T12:00:00');
const short = (s: string) => D(s).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' }).replace(/\.$/, '');
const nf = (n: number, d = 1) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString(locale());
const sign = (n: number, d = 1) => (n > 0 ? '+' : n < 0 ? '−' : '') + nf(Math.abs(n), d);

function label(prefs: Prefs, k: string): { name: string; unit: string } {
  const c = prefs.custom.find((x) => x.key === k);
  if (c) return { name: c.name, unit: c.unit };
  const b = KINDS.find((x) => x[0] === k);
  return { name: b ? t(b[1]) : k, unit: t("см") };
}

// Тренд ваги (кг на тиждень) за останні 8 тижнів, лінійна регресія.
function trend(ws: { day: string; kg: number }[]): number | null {
  const since = Date.now() - 56 * 864e5;
  const p = ws.filter((w) => D(w.day).getTime() >= since);
  if (p.length < 3) return null;
  const xs = p.map((w) => D(w.day).getTime() / (7 * 864e5));
  if (xs[xs.length - 1] - xs[0] < 2) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = p.reduce((a, w) => a + w.kg, 0) / p.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => {
    num += (x - mx) * (p[i].kg - my);
    den += (x - mx) ** 2;
  });
  return den ? num / den : null;
}

function useData(clientId: string, n: number): Data | null {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => {
    Promise.all([
      sb.from('weights').select('kg,day,created_at').eq('client_id', clientId).order('day', { ascending: true }).order('created_at', { ascending: true }).limit(1000),
      sb.from('measures').select('id,day,kind,value').eq('client_id', clientId).order('day', { ascending: true }).limit(3000),
      sb.from('measure_prefs').select('kinds,custom,goal_kg,remind_dow').eq('client_id', clientId).maybeSingle(),
      sb.from('body_photos').select('id,day,photo_path').eq('client_id', clientId).order('day', { ascending: true }).limit(200),
      sb.from('client_info').select('share_ok').eq('client_id', clientId).maybeSingle(),
    ]).then(([w, m, p, ph, ci]) => {
      const pr = p.data as Partial<Prefs> | null;
      setD({
        weights: (w.data || []).map((x) => ({ day: x.day, kg: Number(x.kg) })),
        ms: (m.data || []).map((x) => ({ ...x, value: Number(x.value) })) as M[],
        prefs: {
          kinds: pr?.kinds?.length ? pr.kinds : DEFAULT_KINDS,
          custom: Array.isArray(pr?.custom) ? (pr!.custom as Custom[]) : [],
          goal_kg: pr?.goal_kg != null ? Number(pr.goal_kg) : null,
          remind_dow: pr?.remind_dow ?? null,
        },
        photos: (ph.data || []) as Data['photos'],
        shareOk: !!ci.data?.share_ok,
      });
    });
  }, [clientId, n]);
  return d;
}

export function MeasuresPanel(props: { clientId: string; asSpecialist: boolean; linkId?: string; clientName?: string }) {
  const [n, setN] = useState(0);
  const [mode, setMode] = useState<'start' | 'last'>('start');
  const [adding, setAdding] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [ba, setBa] = useState(false);
  const d = useData(props.clientId, n);
  if (!d) return <Spinner />;
  const reload = () => setN(n + 1);
  const ws = d.weights;
  const first = ws[0];
  const last = ws[ws.length - 1];
  const prevW = ws[ws.length - 2];
  const base = mode === 'start' ? first : prevW;
  const goal = d.prefs.goal_kg;
  const rate = trend(ws);
  let pct: number | null = null;
  let eta: string | null = null;
  if (goal && first && last && first.kg !== goal) {
    pct = Math.max(0, Math.min(100, Math.round(((first.kg - last.kg) / (first.kg - goal)) * 100)));
    const left = goal - last.kg;
    if (rate && Math.sign(rate) === Math.sign(left) && Math.abs(left) > 0.05) {
      const weeks = Math.abs(left / rate);
      if (weeks < 104) eta = new Date(Date.now() + weeks * 7 * 864e5).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
    }
  }
  const fast = rate != null && last && Math.abs(rate) > last.kg * 0.01;

  // Показники: вибрані + ті, де вже є записи.
  const keys = [...new Set([...d.prefs.kinds, ...d.prefs.custom.map((c) => c.key), ...d.ms.map((m) => m.kind)])].filter(
    (k) => d.prefs.kinds.includes(k) || d.prefs.custom.some((c) => c.key === k) || d.ms.some((m) => m.kind === k),
  );
  const series = (k: string) => d.ms.filter((m) => m.kind === k);

  async function setShare(v: boolean) {
    const { error } = await sb.from('client_info').upsert({ client_id: props.clientId, share_ok: v }, { onConflict: 'client_id' });
    if (error) return toast(errText(error));
    reload();
  }

  return (
    <div class="meas">
      <div class="row tpl-row">
        {props.asSpecialist && (
          <button class="btn small ghost" onClick={() => setBa(true)}>
            <Icon n="share" size={16} /> {t("До / після")}
          </button>
        )}
        <button class="btn small ghost" onClick={() => setPrefsOpen(true)}>
          📏 {t("Що міряємо")}
        </button>
        {d.prefs.remind_dow && <span class="muted small">🔔 {t("щотижня")}, {t(WD[d.prefs.remind_dow - 1])}</span>}
      </div>

      <div class="card meas-sum">
        <div class="row between">
          <span class="muted small">{t("Вага")}</span>
          {last && <span class="muted small">{t("Останній замір")} {short(last.day)}</span>}
        </div>
        {last ? (
          <>
            <div class="row between">
              <span>
                <b class="big">{nf(last.kg)}</b> <span class="muted">{t("кг")}</span>
              </span>
              {base && base !== last && <b class={last.kg - base.kg <= 0 ? 'teal-t' : 'coral-t'}>{sign(last.kg - base.kg)} {t("кг")}</b>}
            </div>
            {base && base !== last && <span class="muted small">{t("було {kg} кг · {d}", { kg: nf(base.kg), d: short(base.day) })}</span>}
            <div class="subtabs">
              <button class={mode === 'start' ? 'on' : ''} onClick={() => setMode('start')}>
                {t("Від старту")}
              </button>
              <button class={mode === 'last' ? 'on' : ''} onClick={() => setMode('last')}>
                {t("Від минулого")}
              </button>
            </div>
          </>
        ) : (
          <span class="muted small">{t("Ваги ще немає. Додайте перший замір.")}</span>
        )}
        {goal ? (
          <>
            <div class="row between small">
              <span>
                {t("До цілі {g} кг:", { g: nf(goal) })} <b>{last ? sign(goal - last.kg) : '—'} {t("кг")}</b>
              </span>
              {pct != null && <span class="muted">{t("{p}% шляху", { p: pct })}</span>}
            </div>
            {pct != null && (
              <div class="bar">
                <i style={{ width: `${pct}%` }} />
              </div>
            )}
            {eta && (
              <div class="card forecast">
                📈 {t("Орієнтовно: {g} кг ≈ {d}", { g: nf(goal), d: eta })}
                <span class="muted small">
                  {t("Темп {r} кг на тиждень за останні тижні.", { r: sign(rate!) })} {fast ? t("Це швидше, ніж зазвичай радять (0,25–1 % ваги на тиждень).") : t("Це прогноз, а не обіцянка.")}
                </span>
              </div>
            )}
          </>
        ) : (
          <button class="link small" onClick={() => setPrefsOpen(true)}>
            🎯 {t("Вказати ціль ваги")}
          </button>
        )}
      </div>

      <div class="row between">
        <h3 class="sec small-h">{t("Усі заміри")}</h3>
      </div>
      <div class="card meas-list">
        {keys.map((k) => {
          const s = series(k);
          const l = label(d.prefs, k);
          const a = s.length ? (mode === 'start' ? s[0] : s[s.length - 2] || s[0]) : null;
          const b = s[s.length - 1];
          return (
            <button class="meas-row" onClick={() => s.length && setOpen(k)}>
              <span class="grow">{l.name}</span>
              <Spark vals={s.map((x) => x.value)} />
              <span class="meas-v">
                {b ? (
                  <>
                    {a && a !== b && <span class="muted small">{nf(a.value)} → </span>}
                    <b>{nf(b.value)}</b> <span class="muted small">{l.unit}</span>
                    {a && a !== b && <span class={'small ' + (b.value - a.value <= 0 ? 'teal-t' : 'coral-t')}> {sign(b.value - a.value)}</span>}
                  </>
                ) : (
                  <span class="muted small">—</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      <button class="btn wide" onClick={() => setAdding(true)}>
        <Icon n="plus" size={18} /> {t("Додати заміри")}
      </button>

      <h3 class="sec small-h">{t("Фото прогресу")}</h3>
      <div class="bphotos">
        {d.photos.map((p) => (
          <div class="bphoto">
            <Photo path={p.photo_path} class="photo" />
            <span class="muted small">{short(p.day)}</span>
            {!props.asSpecialist && (
              <button
                class="icon-btn"
                aria-label={t("Видалити")}
                onClick={async () => {
                  if (!confirm(t("Видалити фото?"))) return;
                  await sb.from('body_photos').delete().eq('id', p.id);
                  await sb.storage.from('media').remove([p.photo_path]);
                  reload();
                }}
              >
                <Icon n="trash" size={16} />
              </button>
            )}
          </div>
        ))}
        {!d.photos.length && <p class="muted small">{props.asSpecialist ? t("Клієнт ще не додав фото прогресу.") : t("Фото раз на 2–4 тижні в однаковому світлі й позі добре показують зміни. Бачите лише ви і ваш тренер.")}</p>}
      </div>
      {!props.asSpecialist && (
        <>
          <PhotoPick
            label={t("Додати фото прогресу")}
            onPick={async (f) => {
              try {
                const path = await uploadPhoto(props.clientId, 'body', f);
                const { error } = await sb.from('body_photos').insert({ client_id: props.clientId, photo_path: path, day: today() });
                if (error) throw error;
                reload();
              } catch (e) {
                toast(errText(e));
              }
            }}
          />
          <label class="check-row share-ok">
            <input type="checkbox" checked={d.shareOk} onChange={(e) => setShare((e.target as HTMLInputElement).checked)} />
            <span>{t("Дозволяю тренеру зробити картку «До / після» з моїм результатом (ім'я не показується, якщо ви не домовились інакше)")}</span>
          </label>
        </>
      )}

      {adding && <AddMeasures clientId={props.clientId} prefs={d.prefs} onClose={() => setAdding(false)} onSaved={() => (setAdding(false), reload())} />}
      {prefsOpen && <PrefsSheet clientId={props.clientId} prefs={d.prefs} onClose={() => setPrefsOpen(false)} onSaved={() => (setPrefsOpen(false), reload())} />}
      {open && (
        <Sheet title={label(d.prefs, open).name} onClose={() => setOpen(null)}>
          <div class="form">
            {[...series(open)].reverse().map((m) => (
              <div class="row between">
                <span>{short(m.day)}</span>
                <span class="row">
                  <b>
                    {nf(m.value)} {label(d.prefs, open).unit}
                  </b>
                  <button
                    class="icon-btn"
                    aria-label={t("Видалити")}
                    onClick={async () => {
                      const { error } = await sb.from('measures').delete().eq('id', m.id);
                      if (error) return toast(errText(error));
                      reload();
                    }}
                  >
                    <Icon n="trash" size={16} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </Sheet>
      )}
      {ba && <BeforeAfter d={d} clientId={props.clientId} linkId={props.linkId!} clientName={props.clientName || ''} onClose={() => setBa(false)} />}
    </div>
  );
}

function Spark(props: { vals: number[] }) {
  const v = props.vals.slice(-10);
  if (v.length < 2) return <svg class="spark" viewBox="0 0 60 22" />;
  const min = Math.min(...v);
  const max = Math.max(...v);
  const pts = v.map((x, i) => `${(i * 58) / (v.length - 1) + 1},${max === min ? 11 : 2 + (1 - (x - min) / (max - min)) * 18}`).join(' ');
  return (
    <svg class="spark" viewBox="0 0 60 22" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="var(--teal)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    </svg>
  );
}

function AddMeasures(props: { clientId: string; prefs: Prefs; onClose: () => void; onSaved: () => void }) {
  const keys = [...props.prefs.kinds, ...props.prefs.custom.map((c) => c.key)];
  const [day, setDay] = useState(today());
  const [kg, setKg] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function save() {
    const rows = Object.entries(vals)
      .map(([kind, v]) => ({ kind, value: Number(v.replace(',', '.')) }))
      .filter((r) => r.value > 0 && r.value < 10000);
    const w = Number(kg.replace(',', '.'));
    if (!rows.length && !(w > 0)) return toast(t("Введіть хоча б один замір."));
    setBusy(true);
    try {
      const { data: u } = await sb.auth.getUser();
      if (rows.length) {
        const { error } = await sb
          .from('measures')
          .upsert(rows.map((r) => ({ ...r, client_id: props.clientId, day, created_by: u.user?.id })), { onConflict: 'client_id,day,kind' });
        if (error) throw error;
      }
      if (w > 20 && w < 400) {
        const { error } = await sb.from('weights').insert({ client_id: props.clientId, day, kg: w });
        if (error) throw error;
      }
      toast(t("Заміри збережено"));
      props.onSaved();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={t("Додати заміри")} onClose={props.onClose}>
      <div class="form">
        <label>
          <span class="muted small">{t("Дата")}</span>
          <input type="date" max={today()} value={day} onInput={(e) => setDay((e.target as HTMLInputElement).value)} />
        </label>
        <div class="meas-grid">
          <label class="norm-f">
            <span class="muted small">{t("Вага")}</span>
            <span class="row">
              <input inputMode="decimal" value={kg} placeholder="—" onInput={(e) => setKg((e.target as HTMLInputElement).value)} />
              <span class="muted small">{t("кг")}</span>
            </span>
          </label>
          {keys.map((k) => {
            const l = label(props.prefs, k);
            return (
              <label class="norm-f">
                <span class="muted small">{l.name}</span>
                <span class="row">
                  <input inputMode="decimal" value={vals[k] || ''} placeholder="—" onInput={(e) => setVals({ ...vals, [k]: (e.target as HTMLInputElement).value })} />
                  <span class="muted small">{l.unit}</span>
                </span>
              </label>
            );
          })}
        </div>
        <p class="muted small">{t("Порожні поля не зберігаються. Обхвати міряйте зранку, сантиметром без натягу.")}</p>
        <button class="btn wide" disabled={busy} onClick={save}>
          {t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

function PrefsSheet(props: { clientId: string; prefs: Prefs; onClose: () => void; onSaved: () => void }) {
  const [kinds, setKinds] = useState(props.prefs.kinds);
  const [custom, setCustom] = useState(props.prefs.custom);
  const [goal, setGoal] = useState(props.prefs.goal_kg ? String(props.prefs.goal_kg).replace('.', ',') : '');
  const [dow, setDow] = useState<number | null>(props.prefs.remind_dow);
  const [cn, setCn] = useState('');
  const [cu, setCu] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = (k: string) => setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k]);
  async function save() {
    const g = goal.trim() ? Number(goal.replace(',', '.')) : null;
    if (g != null && !(g >= 30 && g <= 300)) return toast(t("Ціль ваги: від 30 до 300 кг."));
    setBusy(true);
    const { error } = await sb
      .from('measure_prefs')
      .upsert({ client_id: props.clientId, kinds, custom, goal_kg: g, remind_dow: dow, updated_at: new Date().toISOString() }, { onConflict: 'client_id' });
    setBusy(false);
    if (error) return toast(errText(error));
    props.onSaved();
  }
  return (
    <Sheet title={t("Що міряємо")} onClose={props.onClose}>
      <div class="form">
        <label class="norm-f">
          <span class="muted small">🎯 {t("Ціль ваги")}</span>
          <span class="row">
            <input inputMode="decimal" value={goal} placeholder="75" onInput={(e) => setGoal((e.target as HTMLInputElement).value)} />
            <span class="muted small">{t("кг")}</span>
          </span>
        </label>
        <span class="muted small">{t("Обхвати")}</span>
        <div class="chips wrap">
          {KINDS.map(([k, l]) => (
            <button class={'chip' + (kinds.includes(k) ? ' on' : '')} onClick={() => toggle(k)}>
              {t(l)}
            </button>
          ))}
        </div>
        <span class="muted small">{t("Свої показники")}</span>
        {custom.map((c) => (
          <div class="row between">
            <span>
              {c.name} <span class="muted small">{c.unit}</span>
            </span>
            <button class="icon-btn" aria-label={t("Видалити")} onClick={() => setCustom(custom.filter((x) => x !== c))}>
              <Icon n="x" size={16} />
            </button>
          </div>
        ))}
        <div class="row custom-add">
          <input placeholder={t("Напр.: біг на 1 км")} maxLength={40} value={cn} onInput={(e) => setCn((e.target as HTMLInputElement).value)} />
          <input class="unit-in" placeholder={t("од.")} maxLength={8} value={cu} onInput={(e) => setCu((e.target as HTMLInputElement).value)} />
          <button
            class="btn small ghost"
            onClick={() => {
              if (!cn.trim()) return;
              setCustom([...custom, { key: 'c:' + Date.now().toString(36), name: cn.trim(), unit: cu.trim() }]);
              setCn('');
              setCu('');
            }}
          >
            <Icon n="plus" size={16} />
          </button>
        </div>
        <span class="muted small">🔔 {t("Нагадувати клієнту про заміри щотижня")}</span>
        <div class="chips wrap">
          <button class={'chip' + (dow == null ? ' on' : '')} onClick={() => setDow(null)}>
            {t("Не нагадувати")}
          </button>
          {WD.map((w, i) => (
            <button class={'chip' + (dow === i + 1 ? ' on' : '')} onClick={() => setDow(i + 1)}>
              {t(w)}
            </button>
          ))}
        </div>
        <button class="btn wide" disabled={busy} onClick={save}>
          {t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

// ---------- «До / після» ----------

const INSTA_KEY = 'trenuno-insta';

function BeforeAfter(props: { d: Data; clientId: string; linkId: string; clientName: string; onClose: () => void }) {
  const { d } = props;
  const canPhoto = d.photos.length >= 2;
  const [withPhoto, setWithPhoto] = useState(canPhoto);
  const [showName, setShowName] = useState(false);
  const [insta, setInsta] = useState(() => localStorage.getItem(INSTA_KEY) || '');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!d.shareOk) return;
    let u = '';
    const h = setTimeout(() => {
      drawBA(d, withPhoto && canPhoto, showName ? firstName(props.clientName) : '', insta).then((f) => {
        setFile(f);
        u = URL.createObjectURL(f);
        setUrl(u);
      });
    }, 250);
    return () => {
      clearTimeout(h);
      if (u) URL.revokeObjectURL(u);
    };
  }, [withPhoto, showName, insta]);

  async function ask() {
    const { data: u } = await sb.auth.getUser();
    const { data, error } = await sb
      .from('messages')
      .insert({ link_id: props.linkId, sender_id: u.user!.id, body: t("Можна я зроблю картку «До / після» з вашим результатом для свого Instagram? Ім'я не покажу. Якщо згодні, увімкніть дозвіл у розділі «Прогрес».") })
      .select('id')
      .single();
    if (error) return toast(errText(error));
    notify('message', data.id);
    setAsked(true);
    toast(t("Запит надіслано в чат"));
  }
  async function share() {
    if (!file) return;
    const nav = navigator as Navigator & { canShare?: (x: unknown) => boolean };
    if (nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file] });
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
    <Sheet title={t("До / після")} onClose={props.onClose}>
      <div class="form">
        {!d.shareOk ? (
          <>
            <p>{t("Фото й результати клієнта особисті. Картку можна зробити, коли клієнт сам увімкне дозвіл у своєму розділі «Прогрес».")}</p>
            <button class="btn wide" disabled={asked} onClick={ask}>
              {asked ? t("Запит надіслано") : t("Попросити дозвіл у чаті")}
            </button>
          </>
        ) : (
          <>
            <div class="subtabs">
              <button class={withPhoto && canPhoto ? 'on' : ''} disabled={!canPhoto} onClick={() => setWithPhoto(true)}>
                {t("Фото і цифри")}
              </button>
              <button class={!withPhoto || !canPhoto ? 'on' : ''} onClick={() => setWithPhoto(false)}>
                {t("Лише цифри")}
              </button>
            </div>
            {!canPhoto && <span class="muted small">{t("Для фото потрібно хоча б 2 фото прогресу від клієнта.")}</span>}
            {url ? <img class="report-img" src={url} alt={t("До / після")} /> : <Spinner />}
            <label class="check-row">
              <input type="checkbox" checked={showName} onChange={(e) => setShowName((e.target as HTMLInputElement).checked)} />
              <span>{t("Показати ім'я клієнта (лише якщо він погодився)")}</span>
            </label>
            <label class="norm-f">
              <span class="muted small">{t("Ваш Instagram на картці")}</span>
              <input
                placeholder="@trainer"
                maxLength={40}
                value={insta}
                onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value;
                  setInsta(v);
                  try {
                    localStorage.setItem(INSTA_KEY, v);
                  } catch {}
                }}
              />
            </label>
            <button class="btn wide" disabled={!file} onClick={share}>
              <Icon n="share" size={18} /> {t("Поділитися або зберегти")}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}

async function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((r) => {
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.onload = () => r(i);
    i.onerror = () => r(null);
    i.src = src;
  });
}

async function drawBA(d: Data, withPhoto: boolean, name: string, insta: string): Promise<File> {
  const W = 1080;
  const H = 1920;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const F = (w: number, px: number) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#F0FDFA');
  grad.addColorStop(1, '#FFFFFF');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#0D9488';
  g.font = F(700, 38);
  g.fillText(t("РЕЗУЛЬТАТ КЛІЄНТА").toUpperCase(), 80, 120);
  const ws = d.weights;
  const a = ws[0];
  const b = ws[ws.length - 1];
  const weeks = a && b ? Math.max(1, Math.round((D(b.day).getTime() - D(a.day).getTime()) / (7 * 864e5))) : 0;
  g.fillStyle = '#1E293B';
  g.font = F(800, 170);
  g.fillText(a && b && a !== b ? `${sign(b.kg - a.kg)} ${t("кг")}` : '—', 70, 320);
  g.fillStyle = '#64748B';
  g.font = F(500, 46);
  if (weeks) g.fillText(t("за {n} тиж.", { n: weeks }), 80, 400);
  // обхвати: найбільші зміни
  const keys = [...new Set(d.ms.map((m) => m.kind))];
  const deltas = keys
    .map((k) => {
      const s = d.ms.filter((m) => m.kind === k);
      return { k, v: s.length > 1 ? s[s.length - 1].value - s[0].value : 0 };
    })
    .filter((x) => x.v < 0)
    .sort((x, y) => x.v - y.v)
    .slice(0, 3);
  let x = 80;
  g.font = F(700, 38);
  for (const dl of deltas) {
    const s = `${sign(dl.v)} ${label(d.prefs, dl.k).unit} ${label(d.prefs, dl.k).name.toLowerCase()}`;
    const w = g.measureText(s).width + 48;
    if (x + w > W - 80) break;
    g.fillStyle = '#CCFBF1';
    rr(g, x, 450, w, 70, 35);
    g.fill();
    g.fillStyle = '#115E59';
    g.fillText(s, x + 24, 498);
    x += w + 16;
  }
  let y = 580;
  if (withPhoto && d.photos.length >= 2) {
    const ps = [d.photos[0], d.photos[d.photos.length - 1]];
    const urls = await photoUrls(ps.map((p) => p.photo_path));
    const imgs = await Promise.all(ps.map((p) => loadImg(urls[p.photo_path])));
    const pw = 445;
    const ph = 780;
    imgs.forEach((im, i) => {
      const px = 80 + i * (pw + 30);
      g.save();
      rr(g, px, y, pw, ph, 32);
      g.clip();
      g.fillStyle = '#E2E8F0';
      g.fillRect(px, y, pw, ph);
      if (im) {
        const s = Math.max(pw / im.width, ph / im.height);
        g.drawImage(im, px + (pw - im.width * s) / 2, y + (ph - im.height * s) / 2, im.width * s, im.height * s);
      }
      g.restore();
      g.fillStyle = 'rgba(15,23,42,0.65)';
      rr(g, px + 20, y + ph - 90, 200, 64, 32);
      g.fill();
      g.fillStyle = '#fff';
      g.font = F(700, 34);
      g.fillText(i ? t("Після") : t("До"), px + 44, y + ph - 46);
    });
    y += ph + 70;
  } else {
    // без фото: таблиця «було → стало»
    const rows: [string, string][] = [];
    if (a && b) rows.push([t("Вага"), `${nf(a.kg)} → ${nf(b.kg)} ${t("кг")}`]);
    for (const k of keys.slice(0, 8)) {
      const s = d.ms.filter((m) => m.kind === k);
      if (s.length > 1) rows.push([label(d.prefs, k).name, `${nf(s[0].value)} → ${nf(s[s.length - 1].value)} ${label(d.prefs, k).unit}`]);
    }
    for (const [l, v] of rows) {
      g.fillStyle = '#64748B';
      g.font = F(500, 42);
      g.fillText(l, 80, y + 60);
      g.fillStyle = '#1E293B';
      g.font = F(700, 42);
      g.fillText(v, W - 80 - g.measureText(v).width, y + 60);
      y += 100;
    }
    y += 40;
  }
  g.strokeStyle = '#E2E8F0';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(80, H - 260);
  g.lineTo(W - 80, H - 260);
  g.stroke();
  g.fillStyle = '#1E293B';
  g.font = F(700, 44);
  if (name) g.fillText(name, 80, H - 170);
  if (insta) {
    g.fillStyle = '#0D9488';
    g.font = F(700, 44);
    const s = insta.startsWith('@') ? insta : '@' + insta;
    g.fillText(s, W - 80 - g.measureText(s).width, H - 170);
  }
  g.fillStyle = '#F97316';
  g.font = F(600, 38);
  g.fillText(t("Хочете так само? Пишіть у Direct"), 80, H - 100);
  const blob: Blob = await new Promise((r) => c.toBlob((x) => r(x!), 'image/png'));
  return new File([blob], `trenuno-result-${today()}.png`, { type: 'image/png' });
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
