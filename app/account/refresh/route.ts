import { NextResponse } from "next/server";
import { clearSession, renewSession } from "@/core/auth/session";

export async function GET(request: Request) {
	const renewed = await renewSession();
	if (!renewed) await clearSession();
	const response = NextResponse.redirect(new URL(renewed ? "/account" : "/login", request.url));
	response.headers.set("Cache-Control", "no-store");
	return response;
}
