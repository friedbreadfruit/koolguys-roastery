-- Hardening from the Supabase security advisor: a fixed search_path on every function.
alter function public._fail(text, text)        set search_path = public;
alter function public.kl_today()               set search_path = public;
alter function public._hash_token(text)        set search_path = public;
alter function public._check_contact(jsonb)    set search_path = public;
alter function public._forbid_change()         set search_path = public;
