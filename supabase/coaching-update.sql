alter table public.purr_plans add column is_rest boolean not null default false;

create or replace function public.purr_claim_reminders()
returns table (user_id uuid, endpoint text, p256dh text, auth_key text, private_notifications boolean,
  profanity boolean, intensity smallint, sequence integer)
language sql set search_path = '' as $$
  with clocks as (
    select pref.*, now() at time zone z.name as local_now
    from public.purr_preferences pref join pg_catalog.pg_timezone_names z on z.name = pref.timezone
    where not pref.paused
  ), eligible as (
    select c.*, c.local_now::date as day, p.snooze_until,
      (c.local_now::date + greatest(coalesce(p.plan_time, c.plan_time), c.wake_time))
        at time zone c.timezone as plan_start
    from clocks c left join public.purr_plans p on p.user_id = c.user_id and p.day = c.local_now::date
    where c.local_now::time >= c.wake_time and c.local_now::time < c.bedtime
      and not (extract(dow from c.local_now)::smallint = any(c.rest_days))
      and not coalesce(p.is_rest, false)
      and (p.snooze_until is null or p.snooze_until <= now())
      and not exists (select 1 from public.purr_workouts w where w.user_id = c.user_id
        and w.day = c.local_now::date and w.minutes >= c.minimum_minutes and w.activity = any(c.activities))
      and (select count(distinct w.day) from public.purr_workouts w where w.user_id = c.user_id
        and w.day between date_trunc('week', c.local_now)::date and c.local_now::date
        and w.minutes >= c.minimum_minutes and w.activity = any(c.activities)) < c.goal
  ), due as (
    select e.user_id, d.endpoint, d.p256dh, d.auth_key, e.private_notifications, e.profanity,
      e.intensity, e.day, slot.sequence, slot.name, slot.is_snooze, slot.send_at
    from eligible e join public.purr_push_devices d on d.user_id = e.user_id
    cross join lateral (
      -- An explicit snooze gets its own slot and never receives randomized delay.
      select 'snooze-' || extract(epoch from e.snooze_until)::bigint as name, 0 as sequence,
        e.snooze_until as send_at, true as is_snooze
      where e.snooze_until is not null
        and (e.snooze_until at time zone e.timezone)::date = e.day
        and (e.snooze_until at time zone e.timezone)::time >= e.wake_time
        and (e.snooze_until at time zone e.timezone)::time < e.bedtime
      union all
      select 'regular-' || r.sequence, r.sequence,
        greatest(e.plan_start, e.snooze_until + make_interval(mins => e.reminder_interval))
          + make_interval(mins => r.sequence * e.reminder_interval
            + (abs(hashtext(e.user_id::text || e.day::text || r.sequence)::bigint)
            % least(e.reminder_interval - 7, 25))::integer), false
      from generate_series(0, 2) as r(sequence)
    ) slot
    where slot.send_at <= now() and slot.send_at > now() - interval '10 minutes'
      and not exists (select 1 from public.purr_push_deliveries sent where sent.user_id = e.user_id
        and sent.endpoint = d.endpoint and sent.day = e.day
        and (sent.slot = slot.name or (slot.is_snooze and sent.slot like slot.name || '-%')))
  ), next_slot as (
    select distinct on (d.user_id, d.endpoint, d.day) d.* from due d
    order by d.user_id, d.endpoint, d.day, d.is_snooze desc, d.send_at desc
  ), claimed as (
    insert into public.purr_push_deliveries (user_id, endpoint, day, slot)
    select d.user_id, d.endpoint, d.day, d.name from next_slot d
    on conflict do nothing returning purr_push_deliveries.user_id, purr_push_deliveries.endpoint,
      purr_push_deliveries.day, purr_push_deliveries.slot
  )
  select d.user_id, d.endpoint, d.p256dh, d.auth_key, d.private_notifications, d.profanity, d.intensity, d.sequence
  from next_slot d join claimed c on (c.user_id, c.endpoint, c.day, c.slot) = (d.user_id, d.endpoint, d.day, d.name);
$$;

select cron.alter_job(jobid, schedule := '* * * * *')
from cron.job where jobname = 'purr-pressure-reminders';
