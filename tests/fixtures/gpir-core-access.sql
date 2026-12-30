-- Isolated fixture only. Apply after the multi-reader schema and before policy tests.
alter table auth.users add column raw_app_meta_data jsonb;
create table public.gpir_paypal_subscriptions(user_id uuid,environment text,status text,effective_from timestamptz,effective_until timestamptz,updated_at timestamptz);
