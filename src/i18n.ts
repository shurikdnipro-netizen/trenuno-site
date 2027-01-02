// Відповідність сторінок різними мовами: для перемикача мов і hreflang.
// Кожен рядок — одна й та сама сторінка українською (uk), російською (ru) та англійською (en).
// Додаючи переклад сторінки чи статті, додайте сюди рядок (або мову в наявний).
export type Lang = 'uk' | 'ru' | 'en';
export const HOME: Record<Lang, string> = { uk: '/', ru: '/ru/', en: '/en/' };
export const ALTERNATES: Partial<Record<Lang, string>>[] = [
  { uk: '/', ru: '/ru/', en: '/en/' },
  { uk: '/dlia-treneriv/', ru: '/ru/dlya-trenerov/', en: '/en/for-coaches/' },
  { uk: '/pidbir-trenera/', ru: '/ru/podbor-trenera/' },
  { uk: '/pryvatnist/', ru: '/ru/konfidencialnost/' },
  { uk: '/umovy/', ru: '/ru/usloviya/' },
  { uk: '/vydalennia-akaunta/', ru: '/ru/udalenie-akkaunta/' },
  { uk: '/kalkuliator-kalorii/', ru: '/ru/kalkulyator-kalorij/', en: '/en/calorie-calculator/' },
  { uk: '/statti/', ru: '/ru/stati/', en: '/en/blog/' },
  { uk: '/statti/yak-vesty-klientiv-onlain/', ru: '/ru/stati/kak-vesti-klientov-onlajn/', en: '/en/blog/how-to-coach-clients-online/' },
  { uk: '/statti/anketa-kliienta-dlia-trenera/', ru: '/ru/stati/anketa-klienta-dlya-trenera/', en: '/en/blog/client-intake-questionnaire/' },
  { uk: '/statti/shablon-prohramy-trenuvan/', ru: '/ru/stati/shablon-programmy-trenirovok/', en: '/en/blog/workout-program-template/' },
  { uk: '/statti/yak-utrymaty-kliientiv-onlain/', en: '/en/blog/how-to-retain-online-coaching-clients/' },
  { uk: '/statti/kaloriinist-ukrainskykh-strav/', ru: '/ru/stati/kalorijnost-ukrainskih-blyud/' },
  { uk: '/statti/yak-obraty-onlain-trenera/', ru: '/ru/stati/kak-vybrat-onlajn-trenera/' },
];
const norm = (p: string) => p.replace(/\/*$/, '/');
export function alternatesFor(path: string): Partial<Record<Lang, string>> {
  const p = norm(path);
  return ALTERNATES.find((g) => Object.values(g).includes(p)) ?? {};
}
