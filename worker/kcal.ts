// Розпізнавання їжі на фото через Claude API: страви, вага, калорії, білки, жири, вуглеводи.
// Використовується сторінкою /kalorii-po-foto/ і застосунком /app/ (кнопка «Порахувати калорії»).
import Anthropic from '@anthropic-ai/sdk';
import { UKR_DISHES } from './ukr-dishes';

export { Anthropic };

const SYSTEM_PROMPT = `Ти нутриціолог, який оцінює їжу на фото для українського фітнес-застосунку.
Визнач кожну страву чи продукт на фото, оціни вагу порції в грамах за розміром тарілки, приборів і рук, і порахуй калорії, білки, жири й вуглеводи для цієї порції.
Добре знай українську кухню: борщ (зі сметаною, з пампушками), вареники (з картоплею, сиром, вишнею), деруни, голубці, сирники, котлети, пюре, гречка, оселедець під шубою, олів'є, сало, налисники, банош, юшка.
Назви пиши українською, коротко і зрозуміло (наприклад «Борщ зі сметаною», «Вареники з картоплею, 8 шт.»).
Соуси, олію для смаження й сметану враховуй у калорійності страви.
Якщо на фото немає їжі, постав is_food = false і залиш dishes порожнім.
У полі note дай одну коротку пораду українською (до 140 символів): наприклад, чого бракує для балансу або що найкалорійніше в тарілці. Без медичних діагнозів.

Довідник типових українських страв (порція | ккал / білки / жири / вуглеводи на 100 г). Якщо страва з фото є в довіднику, бери ці значення на 100 г і множ на оцінену вагу порції. Для інших страв користуйся своїми знаннями.
${UKR_DISHES}`;

const RESULT_SCHEMA = {
  type: 'object',
  properties: {
    is_food: { type: 'boolean' },
    dishes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          grams: { type: 'number' },
          kcal: { type: 'number' },
          protein: { type: 'number' },
          fat: { type: 'number' },
          carbs: { type: 'number' },
        },
        required: ['name', 'grams', 'kcal', 'protein', 'fat', 'carbs'],
        additionalProperties: false,
      },
    },
    note: { type: 'string' },
  },
  required: ['is_food', 'dishes', 'note'],
  additionalProperties: false,
} as const;

export type Dish = { name: string; grams: number; kcal: number; protein: number; fat: number; carbs: number };

export type KcalResult = {
  isFood: boolean;
  dishes: Dish[];
  total: { grams: number; kcal: number; protein: number; fat: number; carbs: number };
  note: string;
};

export type KcalMedia = 'image/jpeg' | 'image/png' | 'image/webp';

// Кидає помилки Anthropic.* як є — їх розбирає той, хто викликає.
export async function analyzeFood(
  env: { ANTHROPIC_API_KEY?: string; CLAUDE_MODEL?: string },
  image: string,
  mediaType: KcalMedia,
  lang: 'uk' | 'ru' = 'uk',
): Promise<KcalResult | 'refusal'> {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
  const ask = lang === 'ru'
    ? 'Что на фото и сколько здесь калорий, белков, жиров и углеводов? Названия блюд и совет (note) напиши по-русски.'
    : 'Що на фото і скільки тут калорій, білків, жирів і вуглеводів?';
  const response = await client.beta.messages.create({
    model: env.CLAUDE_MODEL || 'claude-opus-5-5',
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: {
      effort: 'low',
      format: { type: 'json_schema', schema: RESULT_SCHEMA },
    },
    // Довідник однаковий для всіх запитів, тому кешується і коштує в ~10 разів дешевше.
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: ask },
        ],
      },
    ],
  });
  if (response.stop_reason === 'refusal') return 'refusal';
  const text = response.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('Порожня відповідь');
  const parsed = JSON.parse(text.text) as { is_food: boolean; dishes: Dish[]; note: string };
  const r1 = (n: number) => Math.max(0, Math.round(Number(n) || 0));
  const dishes = parsed.dishes.map((d) => ({
    name: String(d.name).slice(0, 80),
    grams: r1(d.grams), kcal: r1(d.kcal), protein: r1(d.protein), fat: r1(d.fat), carbs: r1(d.carbs),
  }));
  const sum = (key: keyof Omit<Dish, 'name'>) => dishes.reduce((acc, d) => acc + d[key], 0);
  return {
    isFood: Boolean(parsed.is_food) && dishes.length > 0,
    dishes,
    total: { grams: sum('grams'), kcal: sum('kcal'), protein: sum('protein'), fat: sum('fat'), carbs: sum('carbs') },
    note: String(parsed.note || '').slice(0, 200),
  };
}
