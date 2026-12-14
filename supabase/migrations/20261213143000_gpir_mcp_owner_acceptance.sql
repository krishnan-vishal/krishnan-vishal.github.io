-- The dedicated OAuth client receives a token for the acceptance endpoint only.
-- Select this Postgres hook in Auth after confirming the existing hook configuration.
create or replace function public.gpir_mcp_access_token_hook(event jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
    select case
        when event #>> '{claims,client_id}' = '911642a3-1bd7-478a-b304-5112f814bc7c'
        then jsonb_set(
            event,
            '{claims,aud}',
            to_jsonb('https://qlnvhfapctcpzqyuhhth.supabase.co/functions/v1/gpir-mcp/protected'::text)
        )
        else event
    end;
$$;

revoke all on function public.gpir_mcp_access_token_hook(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.gpir_mcp_access_token_hook(jsonb) to supabase_auth_admin;

-- Keep the existing private bucket and all ordinary reader and service policies.
do $policy$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'gpir_mcp_no_direct_storage_oauth') then
    create policy gpir_mcp_no_direct_storage_oauth
        on storage.objects
        as restrictive
        for all
        to authenticated
        using (
            (select auth.jwt() ->> 'client_id') is distinct from '911642a3-1bd7-478a-b304-5112f814bc7c'
        )
        with check (
            (select auth.jwt() ->> 'client_id') is distinct from '911642a3-1bd7-478a-b304-5112f814bc7c'
        );
    
  end if;
end;
$policy$;
