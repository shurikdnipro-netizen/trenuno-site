// Анкети: фахівець надсилає готову або свою анкету, клієнт відповідає на головному екрані,
// фахівець бачить відповіді й позначку «Переглянуто».
import { useEffect, useState } from 'preact/hooks';
import { errText, notify, sb } from './lib';
import { Empty, Icon, Sheet, Spinner, toast } from './ui';
import { locale, t } from './i18n';

interface Q {
  q: string;
  options?: string[];
}
interface Form {
  id: string;
  link_id: string;
  title: string;
  questions: Q[];
  answers: string[] | null;
  sent_at: string;
  answered_at: string | null;
  seen_at: string | null;
}
type Row = { link: { id: string }; client: { id: string; full_name: string } };

// Готові анкети. Тексти перекладаються під час надсилання, тож клієнт бачить мову фахівця.
const READY: () => { title: string; questions: Q[] }[] = () => [
  {
    title: t("Харчування"),
    questions: [
      { q: t("Скільки разів на день ви їсте?"), options: ['2', '3', '4', '5+'] },
      { q: t("Що зазвичай їсте на сніданок?") },
      { q: t("Чи є продукти, які ви не їсте або на які алергія?") },
      { q: t("Скільки води п'єте за день?"), options: [t("менше 1 л"), t("1–2 л"), t("понад 2 л")] },
      { q: t("Як часто їсте солодке або фастфуд?"), options: [t("рідко"), t("кілька разів на тиждень"), t("щодня")] },
      { q: t("Що найважче у вашому харчуванні?") },
    ],
  },
  {
    title: t("Тренування і здоров'я"),
    questions: [
      { q: t("Який у вас досвід тренувань?"), options: [t("немає"), t("до року"), t("1–3 роки"), t("понад 3 роки")] },
      { q: t("Де плануєте тренуватися?"), options: [t("вдома"), t("у залі"), t("на вулиці")] },
      { q: t("Скільки разів на тиждень можете тренуватися?"), options: ['2', '3', '4', '5+'] },
      { q: t("Чи є травми, болі або обмеження від лікаря?") },
      { q: t("Скільки годин зазвичай спите?"), options: [t("менше 6"), '6–7', '7–8', t("понад 8")] },
      { q: t("Що для вас зараз найважливіше?") },
    ],
  },
  {
    title: t("Щотижневий звіт"),
    questions: [
      { q: t("Як самопочуття цього тижня?"), options: ['1', '2', '3', '4', '5'] },
      { q: t("Чи вдавалося дотримуватися харчування?"), options: [t("так"), t("частково"), t("ні")] },
      { q: t("Скільки тренувань виконали?"), options: ['0', '1', '2', '3', '4', '5+'] },
      { q: t("Що вийшло найкраще?") },
      { q: t("Що заважало?") },
    ],
  },
];

const dt = (s: string) => new Date(s).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' }).replace(/\.$/, '');

async function chat(linkId: string, body: string) {
  const { data: u } = await sb.auth.getUser();
  const { data } = await sb.from('messages').insert({ link_id: linkId, sender_id: u.user!.id, body }).select('id').single();
  if (data) notify('message', data.id);
}

// ===================== Фахівець =====================

export function FormsPanel(props: { row: Row }) {
  const [list, setList] = useState<Form[] | null>(null);
  const [n, setN] = useState(0);
  const [send, setSend] = useState(false);
  const [open, setOpen] = useState<Form | null>(null);
  useEffect(() => {
    sb.from('questionnaires')
      .select('*')
      .eq('link_id', props.row.link.id)
      .order('sent_at', { ascending: false })
      .then(({ data }) => setList((data || []) as Form[]));
  }, [props.row.link.id, n]);
  if (!list) return <Spinner />;

  async function view(f: Form) {
    setOpen(f);
    if (f.answered_at && !f.seen_at) {
      await sb.from('questionnaires').update({ seen_at: new Date().toISOString() }).eq('id', f.id);
      setN(n + 1);
    }
  }
  return (
    <>
      <button class="btn wide" onClick={() => setSend(true)}>
        <Icon n="file" size={18} /> {t("Надіслати анкету")}
      </button>
      <p class="muted small">{t("Клієнт побачить анкету на головному екрані й отримає сповіщення. Відповіді з'являться тут.")}</p>
      {!list.length && <Empty icon="📋">{t("Анкет ще не надсилали. Почніть з готової: харчування, тренування і здоров'я або щотижневий звіт.")}</Empty>}
      {list.map((f) => (
        <button class="card form-row" onClick={() => view(f)}>
          <span class="tip-ic">📋</span>
          <span class="grow">
            <b>{f.title}</b>
            <span class="muted small">{f.answered_at ? t("Відповіді від {d}", { d: dt(f.answered_at) }) : t("Надіслано {d}", { d: dt(f.sent_at) })}</span>
          </span>
          {!f.answered_at ? <em class="tag">{t("Чекає відповіді")}</em> : f.seen_at ? <em class="tag ok">{t("Переглянуто")}</em> : <em class="tag wait">{t("Нові відповіді")}</em>}
        </button>
      ))}
      {send && <SendForm row={props.row} onClose={() => setSend(false)} onSent={() => (setSend(false), setN(n + 1))} />}
      {open && (
        <Sheet title={open.title} onClose={() => setOpen(null)}>
          <div class="form">
            {open.questions.map((q, i) => (
              <div class="qa">
                <span class="muted small">{q.q}</span>
                <b>{open.answers?.[i]?.trim() || '—'}</b>
              </div>
            ))}
            {!open.answered_at && <p class="muted small">{t("Клієнт ще не відповів.")}</p>}
            <button
              class="btn ghost wide"
              onClick={async () => {
                if (!confirm(t("Видалити анкету?"))) return;
                await sb.from('questionnaires').delete().eq('id', open.id);
                setOpen(null);
                setN(n + 1);
              }}
            >
              {t("Видалити")}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

function SendForm(props: { row: Row; onClose: () => void; onSent: () => void }) {
  const ready = READY();
  const [pick, setPick] = useState<number | 'own'>(0);
  const [title, setTitle] = useState('');
  const [qs, setQs] = useState<string[]>(['', '']);
  const [busy, setBusy] = useState(false);
  async function send() {
    let f: { title: string; questions: Q[] };
    if (pick === 'own') {
      // «Питання | варіант 1, варіант 2» — варіанти відповіді через кому після «|».
      const questions = qs
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => {
          const [q, o] = x.split('|');
          const options = o?.split(',').map((y) => y.trim()).filter(Boolean);
          return options?.length ? { q: q.trim(), options } : { q: q.trim() };
        });
      if (!title.trim()) return toast(t("Вкажіть назву анкети."));
      if (!questions.length) return toast(t("Додайте хоча б одне питання."));
      f = { title: title.trim().slice(0, 120), questions };
    } else f = ready[pick];
    setBusy(true);
    const { error } = await sb.from('questionnaires').insert({ link_id: props.row.link.id, title: f.title, questions: f.questions });
    if (error) {
      setBusy(false);
      return toast(errText(error));
    }
    await chat(props.row.link.id, t("📋 Нова анкета «{title}». Заповніть її, будь ласка, на головному екрані.", { title: f.title }));
    setBusy(false);
    toast(t("Анкету надіслано"));
    props.onSent();
  }
  return (
    <Sheet title={t("Надіслати анкету")} onClose={props.onClose}>
      <div class="form">
        <div class="chips wrap">
          {ready.map((r, i) => (
            <button class={'chip' + (pick === i ? ' on' : '')} onClick={() => setPick(i)}>
              {r.title}
            </button>
          ))}
          <button class={'chip' + (pick === 'own' ? ' on' : '')} onClick={() => setPick('own')}>
            ✎ {t("Своя")}
          </button>
        </div>
        {pick !== 'own' ? (
          <ol class="q-preview">
            {ready[pick].questions.map((q) => (
              <li>
                {q.q}
                {q.options && <span class="muted small"> ({q.options.join(' / ')})</span>}
              </li>
            ))}
          </ol>
        ) : (
          <>
            <input placeholder={t("Назва, напр.: Анкета перед стартом")} maxLength={120} value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
            {qs.map((q, i) => (
              <input
                placeholder={i === 0 ? t("Питання, напр.: Яка ваша ціль?") : t("Питання | варіант, варіант (необов'язково)")}
                maxLength={300}
                value={q}
                onInput={(e) => setQs(qs.map((x, j) => (j === i ? (e.target as HTMLInputElement).value : x)))}
              />
            ))}
            {qs.length < 20 && (
              <button class="btn small ghost" onClick={() => setQs([...qs, ''])}>
                <Icon n="plus" size={16} /> {t("Ще питання")}
              </button>
            )}
            <p class="muted small">{t("Щоб дати варіанти відповіді, напишіть їх після «|» через кому. Без варіантів клієнт відповідає текстом.")}</p>
          </>
        )}
        <button class="btn wide" disabled={busy} onClick={send}>
          {t("Надіслати")}
        </button>
      </div>
    </Sheet>
  );
}

// ===================== Клієнт =====================

export function ClientForms(props: { links: { id: string; name: string }[]; meId: string }) {
  const [list, setList] = useState<Form[]>([]);
  const [open, setOpen] = useState<Form | null>(null);
  const [n, setN] = useState(0);
  const ids = props.links.map((l) => l.id);
  useEffect(() => {
    if (!ids.length) return;
    sb.from('questionnaires')
      .select('*')
      .in('link_id', ids)
      .is('answered_at', null)
      .order('sent_at', { ascending: true })
      .then(({ data }) => setList((data || []) as Form[]));
  }, [ids.join(), n]);
  if (!list.length) return null;
  return (
    <>
      {list.map((f) => (
        <button class="card form-row todo" onClick={() => setOpen(f)}>
          <span class="tip-ic">📋</span>
          <span class="grow">
            <b>{f.title}</b>
            <span class="muted small">{t("Анкета від {name}", { name: props.links.find((l) => l.id === f.link_id)?.name || t("фахівця") })}</span>
          </span>
          <span class="btn small">{t("Заповнити")}</span>
        </button>
      ))}
      {open && <FillForm f={open} onClose={() => setOpen(null)} onDone={() => (setOpen(null), setN(n + 1))} />}
    </>
  );
}

function FillForm(props: { f: Form; onClose: () => void; onDone: () => void }) {
  const [ans, setAns] = useState<string[]>(props.f.questions.map(() => ''));
  const [busy, setBusy] = useState(false);
  const set = (i: number, v: string) => setAns(ans.map((x, j) => (j === i ? v : x)));
  async function save() {
    if (!ans.some((a) => a.trim())) return toast(t("Дайте хоча б одну відповідь."));
    setBusy(true);
    const { error } = await sb.rpc('answer_questionnaire', { p_id: props.f.id, p_answers: ans.map((a) => a.trim().slice(0, 1000)) });
    if (error) {
      setBusy(false);
      return toast(errText(error));
    }
    await chat(props.f.link_id, t("📋 Заповнив(-ла) анкету «{title}».", { title: props.f.title }));
    setBusy(false);
    toast(t("Дякуємо! Відповіді надіслано."));
    props.onDone();
  }
  return (
    <Sheet title={props.f.title} onClose={props.onClose}>
      <div class="form">
        {props.f.questions.map((q, i) => (
          <div class="qa">
            <b>{q.q}</b>
            {q.options?.length ? (
              <div class="chips wrap">
                {q.options.map((o) => (
                  <button class={'chip' + (ans[i] === o ? ' on' : '')} onClick={() => set(i, ans[i] === o ? '' : o)}>
                    {o}
                  </button>
                ))}
              </div>
            ) : (
              <textarea rows={2} maxLength={1000} value={ans[i]} onInput={(e) => set(i, (e.target as HTMLTextAreaElement).value)} />
            )}
          </div>
        ))}
        <button class="btn wide" disabled={busy} onClick={save}>
          {t("Надіслати відповіді")}
        </button>
      </div>
    </Sheet>
  );
}
