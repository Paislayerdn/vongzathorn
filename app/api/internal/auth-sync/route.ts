import { createHash, timingSafeEqual } from "node:crypto";
import { syncAuthAccounts } from "@/core/auth/sync";

export async function POST(request: Request) {
	const secret = process.env.CRON_SECRET;
	const provided = request.headers.get("authorization") ?? "";
	const digest = (value: string) => createHash("sha256").update(value).digest();
	if (!secret || !timingSafeEqual(digest(provided), digest(`Bearer ${secret}`))) {
		return new Response(null, { status: 401 });
	}
	try {
		return Response.json({ completed: await syncAuthAccounts() }, { headers: { "Cache-Control": "no-store" } });
	} catch {
		return new Response(null, { status: 503 });
	}
}
