import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { pageIdentity } from "@/core/auth/session";
import { rows } from "@/core/auth/supabase";
import styles from "./page.module.css";

export const metadata: Metadata = {
	title: "Timekeeper",
};

export default async function TimekeeperPage() {
	const { identity, token } = await pageIdentity();
	if (identity.password_change_required) redirect("/account/password");
	if (identity.role !== "owner") {
		const access = await rows<{ allowed: boolean }>(`module_access?user_id=eq.${identity.user_id}&module_key=eq.timekeeper&select=allowed`, token);
		if (!access[0]?.allowed) redirect("/account");
	}
	return (
		<div className={styles.page}>
			<SiteHeader leading={<Link href="/" className={styles.back}>← Back to Hub</Link>} />
			<main className={styles.content}>
				<h1>Timekeeper<span>.</span></h1>
				<p>This module is being prepared. Check back when it opens.</p>
			</main>
			<SiteFooter year={new Date().getFullYear()} />
		</div>
	);
}
