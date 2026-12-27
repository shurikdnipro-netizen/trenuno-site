// «Що нового» у Профілі: короткий список оновлень. Нове — зверху; крапка, поки не відкрили.
import { useState } from 'preact/hooks';
import { Icon, Sheet } from './ui';
import { locale, t } from './i18n';

const NEWS: { day: string; items: string[] }[] = [
  {
    day: '2026-12-27',
    items: [
      "Норми калорій, БЖВ і води від тренера; позначки повних днів і середнє за тиждень в «Харчуванні»",
      "Картка клієнта: «Огляд» з блоком «Обережно», підказками, останніми показниками й активністю за період",
      "Картка клієнта: великі кнопки розділів, вік і зріст у шапці, тренувань на тиждень, бібліотека шаблонів",
      "Кабінет фахівця: «Перші кроки», демо-клієнт, позначки «Є оновлення» і фільтр",
      "Коротка анкета після першого входу клієнта й орієнтовна норма калорій",
      "Огляд останніх 7 днів і облік води на головному екрані клієнта",
      "Ціль і здоров'я в Профілі клієнта, фахівець бачить їх у «Прогресі»",
      "Вибір, про що надсилати сповіщення",
      "Харчування як щоденник: сніданок, обід, вечеря, перекуси, запис текстом",
      "Вага й повтори в кожному підході та «Минулого разу»",
      "Пакет занять і зведення дня для фахівця",
    ],
  },
  {
    day: '2026-12-26',
    items: [
      "Нагадування про оплату: сума, дата, реквізити, «Я оплатив»",
      "Калорії по фото тарілки за кнопкою",
      "Застосунок українською і російською",
      "Сповіщення в Telegram",
    ],
  },
];

const KEY = 'trenuno-news';
const latest = NEWS[0].day;

export function NewsRow() {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(() => localStorage.getItem(KEY) === latest);
  return (
    <>
      <button
        class="card menu-row news-row"
        onClick={() => {
          setOpen(true);
          localStorage.setItem(KEY, latest);
          setSeen(true);
        }}
      >
        <span class="m-ic">✨</span>
        <b class="grow">{t("Що нового")}</b>
        {!seen && <i class="dot" />}
        <Icon n="next" size={18} />
      </button>
      {open && (
        <Sheet title={t("Що нового")} onClose={() => setOpen(false)}>
          {NEWS.map((n) => (
            <div class="news">
              <b>{new Date(n.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' })}</b>
              <ul>
                {n.items.map((x) => (
                  <li>{t(x)}</li>
                ))}
              </ul>
            </div>
          ))}
        </Sheet>
      )}
    </>
  );
}
