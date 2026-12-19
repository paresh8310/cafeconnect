-- CafeConnect: one daily job inside Supabase. No laptop and no n8n are needed.
-- 03:30 UTC is 09:00 India time (IST is UTC+5:30 all year).

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'cafeconnect-daily-messages',
  '30 3 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cafeconnect_project_url')
      || '/functions/v1/daily-messages',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'cafeconnect_secret_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);
