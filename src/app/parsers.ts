// Перетворення тексту (або Word-файлу) фахівця на програму тренувань чи меню.
// Без AI: прості правила, як у демо. Фахівець потім виправляє результат у редакторі.
import type { Exercise, MealData, WorkoutData } from './lib';

// Продукт: [частина назви, ккал/100 г, білки, жири, вуглеводи, грамів в 1 шт]
const FOOD: [string, number, number, number, number, number?][] = [
  ['твердий сир', 350, 25, 27, 0], ['твердый сыр', 350, 25, 27, 0], ['філе індич', 114, 22, 2, 0],
  ['йогурт', 66, 9, 2, 4], ['салат', 17, 0.9, 0.2, 3.5], ['сирник', 220, 15, 9, 20, 60], ['сырник', 220, 15, 9, 20, 60],
  ['творог', 121, 17, 5, 1.8], ['кисломолочн', 121, 17, 5, 1.8], ['броколі', 34, 2.8, 0.4, 7], ['брокколи', 34, 2.8, 0.4, 7],
  ['олія', 899, 0, 100, 0], ['олії', 899, 0, 100, 0], ['оливков', 899, 0, 100, 0], ['масл', 899, 0, 100, 0],
  ['вівсян', 366, 12, 6, 60], ['овсян', 366, 12, 6, 60], ['банан', 89, 1.1, 0.3, 23, 120],
  ['яблук', 52, 0.3, 0.2, 14, 180], ['яблок', 52, 0.3, 0.2, 14, 180], ['мигдал', 579, 21, 50, 22], ['миндал', 579, 21, 50, 22],
  ['гречк', 343, 13, 3.4, 72], ['индейк', 114, 22, 2, 0], ['індич', 114, 22, 2, 0], ['куряч', 113, 23.6, 1.9, 0.4],
  ['курин', 113, 23.6, 1.9, 0.4], ['куриц', 113, 23.6, 1.9, 0.4], ['курк', 113, 23.6, 1.9, 0.4],
  ['огір', 15, 0.7, 0.1, 3.6, 120], ['огур', 15, 0.7, 0.1, 3.6, 120], ['помідор', 18, 0.9, 0.2, 3.9, 120], ['помидор', 18, 0.9, 0.2, 3.9, 120],
  ['хек', 86, 16.6, 2.2, 0], ['рис', 344, 7.5, 2.6, 74], ['яйц', 157, 12.7, 11.5, 0.7, 55], ['хліб', 247, 13, 3.4, 41, 30],
  ['хлеб', 247, 13, 3.4, 41, 30], ['авокадо', 160, 2, 14.7, 8.5, 150], ['лосос', 208, 20, 13, 0], ['картопл', 77, 2, 0.1, 17, 100],
  ['картоф', 77, 2, 0.1, 17, 100], ['кефір', 40, 3, 1, 4], ['кефир', 40, 3, 1, 4], ['молок', 52, 3, 2.5, 4.7],
  ['горіх', 654, 15, 65, 14], ['орех', 654, 15, 65, 14], ['мед', 304, 0.3, 0, 82], ['ягод', 50, 1, 0.3, 12],
  ['сочевиц', 352, 24, 1, 60], ['чечевиц', 352, 24, 1, 60], ['макарон', 350, 12, 1.5, 71], ['сметан', 162, 2.6, 15, 3],
  ['тунц', 116, 26, 1, 0], ['тунец', 116, 26, 1, 0], ['капуст', 27, 1.8, 0.1, 4.7], ['морк', 41, 0.9, 0.2, 9.6, 80],
  ['гарбуз', 26, 1, 0.1, 6.5], ['тыкв', 26, 1, 0.1, 6.5], ['протеїн', 380, 75, 5, 8], ['протеин', 380, 75, 5, 8],
  ['апельсин', 47, 0.9, 0.1, 12, 180], ['груш', 57, 0.4, 0.1, 15, 170], ['омлет', 154, 10, 12, 1.5], ['хумус', 166, 8, 9.6, 14],
  ['сир', 121, 17, 5, 1.8], ['сыр', 350, 25, 27, 0], ['булгур', 342, 12, 1.3, 76], ['кіноа', 368, 14, 6, 64], ['киноа', 368, 14, 6, 64],
  ['телятин', 172, 19, 11, 0], ['ялович', 187, 19, 12, 0], ['говядин', 187, 19, 12, 0], ['свинин', 242, 27, 14, 0],
  ['квасол', 333, 21, 2, 60], ['фасол', 333, 21, 2, 60], ['перец', 27, 1, 0.3, 6, 150], ['перець', 27, 1, 0.3, 6, 150],
  ['шпинат', 23, 2.9, 0.4, 3.6], ['ківі', 61, 1.1, 0.5, 15, 75], ['киви', 61, 1.1, 0.5, 15, 75],
];

// Прийоми їжі: [початок рядка, назва]. Довші варіанти стоять першими.
const MEALS: [string, string][] = [
  ['другий сніданок', 'Другий сніданок'], ['второй завтрак', 'Другий сніданок'], ['сніданок', 'Сніданок'], ['завтрак', 'Сніданок'],
  ['перекус', 'Перекус'], ['полуденок', 'Полуденок'], ['полдник', 'Полуденок'], ['обід', 'Обід'], ['обед', 'Обід'],
  ['вечеря', 'Вечеря'], ['ужин', 'Вечеря'], ['на ніч', 'На ніч'], ['перед сном', 'Перед сном'],
];

export function parseDiet(txt: string): MealData {
  const out: MealData = { target: null, showKcal: true, meals: [], tips: [] };
  let cur: MealData['meals'][number] | null = null;
  const m0 = txt.match(/(\d{3,4})\s*ккал/i);
  if (m0) out.target = +m0[1];
  for (const raw of txt.split(/\n+/)) {
    let l = raw.replace(/^[\s•\-–*·\d.)]+(?=[а-яіїєґёa-z])/i, '').trim();
    if (!l) continue;
    const low = l.toLowerCase();
    const mh = MEALS.find(([k]) => low.startsWith(k));
    if (mh) {
      cur = { name: mh[1], items: [] };
      out.meals.push(cur);
      l = l.slice(mh[0].length).replace(/^[\s:\-–—.()0-9]+/, '').trim();
      if (!l) continue;
    }
    if (!cur) {
      out.tips.push(l);
      continue;
    }
    const parts = l.split(/[,;+]|\sта\s|\sи\s/);
    let hit = false;
    for (let p of parts) {
      p = p.trim();
      if (!p) continue;
      const pl = p.toLowerCase();
      const f = FOOD.find((f) => pl.includes(f[0]));
      const q = pl.match(/(\d+(?:[.,]\d+)?)\s*(г|гр|грам\S*|мл|шт|ч\.?\s?л\.?|ст\.?\s?л\.?)(?![а-яіїєґё])/);
      let g: number | null = null;
      let qty = '';
      if (q) {
        const n = parseFloat(q[1].replace(',', '.'));
        const u = q[2];
        if (/^ч/.test(u)) g = n * 5;
        else if (/^ст/.test(u)) g = n * 15;
        else if (u === 'шт') g = n * ((f && f[5]) || 100);
        else g = n;
        qty = q[0];
      } else if (f && f[5]) {
        g = f[5];
        qty = '1 шт';
      }
      let name = p
        .replace(q ? q[0] : '', '')
        .replace(/\(.*?\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/[\s\-–:]+$/, '')
        .trim();
      if (!name) continue;
      name = name.charAt(0).toUpperCase() + name.slice(1);
      hit = true;
      cur.items.push({ name, qty, kcal: f && g ? Math.round((f[1] * g) / 100) : null });
    }
    if (!hit) cur.items.push({ name: l, qty: '', kcal: null });
  }
  out.meals = out.meals.filter((m) => m.items.length);
  // Якщо прийомів їжі не знайшли, весь текст стає одним блоком, щоб нічого не загубилось.
  if (!out.meals.length && out.tips.length) {
    out.meals = [{ name: 'Меню', items: out.tips.map((t) => ({ name: t, qty: '', kcal: null })) }];
    out.tips = [];
  }
  return out;
}

const emptyEx = (name: string): Exercise => ({ name, sets: '', reps: '', kg: '', rest: '', note: '' });

export function parseWorkout(txt: string): WorkoutData {
  const days: WorkoutData['days'] = [];
  const intro: string[] = [];
  let cur: WorkoutData['days'][number] | null = null;
  for (const line of txt.split(/\n/).map((l) => l.trim()).filter(Boolean)) {
    const dm = line.match(/^(день|day|тренування|тренировка)\s*(\d+|[а-яіїєa-z]+)\s*(.*)$/i);
    if (dm && line.length < 60) {
      cur = { name: line.replace(/[()]/g, '').replace(/[:.]\s*$/, '').replace(/\s+/g, ' '), items: [] };
      days.push(cur);
      continue;
    }
    const t = line.replace(/^[\d]+[.)]\s*|^[•\-–*·]\s*/, '');
    const ex = emptyEx('');
    let m = t.match(/(\d+)\s*[xхX×]\s*(\d+(?:\s*-\s*\d+)?)/) || t.match(/(\d+)\s*(?:підход[а-яіїє]*|подход[а-я]*)?\s*по\s*(\d+(?:\s*-\s*\d+)?)/i);
    if (m) {
      ex.sets = m[1];
      ex.reps = m[2].replace(/\s/g, '');
    }
    if (/по\s*\d+\s*(сек|с\b)/i.test(t)) ex.reps += ' с';
    m = t.match(/(\d+[.,]?\d*)\s*кг/i);
    if (m) ex.kg = m[1];
    m = t.match(/(?:відпочинок|отдых)\s*(\d+)\s*(сек|с|хв|хвилин[а-яіїє]*|мин[а-я]*)/i);
    if (m) ex.rest = /хв|мин/i.test(m[2]) ? String(+m[1] * 60) : m[1];
    const name = t.split(/\s\d|[,(:]/)[0].trim();
    if (!name) continue;
    // Рядки до першого «День N» без підходів і ваги — це заголовок чи порада, а не вправа.
    if (!cur && !ex.sets && !ex.kg && !/^\d+[.)]/.test(line)) {
      intro.push(line);
      continue;
    }
    if (!cur) {
      cur = { name: 'День 1', items: [] };
      days.push(cur);
    }
    ex.name = name;
    const rest = t.slice(name.length).replace(/^[\s,:–-]+/, '').trim();
    if (rest && !m && !ex.sets && !ex.kg) ex.note = rest;
    cur.items.push(ex);
  }
  return { days: days.filter((d) => d.items.length), note: intro.join(' ') };
}

// Текст з файлу Word (.docx) або звичайного текстового файлу.
export async function fileToText(file: File): Promise<string> {
  if (/\.docx$/i.test(file.name)) {
    const mammoth = await import('mammoth/mammoth.browser.js');
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return r.value;
  }
  if (/\.doc$/i.test(file.name)) throw new Error('Старий формат .doc не підтримується. Збережіть файл як .docx або скопіюйте текст.');
  return await file.text();
}

export const DEMO_WORKOUT = `День 1 (ноги і сідниці)
1. Присідання зі штангою 4х10 40 кг відпочинок 90 сек
2. Румунська тяга 3х12 30 кг
3. Випади з гантелями 3 по 12 на кожну ногу
4. Сідничний міст 4х15 50 кг
День 2 (верх)
1. Тяга верхнього блоку 4х12 35 кг
2. Жим гантелей сидячи 3х10 8 кг
3. Планка 3 по 40 сек`;

export const DEMO_MEAL = `Меню ~1600 ккал
Пити 2 л води на день
Сніданок: вівсяна каша 60 г, банан, йогурт 150 г
Перекус: яблуко, мигдаль 20 г
Обід: гречка 70 г, куряче філе 150 г, салат з огірків і помідорів
Вечеря: хек 200 г, броколі 200 г, оливкова олія 1 ч.л.`;
