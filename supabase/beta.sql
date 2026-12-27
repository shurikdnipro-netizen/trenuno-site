-- Trenuno бета: база даних у Supabase.
-- Як запустити: Supabase → SQL Editor → New query → вставити весь цей файл → Run.
-- Файл можна запускати повторно: він нічого не видаляє і лише додає те, чого бракує.


-- ===================== Таблиці =====================

-- Профіль кожного користувача (фахівець або клієнт).
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  role text not null default 'client' check (role in ('specialist', 'client')),
  -- режим фахівця: тренер + нутриціолог / тільки тренер / тільки нутриціолог
  spec_mode text not null default 'both' check (spec_mode in ('both', 'trainer', 'nutri')),
  created_at timestamptz not null default now()
);

-- Зв'язок «фахівець ↔ клієнт». У клієнта може бути кілька фахівців.
create table if not exists public.links (
  id uuid primary key default gen_random_uuid(),
  specialist_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (specialist_id, client_id)
);
create index if not exists links_client_idx on public.links (client_id);
-- Коли фахівець востаннє відкривав картку клієнта (для позначки «Є оновлення») і чи це демо-клієнт.
alter table public.links add column if not exists spec_seen_at timestamptz;
alter table public.links add column if not exists demo boolean not null default false;
-- Скільки тренувань на тиждень домовились (вказує фахівець).
alter table public.links add column if not exists per_week integer check (per_week between 1 and 14);

-- Запрошення: фахівець створює код, клієнт відкриває посилання trenuno.com/j/КОД.
create table if not exists public.invites (
  code text primary key,
  specialist_id uuid not null references public.profiles (id) on delete cascade,
  client_name text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  used_by uuid references public.profiles (id) on delete set null,
  used_at timestamptz
);

-- Чат фахівець ↔ клієнт (текст і фото).
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.links (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null default '',
  photo_path text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists messages_link_idx on public.messages (link_id, created_at);

-- Програма тренувань або меню від фахівця для конкретного клієнта.
create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.links (id) on delete cascade,
  kind text not null check (kind in ('workout', 'meal')),
  title text not null default '',
  data jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists plans_link_idx on public.plans (link_id);

-- Відмітки клієнта «виконано» (вправа, день тренування, прийом їжі) за датою.
create table if not exists public.checks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans (id) on delete cascade,
  client_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  item_key text not null,
  created_at timestamptz not null default now(),
  unique (plan_id, day, item_key)
);

-- Вага клієнта (можна з фото ваг).
create table if not exists public.weights (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  kg numeric(5, 1) not null check (kg > 20 and kg < 400),
  photo_path text,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists weights_client_idx on public.weights (client_id, day);

-- Фото тарілок (щоденник їжі) з коментарем фахівця.
create table if not exists public.food_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  meal text not null default '',
  photo_path text,
  note text not null default '',
  comment text not null default '',
  commented_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists food_logs_client_idx on public.food_logs (client_id, created_at);
-- Калорії по фото (рахує сервер за кнопкою «Порахувати калорії»; фахівець може виправити число).
alter table public.food_logs add column if not exists kcal jsonb;

-- Нагадування про оплату: фахівець вказує суму, дату і реквізити; гроші йдуть напряму фахівцю.
-- Клієнт може відмітити «Я оплатив(-ла)», а «Оплачено» підтверджує фахівець.
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.links (id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0 and amount < 10000000),
  currency text not null default 'UAH' check (currency in ('UAH', 'USD', 'EUR')),
  due_date date not null,
  title text not null default '' check (length(title) <= 120),
  pay_info text not null default '' check (length(pay_info) <= 600),
  repeat_monthly boolean not null default false,
  client_paid_at timestamptz,
  paid_at timestamptz,
  -- які нагадування вже надіслано: 1 — за день, 2 — у день оплати, 3 — фахівцю про прострочення
  remind_stage smallint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists payments_link_idx on public.payments (link_id, due_date);
create index if not exists payments_due_idx on public.payments (due_date) where paid_at is null;

-- Фактична вага й повтори клієнта в кожному підході (щоб наступного разу бачити «минулого разу»).
-- Вправу шукаємо за назвою, тож історія зберігається, навіть коли фахівець оновить програму.
create table if not exists public.set_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  plan_id uuid references public.plans (id) on delete set null,
  day date not null default current_date,
  exercise text not null check (length(exercise) between 1 and 120),
  set_no smallint not null check (set_no between 1 and 20),
  kg numeric(6, 2) check (kg >= 0 and kg < 1000),
  reps smallint check (reps >= 0 and reps < 1000),
  created_at timestamptz not null default now(),
  unique (client_id, day, exercise, set_no)
);
create index if not exists set_logs_client_idx on public.set_logs (client_id, exercise, day desc);

-- Пакет занять (напр. 12 тренувань): фахівець списує заняття вручну або автоматично,
-- коли клієнт натискає «Завершити тренування». Активний пакет у клієнта один.
create table if not exists public.packages (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.links (id) on delete cascade,
  title text not null default '' check (length(title) <= 80),
  total smallint not null check (total between 1 and 500),
  used smallint not null default 0 check (used >= 0),
  auto_deduct boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists packages_link_idx on public.packages (link_id, created_at desc);

-- Вода: скільки клієнт випив за день (мл). Один рядок на день.
create table if not exists public.water_days (
  client_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  ml integer not null default 0 check (ml >= 0 and ml <= 10000),
  updated_at timestamptz not null default now(),
  primary key (client_id, day)
);

-- Анкета клієнта: ціль і здоров'я. Заповнює клієнт, бачать його фахівці.
create table if not exists public.client_info (
  client_id uuid primary key references public.profiles (id) on delete cascade,
  goal text not null default '' check (char_length(goal) <= 40),
  goal_note text not null default '' check (char_length(goal_note) <= 500),
  health text not null default '' check (char_length(health) <= 2000),
  updated_at timestamptz not null default now()
);
-- Анкета після першого входу (кожне поле необов'язкове).
alter table public.client_info add column if not exists sex text not null default '' check (sex in ('', 'f', 'm'));
alter table public.client_info add column if not exists birth_year integer check (birth_year between 1920 and 2020);
alter table public.client_info add column if not exists height_cm integer check (height_cm between 100 and 250);
alter table public.client_info add column if not exists activity text not null default '' check (activity in ('', 'sedentary', 'light', 'moderate', 'high', 'very_high'));
alter table public.client_info add column if not exists kcal_suggest integer check (kcal_suggest between 800 and 6000);
alter table public.client_info add column if not exists onboarded_at timestamptz;

-- Бібліотека шаблонів фахівця: програми тренувань і меню, які можна видати будь-якому клієнту.
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  specialist_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('workout', 'meal')),
  title text not null default '' check (char_length(title) <= 120),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists templates_spec_idx on public.templates (specialist_id);

-- Нотатки фахівця про клієнта. Клієнт їх не бачить; важливі показуються в «Обережно».
create table if not exists public.spec_notes (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.links (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  important boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists spec_notes_link_idx on public.spec_notes (link_id);

-- Норми клієнта (калорії, БЖВ, вода). Ставить фахівець, клієнт бачить. Порожнє = не задано.
create table if not exists public.client_norms (
  client_id uuid primary key references public.profiles (id) on delete cascade,
  kcal integer check (kcal between 800 and 6000),
  protein integer check (protein between 0 and 500),
  fat integer check (fat between 0 and 400),
  carbs integer check (carbs between 0 and 900),
  water_ml integer check (water_ml between 500 and 6000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Відгук фахівця на виконане тренування (клієнт отримує його й у чат).
create table if not exists public.workout_comments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  plan_id uuid references public.plans (id) on delete set null,
  day date not null,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists workout_comments_client_idx on public.workout_comments (client_id, day);

-- Заміри тіла (обхвати, свої показники). Вагу зберігаємо окремо в weights.
create table if not exists public.measures (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  kind text not null check (char_length(kind) between 1 and 40),
  value numeric(7, 2) not null check (value > 0 and value < 10000),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (client_id, day, kind)
);
create index if not exists measures_client_idx on public.measures (client_id, kind, day);
-- Що міряємо, свої показники, ціль ваги, день нагадування (1 — понеділок … 7 — неділя).
create table if not exists public.measure_prefs (
  client_id uuid primary key references public.profiles (id) on delete cascade,
  kinds text[] not null default '{}',
  custom jsonb not null default '[]',
  goal_kg numeric(5, 1) check (goal_kg between 30 and 300),
  remind_dow smallint check (remind_dow between 1 and 7),
  updated_at timestamptz not null default now()
);
-- Фото прогресу: додає клієнт, бачать його фахівці.
create table if not exists public.body_photos (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  photo_path text not null,
  created_at timestamptz not null default now()
);
create index if not exists body_photos_client_idx on public.body_photos (client_id, day);
-- Згода клієнта: фахівець може зробити картку «До / після» з його результатом.
alter table public.client_info add column if not exists share_ok boolean not null default false;

-- Анкети від фахівця: питання, відповіді клієнта, коли переглянуто.
create table if not exists public.questionnaires (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.links (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  questions jsonb not null default '[]',
  answers jsonb,
  sent_at timestamptz not null default now(),
  answered_at timestamptz,
  seen_at timestamptz
);
create index if not exists questionnaires_link_idx on public.questionnaires (link_id, sent_at desc);

-- Тариф клієнта: назва, ціна, термін дії, автопродовження, заморозка.
create table if not exists public.tariffs (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.links (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  price numeric(12, 2) check (price >= 0 and price < 10000000),
  currency text not null default 'UAH' check (currency in ('UAH', 'USD', 'EUR')),
  starts_on date not null default current_date,
  valid_until date,
  auto_renew boolean not null default false,
  months smallint check (months between 1 and 24),
  frozen_from date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists tariffs_link_idx on public.tariffs (link_id, created_at desc);
-- Часткові оплати: скільки вже внесено і коли.
alter table public.payments add column if not exists paid_amount numeric(12, 2) not null default 0;
create table if not exists public.pay_entries (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  created_at timestamptz not null default now()
);
create index if not exists pay_entries_payment_idx on public.pay_entries (payment_id);

-- Підписки на сповіщення на телефоні (web push).
create table if not exists public.push_subs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Телефони з мобільним застосунком (App Store / Google Play): токен для сповіщень Firebase.
create table if not exists public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token text not null unique check (length(token) between 20 and 4096),
  platform text not null check (platform in ('ios', 'android')),
  updated_at timestamptz not null default now()
);
create index if not exists device_tokens_user_idx on public.device_tokens (user_id);

-- Звернення до команди Trenuno: допомога і скарги. Пише й читає лише сервер;
-- переглянути можна в Supabase → Table Editor → support_requests.
create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('help', 'report')),
  user_id uuid references public.profiles (id) on delete set null,
  link_id uuid references public.links (id) on delete set null,
  body text not null,
  contact text not null default '',
  shot text not null default '',
  device text not null default '',
  created_at timestamptz not null default now()
);

-- Telegram: код для підключення бота і номер чату. Видно лише самому користувачу.
create table if not exists public.tg_links (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  link_code text not null unique default left(replace(gen_random_uuid()::text, '-', ''), 24),
  chat_id bigint,
  connected_at timestamptz
);

-- Службові таблиці: доступні лише серверу (Cloudflare Worker), не застосунку.
create table if not exists public.app_secrets (key text primary key, value text not null);
create table if not exists public.login_codes (
  code text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null
);

-- ===================== Допоміжні функції =====================

-- Чи може поточний користувач бачити дані клієнта (це він сам або його фахівець).
create or replace function public.can_see_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() = cid
      or exists (select 1 from links where client_id = cid and specialist_id = auth.uid());
$$;

-- Чи є поточний користувач учасником зв'язку.
create or replace function public.in_link(lid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from links where id = lid and auth.uid() in (specialist_id, client_id));
$$;

-- Чи є поточний користувач фахівцем у зв'язку.
create or replace function public.is_link_specialist(lid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from links where id = lid and specialist_id = auth.uid());
$$;

-- Чи пов'язані двоє людей (щоб бачити ім'я одне одного).
create or replace function public.linked_with(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from links
    where (specialist_id = auth.uid() and client_id = other)
       or (client_id = auth.uid() and specialist_id = other));
$$;

-- Новий користувач → профіль. Роль і ім'я приходять із реєстрації через сервер.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name, role, spec_mode)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when new.raw_app_meta_data ->> 'role' = 'specialist' then 'specialist' else 'client' end,
    case when new.raw_user_meta_data ->> 'spec_mode' in ('both', 'trainer', 'nutri')
         then new.raw_user_meta_data ->> 'spec_mode' else 'both' end
  )
  on conflict (id) do nothing;
  insert into tg_links (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Роль (фахівець/клієнт) задає лише сервер через app_metadata; Supabase записує її одразу після створення.
create or replace function public.sync_user_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update profiles
     set role = case when new.raw_app_meta_data ->> 'role' = 'specialist' then 'specialist' else 'client' end
   where id = new.id;
  return new;
end $$;

drop trigger if exists on_auth_user_role on auth.users;
create trigger on_auth_user_role after update of raw_app_meta_data on auth.users
  for each row when (old.raw_app_meta_data ->> 'role' is distinct from new.raw_app_meta_data ->> 'role')
  execute function public.sync_user_role();

-- Фахівець створює запрошення. Повертає код з 6 символів.
create or replace function public.create_invite(p_client_name text default '') returns text
language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  c text;
  rnd bytea;
begin
  if not exists (select 1 from profiles where id = auth.uid() and role = 'specialist') then
    raise exception 'Лише фахівець може запрошувати клієнтів';
  end if;
  loop
    c := '';
    rnd := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    for i in 0..5 loop
      c := c || substr(alphabet, 1 + (get_byte(rnd, i + 8) % length(alphabet)), 1);
    end loop;
    exit when not exists (select 1 from invites where code = c);
  end loop;
  insert into invites (code, specialist_id, client_name)
  values (c, auth.uid(), left(coalesce(p_client_name, ''), 80));
  return c;
end $$;

-- Клієнт приймає запрошення (вже увійшовши). Повертає id зв'язку.
create or replace function public.accept_invite(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  inv invites;
  lid uuid;
begin
  select * into inv from invites where code = upper(trim(p_code)) for update;
  if inv.code is null or inv.expires_at < now() then
    raise exception 'Код не знайдено або він застарів';
  end if;
  if inv.specialist_id = auth.uid() then
    raise exception 'Це ваш власний код запрошення';
  end if;
  if inv.used_by is not null and inv.used_by <> auth.uid() then
    raise exception 'Цей код уже використано. Попросіть у фахівця новий';
  end if;
  insert into links (specialist_id, client_id) values (inv.specialist_id, auth.uid())
  on conflict (specialist_id, client_id) do update set specialist_id = excluded.specialist_id
  returning id into lid;
  update invites set used_by = auth.uid(), used_at = coalesce(used_at, now()) where code = inv.code;
  update profiles set full_name = inv.client_name
   where id = auth.uid() and full_name = '' and inv.client_name <> '';
  return lid;
end $$;

-- Фахівець коментує фото тарілки клієнта.
create or replace function public.comment_food(p_id uuid, p_comment text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update food_logs f set comment = left(coalesce(p_comment, ''), 1000), commented_by = auth.uid()
   where f.id = p_id
     and exists (select 1 from links l where l.client_id = f.client_id and l.specialist_id = auth.uid());
  if not found then raise exception 'Немає доступу'; end if;
end $$;

-- Фахівець виправляє пораховані калорії (лише загальне число).
create or replace function public.set_food_kcal(p_id uuid, p_kcal integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_kcal is null or p_kcal < 0 or p_kcal > 10000 then raise exception 'Перевірте число'; end if;
  update food_logs f
     set kcal = jsonb_set(jsonb_set(coalesce(f.kcal, '{"total":{}}'::jsonb), '{total,kcal}', to_jsonb(p_kcal)), '{edited}', 'true'::jsonb)
   where f.id = p_id
     and exists (select 1 from links l where l.client_id = f.client_id and l.specialist_id = auth.uid());
  if not found then raise exception 'Немає доступу'; end if;
end $$;

-- Клієнт відмічає «Я оплатив(-ла)». Фахівець отримає сповіщення і підтвердить.
create or replace function public.client_mark_paid(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update payments p set client_paid_at = coalesce(p.client_paid_at, now())
   where p.id = p_id and p.paid_at is null
     and exists (select 1 from links l where l.id = p.link_id and l.client_id = auth.uid());
  if not found then raise exception 'Немає доступу'; end if;
end $$;

-- Фахівець підтверджує оплату (або скасовує помилкову відмітку).
-- Якщо оплата щомісячна, одразу з'являється наступна на місяць пізніше. Повертає її id.
create or replace function public.confirm_payment(p_id uuid, p_paid boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  p payments;
  nid uuid;
begin
  select * into p from payments where id = p_id for update;
  if p.id is null or not exists (select 1 from links l where l.id = p.link_id and l.specialist_id = auth.uid()) then
    raise exception 'Немає доступу';
  end if;
  if not p_paid then
    update payments set paid_at = null, client_paid_at = null, paid_amount = 0 where id = p_id;
    delete from pay_entries where payment_id = p_id;
    return null;
  end if;
  if p.paid_at is not null then return null; end if;
  if p.amount > p.paid_amount then
    insert into pay_entries (payment_id, amount) values (p_id, p.amount - p.paid_amount);
  end if;
  update payments set paid_at = now(), paid_amount = p.amount where id = p_id;
  if p.repeat_monthly and not exists (
    select 1 from payments where link_id = p.link_id and due_date = (p.due_date + interval '1 month')::date
  ) then
    insert into payments (link_id, amount, currency, due_date, title, pay_info, repeat_monthly)
    values (p.link_id, p.amount, p.currency, (p.due_date + interval '1 month')::date, p.title, p.pay_info, true)
    returning id into nid;
  end if;
  return nid;
end $$;

-- Фахівець вносить оплату (можна частинами). Коли внесено всю суму, оплата закривається.
create or replace function public.add_pay_entry(p_id uuid, p_amount numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  select * into p from payments where id = p_id for update;
  if p.id is null or not exists (select 1 from links l where l.id = p.link_id and l.specialist_id = auth.uid()) then
    raise exception 'Немає доступу';
  end if;
  if p.paid_at is not null then raise exception 'Цю оплату вже закрито'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Вкажіть суму'; end if;
  if p.paid_amount + p_amount >= p.amount then
    return confirm_payment(p_id, true);
  end if;
  insert into pay_entries (payment_id, amount) values (p_id, p_amount);
  update payments set paid_amount = paid_amount + p_amount where id = p_id;
  return null;
end $$;
revoke all on function public.add_pay_entry(uuid, numeric) from public;
grant execute on function public.add_pay_entry(uuid, numeric) to authenticated;

-- Клієнт відповідає на анкету.
create or replace function public.answer_questionnaire(p_id uuid, p_answers jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(p_answers) is distinct from 'array' or length(p_answers::text) > 20000 then raise exception 'Перевірте відповіді'; end if;
  update questionnaires q set answers = p_answers, answered_at = now(), seen_at = null
   where q.id = p_id and exists (select 1 from links l where l.id = q.link_id and l.client_id = auth.uid());
  if not found then raise exception 'Немає доступу'; end if;
end $$;
revoke all on function public.answer_questionnaire(uuid, jsonb) from public;
grant execute on function public.answer_questionnaire(uuid, jsonb) to authenticated;

-- Якщо фахівець змінив дату оплати, нагадування надсилаються заново.
create or replace function public.payments_reset_reminders() returns trigger language plpgsql as $$
begin
  if new.due_date is distinct from old.due_date then new.remind_stage := 0; end if;
  return new;
end $$;
drop trigger if exists payments_reset on public.payments;
create trigger payments_reset before update on public.payments
  for each row execute function public.payments_reset_reminders();

-- Новий пакет закриває попередній.
create or replace function public.packages_single_active() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active then
    update packages set active = false where link_id = new.link_id and id <> new.id and active;
  end if;
  return new;
end $$;
drop trigger if exists packages_single on public.packages;
create trigger packages_single after insert on public.packages
  for each row execute function public.packages_single_active();

-- Клієнт завершив тренування → списати заняття з активного пакета (якщо ввімкнено автосписання).
create or replace function public.packages_auto_deduct() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.item_key like '%:done' then
    update packages pk set used = pk.used + 1
      from plans p
     where p.id = new.plan_id and pk.link_id = p.link_id
       and pk.active and pk.auto_deduct and pk.used < pk.total;
  end if;
  return new;
end $$;
drop trigger if exists checks_package on public.checks;
create trigger checks_package after insert on public.checks
  for each row execute function public.packages_auto_deduct();

-- Запам'ятати телефон для сповіщень. Якщо на ньому раніше був інший акаунт, токен переходить новому.
create or replace function public.register_device(p_token text, p_platform text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Немає доступу'; end if;
  insert into device_tokens (user_id, token, platform) values (auth.uid(), p_token, p_platform)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end $$;

-- Позначити повідомлення в чаті прочитаними.
create or replace function public.mark_read(p_link uuid) returns void
language sql security definer set search_path = public as $$
  update messages set read_at = now()
   where link_id = p_link and read_at is null and sender_id <> auth.uid() and in_link(p_link);
$$;

-- Оновлювати plans.updated_at автоматично.
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists plans_touch on public.plans;
create trigger plans_touch before update on public.plans
  for each row execute function public.touch_updated_at();

-- ===================== Доступи (RLS) =====================

alter table public.profiles enable row level security;
alter table public.links enable row level security;
alter table public.invites enable row level security;
alter table public.messages enable row level security;
alter table public.plans enable row level security;
alter table public.checks enable row level security;
alter table public.weights enable row level security;
alter table public.food_logs enable row level security;
alter table public.payments enable row level security;
alter table public.set_logs enable row level security;
alter table public.packages enable row level security;
alter table public.water_days enable row level security;
alter table public.client_info enable row level security;
alter table public.templates enable row level security;
alter table public.spec_notes enable row level security;
alter table public.client_norms enable row level security;
alter table public.workout_comments enable row level security;
alter table public.measures enable row level security;
alter table public.measure_prefs enable row level security;
alter table public.body_photos enable row level security;
alter table public.questionnaires enable row level security;
alter table public.tariffs enable row level security;
alter table public.pay_entries enable row level security;
alter table public.push_subs enable row level security;
alter table public.tg_links enable row level security;
alter table public.device_tokens enable row level security;
alter table public.support_requests enable row level security;
alter table public.app_secrets enable row level security;
alter table public.login_codes enable row level security;

-- Явні права доступу (у нових проєктах Supabase їх більше не дає автоматично).
-- Самі дані захищені правилами RLS нижче; тут лише відкриваємо таблиці для API.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
grant select, insert, update, delete on public.profiles, public.links, public.invites, public.messages,
  public.plans, public.checks, public.weights, public.food_logs, public.payments, public.set_logs, public.packages, public.water_days, public.client_info, public.templates, public.spec_notes, public.client_norms, public.workout_comments, public.measures, public.measure_prefs, public.body_photos, public.questionnaires, public.tariffs, public.pay_entries, public.push_subs, public.tg_links
  to authenticated;
grant execute on function public.can_see_client(uuid), public.in_link(uuid), public.is_link_specialist(uuid),
  public.linked_with(uuid) to authenticated;

-- Застосунок не має прямого доступу до службових таблиць.
revoke all on public.app_secrets, public.login_codes, public.support_requests from anon, authenticated;
revoke all on all tables in schema public from anon;

-- Профіль: бачу себе і тих, з ким пов'язаний; міняти можу лише ім'я і режим.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or linked_with(id));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
revoke insert, update, delete on public.profiles from authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, spec_mode) on public.profiles to authenticated;

-- Зв'язки: бачать обидва; розірвати може кожен із двох. Створюються лише через accept_invite.
-- Фахівець відмічає, що переглянув клієнта.
create or replace function public.mark_client_seen(p_link uuid) returns void
language sql security definer set search_path = public as $$
  update public.links set spec_seen_at = now() where id = p_link and specialist_id = auth.uid();
$$;
revoke all on function public.mark_client_seen(uuid) from public;
grant execute on function public.mark_client_seen(uuid) to authenticated;

-- Фахівець вказує, скільки тренувань на тиждень домовились (null — не вказано).
create or replace function public.set_per_week(p_link uuid, p_n integer) returns void
language sql security definer set search_path = public as $$
  update public.links set per_week = p_n where id = p_link and specialist_id = auth.uid();
$$;
revoke all on function public.set_per_week(uuid, integer) from public;

-- Фахівець додає минуле тренування клієнта (було офлайн або забули відмітити).
create or replace function public.spec_log_workout(p_plan uuid, p_day date, p_idx integer) returns void
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select l.client_id into cid from plans p join links l on l.id = p.link_id
   where p.id = p_plan and p.kind = 'workout' and l.specialist_id = auth.uid();
  if cid is null then raise exception 'Немає доступу'; end if;
  if p_day is null or p_day > current_date or p_day < current_date - 90 then raise exception 'Дата: не пізніше сьогодні і не раніше ніж 90 днів тому'; end if;
  if p_idx is null or p_idx < 0 or p_idx > 30 then raise exception 'Оберіть день програми'; end if;
  insert into checks (plan_id, client_id, day, item_key) values (p_plan, cid, p_day, 'd' || p_idx || ':done')
  on conflict do nothing;
end $$;
revoke all on function public.spec_log_workout(uuid, date, integer) from public;
grant execute on function public.spec_log_workout(uuid, date, integer) to authenticated;
grant execute on function public.set_per_week(uuid, integer) to authenticated;

drop policy if exists links_select on public.links;
create policy links_select on public.links for select to authenticated
  using (auth.uid() in (specialist_id, client_id));
drop policy if exists links_delete on public.links;
create policy links_delete on public.links for delete to authenticated
  using (auth.uid() in (specialist_id, client_id));
revoke insert, update on public.links from authenticated;

-- Запрошення: фахівець бачить і видаляє свої.
drop policy if exists invites_select on public.invites;
create policy invites_select on public.invites for select to authenticated
  using (specialist_id = auth.uid());
drop policy if exists invites_delete on public.invites;
create policy invites_delete on public.invites for delete to authenticated
  using (specialist_id = auth.uid() and used_by is null);
revoke insert, update on public.invites from authenticated;

-- Чат: учасники зв'язку читають і пишуть від свого імені.
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (in_link(link_id));
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (sender_id = auth.uid() and in_link(link_id));
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated
  using (sender_id = auth.uid());
revoke update on public.messages from authenticated;

-- Програми й меню: фахівець зв'язку створює і змінює, клієнт читає.
drop policy if exists plans_select on public.plans;
create policy plans_select on public.plans for select to authenticated
  using (in_link(link_id));
drop policy if exists plans_write on public.plans;
create policy plans_write on public.plans for all to authenticated
  using (is_link_specialist(link_id)) with check (is_link_specialist(link_id));

-- Відмітки: клієнт ставить і знімає свої, фахівець бачить.
drop policy if exists checks_select on public.checks;
create policy checks_select on public.checks for select to authenticated
  using (can_see_client(client_id));
drop policy if exists checks_insert on public.checks;
create policy checks_insert on public.checks for insert to authenticated
  with check (client_id = auth.uid()
    and exists (select 1 from plans p join links l on l.id = p.link_id
                where p.id = plan_id and l.client_id = auth.uid()));
drop policy if exists checks_delete on public.checks;
create policy checks_delete on public.checks for delete to authenticated
  using (client_id = auth.uid());
revoke update on public.checks from authenticated;

-- Вага: клієнт веде свою, фахівці клієнта бачать.
drop policy if exists weights_select on public.weights;
create policy weights_select on public.weights for select to authenticated
  using (can_see_client(client_id));
drop policy if exists weights_write on public.weights;
create policy weights_write on public.weights for all to authenticated
  using (client_id = auth.uid()) with check (client_id = auth.uid());

-- Фото тарілок: клієнт додає свої; фахівець коментує через comment_food().
drop policy if exists food_select on public.food_logs;
create policy food_select on public.food_logs for select to authenticated
  using (can_see_client(client_id));
drop policy if exists food_insert on public.food_logs;
create policy food_insert on public.food_logs for insert to authenticated
  with check (client_id = auth.uid() and comment = '' and commented_by is null and kcal is null);
drop policy if exists food_update on public.food_logs;
create policy food_update on public.food_logs for update to authenticated
  using (client_id = auth.uid()) with check (client_id = auth.uid());
drop policy if exists food_delete on public.food_logs;
create policy food_delete on public.food_logs for delete to authenticated
  using (client_id = auth.uid());
revoke update on public.food_logs from authenticated;
grant update (meal, note) on public.food_logs to authenticated;

-- Оплати: бачать обидва; створює, змінює і видаляє фахівець. Відмітки «оплачено» — лише через функції.
drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select to authenticated
  using (in_link(link_id));
drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments for insert to authenticated
  with check (is_link_specialist(link_id));
drop policy if exists payments_update on public.payments;
create policy payments_update on public.payments for update to authenticated
  using (is_link_specialist(link_id)) with check (is_link_specialist(link_id));
drop policy if exists payments_delete on public.payments;
create policy payments_delete on public.payments for delete to authenticated
  using (is_link_specialist(link_id));
revoke insert, update on public.payments from authenticated;
grant insert (link_id, amount, currency, due_date, title, pay_info, repeat_monthly) on public.payments to authenticated;
grant update (amount, currency, due_date, title, pay_info, repeat_monthly) on public.payments to authenticated;

-- Підходи: клієнт записує свої, фахівці клієнта бачать.
drop policy if exists set_logs_select on public.set_logs;
create policy set_logs_select on public.set_logs for select to authenticated
  using (can_see_client(client_id));
drop policy if exists set_logs_write on public.set_logs;
create policy set_logs_write on public.set_logs for all to authenticated
  using (client_id = auth.uid()) with check (client_id = auth.uid());

-- Пакети занять: бачать обидва, змінює фахівець.
drop policy if exists packages_select on public.packages;
create policy packages_select on public.packages for select to authenticated
  using (in_link(link_id));
drop policy if exists packages_insert on public.packages;
create policy packages_insert on public.packages for insert to authenticated
  with check (is_link_specialist(link_id));
drop policy if exists packages_update on public.packages;
create policy packages_update on public.packages for update to authenticated
  using (is_link_specialist(link_id)) with check (is_link_specialist(link_id));
drop policy if exists packages_delete on public.packages;
create policy packages_delete on public.packages for delete to authenticated
  using (is_link_specialist(link_id));
revoke insert, update on public.packages from authenticated;
grant insert (link_id, title, total, used, auto_deduct) on public.packages to authenticated;
grant update (title, total, used, auto_deduct, active) on public.packages to authenticated;

-- Вода: клієнт веде свою, фахівці клієнта бачать.
drop policy if exists water_select on public.water_days;
create policy water_select on public.water_days for select to authenticated
  using (can_see_client(client_id));
drop policy if exists water_write on public.water_days;
create policy water_write on public.water_days for all to authenticated
  using (client_id = auth.uid()) with check (client_id = auth.uid());

-- Анкета: клієнт веде свою, фахівці клієнта лише читають.
drop policy if exists client_info_select on public.client_info;
create policy client_info_select on public.client_info for select to authenticated
  using (can_see_client(client_id));
drop policy if exists client_info_write on public.client_info;
create policy client_info_write on public.client_info for all to authenticated
  using (client_id = auth.uid()) with check (client_id = auth.uid());

-- Шаблони: лише свої.
drop policy if exists templates_own on public.templates;
create policy templates_own on public.templates for all to authenticated
  using (specialist_id = auth.uid()) with check (specialist_id = auth.uid());

-- Нотатки: лише фахівець цього зв'язку.
drop policy if exists client_norms_select on public.client_norms;
create policy client_norms_select on public.client_norms for select to authenticated
  using (can_see_client(client_id));
drop policy if exists client_norms_write on public.client_norms;
create policy client_norms_write on public.client_norms for all to authenticated
  using (exists (select 1 from links l where l.client_id = client_norms.client_id and l.specialist_id = auth.uid()))
  with check (exists (select 1 from links l where l.client_id = client_norms.client_id and l.specialist_id = auth.uid()));
drop policy if exists workout_comments_select on public.workout_comments;
create policy workout_comments_select on public.workout_comments for select to authenticated
  using (can_see_client(client_id));
drop policy if exists workout_comments_insert on public.workout_comments;
create policy workout_comments_insert on public.workout_comments for insert to authenticated
  with check (author_id = auth.uid()
    and exists (select 1 from links l where l.client_id = workout_comments.client_id and l.specialist_id = auth.uid()));
drop policy if exists workout_comments_delete on public.workout_comments;
create policy workout_comments_delete on public.workout_comments for delete to authenticated
  using (author_id = auth.uid());
drop policy if exists measures_all on public.measures;
create policy measures_all on public.measures for all to authenticated
  using (can_see_client(client_id)) with check (can_see_client(client_id));
drop policy if exists measure_prefs_all on public.measure_prefs;
create policy measure_prefs_all on public.measure_prefs for all to authenticated
  using (can_see_client(client_id)) with check (can_see_client(client_id));
drop policy if exists body_photos_select on public.body_photos;
create policy body_photos_select on public.body_photos for select to authenticated
  using (can_see_client(client_id));
drop policy if exists body_photos_own on public.body_photos;
create policy body_photos_own on public.body_photos for insert to authenticated
  with check (client_id = auth.uid());
drop policy if exists body_photos_delete on public.body_photos;
create policy body_photos_delete on public.body_photos for delete to authenticated
  using (client_id = auth.uid());
drop policy if exists questionnaires_select on public.questionnaires;
create policy questionnaires_select on public.questionnaires for select to authenticated
  using (in_link(link_id));
drop policy if exists questionnaires_spec on public.questionnaires;
create policy questionnaires_spec on public.questionnaires for all to authenticated
  using (is_link_specialist(link_id)) with check (is_link_specialist(link_id));
drop policy if exists tariffs_select on public.tariffs;
create policy tariffs_select on public.tariffs for select to authenticated
  using (in_link(link_id));
drop policy if exists tariffs_spec on public.tariffs;
create policy tariffs_spec on public.tariffs for all to authenticated
  using (is_link_specialist(link_id)) with check (is_link_specialist(link_id));
drop policy if exists pay_entries_select on public.pay_entries;
create policy pay_entries_select on public.pay_entries for select to authenticated
  using (exists (select 1 from payments p where p.id = payment_id and in_link(p.link_id)));
revoke insert, update, delete on public.pay_entries from authenticated;
drop policy if exists spec_notes_own on public.spec_notes;
create policy spec_notes_own on public.spec_notes for all to authenticated
  using (exists (select 1 from public.links l where l.id = link_id and l.specialist_id = auth.uid()))
  with check (exists (select 1 from public.links l where l.id = link_id and l.specialist_id = auth.uid()));

-- Push-підписки: лише свої.
drop policy if exists push_own on public.push_subs;
create policy push_own on public.push_subs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Телефони: бачу й видаляю свої; додаються через register_device().
drop policy if exists device_tokens_select on public.device_tokens;
create policy device_tokens_select on public.device_tokens for select to authenticated
  using (user_id = auth.uid());
drop policy if exists device_tokens_delete on public.device_tokens;
create policy device_tokens_delete on public.device_tokens for delete to authenticated
  using (user_id = auth.uid());
revoke all on public.device_tokens from authenticated;
grant select, delete on public.device_tokens to authenticated;

-- Telegram: бачу лише свій код; відключити можу сам.
drop policy if exists tg_select on public.tg_links;
create policy tg_select on public.tg_links for select to authenticated
  using (user_id = auth.uid());
revoke insert, update, delete on public.tg_links from authenticated;

grant execute on function public.create_invite(text), public.accept_invite(text),
  public.comment_food(uuid, text), public.mark_read(uuid), public.set_food_kcal(uuid, integer),
  public.client_mark_paid(uuid), public.confirm_payment(uuid, boolean), public.register_device(text, text) to authenticated;
revoke execute on function public.create_invite(text), public.accept_invite(text),
  public.comment_food(uuid, text), public.mark_read(uuid), public.set_food_kcal(uuid, integer),
  public.client_mark_paid(uuid), public.confirm_payment(uuid, boolean), public.register_device(text, text) from anon, public;

-- ===================== Фото (Storage) =====================
-- Приватна папка «media». Шлях фото завжди починається з id клієнта: <client_id>/....

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists media_select on storage.objects;
create policy media_select on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.can_see_client(((storage.foldername(name))[1])::uuid));
drop policy if exists media_insert on storage.objects;
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.can_see_client(((storage.foldername(name))[1])::uuid));
drop policy if exists media_delete on storage.objects;
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and owner_id = auth.uid()::text);

-- ===================== Живий чат (Realtime) =====================
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- Готово. Якщо бачите «Success. No rows returned», усе встановлено.
