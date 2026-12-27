// Щоденник клієнта: фото тарілок (з коментарями фахівця) і вага.
import { useEffect, useState } from 'preact/hooks';
import { api, dayLabel, errText, notify, sb, timeLabel, today, uploadPhoto, type FoodKcal, type FoodLog, type Weight } from './lib';
import { Empty, Icon, Photo, PhotoPick, Sheet, Spinner, toast, WeightChart } from './ui';
import { locale, t } from './i18n';

export const MEAL_TYPES = ['Сніданок', 'Перекус', 'Обід', 'Вечеря'];

export function guessMeal(): string {
  const h = new Date().getHours();
  if (h < 11) return 'Сніданок';
  if (h < 13) return 'Перекус';
  if (h < 16) return 'Обід';
  if (h < 18) return 'Перекус';
  return 'Вечеря';
}

// ---------- Додати фото тарілки ----------
export function AddFood(props: { clientId: string; file?: File; onClose: () => void; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(props.file || null);
  const [preview, setPreview] = useState<string | null>(null);
  const [meal, setMeal] = useState(guessMeal());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  async function save() {
    if (!file) return toast(t("Додайте фото тарілки."));
    setBusy(true);
    try {
      const photo_path = await uploadPhoto(props.clientId, 'food', file);
      const { data, error } = await sb.from('food_logs').insert({ client_id: props.clientId, meal, note: note.trim(), photo_path }).select().single();
      if (error) throw error;
      notify('food', data.id);
      toast(t("Фото надіслано фахівцю"));
      props.onSaved();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("Фото тарілки")} onClose={props.onClose}>
      <div class="form">
        {preview ? <img src={preview} class="preview" alt={t("Фото тарілки")} /> : null}
        <PhotoPick class="btn ghost wide" label={file ? t("Інше фото") : t("Зробити або вибрати фото")} onPick={setFile} />
        <div class="chips">
          {MEAL_TYPES.map((m) => (
            <button class={'chip' + (m === meal ? ' on' : '')} onClick={() => setMeal(m)}>
              {t(m)}
            </button>
          ))}
        </div>
        <input placeholder={t("Коментар (необов'язково)")} value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
        <button class="btn" disabled={busy || !file} onClick={save}>
          {busy ? t("Надсилаємо…") : t("Надіслати")}
        </button>
      </div>
    </Sheet>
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
  async function saveComment() {
    const { error } = await sb.rpc('comment_food', { p_id: f.id, p_comment: c.trim() });
    if (error) return toast(errText(error));
    if (c.trim()) notify('comment', f.id);
    setEdit(false);
    props.onChanged();
  }
  async function remove() {
    if (!confirm(t("Видалити це фото?"))) return;
    const { error } = await sb.from('food_logs').delete().eq('id', f.id);
    if (error) toast(errText(error));
    else props.onChanged();
  }
  return (
    <div class="food-card">
      <Photo path={f.photo_path} class="food-photo" alt={t(f.meal)} />
      <div class="food-body">
        <div class="row between">
          <b>{f.meal ? t(f.meal) : t("Прийом їжі")}</b>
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
            <button class="link small" onClick={remove}>
              {t("Видалити")}
            </button>
          </>
        )}
      </div>
    </div>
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
          <WeightChart points={items.map((w) => ({ day: w.created_at, kg: Number(w.kg) }))} />
        </div>
      ) : (
        <Empty icon="⚖️">{props.asSpecialist ? t("Клієнт ще не записував вагу.") : t("Записуйте вагу раз на кілька днів, вранці натщесерце.")}</Empty>
      )}
      <div class="w-list">
        {items.map((w) => (
          <div class="w-row">
            <span>{dayLabel(w.day)}</span>
            <b>{w.kg} {t("кг")}</b>
            {w.photo_path ? <Photo path={w.photo_path} class="thumb" alt={t("Фото ваг")} /> : <span />}
            {!props.asSpecialist && (
              <button
                class="icon-btn"
                aria-label={t("Видалити")}
                onClick={async () => {
                  if (!confirm(t("Видалити цей запис?"))) return;
                  await sb.from('weights').delete().eq('id', w.id);
                  setN(n + 1);
                }}
              >
                <Icon n="trash" size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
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
