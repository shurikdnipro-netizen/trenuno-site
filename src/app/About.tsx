// Анкета клієнта (ціль і здоров'я) і «Мої фахівці» у Профілі; картка анкети для фахівця.
import { useEffect, useState } from 'preact/hooks';
import { errText, sb, type Profile as P } from './lib';
import { Avatar, Icon, Sheet, toast } from './ui';
import { t } from './i18n';

export const GOALS = ['Схуднути', 'Набрати м\'язову масу', 'Підтримувати форму', 'Стати сильнішим', 'Покращити здоров\'я і самопочуття', 'Підготуватися до змагань'];

interface Info {
  goal: string;
  goal_note: string;
  health: string;
  updated_at?: string;
}

function useInfo(clientId: string) {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    sb.from('client_info')
      .select('goal,goal_note,health,updated_at')
      .eq('client_id', clientId)
      .maybeSingle()
      .then(({ data }) => setInfo((data as Info) || { goal: '', goal_note: '', health: '' }));
  }, [clientId]);
  return [info, setInfo] as const;
}

// Для клієнта: «Ціль і супровід» у Профілі.
export function ClientAbout(props: { me: P }) {
  const [info, setInfo] = useInfo(props.me.id);
  const [edit, setEdit] = useState<'goal' | 'health' | null>(null);
  const [specs, setSpecs] = useState<{ link: string; name: string; mode: string }[]>([]);
  useEffect(() => {
    (async () => {
      const { data: ls } = await sb.from('links').select('id,specialist_id').eq('client_id', props.me.id).order('created_at');
      if (!ls?.length) return;
      const { data: ps } = await sb.from('profiles').select('id,full_name,spec_mode').in('id', ls.map((l) => l.specialist_id));
      setSpecs(
        ls.map((l) => {
          const p = (ps || []).find((x) => x.id === l.specialist_id);
          return { link: l.id, name: p?.full_name || t("Фахівець"), mode: p?.spec_mode || 'both' };
        }),
      );
    })();
  }, [props.me.id]);
  if (!info) return null;
  const modeName = (m: string) => (m === 'trainer' ? t("Тренер") : m === 'nutri' ? t("Нутриціолог") : t("Тренер і нутриціолог"));

  return (
    <>
      <h2 class="sec">{t("Ціль і супровід")}</h2>
      <div class="card menu-list">
        <button class="menu-row" onClick={() => setEdit('goal')}>
          <span class="m-ic">🎯</span>
          <span class="grow">
            <b>{t("Моя ціль")}</b>
            <span class="muted small one-line">{info.goal ? t(info.goal) : t("Ще не вказано")}</span>
          </span>
          <Icon n="next" size={18} />
        </button>
        <button class="menu-row" onClick={() => setEdit('health')}>
          <span class="m-ic">❤️</span>
          <span class="grow">
            <b>{t("Здоров'я")}</b>
            <span class="muted small one-line">{info.health ? info.health : t("Травми, хвороби, алергії, обмеження")}</span>
          </span>
          <Icon n="next" size={18} />
        </button>
        {specs.map((s) => (
          <a class="menu-row" href={'#chat/' + s.link}>
            <Avatar name={s.name} size={34} />
            <span class="grow">
              <b>{s.name}</b>
              <span class="muted small one-line">{modeName(s.mode)} · {t("написати в чат")}</span>
            </span>
            <Icon n="next" size={18} />
          </a>
        ))}
      </div>
      {edit && (
        <AboutSheet
          what={edit}
          clientId={props.me.id}
          info={info}
          onClose={() => setEdit(null)}
          onSaved={(x) => {
            setInfo(x);
            setEdit(null);
          }}
        />
      )}
    </>
  );
}

function AboutSheet(props: { what: 'goal' | 'health'; clientId: string; info: Info; onClose: () => void; onSaved: (i: Info) => void }) {
  const [goal, setGoal] = useState(props.info.goal);
  const [note, setNote] = useState(props.info.goal_note);
  const [health, setHealth] = useState(props.info.health);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const row = { client_id: props.clientId, goal, goal_note: note.trim(), health: health.trim(), updated_at: new Date().toISOString() };
    const { error } = await sb.from('client_info').upsert(row, { onConflict: 'client_id' });
    setBusy(false);
    if (error) return toast(errText(error));
    toast(t("Збережено"));
    props.onSaved(row);
  }
  return (
    <Sheet title={props.what === 'goal' ? t("Моя ціль") : t("Здоров'я")} onClose={props.onClose}>
      <div class="form">
        {props.what === 'goal' ? (
          <>
            <div class="chips">
              {GOALS.map((g) => (
                <button class={'chip' + (goal === g ? ' on' : '')} onClick={() => setGoal(goal === g ? '' : g)}>
                  {t(g)}
                </button>
              ))}
            </div>
            <label>
              {t("Своїми словами (необов'язково)")}
              <textarea rows={3} maxLength={500} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} placeholder={t("Наприклад: мінус 5 кг до літа, підтягнутися 10 разів")} />
            </label>
          </>
        ) : (
          <>
            <label>
              {t("Що варто знати фахівцю")}
              <textarea rows={6} maxLength={2000} value={health} onInput={(e) => setHealth((e.target as HTMLTextAreaElement).value)} placeholder={t("Наприклад: болить коліно після бігу, алергія на горіхи, вагітність, тиск…")} />
            </label>
            <p class="muted small">{t("Це бачите лише ви і ваші фахівці в Trenuno. Можна змінити або стерти будь-коли.")}</p>
          </>
        )}
        <button class="btn wide" disabled={busy} onClick={save}>
          {t("Зберегти")}
        </button>
      </div>
    </Sheet>
  );
}

// Для фахівця: ціль і здоров'я клієнта (лише читання).
export function ClientInfoCard(props: { clientId: string }) {
  const [info] = useInfo(props.clientId);
  if (!info) return null;
  const empty = !info.goal && !info.goal_note && !info.health;
  return (
    <div class="card info-card">
      <b>{t("Ціль і здоров'я")}</b>
      {empty ? (
        <p class="muted small">{t("Клієнт ще не заповнив. Він може вказати ціль і обмеження в Профілі.")}</p>
      ) : (
        <>
          <p>
            🎯 <b>{info.goal ? t(info.goal) : t("Ціль не обрано")}</b>
            {info.goal_note && <span class="muted"> · {info.goal_note}</span>}
          </p>
          {info.health && <p class="pre">❤️ {info.health}</p>}
        </>
      )}
    </div>
  );
}
