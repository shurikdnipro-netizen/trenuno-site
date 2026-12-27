// Застосунок клієнта: Сьогодні, Тренування, Харчування, Прогрес, Чат.
import { useEffect, useState } from 'preact/hooks';
import { Chat } from './Chat';
import { api, firstName, isIOS, isStandalone, pushState, sb, type Link, type Plan, type Profile as P } from './lib';
import { MealView, WorkoutView } from './Plans';
import { InstallHint, Profile } from './Profile';
import { ClientPackages, ClientPayments } from './Payments';
import { ClientOverview } from './Overview';
import { Onboarding } from './Onboarding';
import { AddFood, AddWeight, FoodDiary, WeightPanel } from './Tracking';
import { MeasuresPanel } from './Measures';
import { ClientForms } from './Forms';
import { Avatar, Empty, go, Icon, PhotoPick, Spinner, useHash } from './ui';
import { locale, t } from './i18n';
import { ReportButton } from './Safety';

interface Spec {
  link: Link;
  spec: P;
  unread: number;
}

export function Client(props: { me: P; onChanged: () => void }) {
  const { me } = props;
  const route = useHash();
  const [specs, setSpecs] = useState<Spec[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [tick, setTick] = useState(0);
  const [onb, setOnb] = useState<boolean | null>(null);

  useEffect(() => {
    sb.from('client_info').select('onboarded_at').eq('client_id', me.id).maybeSingle().then(({ data, error }) => setOnb(!error && !data?.onboarded_at));
  }, [me.id]);

  useEffect(() => {
    (async () => {
      const { data: links } = await sb.from('links').select('*').eq('client_id', me.id).order('created_at');
      const ls = (links || []) as Link[];
      if (!ls.length) {
        setSpecs([]);
        return;
      }
      const [{ data: profs }, { data: unread }, { data: pl }] = await Promise.all([
        sb.from('profiles').select('*').in('id', ls.map((l) => l.specialist_id)),
        sb.from('messages').select('link_id').in('link_id', ls.map((l) => l.id)).neq('sender_id', me.id).is('read_at', null),
        sb.from('plans').select('*').in('link_id', ls.map((l) => l.id)).eq('active', true).order('updated_at', { ascending: false }),
      ]);
      setSpecs(
        ls.map((link) => ({
          link,
          spec: ((profs || []).find((p) => p.id === link.specialist_id) as P) || { id: link.specialist_id, full_name: t("Фахівець"), role: 'specialist', spec_mode: 'both' },
          unread: (unread || []).filter((m) => m.link_id === link.id).length,
        })),
      );
      setPlans((pl || []) as Plan[]);
    })();
  }, [me.id, tick]);

  useEffect(() => {
    const ch = sb
      .channel('client-inbox')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => setTick((n) => n + 1))
      .subscribe();
    const read = () => setTick((n) => n + 1);
    addEventListener('trenuno-read', read);
    const vis = () => document.visibilityState === 'visible' && setTick((n) => n + 1);
    document.addEventListener('visibilitychange', vis);
    return () => {
      sb.removeChannel(ch);
      removeEventListener('trenuno-read', read);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);

  if (!specs || onb === null) return <Spinner />;
  if (onb && specs.length)
    return <Onboarding clientId={me.id} firstName={firstName(me.full_name)} fullName={me.full_name} specName={firstName(specs[0].spec.full_name)} onDone={() => { setOnb(false); props.onChanged(); }} />;

  const hasWorkout = specs.some((s) => s.spec.spec_mode !== 'nutri') || plans.some((p) => p.kind === 'workout');
  const hasFood = specs.some((s) => s.spec.spec_mode !== 'trainer') || plans.some((p) => p.kind === 'meal');
  const unread = specs.reduce((s, x) => s + x.unread, 0);
  const [section, arg] = route;

  let body;
  if (!specs.length && section !== 'profile') body = <NoSpecialist me={me} onChanged={() => setTick(tick + 1)} />;
  else if (section === 'workout') body = <PlansPage me={me} plans={plans.filter((p) => p.kind === 'workout')} specs={specs} kind="workout" />;
  else if (section === 'food') body = <FoodPage me={me} plans={plans.filter((p) => p.kind === 'meal')} specs={specs} />;
  else if (section === 'progress') body = <div class="page"><h1>{t("Прогрес")}</h1><MeasuresPanel clientId={me.id} asSpecialist={false} /><WeightPanel clientId={me.id} asSpecialist={false} /></div>;
  else if (section === 'chat') body = <ChatPage me={me} specs={specs} linkId={arg} />;
  else if (section === 'pay') body = <div class="page"><h1>{t("Оплати")}</h1><ClientPackages linkIds={specs.map((s) => s.link.id)} /><ClientPayments links={specs.map((s) => ({ id: s.link.id, name: s.spec.full_name }))} /></div>;
  else if (section === 'profile') body = <Profile me={me} onChanged={() => { props.onChanged(); setTick(tick + 1); }} />;
  else body = <Today me={me} specs={specs} plans={plans} hasWorkout={hasWorkout} hasFood={hasFood} />;

  const tabs: [string, string, string][] = [['', 'home', t("Сьогодні")]];
  if (hasWorkout) tabs.push(['workout', 'dumbbell', t("Тренування")]);
  if (hasFood) tabs.push(['food', 'food', t("Харчування")]);
  tabs.push(['progress', 'chart', t("Прогрес")], ['chat', 'chat', t("Чат")]);
  const cur = section || '';
  const inChat = section === 'chat' && (arg || specs.length === 1);

  return (
    <div class={'shell' + (inChat ? ' in-chat' : '')}>
      <main>{body}</main>
      <nav class="tabbar">
        {tabs.map(([k, ic, l]) => (
          <a href={'#' + k} class={cur === k ? 'on' : ''}>
            <Icon n={ic} />
            {l}
            {k === 'chat' && unread > 0 && <em>{unread}</em>}
          </a>
        ))}
      </nav>
    </div>
  );
}

function NoSpecialist(props: { me: P; onChanged: () => void }) {
  return (
    <div class="page">
      <h1>{t("Вітаємо,")} {firstName(props.me.full_name)}!</h1>
      <Empty icon="🔗">
        {t("Ви ще не підключені до тренера чи нутриціолога. Попросіть у фахівця посилання-запрошення або введіть код у")}{' '}
        <a href="#profile">{t("Профілі")}</a>.
      </Empty>
    </div>
  );
}

// ---------- Сьогодні ----------
function Today(props: { me: P; specs: Spec[]; plans: Plan[]; hasWorkout: boolean; hasFood: boolean }) {
  const { me } = props;
  const [food, setFood] = useState<File | 'pick' | null>(null);
  const [weight, setWeight] = useState(false);
  const [ovKey, setOvKey] = useState(0);
  const [lastMsg, setLastMsg] = useState<{ body: string; who: string; link: string } | null>(null);
  const workout = props.plans.find((p) => p.kind === 'workout');
  const meal = props.plans.find((p) => p.kind === 'meal');

  useEffect(() => {
    sb.from('messages')
      .select('body,sender_id,link_id,photo_path')
      .in('link_id', props.specs.map((s) => s.link.id))
      .neq('sender_id', me.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .then(({ data }) => {
        const m = data?.[0];
        if (m) setLastMsg({ body: m.body || t("📷 Фото"), who: props.specs.find((s) => s.link.id === m.link_id)?.spec.full_name || '', link: m.link_id });
      });
  }, [props.specs.length]);

  const date = new Date().toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div class="page">
      <div class="page-hd">
        <div>
          <h1>{t("Привіт,")} {firstName(me.full_name) || t("друже")}</h1>
          <p class="muted cap">{date}</p>
        </div>
        <a href="#profile" class="round-btn" aria-label={t("Профіль")}>
          <Icon n="user" />
        </a>
      </div>

      <FirstSteps me={me} />
      <ClientPackages linkIds={props.specs.map((s) => s.link.id)} />
      <ClientPayments compact links={props.specs.map((s) => ({ id: s.link.id, name: s.spec.full_name }))} />
      <ClientForms links={props.specs.map((s) => ({ id: s.link.id, name: s.spec.full_name }))} meId={me.id} />

      <div class="quick">
        {props.hasWorkout && (
          <a class="q coral" href="#workout">
            <span>🏋️</span>
            {workout ? t("Почати тренування") : t("Тренування")}
          </a>
        )}
        {props.hasFood && (
          <PhotoPick class="q" label={t("Фото тарілки")} onPick={(f) => setFood(f)} />
        )}
        <button class="q" onClick={() => setWeight(true)}>
          <span>⚖️</span>{t("Записати вагу")}
        </button>
      </div>
      {props.hasFood && <p class="muted small q-hint">{t("📷 — сфотографуйте тарілку, фахівець побачить і прокоментує.")}</p>}

      <ClientOverview key={ovKey} clientId={me.id} plans={props.plans.filter((p) => p.kind === 'meal')} hasWorkout={props.hasWorkout} hasFood={props.hasFood} />

      {lastMsg && (
        <a class="card msg-preview" href={`#chat/${lastMsg.link}`}>
          <b class="teal-t">{lastMsg.who}</b>
          <div class="one-line-2">{lastMsg.body}</div>
        </a>
      )}

      {meal && (
        <div class="card">
          <MealView plan={meal} clientId={me.id} editable />
        </div>
      )}
      {!workout && !meal && <Empty icon="⏳">{t("Фахівець ще готує вашу програму. Як тільки вона буде, ви отримаєте сповіщення.")}</Empty>}

      {food && food !== 'pick' && <AddFood clientId={me.id} file={food} onClose={() => setFood(null)} onSaved={() => { setFood(null); setOvKey(ovKey + 1); }} />}
      {weight && <AddWeight clientId={me.id} onClose={() => setWeight(false)} onSaved={() => { setWeight(false); setOvKey(ovKey + 1); }} />}
    </div>
  );
}

// Підказки першого запуску: встановити на екран, увімкнути сповіщення, код для iPhone.
function FirstSteps(props: { me: P }) {
  const [push, setPush] = useState<string>('…');
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    pushState().then(setPush);
    // Щойно приєднався в Safari на iPhone: даємо код, щоб увійти з іконки на екрані «Додому».
    if (sessionStorage.getItem('trenuno-just-joined') && isIOS() && !isStandalone()) {
      api<{ code: string }>('login-code').then((r) => setCode(r.code)).catch(() => {});
    }
  }, []);
  if (code)
    return (
      <div class="card tip">
        <b>{t("Додайте Trenuno на екран «Додому»")}</b>
        <ol class="steps">
          <li>
            {t("Натисніть «Поділитися»")} <Icon n="share" size={16} /> {t("внизу Safari → «На екран Додому».")}
          </li>
          <li>{t("Відкрийте Trenuno з іконки і введіть код входу:")}</li>
        </ol>
        <div class="login-code">
          {code.slice(0, 4)} {code.slice(4)}
        </div>
        <p class="muted small">{t("Так працюватимуть сповіщення від фахівця. Код діє 24 години.")}</p>
      </div>
    );
  if (!isStandalone()) return <InstallHint />;
  if (push === 'off')
    return (
      <a class="card tip" href="#profile">
        <b>{t("🔔 Увімкніть сповіщення")}</b>
        <div class="small">{t("Щоб не пропустити повідомлення і нову програму від фахівця. Профіль → Сповіщення.")}</div>
      </a>
    );
  return null;
}

// ---------- Тренування / Харчування ----------
function specName(specs: Spec[], linkId: string) {
  return specs.find((s) => s.link.id === linkId)?.spec.full_name || '';
}

function PlansPage(props: { me: P; plans: Plan[]; specs: Spec[]; kind: 'workout' }) {
  return (
    <div class="page">
      <h1>{t("Тренування")}</h1>
      {!props.plans.length ? (
        <Empty icon="🏋️">{t("Програми ще немає. Коли фахівець її надішле, вона з'явиться тут.")}</Empty>
      ) : (
        props.plans.map((p) => (
          <div>
            {props.specs.length > 1 && <p class="muted small">{t("від")} {specName(props.specs, p.link_id)}</p>}
            <WorkoutView plan={p} clientId={props.me.id} editable />
          </div>
        ))
      )}
    </div>
  );
}

function FoodPage(props: { me: P; plans: Plan[]; specs: Spec[] }) {
  const [file, setFile] = useState<File | null>(null);
  const [n, setN] = useState(0);
  return (
    <div class="page">
      <div class="page-hd">
        <h1>{t("Харчування")}</h1>
        <PhotoPick class="btn coral" label={t("Фото тарілки")} onPick={setFile} />
      </div>
      <FoodDiary clientId={props.me.id} asSpecialist={false} plans={props.plans} reload={n} />
      {props.plans.length > 0 && <h2 class="sec">{t("Меню від фахівця")}</h2>}
      {props.plans.map((p) => (
        <div class="card">
          {props.specs.length > 1 && <p class="muted small">{t("від")} {specName(props.specs, p.link_id)}</p>}
          <MealView plan={p} clientId={props.me.id} editable />
        </div>
      ))}
      {file && (
        <AddFood
          clientId={props.me.id}
          file={file}
          onClose={() => setFile(null)}
          onSaved={() => {
            setFile(null);
            setN(n + 1);
          }}
        />
      )}
    </div>
  );
}

// ---------- Чат ----------
function ChatPage(props: { me: P; specs: Spec[]; linkId?: string }) {
  const s = props.specs.find((x) => x.link.id === props.linkId) || (props.specs.length === 1 ? props.specs[0] : null);
  if (s)
    return (
      <div class="card-page">
        <header class="card-hd">
          {props.specs.length > 1 && (
            <a href="#chat" class="icon-btn" aria-label={t("Назад")}>
              <Icon n="back" />
            </a>
          )}
          <Avatar name={s.spec.full_name} size={36} />
          <div class="grow">
            <b class="one-line">{s.spec.full_name}</b>
            <div class="muted small">{s.spec.spec_mode === 'nutri' ? t("нутриціолог") : s.spec.spec_mode === 'trainer' ? t("тренер") : t("тренер і нутриціолог")}</div>
          </div>
          <ReportButton linkId={s.link.id} name={s.spec.full_name} canLeave />
        </header>
        <Chat linkId={s.link.id} clientId={props.me.id} meId={props.me.id} otherName={firstName(s.spec.full_name)} />
      </div>
    );
  return (
    <div class="page">
      <h1>{t("Чат")}</h1>
      <div class="list">
        {props.specs.map((x) => (
          <a class="list-row" href={`#chat/${x.link.id}`} onClick={() => go(`chat/${x.link.id}`)}>
            <Avatar name={x.spec.full_name} />
            <div class="grow">
              <b>{x.spec.full_name}</b>
              <div class="muted small">{x.spec.spec_mode === 'nutri' ? t("нутриціолог") : x.spec.spec_mode === 'trainer' ? t("тренер") : t("тренер і нутриціолог")}</div>
            </div>
            {x.unread > 0 && <em class="badge">{x.unread}</em>}
          </a>
        ))}
      </div>
    </div>
  );
}
