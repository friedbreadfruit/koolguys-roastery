-- remote-only: Supabase security advisor - keep extensions out of schema public.
-- pg_net functions stay in schema "net"; only the extension entry moves.
drop extension if exists pg_net;
create extension pg_net with schema extensions;
