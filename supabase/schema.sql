create table public.purr_members (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.purr_preferences (
  user_id uuid primary key references public.purr_members(user_id) on delete cascade default auth.uid(),
  display_name text not null default '' check (char_length(display_name) <= 40),
  goal smallint not null default 5 check (goal between 1 and 7),
  minimum_minutes smallint not null default 15 check (minimum_minutes between 1 and 180),
  activities text[] not null default array['Walking','Cycling','Strength training'] check (
    cardinality(activities) between 1 and 3 and
    activities <@ array['Walking','Cycling','Strength training'] and array_position(activities, null) is null
  ),
  rest_days smallint[] not null default array[0,6] check (
    rest_days <@ array[0,1,2,3,4,5,6]::smallint[] and array_position(rest_days, null) is null
  ),
  wake_time time not null default '06:30',
  bedtime time not null default '22:00',
  plan_time time not null default '10:00',
  reminder_interval smallint not null default 60 check (reminder_interval between 15 and 180),
  intensity smallint not null default 7 check (intensity between 1 and 10),
  profanity boolean not null default true,
  private_notifications boolean not null default true,
  paused boolean not null default false,
  timezone text not null default 'America/New_York' check (timezone ~ '^[A-Za-z0-9_+/-]{1,70}$'),
  check (goal + cardinality(rest_days) <= 7),
  check (wake_time <= plan_time and plan_time < bedtime)
);

create table public.purr_workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.purr_members(user_id) on delete cascade default auth.uid(),
  day date not null,
  activity text not null check (activity in ('Walking','Cycling','Strength training')),
  minutes smallint not null check (minutes between 1 and 600),
  notes text not null default '' check (char_length(notes) <= 300),
  unique (user_id, day, activity, minutes, notes)
);

create table public.purr_plans (
  user_id uuid not null references public.purr_members(user_id) on delete cascade default auth.uid(),
  day date not null,
  activity text check (activity in ('Walking','Cycling','Strength training')),
  plan_time time,
  minutes smallint check (minutes between 1 and 600),
  is_alternative boolean not null default false,
  snooze_until timestamptz,
  snoozes integer not null default 0 check (snoozes >= 0),
  reschedules integer not null default 0 check (reschedules >= 0),
  primary key (user_id, day),
  check (num_nonnulls(activity, plan_time, minutes) in (0,3))
);

create table public.purr_push_devices (
  user_id uuid not null references public.purr_members(user_id) on delete cascade default auth.uid(),
  endpoint text not null check (char_length(endpoint) <= 2048 and endpoint ~
    '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)?push\.services\.mozilla\.com|([a-z0-9-]+\.)?web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth_key text not null check (auth_key ~ '^[A-Za-z0-9_-]{22}$'),
  primary key (user_id, endpoint)
);

create table public.purr_push_deliveries (
  user_id uuid not null,
  endpoint text not null,
  day date not null,
  slot text not null,
  primary key (user_id, endpoint, day, slot),
  foreign key (user_id, endpoint) references public.purr_push_devices on delete cascade
);

create table public.purr_launch_runs (
  operation text primary key,
  executed_at timestamptz not null default now()
);

do $$
declare
  table_name text;
begin
  foreach table_name in array array['purr_members','purr_preferences','purr_workouts',
    'purr_plans','purr_push_devices','purr_push_deliveries','purr_launch_runs'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated', table_name);
    execute format('grant select, insert, update, delete on table public.%I to service_role', table_name);
  end loop;

  grant select on public.purr_members to authenticated;
  create policy purr_member_self on public.purr_members for select to authenticated
    using (user_id = (select auth.uid()));

  foreach table_name in array array['purr_preferences','purr_workouts','purr_plans','purr_push_devices'] loop
    execute format('grant select, insert, update, delete on table public.%I to authenticated', table_name);
    execute format('create policy purr_member_rows on public.%I for all to authenticated using (
      user_id = (select auth.uid()) and user_id in (select user_id from public.purr_members)
    ) with check (
      user_id = (select auth.uid()) and user_id in (select user_id from public.purr_members)
    )', table_name);
  end loop;
end $$;

create function public.purr_claim_reminders()
returns table (user_id uuid, endpoint text, p256dh text, auth_key text, private_notifications boolean,
  profanity boolean, intensity smallint, sequence integer)
language sql set search_path = '' as $$
  with clocks as (
    select pref.*, now() at time zone z.name as local_now
    from public.purr_preferences pref join pg_catalog.pg_timezone_names z on z.name = pref.timezone
    where not pref.paused
  ), due as (
    select c.*, d.endpoint, d.p256dh, d.auth_key, c.local_now::date as day, r.sequence,
      case when p.snooze_until is null then 'regular' else epoch.snooze_key end || '-' || r.sequence as slot
    from clocks c
    join public.purr_push_devices d on d.user_id = c.user_id
    left join public.purr_plans p on p.user_id = c.user_id and p.day = c.local_now::date
    cross join generate_series(0, 2) as r(sequence)
    cross join lateral (select 'snooze-' || extract(epoch from p.snooze_until)::bigint as snooze_key) epoch
    cross join lateral (
      select greatest(coalesce(p.plan_time, c.plan_time), c.wake_time,
        (p.snooze_until at time zone c.timezone)::time) as start_time
    ) timing
    cross join lateral (
      select c.local_now::date + timing.start_time + make_interval(mins =>
        r.sequence * c.reminder_interval + (abs(hashtext(c.user_id::text || c.local_now::date::text || r.sequence)::bigint)
        % least(c.reminder_interval - 7, 25))::integer) as send_at
    ) randomized
    where c.local_now::time >= c.wake_time and c.local_now::time < c.bedtime
      and not extract(dow from c.local_now)::smallint = any(c.rest_days)
      and (p.snooze_until is null or p.snooze_until <= now())
      and randomized.send_at <= c.local_now and randomized.send_at > c.local_now - interval '10 minutes'
      and not exists (select 1 from public.purr_workouts w where w.user_id = c.user_id
        and w.day = c.local_now::date and w.minutes >= c.minimum_minutes and w.activity = any(c.activities))
  ), next_slot as (
    select distinct on (d.user_id, d.endpoint, d.day) d.* from due d
    where not exists (select 1 from public.purr_push_deliveries sent where sent.user_id = d.user_id
      and sent.endpoint = d.endpoint and sent.day = d.day and sent.slot = d.slot)
      and (select count(*) from public.purr_push_deliveries sent where sent.user_id = d.user_id
        and sent.endpoint = d.endpoint and sent.day = d.day and sent.slot not like 'test-%') < 3
    order by d.user_id, d.endpoint, d.day, d.sequence desc
  ), claimed as (
    insert into public.purr_push_deliveries (user_id, endpoint, day, slot)
    select d.user_id, d.endpoint, d.day, d.slot from next_slot d
    on conflict do nothing returning purr_push_deliveries.user_id, purr_push_deliveries.endpoint,
      purr_push_deliveries.day, purr_push_deliveries.slot
  )
  select d.user_id, d.endpoint, d.p256dh, d.auth_key, d.private_notifications, d.profanity, d.intensity, d.sequence
  from due d join claimed c using (user_id, endpoint, day, slot);
$$;

revoke execute on function public.purr_claim_reminders() from public, anon, authenticated;
grant execute on function public.purr_claim_reminders() to service_role;