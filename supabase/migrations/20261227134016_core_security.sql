-- Shared identity and authorization. Auth identities are provisioned by Supabase Auth.
create schema if not exists vva_private;
revoke all on schema vva_private from public, anon, authenticated;
grant usage on schema vva_private to authenticated;

create table public.profiles (
	id uuid primary key references auth.users(id) on delete restrict,
	username text not null unique check (username ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
	display_name text not null check (length(btrim(display_name)) between 1 and 120),
	role text not null default 'user' check (role in ('owner', 'admin', 'user')),
	disabled boolean not null default false,
	password_change_required boolean not null default true,
	auth_valid_after timestamptz not null default '-infinity',
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);
create unique index profiles_single_owner on public.profiles ((role)) where role = 'owner';

create table public.module_access (
	user_id uuid not null references public.profiles(id) on delete restrict,
	module_key text not null check (module_key in ('timekeeper', 'gallery', 'novel', 'l2d')),
	allowed boolean not null default false,
	primary key (user_id, module_key)
);
create table public.module_settings (
	module_key text primary key check (module_key in ('timekeeper', 'gallery', 'novel', 'l2d')),
	visible boolean not null default false
);
insert into public.module_settings (module_key, visible) values
	('timekeeper', true), ('gallery', false), ('novel', false), ('l2d', false);

create table public.global_permissions (
	user_id uuid not null references public.profiles(id) on delete restrict,
	permission_key text not null check (permission_key in ('create_project')),
	primary key (user_id, permission_key)
);
create table public.account_audit (
	id uuid primary key default gen_random_uuid(),
	actor_id uuid references public.profiles(id) on delete restrict,
	target_id uuid not null references public.profiles(id) on delete restrict,
	operation text not null,
	recorded_at timestamptz not null default now(),
	details jsonb not null default '{}'::jsonb
);
create index account_audit_target_time on public.account_audit (target_id, recorded_at);

-- Durable requests for the trusted Auth worker. The database blocks access
-- immediately; the worker applies the corresponding Auth ban or unban.
create table vva_private.auth_sync_jobs (
	user_id uuid primary key references public.profiles(id) on delete restrict,
	disabled boolean not null,
	revision uuid not null default gen_random_uuid(),
	created_at timestamptz not null default now()
);
alter table vva_private.auth_sync_jobs enable row level security;
create function vva_private.queue_auth_sync() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
	if new.disabled is distinct from old.disabled then
		insert into vva_private.auth_sync_jobs(user_id, disabled) values (new.id, new.disabled)
		on conflict (user_id) do update set disabled = excluded.disabled,
			revision = gen_random_uuid(), created_at = now();
	end if;
	return new;
end;
$$;
create trigger queue_auth_sync after update of disabled on public.profiles
for each row execute function vva_private.queue_auth_sync();

-- A signed JWT can outlive logout. Check the backing Auth session and the
-- account's revocation watermark on every protected operation.
create function vva_private.live_actor() returns uuid
language sql stable security definer set search_path = ''
as $$
	select p.id from public.profiles p
	join auth.sessions s on s.user_id = p.id
	where p.id = auth.uid() and not p.disabled
	  and s.id::text = auth.jwt()->>'session_id'
	  and s.created_at > p.auth_valid_after
$$;
create function vva_private.ready_actor() returns uuid
language sql stable security definer set search_path = ''
as $$
	select id from public.profiles
	where id = vva_private.live_actor() and not password_change_required
$$;
create function vva_private.actor_role() returns text
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where id = vva_private.ready_actor() $$;
create function vva_private.has_module(p_key text) returns boolean
language sql stable security definer set search_path = ''
as $$
	select vva_private.ready_actor() is not null and
		(vva_private.actor_role() = 'owner' or exists (
			select 1 from public.module_access
			where user_id = vva_private.ready_actor() and module_key = p_key and allowed
		))
$$;

-- Never allow the owner to be deleted, disabled or demoted, even accidentally
-- through an administrative SQL operation.
create function vva_private.protect_owner() returns trigger
language plpgsql set search_path = ''
as $$
begin
	if old.role = 'owner' then
		if tg_op = 'DELETE' then raise exception 'Owner cannot be removed'; end if;
		if new.role <> 'owner' or new.disabled or new.id <> old.id then
			raise exception 'Owner cannot be replaced or disabled';
		end if;
	end if;
	if tg_op = 'DELETE' then return old; end if;
	return new;
end;
$$;
create trigger protect_owner before update or delete on public.profiles
for each row execute function vva_private.protect_owner();

alter table public.profiles enable row level security;
alter table public.module_access enable row level security;
alter table public.module_settings enable row level security;
alter table public.global_permissions enable row level security;
alter table public.account_audit enable row level security;
revoke all on public.profiles, public.module_access, public.module_settings,
	public.global_permissions, public.account_audit from anon, authenticated;
grant select on public.profiles, public.module_access, public.module_settings,
	public.global_permissions, public.account_audit to authenticated;
create policy profiles_read on public.profiles for select to authenticated
using (id = vva_private.live_actor() or vva_private.actor_role() in ('admin', 'owner'));
create policy module_access_read on public.module_access for select to authenticated
using (user_id = vva_private.ready_actor() or vva_private.actor_role() in ('admin', 'owner'));
create policy module_settings_read on public.module_settings for select to authenticated
using (vva_private.ready_actor() is not null);
create policy global_permissions_read on public.global_permissions for select to authenticated
using (user_id = vva_private.ready_actor() or vva_private.actor_role() = 'owner');
create policy account_audit_read on public.account_audit for select to authenticated
using (vva_private.actor_role() in ('admin', 'owner'));

create function public.vva_set_display_name(p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare a uuid := vva_private.ready_actor();
begin
	if a is null then raise exception 'Access denied' using errcode = '42501'; end if;
	update public.profiles set display_name = btrim(p_name), updated_at = now() where id = a;
end;
$$;

-- Used by trusted server routes with the caller's JWT, including the
-- initial-password screen. Returns no identity for revoked sessions.
create function public.vva_current_identity()
returns table(user_id uuid, role text, password_change_required boolean)
language sql stable security definer set search_path = ''
as $$
	select p.id, p.role, p.password_change_required from public.profiles p
	where p.id = vva_private.live_actor()
$$;

-- Server-only account provisioning. The caller must verify the administrator's
-- current Auth session before passing its actor ID. Never expose service keys.
create function public.vva_provision_profile(p_actor uuid, p_id uuid, p_username text,
	p_display_name text, p_role text default 'user') returns void
language plpgsql security definer set search_path = ''
as $$
declare r text;
begin
	select role into r from public.profiles
	where id = p_actor and not disabled and not password_change_required;
	if r is null or r not in ('admin', 'owner') or p_role not in ('user', 'admin')
		or (p_role = 'admin' and r <> 'owner') then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	insert into public.profiles(id, username, display_name, role)
	values (p_id, lower(btrim(p_username)), btrim(p_display_name), p_role);
	insert into public.account_audit(actor_id, target_id, operation)
	values (p_actor, p_id, 'created');
end;
$$;

-- Service-only: the server invokes this after verifying a successful password
-- change, or before an owner-initiated reset. No password is passed to SQL.
create function public.vva_password_state(p_actor uuid, p_target uuid, p_required boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	if p_required then
		if not exists (select 1 from public.profiles where id = p_actor
			and role = 'owner' and not disabled and not password_change_required) then
			raise exception 'Access denied' using errcode = '42501';
		end if;
		update public.profiles set password_change_required = true,
			auth_valid_after = clock_timestamp(), updated_at = now() where id = p_target;
	else
		if p_actor <> p_target then raise exception 'Access denied' using errcode = '42501'; end if;
		-- Require a fresh sign-in after the change. Sessions created using the
		-- initial password must never inherit access when the flag is cleared.
		update public.profiles set password_change_required = false,
			auth_valid_after = clock_timestamp(), updated_at = now()
		where id = p_target and not disabled and password_change_required;
		if not found then raise exception 'Password change is not pending'; end if;
	end if;
	insert into public.account_audit(actor_id, target_id, operation)
	values (p_actor, p_target, case when p_required then 'password_reset_required' else 'password_changed' end);
end;
$$;

create function public.vva_set_account(p_actor uuid, p_target uuid, p_disabled boolean, p_role text)
returns void language plpgsql security definer set search_path = ''
as $$
declare r text; t text; was_disabled boolean;
begin
	-- The trusted server verifies p_actor's live Auth session before calling.
	select role into r from public.profiles where id = p_actor and not disabled and not password_change_required;
	select role, disabled into t, was_disabled from public.profiles where id = p_target for update;
	if r is null or r not in ('admin', 'owner') or t is null or t = 'owner'
		or p_role not in ('user', 'admin') or (r = 'admin' and (t <> 'user' or p_role <> 'user')) then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	update public.profiles set disabled = p_disabled, role = p_role,
		auth_valid_after = case when was_disabled is distinct from p_disabled then clock_timestamp() else auth_valid_after end,
		updated_at = now() where id = p_target;
	insert into public.account_audit(actor_id, target_id, operation, details)
	values (p_actor, p_target, 'account_updated', jsonb_build_object('disabled', p_disabled, 'role', p_role));
end;
$$;
create function public.vva_auth_sync_pending()
returns table(user_id uuid, disabled boolean, revision uuid)
language sql stable security definer set search_path = ''
as $$ select j.user_id, j.disabled, j.revision from vva_private.auth_sync_jobs j order by j.created_at $$;
create function public.vva_auth_sync_complete(p_user uuid, p_revision uuid)
returns void language sql security definer set search_path = ''
as $$ delete from vva_private.auth_sync_jobs where user_id = p_user and revision = p_revision $$;
create function public.vva_set_module(p_target uuid, p_key text, p_allowed boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	if vva_private.actor_role() is null or vva_private.actor_role() not in ('admin', 'owner') then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	insert into public.module_access values (p_target, p_key, p_allowed)
	on conflict (user_id, module_key) do update set allowed = excluded.allowed;
	insert into public.account_audit(actor_id, target_id, operation, details)
	values (vva_private.ready_actor(), p_target, 'module_access',
		jsonb_build_object('module', p_key, 'allowed', p_allowed));
end;
$$;
create function public.vva_set_module_visibility(p_key text, p_visible boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	if vva_private.actor_role() is null or vva_private.actor_role() not in ('admin', 'owner') then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	update public.module_settings set visible = p_visible where module_key = p_key;
	if not found then raise exception 'Unknown module'; end if;
end;
$$;
create function public.vva_set_create_project(p_target uuid, p_allowed boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	if vva_private.actor_role() is distinct from 'owner' then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	if p_allowed then
		insert into public.global_permissions values (p_target, 'create_project') on conflict do nothing;
	else
		delete from public.global_permissions where user_id = p_target and permission_key = 'create_project';
	end if;
	insert into public.account_audit(actor_id, target_id, operation, details)
	values (vva_private.ready_actor(), p_target, 'create_project_permission', jsonb_build_object('allowed', p_allowed));
end;
$$;

create function public.vva_login_identifier(p_username text)
returns text language sql stable security definer set search_path = ''
as $$
	select u.email from public.profiles p join auth.users u on u.id = p.id
	where p.username = lower(btrim(p_username)) and not p.disabled
$$;

create function public.vva_admin_profile(p_target uuid, p_username text, p_display_name text)
returns void language plpgsql security definer set search_path = ''
as $$
declare r text := vva_private.actor_role(); t text;
begin
	select role into t from public.profiles where id = p_target for update;
	if not coalesce(r in ('admin', 'owner') and t <> 'owner'
		and (r = 'owner' or t = 'user'), false) then
		raise exception 'Access denied' using errcode = '42501';
	end if;
	update public.profiles set username = lower(btrim(p_username)),
		display_name = btrim(p_display_name), updated_at = now() where id = p_target;
	insert into public.account_audit(actor_id, target_id, operation, details)
	values (vva_private.ready_actor(), p_target, 'profile_updated',
		jsonb_build_object('username', lower(btrim(p_username)), 'display_name', btrim(p_display_name)));
end;
$$;

-- Bootstrap is intentionally not exposed through the Data API.
create function vva_private.bootstrap_owner(p_id uuid, p_username text, p_display_name text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	lock table public.profiles in exclusive mode;
	if exists (select 1 from public.profiles where role = 'owner') then
		raise exception 'Owner already exists';
	end if;
	insert into public.profiles(id, username, display_name, role)
	values (p_id, lower(btrim(p_username)), btrim(p_display_name), 'owner');
	insert into public.account_audit(target_id, operation) values (p_id, 'owner_bootstrap');
end;
$$;

revoke all on all functions in schema vva_private from public, anon, authenticated;
grant execute on function vva_private.live_actor(), vva_private.ready_actor(),
	vva_private.actor_role(), vva_private.has_module(text) to authenticated;
revoke all on function public.vva_set_display_name(text),
	public.vva_current_identity(),
	public.vva_provision_profile(uuid, uuid, text, text, text),
	public.vva_password_state(uuid, uuid, boolean), public.vva_set_account(uuid, uuid, boolean, text),
	public.vva_auth_sync_pending(), public.vva_auth_sync_complete(uuid, uuid),
	public.vva_login_identifier(text), public.vva_admin_profile(uuid, text, text),
	public.vva_set_module(uuid, text, boolean), public.vva_set_module_visibility(text, boolean),
	public.vva_set_create_project(uuid, boolean) from public, anon, authenticated;
grant execute on function public.vva_set_display_name(text),
	public.vva_current_identity(),
	public.vva_admin_profile(uuid, text, text),
	public.vva_set_module(uuid, text, boolean), public.vva_set_module_visibility(text, boolean),
	public.vva_set_create_project(uuid, boolean) to authenticated;
grant execute on function public.vva_provision_profile(uuid, uuid, text, text, text),
	public.vva_password_state(uuid, uuid, boolean), public.vva_login_identifier(text),
	public.vva_set_account(uuid, uuid, boolean, text), public.vva_auth_sync_pending(),
	public.vva_auth_sync_complete(uuid, uuid) to service_role;
