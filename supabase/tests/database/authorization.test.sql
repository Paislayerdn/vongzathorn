-- Run only against the disposable local Supabase stack with `supabase test db`.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Test identities and sessions are rolled back with the test transaction.
insert into auth.users(id, email) values
	('00000000-0000-0000-0000-000000000001', 'owner@example.com'),
	('00000000-0000-0000-0000-000000000002', 'member@example.com'),
	('00000000-0000-0000-0000-000000000003', 'admin@example.com'),
	('00000000-0000-0000-0000-000000000004', 'viewer@example.com'),
	('00000000-0000-0000-0000-000000000005', 'pending@example.com');
insert into auth.sessions(id, user_id, created_at, updated_at) values
	('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', now(), now()),
	('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', now(), now()),
	('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003', now(), now()),
	('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000004', now(), now()),
	('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000005', now(), now());
select vva_private.bootstrap_owner('00000000-0000-0000-0000-000000000001', 'owner', 'Owner');
insert into public.profiles(id, username, display_name, role, password_change_required) values
	('00000000-0000-0000-0000-000000000002', 'member', 'Member', 'user', false),
	('00000000-0000-0000-0000-000000000003', 'admin', 'Admin', 'admin', false),
	('00000000-0000-0000-0000-000000000004', 'viewer', 'Viewer', 'user', false),
	('00000000-0000-0000-0000-000000000005', 'pending', 'Pending', 'user', true);
update public.profiles set password_change_required = false where role = 'owner';
insert into public.module_access(user_id, module_key, allowed)
select id, 'timekeeper', true from public.profiles where role <> 'owner';

set local role authenticated;
do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","session_id":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
end $$;
select ok(vva_private.ready_actor() is not null, 'owner has a live session');
do $$ begin
	perform set_config('test.project', public.tk_create_project('Project', null, null, 'America/New_York')::text, true);
end $$;
select is((select count(*) from public.projects)::int, 1, 'owner creates a project');
select lives_ok($$select public.tk_set_member(current_setting('test.project')::uuid, '00000000-0000-0000-0000-000000000002', 'member')$$, 'add member');
select lives_ok($$select public.tk_set_member(current_setting('test.project')::uuid, '00000000-0000-0000-0000-000000000004', 'viewer')$$, 'add viewer');
select throws_ok($$select public.tk_set_member(current_setting('test.project')::uuid, '00000000-0000-0000-0000-000000000001', null)$$,
	'P0001', 'Owner must appoint a replacement manager first', 'last manager cannot leave');
select throws_ok($$update public.profiles set role = 'owner'$$, '42501', null, 'direct role escalation denied');
select throws_ok($$select public.vva_password_state('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',false)$$,
	'42501', null, 'password state is server-only');

do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003","session_id":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
end $$;
select is((select count(*) from public.projects)::int, 0, 'global admin has no implicit project access');
select throws_ok($$select public.tk_start_session(current_setting('test.project')::uuid)$$, '42501', null, 'admin without membership cannot start');

do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000004","session_id":"10000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
end $$;
select is((select count(*) from public.projects)::int, 1, 'viewer can read project');
select throws_ok($$select public.tk_start_session(current_setting('test.project')::uuid)$$, '42501', null, 'viewer cannot start');

do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000005","session_id":"10000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
end $$;
select is((select count(*) from public.projects)::int, 0, 'initial password blocks project reads');
select throws_ok($$select public.tk_create_project('No',null,null,'UTC')$$, '42501', null, 'initial password blocks writes');

do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","session_id":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
	perform set_config('test.session', public.tk_start_session(current_setting('test.project')::uuid)::text, true);
end $$;
select throws_ok($$select public.tk_start_session(current_setting('test.project')::uuid)$$,
	'P0001', 'You have an ongoing session in this project, close that first to create new session.', 'duplicate active session rejected');
select throws_ok($$select public.tk_correct_session(current_setting('test.session')::uuid,now(),now(),null,'test')$$,
	'42501', null, 'member cannot correct history');

do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","session_id":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
end $$;
select lives_ok($$select public.tk_set_status(current_setting('test.project')::uuid,'finished')$$, 'close project');
select ok((select s.ended_at = p.closed_at from public.work_sessions s join public.projects p on p.id = s.project_id
	where s.id = current_setting('test.session')::uuid), 'closure ends session at exact closure time');
select throws_ok($$select public.tk_start_session(current_setting('test.project')::uuid)$$,
	'P0001', 'Project is read-only', 'closed project rejects sessions');
select lives_ok($$select public.tk_set_status(current_setting('test.project')::uuid,'recontinued')$$, 'reopen project');
do $$ begin
	perform set_config('test.started', (select started_at::text from public.work_sessions
		where id = current_setting('test.session')::uuid), true);
end $$;
select lives_ok($$select public.tk_update_project(current_setting('test.project')::uuid,'Project',null,null,'Asia/Tokyo')$$,
	'change project timezone');
select is((select count(*) from public.work_sessions where id = current_setting('test.session')::uuid
	and started_at = current_setting('test.started')::timestamptz)::int, 1, 'timezone change preserves stored instants');
select lives_ok($$select public.tk_set_member(current_setting('test.project')::uuid,'00000000-0000-0000-0000-000000000003','viewer')$$,
	'grant admin project membership');
do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003","session_id":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
	perform set_config('test.history', public.tk_create_historical(current_setting('test.project')::uuid,
		'00000000-0000-0000-0000-000000000002', now() - interval '2 hours', now() - interval '1 hour',
		null, 'Missed entry')::text, true);
end $$;
select lives_ok($$select public.tk_correct_session(current_setting('test.history')::uuid,
	now() - interval '3 hours', now() - interval '1 hour', null, 'Correct start')$$,
	'project admin can correct historical sessions');
select ok(exists(select 1 from public.session_audit where session_id = current_setting('test.history')::uuid
	and reason = 'Correct start'), 'historical correction records its reason');
do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","session_id":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
end $$;
select lives_ok($$select public.tk_delete_session(current_setting('test.session')::uuid)$$, 'soft delete session');
select is((select count(*) from public.work_sessions where id = current_setting('test.session')::uuid)::int, 0, 'deleted session hidden');
select ok(exists(select 1 from public.session_audit where session_id = current_setting('test.session')::uuid and operation = 'deleted'),
	'deletion remains in audit history');
select throws_ok($$delete from public.session_audit$$, '42501', null, 'audit cannot be deleted');
select lives_ok($$select public.tk_set_member(current_setting('test.project')::uuid,'00000000-0000-0000-0000-000000000002',null)$$, 'remove member');

do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","session_id":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
end $$;
select is((select count(*) from public.projects)::int, 0, 'removed member loses access');
reset role;
delete from auth.sessions where id = '10000000-0000-0000-0000-000000000002';
set local role authenticated;
select ok(vva_private.live_actor() is null, 'revoked Auth session cannot access protected data');
reset role;
select public.vva_set_account('00000000-0000-0000-0000-000000000001',
	'00000000-0000-0000-0000-000000000004', true, 'user');
select ok(exists(select 1 from vva_private.auth_sync_jobs where user_id = '00000000-0000-0000-0000-000000000004' and disabled),
	'disablement queues Auth synchronization');
select public.vva_set_account('00000000-0000-0000-0000-000000000001',
	'00000000-0000-0000-0000-000000000004', false, 'user');
set local role authenticated;
do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000004","session_id":"10000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
end $$;
select ok(vva_private.live_actor() is null, 'reenabling does not restore old sessions');
reset role;
select public.vva_password_state('00000000-0000-0000-0000-000000000005',
	'00000000-0000-0000-0000-000000000005', false);
set local role authenticated;
do $$ begin
	perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000005","session_id":"10000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
end $$;
select ok(vva_private.live_actor() is null, 'password completion requires a fresh sign-in');
reset role;
select ok(not has_function_privilege('authenticated', 'public.vva_bootstrap_owner(uuid,text,text)', 'execute'),
	'owner bootstrap is server-only');
select ok(not has_function_privilege('authenticated', 'public.vva_auth_rate_limit(text,integer,integer)', 'execute'),
	'rate limit storage is server-only');
select ok(public.vva_auth_rate_limit(repeat('a',64), 2, 60), 'first rate limit attempt allowed');
select ok(public.vva_auth_rate_limit(repeat('a',64), 2, 60), 'second rate limit attempt allowed');
select ok(not public.vva_auth_rate_limit(repeat('a',64), 2, 60), 'excess rate limit attempt blocked');
do $$ declare j record; begin
	select * into j from public.vva_claim_auth_sync();
	perform set_config('test.job_user', j.user_id::text, true);
	perform set_config('test.job_revision', j.revision::text, true);
	perform set_config('test.job_lease', j.lease_token::text, true);
end $$;
select ok(current_setting('test.job_lease') is not null, 'auth sync job is leased');
select public.vva_finish_auth_sync(current_setting('test.job_user')::uuid,
	current_setting('test.job_revision')::uuid, current_setting('test.job_lease')::uuid, true);
select ok(not exists(select 1 from vva_private.auth_sync_jobs where user_id = current_setting('test.job_user')::uuid
	and revision = current_setting('test.job_revision')::uuid), 'completed auth sync job is removed');
select * from finish();
rollback;
