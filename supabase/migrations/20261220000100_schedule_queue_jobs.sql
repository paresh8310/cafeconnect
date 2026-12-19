-- CafeConnect: two jobs now.
-- 1. Enqueue birthdays and win-back rows at 09:00 India time (03:30 UTC).
-- 2. Run the message worker every 2 minutes.

select cron.unschedule(jobid)
from cron.job
where jobname = 'cafeconnect-daily-messages';

select cron.schedule(
  'cafeconnect-enqueue-daily',
  '30 3 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cafeconnect_project_url')
      || '/functions/v1/daily-enqueue',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'cafeconnect_secret_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

select cron.schedule(
  'cafeconnect-message-worker',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cafeconnect_project_url')
      || '/functions/v1/message-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'cafeconnect_secret_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
