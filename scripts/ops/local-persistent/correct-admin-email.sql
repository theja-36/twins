-- Correct ONE administrator's sign-in e-mail address (owner directive of 25 Nov 2026, "Remaining tasks", Section 3).
-- Run ONLY after the owner has typed the exact new address and said yes. Nothing here guesses an address.
--
--   psql ... -v target_prefix=d7cb7484 -v expected_domain=gamil.com -v new_email='<the exact address the owner confirmed>' -f correct-admin-email.sql
--
-- What it changes: users.email of the one matching ADMIN row, nothing else. The user id, password hash, role, active state, Admin ID, sessions, the e-mail verification time and every
-- relation keyed by the user id stay exactly as they are (sessions are keyed by id, so the person stays signed in). One audit event `auth.email_corrected` records the change with MASKED
-- addresses (first letter + domain), the operator and the reason; the audit chain trigger links it into the hash chain.
-- What it refuses (and then changes nothing): no row or more than one row for the prefix; a non-ADMIN row; a current address whose domain is not :expected_domain (someone already changed it);
-- a new address that is malformed, the same as the current one, already used by ANY user, or the e-mail of an account request that is still open.
\set ON_ERROR_STOP on
begin;
select set_config('twins.target_prefix', :'target_prefix', true), set_config('twins.expected_domain', :'expected_domain', true), set_config('twins.new_email', lower(trim(:'new_email')), true);
do $$
declare
  p text := current_setting('twins.target_prefix'); d text := current_setting('twins.expected_domain'); e text := current_setting('twins.new_email');
  n int; u record; old_masked text; new_masked text;
begin
  if p !~ '^[0-9a-f]{8}$' then raise exception 'target_prefix must be the first 8 hex characters of the user id'; end if;
  select count(*) into n from users where id::text like p || '%';
  if n <> 1 then raise exception 'expected exactly one user for prefix %, found %', p, n; end if;
  select id, email, role into u from users where id::text like p || '%' for update;
  if u.role <> 'ADMIN' then raise exception 'the target is not an administrator'; end if;
  if split_part(lower(u.email), '@', 2) <> lower(d) then raise exception 'the current address is not at %: it was changed already, nothing done', d; end if;
  if e !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]{1,64}@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' or length(e) > 254 then raise exception 'the new address is not one plain e-mail address'; end if;
  if e = lower(u.email) then raise exception 'the new address is the current one'; end if;
  if exists (select 1 from users where lower(email) = e) then raise exception 'the new address already belongs to an account'; end if;
  if exists (select 1 from account_requests where lower(email) = e and status in ('PENDING_VERIFICATION', 'PENDING_APPROVAL')) then raise exception 'the new address has an open account request: decide that request first'; end if;
  old_masked := left(u.email, 1) || '***@' || split_part(u.email, '@', 2); new_masked := left(e, 1) || '***@' || split_part(e, '@', 2);
  update users set email = e, updated_at = now() where id = u.id;
  insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, before_state, after_state, metadata)
  values (gen_random_uuid(), 'auth.email_corrected', 'user', u.id, 'system', 'owner-approved-maintenance', jsonb_build_object('email', old_masked), jsonb_build_object('email', new_masked),
          jsonb_build_object('reason', 'typo in the sign-in address corrected on the owner''s explicit confirmation', 'script', 'scripts/ops/local-persistent/correct-admin-email.sql'));
  raise notice 'corrected % -> % for user %', old_masked, new_masked, left(u.id::text, 8);
end $$;
-- verification inside the same transaction (masked): the row, the unique index, and the audit event
select left(id::text, 8) as user_id, role, is_active, left(email, 1) || '***@' || split_part(email, '@', 2) as email_masked, password_hash is not null as password_kept
from users where id::text like current_setting('twins.target_prefix') || '%';
select count(*) as accounts_with_new_address from users where lower(email) = current_setting('twins.new_email');
select event_type, actor_type, before_state, after_state from audit_events where event_type = 'auth.email_corrected' order by created_at desc limit 1;
commit;
