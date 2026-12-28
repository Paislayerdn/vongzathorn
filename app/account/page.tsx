import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { SiteHeader } from "@/components/SiteHeader";
import { logout, setDisplayName } from "@/core/auth/actions";
import { pageIdentity } from "@/core/auth/session";
import { rows } from "@/core/auth/supabase";
import type { Profile } from "@/core/auth/types";
import styles from "./account.module.css";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
	const { identity, token } = await pageIdentity();
	if (identity.password_change_required) redirect("/account/password");
	const [[profile], settings, access] = await Promise.all([
		rows<Profile>(`profiles?id=eq.${identity.user_id}&select=id,username,display_name,role,disabled,password_change_required`, token),
		rows<{ visible: boolean }>("module_settings?module_key=eq.timekeeper&select=visible", token),
		rows<{ allowed: boolean }>(`module_access?user_id=eq.${identity.user_id}&module_key=eq.timekeeper&select=allowed`, token),
	]);
	if (!profile) redirect("/login");
	const showTimekeeper = settings[0]?.visible && (identity.role === "owner" || access[0]?.allowed);
	return (
		<div className={styles.page}>
			<SiteHeader />
			<main className={styles.content}>
				<h1>Account</h1>
				<p>Signed in as {profile.username} · {identity.role}</p>
				<section className={styles.section}>
					<h2>Profile</h2>
					<ActionForm action={setDisplayName} submit="Save display name">
						<label>Display name<input name="displayName" defaultValue={profile.display_name} required maxLength={120} /></label>
					</ActionForm>
				</section>
				<nav className={styles.nav}>
					<Link href="/account/password">Change password</Link>
					{identity.role !== "user" && <Link href="/account/admin">Account administration</Link>}
					{showTimekeeper && <Link href="/timekeeper">Timekeeper</Link>}
					<Link href="/">Hub</Link>
					<form action={logout}><button className={styles.button}>Sign out</button></form>
				</nav>
			</main>
		</div>
	);
}
