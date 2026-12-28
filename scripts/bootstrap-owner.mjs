// Run interactively once after the reviewed migrations have been deployed.
import { randomBytes, randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

if (!stdin.isTTY || !stdout.isTTY) throw new Error("Owner bootstrap requires an interactive terminal.");
const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
const project = new URL(url);
if (project.protocol !== "https:" && !(project.protocol === "http:" && ["localhost", "127.0.0.1"].includes(project.hostname))) {
	throw new Error("Use HTTPS or a local Supabase URL.");
}
async function request(path, method = "GET", body) {
	const response = await fetch(url + path, {
		method, redirect: "error", signal: AbortSignal.timeout(10000),
		headers: { apikey: key, "Content-Type": "application/json", ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (!response.ok) throw new Error(`Request failed (${response.status}).`);
	const text = await response.text();
	return text ? JSON.parse(text) : undefined;
}
const terminal = createInterface({ input: stdin, output: stdout });
try {
	const confirmation = await terminal.question(`Type ${project.host} to confirm the target: `);
	if (confirmation !== project.host) throw new Error("Target confirmation did not match.");
	const owners = await request("/rest/v1/profiles?role=eq.owner&select=id");
	if (owners.length) throw new Error("An Owner already exists.");
	const username = (await terminal.question("Owner username: ")).trim().toLowerCase();
	const display = (await terminal.question("Owner display name: ")).trim();
	if (!/^[a-z0-9][a-z0-9_.-]{1,63}$/.test(username) || !display || display.length > 120) {
		throw new Error("Invalid username or display name.");
	}
	const password = randomBytes(24).toString("base64url");
	const user = await request("/auth/v1/admin/users", "POST", {
		email: `${randomUUID()}@auth.vva.invalid`, password, email_confirm: true,
	});
	try {
		await request("/rest/v1/rpc/vva_bootstrap_owner", "POST", {
			p_user: user.id, p_username: username, p_display_name: display,
		});
	} catch {
		throw new Error(`Bootstrap failed or was interrupted. Reconcile Auth user ${user.id} before retrying.`);
	}
	console.log("Owner created. Save this initial password securely. It is shown once.");
	console.log(password);
} finally {
	terminal.close();
}
