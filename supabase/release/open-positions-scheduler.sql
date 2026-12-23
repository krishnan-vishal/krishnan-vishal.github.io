-- Owner-reviewed release: apply only after the isolated migration and approved Edge deployment.
-- Same existing Vault-authenticated scheduler and secret-only fetch function; no new credential.
begin;
select cron.schedule('gpir-open-positions-lifecycle', '17 */2 * * *', $job$
select net.http_post(
  url := 'https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-intelligence-fetch',
  headers := jsonb_build_object('Content-Type','application/json','apikey',secret.decrypted_secret,'Authorization','Bearer ' || secret.decrypted_secret),
  body := jsonb_build_object('open_positions_action','cycle'),
  timeout_milliseconds := 55000
)
from vault.decrypted_secrets as secret
where secret.name = 'gpir_edge_function_secret' and secret.decrypted_secret is not null and secret.decrypted_secret <> '';
$job$);
commit;
