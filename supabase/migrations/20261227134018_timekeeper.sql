create table public.projects (
	id uuid primary key default gen_random_uuid(),
	name text not null check (length(btrim(name)) between 1 and 200),
	description text,
	cover_reference text,
	creator_id uuid not null references public.profiles(id) on delete restrict,
	created_at timestamptz not null default now(),
	timezone text not null,
	status text not null default 'ongoing' check (status in ('ongoing', 'recontinued', 'abandoned', 'finished')),
	closed_at timestamptz,
	check ((status in ('abandoned', 'finished')) = (closed_at is not null))
);
create table public.project_memberships (
	project_id uuid not null references public.projects(id) on delete restrict,
	user_id uuid not null references public.profiles(id) on delete restrict,
	role text not null check (role in ('viewer', 'member', 'manager')),
	created_at timestamptz not null default now(),
	primary key (project_id, user_id)
);
create index project_memberships_user on public.project_memberships(user_id, project_id);
create table public.work_sessions (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete restrict,
	user_id uuid not null references public.profiles(id) on delete restrict,
	started_at timestamptz not null default now(),
	ended_at timestamptz,
	description text,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now(),
	deleted_at timestamptz,
	deleted_by uuid references public.profiles(id) on delete restrict,
	check (ended_at is null or ended_at >= started_at),
	check ((deleted_at is null) = (deleted_by is null)),
	check (deleted_at is null or ended_at is not null)
);
create unique index work_sessions_one_active on public.work_sessions(project_id, user_id)
	where ended_at is null and deleted_at is null;
create index work_sessions_project_start on public.work_sessions(project_id, started_at);
create index work_sessions_user_start on public.work_sessions(user_id, started_at);
create table public.session_audit (
	id uuid primary key default gen_random_uuid(),
	session_id uuid not null references public.work_sessions(id) on delete restrict,
	actor_id uuid references public.profiles(id) on delete restrict,
	operation text not null,
	recorded_at timestamptz not null default now(),
	old_values jsonb,
	new_values jsonb,
	reason text
);
create index session_audit_session_time on public.session_audit(session_id, recorded_at);
create table public.project_activity (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete restrict,
	actor_id uuid references public.profiles(id) on delete restrict,
	event text not null,
	recorded_at timestamptz not null default now(),
	details jsonb not null default '{}'::jsonb
);
create index project_activity_project_time on public.project_activity(project_id, recorded_at);

create function vva_private.project_role(p_project uuid) returns text
language sql stable security definer set search_path = ''
as $$
	select case when vva_private.actor_role() = 'owner' then 'manager'
		else (select role from public.project_memberships
			where project_id = p_project and user_id = vva_private.ready_actor()) end
	where vva_private.has_module('timekeeper')
$$;
create function vva_private.can_correct(p_project uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
	select coalesce(vva_private.project_role(p_project) is not null
		and vva_private.actor_role() in ('admin', 'owner'), false)
$$;
create function vva_private.require_session_access(p_project uuid) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
	if not coalesce(vva_private.project_role(p_project) in ('member', 'manager')
		or vva_private.can_correct(p_project), false) then
		raise exception 'Access denied' using errcode = '42501';
	end if;
end;
$$;
create function vva_private.can_read_session_audit(p_session uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
	select exists (select 1 from public.work_sessions s where s.id = p_session
		and (vva_private.project_role(s.project_id) = 'manager' or vva_private.can_correct(s.project_id)))
$$;
create function vva_private.require_project(p_project uuid, p_roles text[]) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
	if not coalesce(vva_private.project_role(p_project) = any(p_roles), false) then
		raise exception 'Access denied' using errcode = '42501';
	end if;
end;
$$;
create function vva_private.lock_project(p_project uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare s text;
begin
	select status into s from public.projects where id = p_project for update;
	if not found then raise exception 'Project not found'; end if;
	return s;
end;
$$;
create function vva_private.valid_timezone(p_timezone text) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) $$;
create function vva_private.log_project(p_project uuid, p_event text, p_details jsonb)
returns void language sql security definer set search_path = ''
as $$
	insert into public.project_activity(project_id, actor_id, event, details)
	values (p_project, vva_private.ready_actor(), p_event, p_details)
$$;
create function vva_private.audit_session() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare op text;
begin
	if tg_op = 'DELETE' then raise exception 'Sessions cannot be permanently deleted'; end if;
	if tg_op = 'INSERT' then
		insert into public.session_audit(session_id, actor_id, operation, new_values, reason)
		values (new.id, auth.uid(), 'created', to_jsonb(new), nullif(current_setting('vva.reason', true), ''));
	else
		op := case when old.deleted_at is null and new.deleted_at is not null then 'deleted'
			when old.ended_at is null and new.ended_at is not null then 'ended'
			else 'corrected' end;
		insert into public.session_audit(session_id, actor_id, operation, old_values, new_values, reason)
		values (new.id, auth.uid(), op, to_jsonb(old), to_jsonb(new), nullif(current_setting('vva.reason', true), ''));
	end if;
	return new;
end;
$$;
create trigger audit_session after insert or update on public.work_sessions
for each row execute function vva_private.audit_session();
create trigger prevent_session_delete before delete on public.work_sessions
for each row execute function vva_private.audit_session();

-- Keep at least one enabled manager when an account is disabled.
create function vva_private.protect_project_managers() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare p uuid;
begin
	if new.disabled and not old.disabled then
		for p in select pr.id from public.projects pr
			join public.project_memberships m on m.project_id = pr.id
			where m.user_id = old.id and m.role = 'manager'
			order by pr.id for update of pr
		loop
			if not exists (select 1 from public.project_memberships m
				join public.profiles u on u.id = m.user_id
				where m.project_id = p and m.role = 'manager' and not u.disabled and u.id <> old.id)
			then raise exception 'Appoint a replacement manager before disabling this account'; end if;
		end loop;
	end if;
	return new;
end;
$$;
create trigger protect_project_managers before update of disabled on public.profiles
for each row execute function vva_private.protect_project_managers();

alter table public.projects enable row level security;
alter table public.project_memberships enable row level security;
alter table public.work_sessions enable row level security;
alter table public.session_audit enable row level security;
alter table public.project_activity enable row level security;
revoke all on public.projects, public.project_memberships, public.work_sessions,
	public.session_audit, public.project_activity from anon, authenticated;
grant select on public.projects, public.project_memberships, public.work_sessions,
	public.session_audit, public.project_activity to authenticated;
create policy projects_read on public.projects for select to authenticated
using (vva_private.project_role(id) is not null);
create policy memberships_read on public.project_memberships for select to authenticated
using (vva_private.project_role(project_id) is not null);
create policy sessions_read on public.work_sessions for select to authenticated
using (deleted_at is null and vva_private.project_role(project_id) is not null);
create policy session_audit_read on public.session_audit for select to authenticated
using (vva_private.can_read_session_audit(session_id));
create policy project_activity_read on public.project_activity for select to authenticated
using (vva_private.project_role(project_id) is not null);

create function public.tk_create_project(p_name text, p_description text, p_cover text, p_timezone text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare a uuid := vva_private.ready_actor(); id_new uuid;
begin
	if not vva_private.has_module('timekeeper') or
		(vva_private.actor_role() is distinct from 'owner' and not exists (
			select 1 from public.global_permissions where user_id = a and permission_key = 'create_project'
		)) then raise exception 'Access denied' using errcode = '42501'; end if;
	if not vva_private.valid_timezone(p_timezone) then raise exception 'Invalid timezone'; end if;
	insert into public.projects(name, description, cover_reference, creator_id, timezone)
	values (btrim(p_name), p_description, p_cover, a, p_timezone) returning id into id_new;
	insert into public.project_memberships(project_id, user_id, role) values (id_new, a, 'manager');
	perform vva_private.log_project(id_new, 'created', '{}'::jsonb);
	return id_new;
end;
$$;
create function public.tk_update_project(p_project uuid, p_name text, p_description text, p_cover text, p_timezone text)
returns void language plpgsql security definer set search_path = ''
as $$
declare s text; old_zone text;
begin
	perform vva_private.require_project(p_project, array['manager']);
	s := vva_private.lock_project(p_project);
	perform vva_private.require_project(p_project, array['manager']);
	if s not in ('ongoing', 'recontinued') then raise exception 'Project is read-only'; end if;
	if not vva_private.valid_timezone(p_timezone) then raise exception 'Invalid timezone'; end if;
	select timezone into old_zone from public.projects where id = p_project;
	update public.projects set name = btrim(p_name), description = p_description,
		cover_reference = p_cover, timezone = p_timezone where id = p_project;
	if old_zone <> p_timezone then
		perform vva_private.log_project(p_project, 'timezone_changed',
			jsonb_build_object('old', old_zone, 'new', p_timezone));
	end if;
end;
$$;
create function public.tk_set_status(p_project uuid, p_status text)
returns void language plpgsql security definer set search_path = ''
as $$
declare s text; t timestamptz;
begin
	perform vva_private.require_project(p_project, array['manager']);
	s := vva_private.lock_project(p_project);
	perform vva_private.require_project(p_project, array['manager']);
	if s = p_status then return; end if;
	t := clock_timestamp();
	if s in ('ongoing', 'recontinued') and p_status in ('abandoned', 'finished') then
		update public.work_sessions set ended_at = t, updated_at = t
		where project_id = p_project and ended_at is null and deleted_at is null;
		update public.projects set status = p_status, closed_at = t where id = p_project;
	elsif s in ('abandoned', 'finished') and p_status = 'recontinued' then
		update public.projects set status = p_status, closed_at = null where id = p_project;
	else raise exception 'Invalid status transition'; end if;
	perform vva_private.log_project(p_project,
		case when p_status = 'recontinued' then 'reopened' else 'status_changed' end,
		jsonb_build_object('old', s, 'new', p_status));
end;
$$;

-- Global admins can administer memberships without gaining project read access.
create function public.tk_set_member(p_project uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = ''
as $$
declare r text := vva_private.actor_role(); old_role text; s text;
begin
	if not coalesce(r in ('admin', 'owner') or vva_private.project_role(p_project) = 'manager', false) then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	s := vva_private.lock_project(p_project);
	if not coalesce(vva_private.actor_role() in ('admin', 'owner')
		or vva_private.project_role(p_project) = 'manager', false) then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	if s not in ('ongoing', 'recontinued') then raise exception 'Project is read-only'; end if;
	select role into old_role from public.project_memberships where project_id = p_project and user_id = p_user;
	if old_role = 'manager' and p_role is distinct from 'manager' then
		if r <> 'owner' or (select count(*) from public.project_memberships
			where project_id = p_project and role = 'manager') <= 1 then
			raise exception 'Owner must appoint a replacement manager first';
		end if;
	end if;
	if p_role is null then
		delete from public.project_memberships where project_id = p_project and user_id = p_user;
	else
		if not exists (select 1 from public.profiles where id = p_user and not disabled) then
			raise exception 'Account not found or disabled';
		end if;
		insert into public.project_memberships(project_id, user_id, role) values (p_project, p_user, p_role)
		on conflict (project_id, user_id) do update set role = excluded.role;
	end if;
	if old_role is distinct from p_role then
		perform vva_private.log_project(p_project,
			case when p_role is null then 'member_removed' when old_role is null then 'member_added'
				else 'manager_changed' end,
			jsonb_build_object('user_id', p_user, 'old', old_role, 'new', p_role));
	end if;
end;
$$;
create function public.tk_start_session(p_project uuid, p_description text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare a uuid := vva_private.ready_actor(); s text; id_new uuid;
begin
	perform vva_private.require_session_access(p_project);
	s := vva_private.lock_project(p_project);
	perform vva_private.require_session_access(p_project);
	if s not in ('ongoing', 'recontinued') then raise exception 'Project is read-only'; end if;
	insert into public.work_sessions(project_id, user_id, started_at, description)
	values (p_project, a, clock_timestamp(), p_description) returning id into id_new;
	return id_new;
exception when unique_violation then
	if sqlerrm like '%work_sessions_one_active%' then
		raise exception 'You have an ongoing session in this project, close that first to create new session.';
	end if;
	raise;
end;
$$;
create function public.tk_end_session(p_session uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.work_sessions; s text;
begin
	select * into w from public.work_sessions where id = p_session;
	if not found then raise exception 'Session not found'; end if;
	perform vva_private.require_session_access(w.project_id);
	if w.user_id <> vva_private.ready_actor() and vva_private.project_role(w.project_id) <> 'manager'
		and not vva_private.can_correct(w.project_id) then raise exception 'Access denied' using errcode = '42501'; end if;
	s := vva_private.lock_project(w.project_id);
	perform vva_private.require_session_access(w.project_id);
	if w.user_id <> vva_private.ready_actor() and vva_private.project_role(w.project_id) <> 'manager'
		and not vva_private.can_correct(w.project_id) then raise exception 'Access denied' using errcode = '42501'; end if;
	if s not in ('ongoing', 'recontinued') then raise exception 'Project is read-only'; end if;
	update public.work_sessions set ended_at = clock_timestamp(), updated_at = clock_timestamp()
	where id = p_session and ended_at is null and deleted_at is null;
	if not found then raise exception 'Session is not active'; end if;
end;
$$;
create function public.tk_delete_session(p_session uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.work_sessions; s text; t timestamptz;
begin
	select * into w from public.work_sessions where id = p_session;
	if not found then raise exception 'Session not found'; end if;
	perform vva_private.require_session_access(w.project_id);
	if w.user_id <> vva_private.ready_actor() and vva_private.project_role(w.project_id) <> 'manager'
		and not vva_private.can_correct(w.project_id) then raise exception 'Access denied' using errcode = '42501'; end if;
	s := vva_private.lock_project(w.project_id);
	perform vva_private.require_session_access(w.project_id);
	if w.user_id <> vva_private.ready_actor() and vva_private.project_role(w.project_id) <> 'manager'
		and not vva_private.can_correct(w.project_id) then raise exception 'Access denied' using errcode = '42501'; end if;
	if s not in ('ongoing', 'recontinued') then raise exception 'Project is read-only'; end if;
	t := clock_timestamp();
	update public.work_sessions set ended_at = coalesce(ended_at, t), deleted_at = t,
		deleted_by = vva_private.ready_actor(), updated_at = t
	where id = p_session and deleted_at is null;
	if not found then raise exception 'Session already deleted'; end if;
end;
$$;
create function public.tk_correct_session(p_session uuid, p_start timestamptz, p_end timestamptz,
	p_description text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare p uuid;
begin
	select project_id into p from public.work_sessions where id = p_session;
	if p is null or not vva_private.can_correct(p) then raise exception 'Access denied' using errcode = '42501'; end if;
	perform vva_private.lock_project(p);
	if not vva_private.can_correct(p) then raise exception 'Access denied' using errcode = '42501'; end if;
	if nullif(btrim(p_reason), '') is null or p_end is null or p_start is null
		or p_end > clock_timestamp() then raise exception 'Valid historical times and reason required'; end if;
	perform set_config('vva.reason', p_reason, true);
	update public.work_sessions set started_at = p_start, ended_at = p_end,
		description = p_description, updated_at = now()
	where id = p_session and ended_at is not null and deleted_at is null;
	if not found then raise exception 'Ended session required'; end if;
end;
$$;
create function public.tk_create_historical(p_project uuid, p_user uuid, p_start timestamptz,
	p_end timestamptz, p_description text, p_reason text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare id_new uuid;
begin
	if not vva_private.can_correct(p_project) then raise exception 'Access denied' using errcode = '42501'; end if;
	perform vva_private.lock_project(p_project);
	if not vva_private.can_correct(p_project) then raise exception 'Access denied' using errcode = '42501'; end if;
	if nullif(btrim(p_reason), '') is null or p_start is null or p_end is null
		or p_end > clock_timestamp() then raise exception 'Valid historical times and reason required'; end if;
	if not exists (select 1 from public.project_memberships where project_id = p_project and user_id = p_user)
		then raise exception 'Project member required'; end if;
	perform set_config('vva.reason', p_reason, true);
	insert into public.work_sessions(project_id, user_id, started_at, ended_at, description)
	values (p_project, p_user, p_start, p_end, p_description) returning id into id_new;
	return id_new;
end;
$$;

-- Split sessions at local midnight, including daylight-saving transitions.
create view public.tk_daily_timeline with (security_invoker = true) as
select s.id as session_id, s.project_id, s.user_id, d.day::date as local_date,
	greatest(s.started_at, d.day at time zone p.timezone) as segment_start,
	least(coalesce(s.ended_at, now()), (d.day + interval '1 day') at time zone p.timezone) as segment_end
from public.work_sessions s join public.projects p on p.id = s.project_id
cross join lateral generate_series(
	date_trunc('day', s.started_at at time zone p.timezone),
	date_trunc('day', coalesce(s.ended_at, now()) at time zone p.timezone),
	interval '1 day') as d(day)
where s.deleted_at is null
	and d.day at time zone p.timezone < coalesce(s.ended_at, now());
revoke all on public.tk_daily_timeline from anon, authenticated;
grant select on public.tk_daily_timeline to authenticated;
create view public.tk_daily_statistics with (security_invoker = true) as
select project_id, user_id, local_date, sum(segment_end - segment_start) as duration
from public.tk_daily_timeline group by project_id, user_id, local_date;
revoke all on public.tk_daily_statistics from anon, authenticated;
grant select on public.tk_daily_statistics to authenticated;

revoke all on all functions in schema vva_private from public, anon, authenticated;
grant execute on function vva_private.live_actor(), vva_private.ready_actor(),
	vva_private.actor_role(), vva_private.has_module(text), vva_private.project_role(uuid),
	vva_private.can_correct(uuid), vva_private.can_read_session_audit(uuid) to authenticated;
revoke all on function public.tk_create_project(text, text, text, text),
	public.tk_update_project(uuid, text, text, text, text), public.tk_set_status(uuid, text),
	public.tk_set_member(uuid, uuid, text), public.tk_start_session(uuid, text),
	public.tk_end_session(uuid), public.tk_delete_session(uuid),
	public.tk_correct_session(uuid, timestamptz, timestamptz, text, text),
	public.tk_create_historical(uuid, uuid, timestamptz, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.tk_create_project(text, text, text, text),
	public.tk_update_project(uuid, text, text, text, text), public.tk_set_status(uuid, text),
	public.tk_set_member(uuid, uuid, text), public.tk_start_session(uuid, text),
	public.tk_end_session(uuid), public.tk_delete_session(uuid),
	public.tk_correct_session(uuid, timestamptz, timestamptz, text, text),
	public.tk_create_historical(uuid, uuid, timestamptz, timestamptz, text, text) to authenticated;
