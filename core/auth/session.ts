import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError, identityFor, refresh, type AuthTokens } from "./supabase";
import type { Identity } from "./types";

const ACCESS = "vva-access";
const REFRESH = "vva-refresh";
const cookieOptions = {
	httpOnly: true,
	secure: process.env.NODE_ENV === "production",
	sameSite: "lax" as const,
	path: "/",
};

export async function saveSession(tokens: AuthTokens) {
	const store = await cookies();
	store.set(ACCESS, tokens.access_token, { ...cookieOptions, maxAge: Math.max(1, tokens.expires_in) });
	store.set(REFRESH, tokens.refresh_token, { ...cookieOptions, maxAge: 60 * 60 * 24 * 30 });
}
export async function clearSession() {
	const store = await cookies();
	for (const key of [ACCESS, REFRESH]) store.set(key, "", { ...cookieOptions, maxAge: 0 });
}
export async function accessToken() {
	return (await cookies()).get(ACCESS)?.value;
}
export async function renewSession() {
	const token = (await cookies()).get(REFRESH)?.value;
	if (!token) return false;
	try {
		const tokens = await refresh(token);
		if (!await identityFor(tokens.access_token)) return false;
		await saveSession(tokens);
		return true;
	} catch {
		return false;
	}
}
export async function pageIdentity(): Promise<{ identity: Identity; token: string }> {
	const store = await cookies();
	const token = store.get(ACCESS)?.value;
	const identity = token ? await identityFor(token) : null;
	if (token && identity) return { identity, token };
	if (store.has(REFRESH)) redirect("/account/refresh");
	redirect("/login");
}
export async function actionIdentity(allowPending = false): Promise<{ identity: Identity; token: string }> {
	let token = await accessToken();
	let identity = token ? await identityFor(token) : null;
	if (!identity && await renewSession()) {
		token = await accessToken();
		identity = token ? await identityFor(token) : null;
	}
	if (!token || !identity || (!allowPending && identity.password_change_required)) {
		throw new AuthError(401, "Please sign in again.");
	}
	return { identity, token };
}
