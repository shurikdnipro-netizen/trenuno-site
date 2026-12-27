// Головний екран клієнта: огляд останніх 7 днів і картки «Їжа», «Вода», «Вага».
import { useEffect, useState } from 'preact/hooks';
import { errText, sb, today, type FoodLog, type MealData, type Plan } from './lib';
import { toast } from './ui';
import { locale, t } from './i18n';
import { localDay } from './Tracking';
import { DEFAULT_WATER, loadNorms } from './Norms';

export const WATER_GOAL = DEFAULT_WATER;
const GLASS = 250;

function lastDays(n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    out.push(localDay(d.toISOString()));
  }
  return out;
}

const liters = (ml: number) => (Math.round(ml / 50) / 20).toLocaleString(locale(), { maximumFractionDigits: 2 });

interface Data {
  food: FoodLog[];
  done: string[];
  water: Record<string, number>;
  goal: number;
  kcal: number | null;
  weights: { kg: number; day: string }[];
}

export function ClientOverview(props: { clientId: string; plans: Plan[]; hasWorkout: boolean; hasFood: boolean }) {
  const [d, setD] = useState<Data | null>(null);
  const days = lastDays(7);
  const t0 = today();
  useEffect(() => {
    const since = new Date(days[0] + 'T00:00:00').toISOString();
    Promise.all([
      sb.from('food_logs').select('created_at,kcal').eq('client_id', props.clientId).gte('created_at', since).limit(300),
      sb.from('checks').select('day').eq('client_id', props.clientId).gte('day', days[0]).like('item_key', '%:done'),
      sb.from('water_days').select('day,ml').eq('client_id', props.clientId).gte('day', days[0]),
      sb.from('weights').select('kg,day,created_at').eq('client_id', props.clientId).order('created_at', { ascending: true }).limit(500),
      loadNorms(props.clientId),
    ]).then(([f, c, w, wt, nm]) => {
      const water: Record<string, number> = {};
      for (const x of w.data || []) water[x.day] = x.ml;
      setD({
        food: (f.data || []) as FoodLog[],
        done: (c.data || []).map((x) => x.day),
        water,
        goal: nm.water_ml || WATER_GOAL,
        kcal: nm.kcal,
        weights: (wt.data || []).map((x) => ({ kg: Number(x.kg), day: x.day })),
      });
    });
  }, [props.clientId]);
  if (!d) return null;

  const foodDays = new Set(d.food.map((f) => localDay(f.created_at)));
  const doneDays = new Set(d.done);
  const waterOk = (day: string) => (d.water[day] || 0) >= d.goal;
  const rows: { label: string; count: number; on: (day: string) => boolean; cls: string }[] = [];
  if (props.hasFood) rows.push({ label: t("Записана їжа"), count: days.filter((x) => foodDays.has(x)).length, on: (x) => foodDays.has(x), cls: 'food' });
  if (props.hasWorkout) rows.push({ label: t("Тренування"), count: days.filter((x) => doneDays.has(x)).length, on: (x) => doneDays.has(x), cls: 'gym' });
  rows.push({ label: t("Вода до цілі"), count: days.filter(waterOk).length, on: waterOk, cls: 'water' });

  const kcal = Math.round(
    d.food.filter((f) => localDay(f.created_at) === t0).reduce((a, f) => a + (Number(f.kcal?.total?.kcal) || 0), 0),
  );
  const target = d.kcal || props.plans.map((p) => (p.data as MealData).target).find((x) => x) || null;
  const ml = d.water[t0] || 0;
  const wFirst = d.weights[0];
  const wLast = d.weights[d.weights.length - 1];
  const wDiff = wFirst && wLast ? Math.round((wLast.kg - wFirst.kg) * 10) / 10 : 0;

  async function addWater(delta: number) {
    const next = Math.max(0, Math.min(10000, ml + delta));
    setD({ ...d!, water: { ...d!.water, [t0]: next } });
    const { error } = await sb
      .from('water_days')
      .upsert({ client_id: props.clientId, day: t0, ml: next, updated_at: new Date().toISOString() }, { onConflict: 'client_id,day' });
    if (error) {
      toast(errText(error));
      setD({ ...d! });
    } else if (next >= d!.goal && ml < d!.goal) toast(t("Норму води на сьогодні виконано 💧"));
  }

  return (
    <>
      <div class="card week">
        <div class="row between">
          <b>{t("Останні 7 днів")}</b>
        </div>
        <div class="week-grid">
          <span />
          {days.map((x) => (
            <span class={'wd' + (x === t0 ? ' today' : '')}>
              {new Date(x + 'T12:00').toLocaleDateString(locale(), { weekday: 'narrow' })}
            </span>
          ))}
          {rows.map((r) => (
            <>
              <div class="week-lbl">
                <span class="muted small">{r.label}</span>
                <b>{t("{n} з 7 днів", { n: r.count })}</b>
              </div>
              {days.map((x) => (
                <i class={'sq ' + r.cls + (r.on(x) ? ' on' : '') + (x === t0 ? ' today' : '')} title={x} />
              ))}
            </>
          ))}
        </div>
      </div>

      <div class="tiles">
        {props.hasFood && (
          <a class="tile" href="#food">
            <span class="muted small">🍽 {t("Їжа")}</span>
            <b>{kcal ? `≈ ${kcal}` : '—'}</b>
            <span class="muted small">{target ? t("з {n} ккал", { n: target }) : t("ккал сьогодні")}</span>
          </a>
        )}
        <div class="tile water">
          <span class="muted small">💧 {t("Вода")}</span>
          <b>{t("{n} л", { n: liters(ml) })}</b>
          <span class="muted small">{t("з {n} л", { n: liters(d.goal) })}</span>
          <div class="water-btns">
            <button class="mini" aria-label={t("Менше води")} disabled={ml <= 0} onClick={() => addWater(-GLASS)}>
              −
            </button>
            <button class="mini add" aria-label={t("Додати склянку води")} onClick={() => addWater(GLASS)}>
              + {GLASS}
            </button>
          </div>
        </div>
        <a class="tile" href="#progress">
          <span class="muted small">⚖️ {t("Вага")}</span>
          <b>{wLast ? `${wLast.kg.toLocaleString(locale())} ${t("кг")}` : '—'}</b>
          <span class={'small ' + (wDiff < 0 ? 'teal-t' : wDiff > 0 ? 'coral-t' : 'muted')}>
            {!wLast ? t("ще немає") : d.weights.length < 2 ? t("старт") : `${wDiff > 0 ? '+' : wDiff < 0 ? '−' : ''}${Math.abs(wDiff).toLocaleString(locale())} ${t("кг")}`}
          </span>
        </a>
      </div>
    </>
  );
}
