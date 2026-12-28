import "server-only";
import { adminUpdate, rpc } from "./supabase";

type Job = { user_id: string; disabled: boolean; revision: string; lease_token: string };

export async function syncAuthAccounts() {
	let completed = 0;
	for (let i = 0; i < 10; i++) {
		const jobs = await rpc<Job[]>("vva_claim_auth_sync", {}, undefined, true);
		const job = jobs[0];
		if (!job) break;
		let success = false;
		try {
			await adminUpdate(job.user_id, { ban_duration: job.disabled ? "876000h" : "none" });
			success = true;
		} finally {
			await rpc("vva_finish_auth_sync", {
				p_user: job.user_id, p_revision: job.revision, p_lease: job.lease_token, p_success: success,
			}, undefined, true);
		}
		completed++;
	}
	return completed;
}
