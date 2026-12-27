// Анкета після першого входу клієнта: 5 коротких кроків, кожен можна пропустити.
// З відповідей рахуємо орієнтовну норму калорій (Міффлін — Сан Жеор); фахівець її підтверджує в меню.
import { useState } from 'preact/hooks';
import { errText, sb, today } from './lib';
import { GOALS } from './About';
import { toast } from './ui';
import { t } from './i18n';

export const ACTIVITY: [string, number, string, string][] = [
  ['sedentary', 1.2, 'Сидячий спосіб життя', 'Офіс, навчання, мало ходьби'],
  ['light', 1.375, 'Легка активність', 'Прогулянки, легкі заняття 1–3 рази на тиждень'],
  ['moderate', 1.55, 'Середня активність', 'Заняття 3–5 разів на тиждень, активні вихідні'],
  ['high', 1.725, 'Висока активність', 'Щоденні тренування або фізична робота'],
  ['very_high', 1.9, 'Дуже висока активність', 'Професійний спорт, важка фізична робота'],
];

export function suggestKcal(x: { sex: string; birth_year: number | null; height_cm: number | null; kg: number | null; activity: string; goal: string }): number | null {
  const f = ACTIVITY.find((a) => a[0] === x.activity)?.[1];
  if (!x.sex || !x.birth_year || !x.height_cm || !x.kg || !f) return null;
  const age = new Date().getFullYear() - x.birth_year;
  const bmr = 10 * x.kg + 6.25 * x.height_cm - 5 * age + (x.sex === 'm' ? 5 : -161);
  const k = x.goal === 'Схуднути' ? 0.85 : x.goal === "Набрати м'язову масу" ? 1.1 : 1;
  const v = Math.round((bmr * f * k) / 50) * 50;
  return Math.min(6000, Math.max(1200, v));
}

const num = (s: string) => {
  const v = parseFloat(s.replace(',', '.'));
  return isFinite(v) ? v : null;
};

export interface OnbInit {
  sex?: string;
  birth_year?: number | null;
  height_cm?: number | null;
  goal?: string;
  activity?: string;
  health?: string;
  kg?: number | null;
}

export function Onboarding(props: { clientId: string; firstName: string; fullName?: string; specName: string; onDone: () => void; init?: OnbInit }) {
  const i0 = props.init || {};
  const [step, setStep] = useState(0);
  const [sex, setSex] = useState(i0.sex || '');
  const [year, setYear] = useState(i0.birth_year ? String(i0.birth_year) : '');
  const [height, setHeight] = useState(i0.height_cm ? String(i0.height_cm) : '');
  const [kg, setKg] = useState(i0.kg ? String(i0.kg) : '');
  const [goal, setGoal] = useState(i0.goal || '');
  const [activity, setActivity] = useState(i0.activity || '');
  const [health, setHealth] = useState(i0.health || '');
  const [name, setName] = useState(props.fullName || '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<number | null | undefined>(undefined);
  const N = 5;

  async function finish() {
    setBusy(true);
    const y = num(year);
    const h = num(height);
    const w = num(kg);
    const row = {
      client_id: props.clientId,
      sex,
      birth_year: y && y >= 1920 && y <= 2020 ? Math.round(y) : null,
      height_cm: h && h >= 100 && h <= 250 ? Math.round(h) : null,
      goal,
      activity,
      health: health.trim(),
      onboarded_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const kgOk = w && w >= 25 && w <= 350 ? Math.round(w * 10) / 10 : null;
    const kcal = suggestKcal({ ...row, kg: kgOk });
    const { error } = await sb.from('client_info').upsert({ ...row, kcal_suggest: kcal }, { onConflict: 'client_id' });
    if (error) {
      setBusy(false);
      return toast(errText(error));
    }
    if (props.fullName !== undefined && name.trim() && name.trim() !== props.fullName) {
      await sb.from('profiles').update({ full_name: name.trim().slice(0, 80) }).eq('id', props.clientId);
    }
    if (kgOk) {
      const { count } = await sb.from('weights').select('id', { count: 'exact', head: true }).eq('client_id', props.clientId);
      if (!count) await sb.from('weights').insert({ client_id: props.clientId, day: today(), kg: kgOk });
    }
    setBusy(false);
    setResult(kcal);
  }

  async function skipAll() {
    await sb.from('client_info').upsert({ client_id: props.clientId, onboarded_at: new Date().toISOString() }, { onConflict: 'client_id' });
    props.onDone();
  }

  const next = () => (step < N - 1 ? setStep(step + 1) : finish());

  if (result !== undefined)
    return (
      <div class="onb">
        <div class="onb-body center">
          <div class="onb-big">🎉</div>
          <h1>{t("Дякуємо, {name}!", { name: (name.trim() || props.firstName).split(' ')[0] })}</h1>
          {result ? (
            <>
              <p>{t("Орієнтовна норма на день:")}</p>
              <div class="onb-kcal">≈ {result} {t("ккал")}</div>
              <p class="muted small">{t("Це розрахунок за формулою. {spec} перевірить і за потреби змінить норму у вашому меню.", { spec: props.specName })}</p>
            </>
          ) : (
            <p class="muted">{t("{spec} побачить ваші відповіді й підготує програму.", { spec: props.specName })}</p>
          )}
        </div>
        <div class="onb-foot">
          <button class="btn wide" onClick={props.onDone}>
            {t("Почати")}
          </button>
        </div>
      </div>
    );

  return (
    <div class="onb">
      <header class="onb-hd">
        <button class="link" disabled={step === 0} onClick={() => setStep(step - 1)}>
          {step > 0 ? t("← Назад") : ''}
        </button>
        <span class="muted small">
          {step + 1} / {N}
        </span>
        <button class="link" onClick={skipAll}>
          {t("Пропустити все")}
        </button>
      </header>
      <div class="onb-bar">
        {Array.from({ length: N }, (_, i) => (
          <i class={i <= step ? 'on' : ''} />
        ))}
      </div>
      <div class="onb-body">
        {step === 0 && (
          <>
            <h1>{t("Кілька питань, щоб {spec} краще підібрав(-ла) програму", { spec: props.specName })}</h1>
            <p class="muted">{t("Займе хвилину. Будь-яке питання можна пропустити.")}</p>
            {props.fullName !== undefined && (
              <label class="form">
                <b>{t("Як до вас звертатися")}</b>
                <input value={name} maxLength={80} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
              </label>
            )}
            <b class="onb-q">{t("Стать")}</b>
            <div class="onb-opts two">
              {[
                ['f', t("Жінка")],
                ['m', t("Чоловік")],
              ].map(([k, l]) => (
                <button class={'onb-opt' + (sex === k ? ' on' : '')} onClick={() => setSex(sex === k ? '' : k)}>
                  {l}
                </button>
              ))}
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <h1>{t("Ваші параметри")}</h1>
            <p class="muted">{t("Потрібні, щоб порахувати норму калорій.")}</p>
            <div class="form">
              <label>
                {t("Зріст, см")}
                <input inputMode="numeric" value={height} placeholder="170" onInput={(e) => setHeight((e.target as HTMLInputElement).value)} />
              </label>
              <label>
                {t("Вага, кг")}
                <input inputMode="decimal" value={kg} placeholder="65" onInput={(e) => setKg((e.target as HTMLInputElement).value)} />
              </label>
              <label>
                {t("Рік народження")}
                <input inputMode="numeric" value={year} placeholder="1995" onInput={(e) => setYear((e.target as HTMLInputElement).value)} />
              </label>
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <h1>{t("Яка ваша ціль?")}</h1>
            <div class="onb-opts">
              {GOALS.map((g) => (
                <button class={'onb-opt' + (goal === g ? ' on' : '')} onClick={() => setGoal(goal === g ? '' : g)}>
                  {t(g)}
                </button>
              ))}
            </div>
          </>
        )}
        {step === 3 && (
          <>
            <h1>{t("Наскільки ви активні протягом дня?")}</h1>
            <p class="muted">{t("Без урахування тренувань з фахівцем")}</p>
            <div class="onb-opts">
              {ACTIVITY.map(([k, , l, d]) => (
                <button class={'onb-opt' + (activity === k ? ' on' : '')} onClick={() => setActivity(activity === k ? '' : k)}>
                  <b>{t(l)}</b>
                  <span class="muted small">{t(d)}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {step === 4 && (
          <>
            <h1>{t("Що варто знати фахівцю про здоров'я?")}</h1>
            <p class="muted">{t("Травми, хвороби, алергії, вагітність, обмеження. Лише за бажанням.")}</p>
            <div class="form">
              <textarea rows={5} maxLength={2000} value={health} onInput={(e) => setHealth((e.target as HTMLTextAreaElement).value)} placeholder={t("Наприклад: болить коліно після бігу, алергія на горіхи, вагітність, тиск…")} />
              <p class="muted small">{t("Це бачите лише ви і ваші фахівці в Trenuno. Можна змінити або стерти будь-коли.")}</p>
            </div>
          </>
        )}
      </div>
      <div class="onb-foot">
        <button class="btn wide" disabled={busy} onClick={next}>
          {step < N - 1 ? t("Далі") : t("Готово")}
        </button>
        <button class="link" onClick={next} disabled={busy}>
          {t("Пропустити")}
        </button>
      </div>
    </div>
  );
}
