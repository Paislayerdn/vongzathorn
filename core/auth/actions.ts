"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actionIdentity, clearSession, saveSession } from "./session";
import {
	adminCreate, adminUpdate, AuthError, deleteUnprovisionedUser, identityFor,
	rateLimit, rpc, signIn, signOut,
} from "./supabase";
import { syncAuthAccounts } from "./sync";
import { moduleKeys, type ActionResult, type ModuleKey, type Role } from "./types";

class InputError extends Error {}
const field = (data: FormData, name: string) => typeof data.get(name) === "string" ? String(data.get(name)) : "";
const username = (data: FormData) => {
	const value = field(data, "username").trim().toLowerCase();
	if (!/^[a-z0-9][a-z0-9_.-]{1,63}$/.test(value)) throw new InputError("Use 2–64 lowercase letters, numbers, dots, underscores or hyphens.");
	return value;
};
const displayName = (data: FormData) => {
	const value = field(data, "displayName").trim();
	if (!value || value.length > 120) throw new InputError("Enter a display name of up to 120 characters.");
	return value;
};
const targetId = (data: FormData) => {
	const value = field(data, "target");
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new InputError("Invalid account.");
	return value;
};
function result(error: unknown): ActionResult {
	if (error instanceof InputError) return { error: error.message };
	if (error instanceof AuthError && error.status === 429) return { error: "Too many attempts. Try again later." };
	if (error instanceof AuthError && error.status === 401) return { error: "Please sign in again." };
	return { error: "The operation could not be completed. Please try again or contact the owner." };
}
async function requireAdmin(ownerOnly = false) {
	const session = await actionIdentity();
	if (session.identity.role !== "owner" && (ownerOnly || session.identity.role !== "admin")) {
		throw new AuthError(403);
	}
	return session;
}
async function verifyPassword(userId: string, password: string) {
	await rateLimit(`verify:${userId}`, 10, 300);
	const email = await rpc<string | null>("vva_login_identifier", { p_username: await ownUsername(userId) }, undefined, true);
	if (!email || !password || Buffer.byteLength(password) > 72) throw new InputError("Current password is incorrect.");
	let tokens;
	try {
		tokens = await signIn(email, password);
	} catch (error) {
		if (error instanceof AuthError && error.status < 500) throw new InputError("Current password is incorrect.");
		throw error;
	}
	try {
		const identity = await identityFor(tokens.access_token);
		if (identity?.user_id !== userId) throw new InputError("Current password is incorrect.");
	} finally {
		await signOut(tokens.access_token).catch(() => undefined);
	}
}
// Resolve the immutable Auth identity through a service-only lookup by profile ID.
async function ownUsername(userId: string) {
	return rpc<string>("vva_username_for_id", { p_user: userId }, undefined, true);
}

export async function login(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const name = username(data);
		const password = field(data, "password");
		if (!password || Buffer.byteLength(password) > 72) return { error: "Invalid username or password." };
		await rateLimit("login:global", 600, 60);
		await rateLimit(`login:${name}`, 10, 300);
		const email = await rpc<string | null>("vva_login_identifier", { p_username: name }, undefined, true);
		const tokens = await signIn(email ?? `${randomUUID()}@auth.vva.invalid`, password);
		const identity = await identityFor(tokens.access_token);
		if (!email || !identity) {
			await signOut(tokens.access_token).catch(() => undefined);
			return { error: "Invalid username or password." };
		}
		await saveSession(tokens);
	} catch (error) {
		if (error instanceof AuthError && error.status === 429) return { error: "Too many attempts. Try again later." };
		if (error instanceof AuthError && error.status >= 500) return { error: "Sign-in is temporarily unavailable." };
		return { error: "Invalid username or password." };
	}
	redirect("/account");
}

export async function logout() {
	const session = await actionIdentity(true).catch(() => null);
	if (session) await signOut(session.token).catch(() => undefined);
	await clearSession();
	redirect("/login");
}

export async function changePassword(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { identity, token } = await actionIdentity(true);
		const current = field(data, "currentPassword");
		const next = field(data, "newPassword");
		if (Buffer.byteLength(next) < 12 || Buffer.byteLength(next) > 72 || next !== field(data, "confirmPassword") || next === current) {
			throw new InputError("Use a different password of 12–72 bytes and confirm it.");
		}
		await verifyPassword(identity.user_id, current);
		await rpc("vva_begin_password_change", { p_user: identity.user_id }, undefined, true);
		await adminUpdate(identity.user_id, { password: next });
		await rpc("vva_finish_password_change", { p_user: identity.user_id }, undefined, true);
		await signOut(token, "global").catch(() => undefined);
		await clearSession();
	} catch (error) {
		return result(error);
	}
	redirect("/login");
}

export async function setDisplayName(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { token } = await actionIdentity();
		await rpc("vva_set_display_name", { p_name: displayName(data) }, token);
		revalidatePath("/account");
		return { message: "Display name updated." };
	} catch (error) { return result(error); }
}

export async function createAccount(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { identity } = await requireAdmin();
		const name = username(data);
		const display = displayName(data);
		const role = field(data, "role") as Role;
		if (!["user", "admin"].includes(role) || (role === "admin" && identity.role !== "owner")) throw new AuthError(403);
		const existing = await rpc<string | null>("vva_login_identifier", { p_username: name }, undefined, true);
		if (existing) throw new InputError("That username is already in use.");
		const password = randomBytes(24).toString("base64url");
		const user = await adminCreate(`${randomUUID()}@auth.vva.invalid`, password);
		try {
			await rpc("vva_provision_profile", {
				p_actor: identity.user_id, p_id: user.id, p_username: name, p_display_name: display, p_role: role,
			}, undefined, true);
		} catch (error) {
			// A confirmed conflict rolls back the SQL transaction. A timeout may
			// have committed, so leave that identity for reconciliation.
			if (error instanceof AuthError && error.status === 409) await deleteUnprovisionedUser(user.id).catch(() => undefined);
			throw error;
		}
		revalidatePath("/account/admin");
		return { message: `Account ${name} created. Share this initial password securely.`, initialPassword: password };
	} catch (error) { return result(error); }
}

export async function updateAccount(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { identity } = await requireAdmin();
		const target = targetId(data);
		const role = field(data, "role");
		if (!["user", "admin"].includes(role)) throw new InputError("Invalid role.");
		await rpc("vva_set_account", {
			p_actor: identity.user_id, p_target: target, p_role: role, p_disabled: field(data, "disabled") === "true",
		}, undefined, true);
		await syncAuthAccounts().catch(() => undefined);
		revalidatePath("/account/admin");
		return { message: "Account updated. Auth synchronization is queued if needed." };
	} catch (error) { return result(error); }
}

export async function adminEditProfile(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { token } = await requireAdmin();
		await rpc("vva_admin_profile", { p_target: targetId(data), p_username: username(data), p_display_name: displayName(data) }, token);
		revalidatePath("/account/admin");
		return { message: "Profile updated." };
	} catch (error) { return result(error); }
}

export async function resetPassword(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { identity } = await requireAdmin(true);
		const target = targetId(data);
		if (target === identity.user_id) throw new InputError("Use the password change form for your own account.");
		await verifyPassword(identity.user_id, field(data, "currentPassword"));
		const password = randomBytes(24).toString("base64url");
		await rpc("vva_password_state", { p_actor: identity.user_id, p_target: target, p_required: true }, undefined, true);
		await adminUpdate(target, { password });
		revalidatePath("/account/admin");
		return { message: "Password reset. Share this initial password securely.", initialPassword: password };
	} catch (error) { return result(error); }
}

export async function setPermissions(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { token } = await requireAdmin();
		const target = targetId(data);
		const key = field(data, "module") as ModuleKey;
		if (!moduleKeys.includes(key)) throw new InputError("Invalid module.");
		await rpc("vva_set_module", { p_target: target, p_key: key, p_allowed: field(data, "allowed") === "true" }, token);
		revalidatePath("/account/admin");
		return { message: "Permissions updated." };
	} catch (error) { return result(error); }
}

export async function setProjectCreation(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { token } = await requireAdmin(true);
		await rpc("vva_set_create_project", { p_target: targetId(data), p_allowed: field(data, "allowed") === "true" }, token);
		revalidatePath("/account/admin");
		return { message: "Project creation permission updated." };
	} catch (error) { return result(error); }
}

export async function setVisibility(_state: ActionResult, data: FormData): Promise<ActionResult> {
	try {
		const { token } = await requireAdmin();
		const key = field(data, "module") as ModuleKey;
		if (!moduleKeys.includes(key)) throw new InputError("Invalid module.");
		await rpc("vva_set_module_visibility", { p_key: key, p_visible: field(data, "visible") === "true" }, token);
		revalidatePath("/account/admin");
		return { message: "Module visibility updated." };
	} catch (error) { return result(error); }
}
