-- Shared rate limits for trusted authentication endpoints.
create table vva_private.auth_rate_limits (
	key text primary key check (key ~ '^[a-f0-9]{64}$'),
	window_start timestamptz not null,
	expires_at timestamptz not null,
	attempts integer not null
);
alter table vva_private.auth_rate_limits enable row level security;
create index auth_rate_limits_expiry on vva_private.auth_rate_limits(expires_at);
create function public.vva_username_for_id(p_user uuid)
returns text language sql stable security definer set search_path = ''
as $$ select username from public.profiles where id = p_user and not disabled $$;
-- Operator-only bootstrap through the server's service credential.
create function public.vva_bootstrap_owner(p_user uuid, p_username text, p_display_name text)
returns void language sql security definer set search_path = ''
as $$ select vva_private.bootstrap_owner(p_user, p_username, p_display_name) $$;
create function public.vva_auth_rate_limit(p_key text, p_limit integer, p_seconds integer)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare t timestamptz := clock_timestamp(); w timestamptz; n integer;
begin
	if p_limit < 1 or p_limit > 10000 or p_seconds < 1 or p_seconds > 86400 then
		raise exception 'Invalid rate limit';
	end if;
	w := to_timestamp(floor(extract(epoch from t) / p_seconds) * p_seconds);
	insert into vva_private.auth_rate_limits(key, window_start, expires_at, attempts)
	values (p_key, w, w + make_interval(secs => p_seconds), 1)
	on conflict (key) do update set
		window_start = excluded.window_start, expires_at = excluded.expires_at,
		attempts = case when vva_private.auth_rate_limits.window_start = excluded.window_start
			then vva_private.auth_rate_limits.attempts + 1 else 1 end
	returning attempts into n;
	delete from vva_private.auth_rate_limits where expires_at < t - interval '1 day';
	return n <= p_limit;
end;
$$;

-- Only the trusted server calls this after Supabase Auth confirms the change.
create function public.vva_begin_password_change(p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	update public.profiles set password_change_required = true,
		auth_valid_after = clock_timestamp(), updated_at = now()
	where id = p_user and not disabled;
	if not found then raise exception 'Account unavailable'; end if;
end;
$$;
create function public.vva_finish_password_change(p_user uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	update public.profiles set password_change_required = false,
		auth_valid_after = clock_timestamp(), updated_at = now()
	where id = p_user and not disabled;
	if not found then raise exception 'Account unavailable'; end if;
	insert into public.account_audit(actor_id, target_id, operation)
	values (p_user, p_user, 'password_changed');
end;
$$;

-- A lease prevents concurrent workers from applying stale Auth ban changes.
alter table vva_private.auth_sync_jobs add column lease_token uuid,
	add column lease_until timestamptz;
create function public.vva_claim_auth_sync()
returns table(user_id uuid, disabled boolean, revision uuid, lease_token uuid)
language plpgsql security definer set search_path = ''
as $$
declare j vva_private.auth_sync_jobs; token uuid := gen_random_uuid();
begin
	select * into j from vva_private.auth_sync_jobs q
	where q.lease_until is null or q.lease_until < clock_timestamp()
	order by q.created_at for update skip locked limit 1;
	if not found then return; end if;
	update vva_private.auth_sync_jobs q set lease_token = token,
		lease_until = clock_timestamp() + interval '90 seconds' where q.user_id = j.user_id;
	return query select j.user_id, j.disabled, j.revision, token;
end;
$$;
create function public.vva_finish_auth_sync(p_user uuid, p_revision uuid, p_lease uuid, p_success boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
	if p_success then
		delete from vva_private.auth_sync_jobs
		where user_id = p_user and revision = p_revision and lease_token = p_lease;
	end if;
	-- A newer revision may have arrived while the worker was running.
	update vva_private.auth_sync_jobs set lease_token = null, lease_until = null
	where user_id = p_user and lease_token = p_lease;
end;
$$;
revoke all on function public.vva_bootstrap_owner(uuid, text, text),
	public.vva_username_for_id(uuid), public.vva_auth_rate_limit(text, integer, integer),
	public.vva_begin_password_change(uuid), public.vva_finish_password_change(uuid), public.vva_claim_auth_sync(),
	public.vva_finish_auth_sync(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.vva_bootstrap_owner(uuid, text, text),
	public.vva_username_for_id(uuid), public.vva_auth_rate_limit(text, integer, integer),
	public.vva_begin_password_change(uuid), public.vva_finish_password_change(uuid), public.vva_claim_auth_sync(),
	public.vva_finish_auth_sync(uuid, uuid, uuid, boolean) to service_role;
