import "server-only";
import { createHmac } from "node:crypto";
import type { Identity } from "./types";

export class AuthError extends Error {
	constructor(public status: number, message = "Authentication service unavailable.") {
		super(message);
	}
}

function config() {
	const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
	const anon = process.env.SUPABASE_ANON_KEY;
	const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
	if (!url || !anon || !service) throw new AuthError(503);
	const parsed = new URL(url);
	if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))) {
		throw new AuthError(503);
	}
	return { url, anon, service };
}

async function request<T>(path: string, options: {
	method?: string; body?: unknown; token?: string; service?: boolean;
} = {}): Promise<T> {
	const cfg = config();
	const key = options.service ? cfg.service : cfg.anon;
	const bearer = options.token ?? (key.startsWith("eyJ") ? key : undefined);
	let response: Response;
	try {
		response = await fetch(cfg.url + path, {
			method: options.method ?? "GET",
			headers: {
				apikey: key,
				...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
				"Content-Type": "application/json",
			},
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
			cache: "no-store",
			redirect: "error",
			signal: AbortSignal.timeout(10000),
		});
	} catch {
		throw new AuthError(503);
	}
	if (!response.ok) throw new AuthError(response.status);
	const body = await response.text();
	return (body ? JSON.parse(body) : undefined) as T;
}

export type AuthTokens = { access_token: string; refresh_token: string; expires_in: number };
export const signIn = (email: string, password: string) =>
	request<AuthTokens>("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
export const refresh = (refreshToken: string) =>
	request<AuthTokens>("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refreshToken } });
export const signOut = (token: string, scope: "local" | "global" = "local") =>
	request<void>(`/auth/v1/logout?scope=${scope}`, { method: "POST", token });
export const adminCreate = (email: string, password: string) =>
	request<{ id: string }>("/auth/v1/admin/users", {
		method: "POST", service: true, body: { email, password, email_confirm: true },
	});
export const adminUpdate = (id: string, attributes: { password?: string; ban_duration?: string }) =>
	request<{ id: string }>(`/auth/v1/admin/users/${encodeURIComponent(id)}`, {
		method: "PUT", service: true, body: attributes,
	});
export const deleteUnprovisionedUser = (id: string) =>
	request<void>(`/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: "DELETE", service: true });
export const rpc = <T>(name: string, args: Record<string, unknown>, token?: string, service = false) =>
	request<T>(`/rest/v1/rpc/${name}`, { method: "POST", body: args, token, service });
export const rows = <T>(path: string, token: string) =>
	request<T[]>(`/rest/v1/${path}`, { token });

export async function identityFor(token: string): Promise<Identity | null> {
	try {
		const result = await rpc<Identity[]>("vva_current_identity", {}, token);
		return result[0] ?? null;
	} catch (error) {
		if (error instanceof AuthError && [401, 403].includes(error.status)) return null;
		throw error;
	}
}

export async function rateLimit(scope: string, limit: number, seconds: number) {
	const key = createHmac("sha256", config().service).update(scope).digest("hex");
	const allowed = await rpc<boolean>("vva_auth_rate_limit", { p_key: key, p_limit: limit, p_seconds: seconds }, undefined, true);
	if (!allowed) throw new AuthError(429, "Too many attempts. Try again later.");
}
