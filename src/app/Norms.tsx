// Норми клієнта: калорії, білки/жири/вуглеводи і вода. Ставить фахівець (олівцем), клієнт бачить.
import { useState } from 'preact/hooks';
import { errText, sb } from './lib';
import { Sheet, toast } from './ui';
import { t } from './i18n';

export interface Norms {
  kcal: number | null;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
  water_ml: number | null;
}

export const EMPTY_NORMS: Norms = { kcal: null, protein: null, fat: null, carbs: null, water_ml: null };
export const DEFAULT_WATER = 2000;

export async function loadNorms(clientId: string): Promise<Norms> {
  const { data } = await sb.from('client_norms').select('kcal,protein,fat,carbs,water_ml').eq('client_id', clientId).maybeSingle();
  return (data as Norms) || EMPTY_NORMS;
}

const num = (s: string) => {
  const n = Math.round(Number(String(s).replace(',', '.')));
  return s.trim() && Number.isFinite(n) ? n : null;
};

// Окреме вікно для калорій/БЖВ і для води, щоб олівець біля кожної картки міняв саме її.
export function NormsSheet(props: { clientId: string; norms: Norms; part: 'food' | 'water'; onClose: () => void; onSaved: (n: Norms) => void }) {
  const n = props.norms;
  const s = (v: number | null) => (v == null ? '' : String(v));
  const [kcal, setKcal] = useState(s(n.kcal));
  const [p, setP] = useState(s(n.protein));
  const [f, setF] = useState(s(n.fat));
  const [c, setC] = useState(s(n.carbs));
  const [water, setWater] = useState(n.water_ml ? String(Math.round(n.water_ml / 100) / 10).replace('.', ',') : '');
  const [busy, setBusy] = useState(false);

  // Підказка з анкети: норма калорій з анкети, білок 1,8 г/кг, жири 25 %, решта вуглеводи.
  async function suggest() {
    const [ci, w] = await Promise.all([
      sb.from('client_info').select('kcal_suggest').eq('client_id', props.clientId).maybeSingle(),
      sb.from('weights').select('kg').eq('client_id', props.clientId).order('created_at', { ascending: false }).limit(1),
    ]);
    const k = num(kcal) || ci.data?.kcal_suggest || null;
    if (!k) return toast(t("Клієнт ще не заповнив анкету. Введіть калорії самі."));
    const kg = Number(w.data?.[0]?.kg) || 0;
    const prot = kg ? Math.round(kg * 1.8) : Math.round((k * 0.25) / 4);
    const fat = Math.round((k * 0.25) / 9);
    const carbs = Math.max(0, Math.round((k - prot * 4 - fat * 9) / 4));
    setKcal(String(k));
    setP(String(prot));
    setF(String(fat));
    setC(String(carbs));
  }

  async function save() {
    const next: Norms = { ...n };
    if (props.part === 'food') {
      next.kcal = num(kcal);
      next.protein = num(p);
      next.fat = num(f);
      next.carbs = num(c);
      if (next.kcal != null && (next.kcal < 800 || next.kcal > 6000)) return toast(t("Калорії: від 800 до 6000."));
    } else {
      const l = Number(water.replace(',', '.'));
      next.water_ml = water.trim() ? Math.round(l * 1000) : null;
      if (next.water_ml != null && !(next.water_ml >= 500 && next.water_ml <= 6000)) return toast(t("Вода: від 0,5 до 6 л."));
    }
    setBusy(true);
    const { data: u } = await sb.auth.getUser();
    const { error } = await sb
      .from('client_norms')
      .upsert({ client_id: props.clientId, ...next, updated_by: u.user?.id, updated_at: new Date().toISOString() }, { onConflict: 'client_id' });
    setBusy(false);
    if (error) return toast(errText(error));
    toast(t("Збережено. Клієнт бачить нову норму."));
    props.onSaved(next);
  }

  const field = (label: string, v: string, set: (x: string) => void, unit: string, ph: string) => (
    <label class="norm-f">
      <span class="muted small">{label}</span>
      <span class="row">
        <input inputMode="decimal" value={v} placeholder={ph} onInput={(e) => set((e.target as HTMLInputElement).value)} />
        <span class="muted small">{unit}</span>
      </span>
    </label>
  );

  return (
    <Sheet title={props.part === 'food' ? t("Енергетична норма") : t("Норма води")} onClose={props.onClose}>
      <div class="form">
        {props.part === 'food' ? (
          <>
            {field(t("Калорії"), kcal, setKcal, t("ккал"), '1900')}
            <div class="norm-3">
              {field(t("Білки"), p, setP, t("г"), '110')}
              {field(t("Жири"), f, setF, t("г"), '60')}
              {field(t("Вуглеводи"), c, setC, t("г"), '200')}
            </div>
            <button class="btn ghost wide" onClick={suggest}>
              {t("Розрахувати з анкети")}
            </button>
            <p class="muted small">{t("Білок 1,8 г на кг ваги, жири 25 % калорій, решта вуглеводи. Числа можна змінити. Порожнє поле означає «без норми».")}</p>
          </>
        ) : (
          <>
            {field(t("Вода на день"), water, setWater, t("л"), '2')}
            <p class="muted small">{t("Якщо не вказати, ціль 2 л.")}</p>
          </>
        )}
        <button class="btn wide" disabled={busy} onClick={save}>
          {t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}
