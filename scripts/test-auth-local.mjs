// Runs only against the disposable Supabase stack in CI.
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const contents = await readFile(process.env.SUPABASE_STATUS_FILE, "utf8");
const env = Object.fromEntries(contents.split(/\r?\n/).flatMap((line) => {
	const match = /^([A-Z_]+)=(.*)$/.exec(line);
	return match ? [[match[1], match[2].replace(/^["']|["']$/g, "")]] : [];
}));
const url = env.API_URL;
const anon = env.ANON_KEY ?? env.PUBLISHABLE_KEY;
const service = env.SERVICE_ROLE_KEY ?? env.SECRET_KEY;
assert(url && anon && service, "Local Supabase status did not provide API credentials.");
const parsed = new URL(url);
assert(["localhost", "127.0.0.1"].includes(parsed.hostname), "Refusing to test a non-local Supabase project.");

async function call(path, { method = "GET", body, admin = false, token } = {}) {
	const key = admin ? service : anon;
	const bearer = token ?? (key.startsWith("eyJ") ? key : undefined);
	const response = await fetch(url + path, {
		method, redirect: "error", signal: AbortSignal.timeout(10000),
		headers: { apikey: key, "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (!response.ok) throw new Error(`Local Auth request failed: ${method} ${path.split("?")[0]} (${response.status})`);
	const text = await response.text();
	return text ? JSON.parse(text) : undefined;
}

const email = `${randomUUID()}@auth.vva.invalid`;
const initial = randomBytes(24).toString("base64url");
const changed = randomBytes(24).toString("base64url");
let id;
try {
	const user = await call("/auth/v1/admin/users", { method: "POST", admin: true, body: { email, password: initial, email_confirm: true } });
	id = user.id;
	assert(id, "Auth did not return a user ID.");
	const session = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password: initial } });
	assert(session.access_token && session.refresh_token, "Auth did not issue a session.");
	const renewed = await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh_token } });
	assert(renewed.access_token, "Auth did not refresh the session.");
	await call(`/auth/v1/admin/users/${id}`, { method: "PUT", admin: true, body: { password: changed } });
	const newSession = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password: changed } });
	await call("/auth/v1/logout?scope=global", { method: "POST", token: newSession.access_token });
	await call(`/auth/v1/admin/users/${id}`, { method: "PUT", admin: true, body: { ban_duration: "876000h" } });
	await assert.rejects(() => call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password: changed } }));
	await call(`/auth/v1/admin/users/${id}`, { method: "PUT", admin: true, body: { ban_duration: "none" } });
	console.log("Local Auth placeholder identity, password, session and ban checks passed.");
} finally {
	if (id) await call(`/auth/v1/admin/users/${id}`, { method: "DELETE", admin: true });
}
