import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { SiteHeader } from "@/components/SiteHeader";
import { changePassword, logout } from "@/core/auth/actions";
import { pageIdentity } from "@/core/auth/session";
import styles from "../account.module.css";

export const metadata: Metadata = { title: "Change password" };

export default async function PasswordPage() {
	const { identity } = await pageIdentity();
	return (
		<div className={styles.page}>
			<SiteHeader />
			<main className={styles.content}>
				<h1>Change password</h1>
				{identity.password_change_required && <p>Change your initial password to access VVA.</p>}
				<ActionForm action={changePassword} submit="Change password">
					<label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
					<label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={12} required /></label>
					<label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" required /></label>
				</ActionForm>
				<nav className={styles.nav}>
					{!identity.password_change_required && <Link href="/account">Account</Link>}
					<form action={logout}><button className={styles.button}>Sign out</button></form>
				</nav>
			</main>
		</div>
	);
}
