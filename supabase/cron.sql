create extension if not exists pg_cron;
create extension if not exists pg_net;

create function public.purr_reminder_keys()
returns jsonb
language sql set search_path = '' as $$
  select jsonb_object_agg(name, decrypted_secret) from vault.decrypted_secrets
  where name in ('purr_vapid_public','purr_vapid_private','purr_cron_token');
$$;

revoke execute on function public.purr_reminder_keys() from public, anon, authenticated;
grant execute on function public.purr_reminder_keys() to service_role;
-- Keep Vault-wide reads restricted by running this fixed-name lookup as the function owner.
alter function public.purr_reminder_keys() security definer;

select cron.schedule('purr-pressure-reminders', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://nrthtymtebauqqbicvfb.supabase.co/functions/v1/purr-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-purr-cron',
      (select decrypted_secret from vault.decrypted_secrets where name = 'purr_cron_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 14000
  );
$job$);

select cron.schedule('purr-pressure-reminder-cleanup', '15 4 * * *', $job$
  delete from public.purr_push_deliveries where day < current_date - 30;
$job$);
