// Щоденник клієнта: фото тарілок (з коментарями фахівця) і вага.
import { useEffect, useState } from 'preact/hooks';
import { api, dayLabel, errText, notify, sb, timeLabel, today, uploadPhoto, type FoodKcal, type FoodLog, type MealData, type Plan, type Weight } from './lib';
import { Empty, Icon, Photo, PhotoPick, Sheet, Spinner, toast, WeightChart } from './ui';
import { lang, locale, t } from './i18n';
import { mealName } from './i18n-core';

export const MEAL_TYPES = ['Сніданок', 'Обід', 'Вечеря', 'Перекус'];
export const mealLabel = (m: string) => mealName(lang, m);
const isSnackN = (m: string) => /^Перекус \d+$/.test(m || '');

export function guessMeal(): string {
  const h = new Date().getHours();
  if (h < 11) return 'Сніданок';
  if (h < 13) return 'Перекус';
  if (h < 16) return 'Обід';
  if (h < 18) return 'Перекус';
  return 'Вечеря';
}

// ---------- Додати прийом їжі: фото тарілки або просто запис ----------
export function AddFood(props: { clientId: string; file?: File; meal?: string; day?: string; onClose: () => void; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(props.file || null);
  const [preview, setPreview] = useState<string | null>(null);
  const [meal, setMeal] = useState(props.meal || guessMeal());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  async function save() {
    if (!file && !note.trim()) return toast(t("Додайте фото або напишіть, що ви з'їли."));
    setBusy(true);
    try {
      const photo_path = file ? await uploadPhoto(props.clientId, 'food', file) : null;
      const row: Record<string, unknown> = { client_id: props.clientId, meal, note: note.trim(), photo_path };
      // Запис за минулий день (забули додати вчора): та сама година, але потрібна дата.
      if (props.day && props.day !== today()) {
        const now = new Date();
        const d = new Date(props.day + 'T12:00:00');
        d.setHours(now.getHours(), now.getMinutes(), 0, 0);
        row.created_at = d.toISOString();
      }
      const { data, error } = await sb.from('food_logs').insert(row).select().single();
      if (error) throw error;
      notify('food', data.id);
      toast(t("Збережено. Фахівець побачить запис."));
      props.onSaved();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={mealLabel(meal) || t("Прийом їжі")} onClose={props.onClose}>
      <div class="form">
        {preview ? <img src={preview} class="preview" alt={t("Фото тарілки")} /> : null}
        <PhotoPick class="btn ghost wide" label={file ? t("Інше фото") : t("📷 Зробити або вибрати фото")} onPick={setFile} />
        <div class="chips">
          {[...MEAL_TYPES, ...(props.meal && isSnackN(props.meal) ? [props.meal] : [])].map((m) => (
            <button class={'chip' + (m === meal ? ' on' : '')} onClick={() => setMeal(m)}>
              {mealLabel(m)}
            </button>
          ))}
        </div>
        <textarea
          rows={2}
          placeholder={file ? t("Коментар (необов'язково)") : t("Що ви з'їли? Напр.: гречка 150 г, курка, салат")}
          value={note}
          onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
        />
        <button class="btn" disabled={busy || (!file && !note.trim())} onClick={save}>
          {busy ? t("Надсилаємо…") : t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

// ---------- Щоденник харчування: дні й прийоми їжі (сніданок, перекус, обід, вечеря) ----------
const MEAL_ICON: Record<string, string> = { 'Сніданок': '🌅', 'Перекус': '🍎', 'Обід': '☀️', 'Вечеря': '🌙' };

export function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
function shiftDay(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return localDay(d.toISOString());
}

// Страви з меню фахівця для цього прийому їжі (за назвою: «Сніданок», «Обід» тощо).
function plannedFor(plans: Plan[], meal: string): string {
  const key = meal.toLowerCase();
  const alt = t(meal).toLowerCase();
  for (const p of plans) {
    const m = (p.data as MealData).meals?.find((x) => {
      const n = (x.name || '').toLowerCase();
      return n.includes(key) || n.includes(alt);
    });
    if (m && m.items.length) return m.items.map((i) => i.name + (i.qty ? ' ' + i.qty : '')).join(', ');
  }
  return '';
}

export function FoodDiary(props: { clientId: string; asSpecialist: boolean; plans?: Plan[]; reload?: number }) {
  const [items, setItems] = useState<FoodLog[] | null>(null);
  const [day, setDay] = useState(today());
  const [n, setN] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [extra, setExtra] = useState<Record<string, number>>({});
  useEffect(() => {
    sb.from('food_logs')
      .select('*')
      .eq('client_id', props.clientId)
      .gte('created_at', new Date(Date.now() - 15 * 864e5).toISOString())
      .order('created_at', { ascending: true })
      .limit(300)
      .then(({ data }) => setItems((data || []) as FoodLog[]));
  }, [props.clientId, props.reload, n]);
  if (!items) return <Spinner />;

  const t0 = today();
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(t0, i - 6));
  const has = new Set(items.map((f) => localDay(f.created_at)));
  const mine = items.filter((f) => localDay(f.created_at) === day);
  const plans = props.plans || [];
  const target = plans.map((p) => (p.data as MealData).target).find((x) => x) || null;
  const known = mine.filter((f) => f.kcal?.total?.kcal != null);
  const sum = (k: 'kcal' | 'protein' | 'fat' | 'carbs') => Math.round(known.reduce((a, f) => a + (Number(f.kcal!.total[k]) || 0), 0));
  const others = mine.filter((f) => !MEAL_TYPES.includes(f.meal) && !isSnackN(f.meal));
  // Додаткові перекуси: «Перекус 2», «Перекус 3»… (з записів цього дня + щойно додані кнопкою).
  const usedN = Math.max(1, ...mine.filter((f) => isSnackN(f.meal)).map((f) => Number(f.meal.split(' ')[1])));
  const snackN = Math.min(9, Math.max(usedN, extra[day] || 1));
  const snacks = Array.from({ length: snackN - 1 }, (_, i) => `Перекус ${i + 2}`);
  const sections = [...MEAL_TYPES, ...snacks, ...(others.length ? [''] : [])];

  return (
    <div class="diary">
      <div class="row between diary-hd">
        <b>{cap(new Date(day + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }))}</b>
        {day !== t0 && (
          <button class="link small" onClick={() => setDay(t0)}>
            {t("Сьогодні")}
          </button>
        )}
      </div>
      <div class="days">
        {days.map((d) => {
          const dt = new Date(d + 'T12:00');
          return (
            <button class={'day' + (d === day ? ' on' : '')} onClick={() => setDay(d)}>
              <small>{dt.toLocaleDateString(locale(), { weekday: 'short' })}</small>
              <b>{dt.getDate()}</b>
              <i class={has.has(d) ? 'dot on' : 'dot'} />
            </button>
          );
        })}
      </div>

      {(known.length > 0 || target) && (
        <div class="card day-sum">
          <div class="row between">
            <span>
              <b class="big">≈ {sum('kcal')}</b> {target ? t("з {n} ккал", { n: target }) : t("ккал")}
            </span>
            {target && <span class="muted small">{t("залишок")} {Math.max(0, target - sum('kcal'))}</span>}
          </div>
          {target && (
            <div class="bar">
              <i style={{ width: `${Math.min(100, (sum('kcal') / target) * 100)}%` }} />
            </div>
          )}
          <div class="muted small">
            {t("Б")} {sum('protein')} {t("г")} · {t("Ж")} {sum('fat')} {t("г")} · {t("В")} {sum('carbs')} {t("г")}
            {mine.length > known.length && ' · ' + t("пораховано {a} з {b} записів", { a: known.length, b: mine.length })}
          </div>
        </div>
      )}

      {sections.map((m) => {
        const list = m ? mine.filter((f) => f.meal === m) : others;
        const kc = Math.round(list.reduce((a, f) => a + (Number(f.kcal?.total?.kcal) || 0), 0));
        const plan = m && !isSnackN(m) ? plannedFor(plans, m) : '';
        return (
          <div class={'meal-sec' + (list.length ? ' filled' : '')}>
            <div class="meal-sec-hd">
              <span class="meal-ic">{MEAL_ICON[m] || (isSnackN(m) ? '🍎' : '🍽')}</span>
              <div class="grow">
                <b>{m ? mealLabel(m) : t("Інше")}</b>
                <div class="muted small">
                  {list.length ? t("записів: {n}", { n: list.length }) + (kc ? ` · ≈ ${kc} ${t("ккал")}` : '') : props.asSpecialist ? t("немає записів") : t("ще нічого")}
                </div>
              </div>
              {!props.asSpecialist && m && (
                <button class="plus" aria-label={t("Додати: {meal}", { meal: mealLabel(m) })} onClick={() => setAdding(m)}>
                  <Icon n="plus" />
                </button>
              )}
            </div>
            {plan && <div class="meal-plan muted small">{t("За меню:")} {plan}</div>}
            {list.map((f) => (
              <FoodCard f={f} asSpecialist={props.asSpecialist} onChanged={() => setN(n + 1)} />
            ))}
          </div>
        );
      })}
      {!props.asSpecialist && snackN < 9 && (
        <button class="btn ghost wide add-snack" onClick={() => setExtra({ ...extra, [day]: snackN + 1 })}>
          <Icon n="plus" /> {t("Додати ще перекус")}
        </button>
      )}
      {adding && (
        <AddFood
          clientId={props.clientId}
          meal={adding}
          day={day}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            setN(n + 1);
          }}
        />
      )}
    </div>
  );
}

// ---------- Стрічка тарілок ----------
export function FoodList(props: { clientId: string; asSpecialist: boolean; reload?: number; limit?: number }) {
  const [items, setItems] = useState<FoodLog[] | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    sb.from('food_logs')
      .select('*')
      .eq('client_id', props.clientId)
      .order('created_at', { ascending: false })
      .limit(props.limit || 60)
      .then(({ data }) => setItems((data || []) as FoodLog[]));
  }, [props.clientId, props.reload, n]);
  if (!items) return <Spinner />;
  if (!items.length)
    return <Empty icon="🍽">{props.asSpecialist ? t("Клієнт ще не надсилав фото тарілок.") : t("Тут будуть ваші фото тарілок. Фахівець бачить їх і коментує.")}</Empty>;
  let last = '';
  return (
    <div class="food-list">
      {items.map((f) => {
        const d = dayLabel(f.created_at);
        const sep = d !== last;
        last = d;
        return (
          <>
            {sep && <div class="day-sep">{d}</div>}
            <FoodCard f={f} asSpecialist={props.asSpecialist} onChanged={() => setN(n + 1)} />
          </>
        );
      })}
    </div>
  );
}

function FoodCard(props: { f: FoodLog; asSpecialist: boolean; onChanged: () => void }) {
  const { f } = props;
  const [edit, setEdit] = useState(false);
  const [c, setC] = useState(f.comment);
  const [act, setAct] = useState<'edit' | 'ask' | null>(null);
  async function saveComment() {
    const { error } = await sb.rpc('comment_food', { p_id: f.id, p_comment: c.trim() });
    if (error) return toast(errText(error));
    if (c.trim()) notify('comment', f.id);
    setEdit(false);
    props.onChanged();
  }
  async function remove() {
    if (!confirm(f.photo_path ? t("Видалити це фото?") : t("Видалити цей запис?"))) return;
    const { error } = await sb.from('food_logs').delete().eq('id', f.id);
    if (error) toast(errText(error));
    else props.onChanged();
  }
  return (
    <div class={'food-card' + (f.photo_path ? '' : ' nophoto')}>
      <Photo path={f.photo_path} class="food-photo" alt={mealLabel(f.meal)} />
      <div class="food-body">
        <div class="row between">
          <b>{f.meal ? mealLabel(f.meal) : t("Прийом їжі")}</b>
          <span class="muted small">{timeLabel(f.created_at)}</span>
        </div>
        {f.note && <p>{f.note}</p>}
        <KcalBlock f={f} asSpecialist={props.asSpecialist} onChanged={props.onChanged} />
        {props.asSpecialist ? (
          edit ? (
            <div class="row">
              <input class="grow" value={c} placeholder={t("Ваш коментар")} onInput={(e) => setC((e.target as HTMLInputElement).value)} autoFocus />
              <button class="btn small" onClick={saveComment}>
                OK
              </button>
            </div>
          ) : f.comment ? (
            <p class="comment" onClick={() => setEdit(true)}>
              💬 {f.comment}
            </p>
          ) : (
            <div class="row">
              {[t("👍 Супер!"), t("👌 Добре"), t("Додай овочів 🥦"), t("Більше білка 🍗")].map((q) => (
                <button
                  class="chip small"
                  onClick={async () => {
                    const { error } = await sb.rpc('comment_food', { p_id: f.id, p_comment: q });
                    if (error) return toast(errText(error));
                    notify('comment', f.id);
                    props.onChanged();
                  }}
                >
                  {q}
                </button>
              ))}
              <button class="chip small" onClick={() => setEdit(true)}>
                {t("✏️ Свій")}
              </button>
            </div>
          )
        ) : (
          <>
            {f.comment && <p class="comment">💬 {f.comment}</p>}
            <div class="food-acts">
              <button class="link small" onClick={() => setAct('ask')}>
                💬 {t("Запитати фахівця")}
              </button>
              <button class="link small" onClick={() => setAct('edit')}>
                ✏️ {t("Змінити")}
              </button>
              <button class="link small del" onClick={remove}>
                {t("Видалити")}
              </button>
            </div>
            {act === 'edit' && <EditFood f={f} onClose={() => setAct(null)} onSaved={() => { setAct(null); props.onChanged(); }} />}
            {act === 'ask' && <AskAboutFood f={f} onClose={() => setAct(null)} />}
          </>
        )}
      </div>
    </div>
  );
}

// Клієнт змінює прийом їжі або опис запису.
function EditFood(props: { f: FoodLog; onClose: () => void; onSaved: () => void }) {
  const [meal, setMeal] = useState(props.f.meal);
  const [note, setNote] = useState(props.f.note);
  const [busy, setBusy] = useState(false);
  const opts = [...MEAL_TYPES, ...(props.f.meal && !MEAL_TYPES.includes(props.f.meal) ? [props.f.meal] : [])];
  async function save() {
    if (!props.f.photo_path && !note.trim()) return toast(t("Додайте фото або напишіть, що ви з'їли."));
    setBusy(true);
    const { error } = await sb.from('food_logs').update({ meal, note: note.trim() }).eq('id', props.f.id);
    setBusy(false);
    if (error) return toast(errText(error));
    props.onSaved();
  }
  return (
    <Sheet title={t("Змінити запис")} onClose={props.onClose}>
      <div class="form">
        <div class="chips">
          {opts.map((m) => (
            <button class={'chip' + (m === meal ? ' on' : '')} onClick={() => setMeal(m)}>
              {mealLabel(m)}
            </button>
          ))}
        </div>
        <textarea rows={3} placeholder={t("Що ви з'їли? Напр.: гречка 150 г, курка, салат")} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} />
        <button class="btn" disabled={busy} onClick={save}>
          {busy ? t("Зберігаємо…") : t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

// Клієнт питає фахівця про страву: повідомлення в чат разом із фото.
function AskAboutFood(props: { f: FoodLog; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!text.trim()) return toast(t("Напишіть питання."));
    setBusy(true);
    try {
      const { data: links } = await sb.from('links').select('id').eq('client_id', props.f.client_id).order('created_at').limit(1);
      const lid = links?.[0]?.id;
      if (!lid) throw new Error(t("Немає фахівця."));
      const about = mealLabel(props.f.meal) + (props.f.note ? `: ${props.f.note}` : '');
      const body = `${t("Питання про {meal}", { meal: about })}\n${text.trim()}`;
      const { data, error } = await sb
        .from('messages')
        .insert({ link_id: lid, sender_id: props.f.client_id, body, photo_path: props.f.photo_path })
        .select()
        .single();
      if (error) throw error;
      notify('message', data.id);
      toast(t("Питання надіслано в чат"));
      props.onClose();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={t("Запитати фахівця")} onClose={props.onClose}>
      <div class="form">
        <p class="muted small">{t("Питання піде в чат разом із цим записом.")}</p>
        <textarea rows={3} autoFocus placeholder={t("Напр.: це нормальна порція на вечерю?")} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
        <button class="btn" disabled={busy || !text.trim()} onClick={send}>
          {busy ? t("Надсилаємо…") : t("Надіслати")}
        </button>
      </div>
    </Sheet>
  );
}

// ---------- Калорії по фото: рахуємо лише за натисканням ----------
// Перед першим підрахунком пояснюємо, куди піде фото (цього вимагає й Apple, правило 5.1.2).
function aiConsent(): boolean {
  const KEY = 'trenuno-ai-ok';
  if (localStorage.getItem(KEY)) return true;
  const ok = confirm(t("Щоб порахувати калорії, це фото буде надіслано сервісу штучного інтелекту Claude компанії Anthropic. Результат приблизний і не є медичною порадою. Продовжити?"));
  if (ok) localStorage.setItem(KEY, '1');
  return ok;
}

function KcalBlock(props: { f: FoodLog; asSpecialist: boolean; onChanged: () => void }) {
  const [k, setK] = useState<FoodKcal | null>(props.f.kcal);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  if (!props.f.photo_path) return null;
  if (!k)
    return (
      <button
        class="btn small ghost kcal-btn"
        disabled={busy}
        onClick={async () => {
          if (!aiConsent()) return;
          setBusy(true);
          try {
            const r = await api<{ kcal: FoodKcal }>('food-kcal', { id: props.f.id });
            setK(r.kcal);
          } catch (e) {
            toast(errText(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? t("Рахуємо… (до 20 секунд)") : t("🔢 Порахувати калорії")}
      </button>
    );
  const tot = k.total;
  return (
    <div class="kcal-box">
      <div class="row between">
        <button class="link kcal-sum" onClick={() => setOpen(!open)}>
          ≈ <b>{tot.kcal}</b> {t("ккал")}
          {tot.protein != null && !k.edited && (
            <span class="muted small"> · {t("Б {p} · Ж {f} · В {c}", { p: tot.protein, f: tot.fat ?? 0, c: tot.carbs ?? 0 })}</span>
          )}
          {k.dishes?.length > 0 && <span class="muted small"> {open ? '▴' : '▾'}</span>}
        </button>
        {props.asSpecialist && (
          <button
            class="link small"
            onClick={async () => {
              const v = prompt(t("Скільки калорій насправді?"), String(tot.kcal));
              if (v == null) return;
              const n = Math.round(Number(v.replace(',', '.')));
              if (!Number.isFinite(n) || n < 0 || n > 10000) return toast(t("Перевірте число"));
              const { error } = await sb.rpc('set_food_kcal', { p_id: props.f.id, p_kcal: n });
              if (error) return toast(errText(error));
              setK({ ...k, total: { ...tot, kcal: n }, edited: true });
              props.onChanged();
            }}
          >
            {t("✏️ Виправити")}
          </button>
        )}
      </div>
      {k.edited && <div class="muted small">{t("Виправлено фахівцем")}</div>}
      {open && (
        <ul class="plain small kcal-dishes">
          {k.dishes.map((d) => (
            <li>
              {d.name} · {d.grams} {t("г")} · {d.kcal} {t("ккал")}
            </li>
          ))}
          {k.note && <li class="muted">💡 {k.note}</li>}
        </ul>
      )}
      {!k.edited && <div class="muted small">{t("Орієнтовно, за фото. Фахівець може виправити.")}</div>}
    </div>
  );
}

// ---------- Вага ----------
export function AddWeight(props: { clientId: string; onClose: () => void; onSaved: () => void }) {
  const [kg, setKg] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    const v = Number(kg.replace(',', '.'));
    if (!(v > 20 && v < 400)) return toast(t("Вкажіть вагу в кілограмах, наприклад 64,5"));
    setBusy(true);
    try {
      const photo_path = file ? await uploadPhoto(props.clientId, 'weight', file) : null;
      const { data, error } = await sb.from('weights').insert({ client_id: props.clientId, kg: v, day: today(), photo_path }).select().single();
      if (error) throw error;
      notify('weight', data.id);
      toast(t("Вагу записано"));
      props.onSaved();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={t("Записати вагу")} onClose={props.onClose}>
      <div class="form">
        <label>
          {t("Вага, кг")}
          <input class="big-input" inputMode="decimal" value={kg} placeholder="64,5" onInput={(e) => setKg((e.target as HTMLInputElement).value)} autoFocus />
        </label>
        <PhotoPick class="btn ghost wide" label={file ? t("✓ Фото ваг додано") : t("Додати фото ваг (необов'язково)")} onPick={setFile} />
        <button class="btn" disabled={busy} onClick={save}>
          {busy ? t("Зберігаємо…") : t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

export function WeightPanel(props: { clientId: string; asSpecialist: boolean; reload?: number }) {
  const [items, setItems] = useState<Weight[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Weight | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    sb.from('weights')
      .select('*')
      .eq('client_id', props.clientId)
      .order('created_at', { ascending: false })
      .limit(120)
      .then(({ data }) => setItems((data || []) as Weight[]));
  }, [props.clientId, props.reload, n]);
  if (!items) return <Spinner />;
  const first = items[items.length - 1];
  const lastW = items[0];
  const diff = first && lastW ? Math.round((lastW.kg - first.kg) * 10) / 10 : 0;
  return (
    <div class="weights">
      {!props.asSpecialist && (
        <button class="btn wide" onClick={() => setAdding(true)}>
          <Icon n="scale" /> {t("Записати вагу")}
        </button>
      )}
      {lastW ? (
        <div class="card">
          <div class="row between">
            <div>
              <div class="big-num">{lastW.kg} {t("кг")}</div>
              <div class="muted small">{dayLabel(lastW.day)}</div>
            </div>
            {items.length > 1 && (
              <div class={'delta ' + (diff < 0 ? 'down' : diff > 0 ? 'up' : '')}>
                {diff > 0 ? '+' : ''}
                {diff} {t("кг")}
                <div class="muted small">{t("з {date}", { date: new Date(first.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) })}</div>
              </div>
            )}
          </div>
          {items.length > 1 ? (
            <WeightChart points={items.map((w) => ({ day: w.created_at, kg: Number(w.kg) }))} />
          ) : (
            <p class="muted small">{t("Це перший замір, він стане точкою старту. Різницю й графік видно після наступного.")}</p>
          )}
        </div>
      ) : (
        <Empty icon="⚖️">{props.asSpecialist ? t("Клієнт ще не записував вагу.") : t("Записуйте вагу раз на кілька днів, вранці натщесерце.")}</Empty>
      )}
      <div class="w-list">
        {items.map((w) => (
          <div class="w-row" onClick={() => !props.asSpecialist && setEditing(w)} role={props.asSpecialist ? undefined : 'button'}>
            <span>{dayLabel(w.day)}</span>
            <b>{w.kg} {t("кг")}</b>
            {w.photo_path ? (
              <span onClick={(e) => e.stopPropagation()}>
                <Photo path={w.photo_path} class="thumb" alt={t("Фото ваг")} />
              </span>
            ) : (
              <span />
            )}
            {!props.asSpecialist ? <span class="muted">✏️</span> : <span />}
          </div>
        ))}
      </div>
      {!props.asSpecialist && items.length > 0 && <p class="muted small">{t("Натисніть на замір, щоб змінити або видалити його.")}</p>}
      {editing && (
        <EditWeight
          w={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setN(n + 1);
          }}
        />
      )}
      {adding && (
        <AddWeight
          clientId={props.clientId}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setN(n + 1);
          }}
        />
      )}
    </div>
  );
}

// Змінити або видалити замір ваги.
function EditWeight(props: { w: Weight; onClose: () => void; onSaved: () => void }) {
  const [kg, setKg] = useState(String(props.w.kg));
  const [day, setDay] = useState(props.w.day);
  const [busy, setBusy] = useState(false);
  async function save() {
    const v = Number(kg.replace(',', '.'));
    if (!(v > 20 && v < 400)) return toast(t("Перевірте число"));
    if (!day || day > today()) return toast(t("Перевірте дату"));
    setBusy(true);
    const { error } = await sb.from('weights').update({ kg: v, day }).eq('id', props.w.id);
    setBusy(false);
    if (error) return toast(errText(error));
    props.onSaved();
  }
  async function remove() {
    if (!confirm(t("Видалити цей запис?"))) return;
    const { error } = await sb.from('weights').delete().eq('id', props.w.id);
    if (error) return toast(errText(error));
    props.onSaved();
  }
  return (
    <Sheet title={t("Змінити замір")} onClose={props.onClose}>
      <div class="form">
        <label>
          {t("Вага, кг")}
          <input inputMode="decimal" value={kg} onInput={(e) => setKg((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          {t("Дата")}
          <input type="date" max={today()} value={day} onInput={(e) => setDay((e.target as HTMLInputElement).value)} />
        </label>
        <button class="btn" disabled={busy} onClick={save}>
          {busy ? t("Зберігаємо…") : t("Зберегти")}
        </button>
        <button class="btn ghost" onClick={remove}>
          <Icon n="trash" size={16} /> {t("Видалити")}
        </button>
      </div>
    </Sheet>
  );
}
