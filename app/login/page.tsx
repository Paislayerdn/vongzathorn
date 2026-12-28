import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { SiteHeader } from "@/components/SiteHeader";
import { login } from "@/core/auth/actions";
import styles from "@/app/account/account.module.css";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
	return (
		<div className={styles.page}>
			<SiteHeader />
			<main className={styles.content}>
				<h1>Sign in</h1>
				<p>Use your VVA username and password.</p>
				<ActionForm action={login} submit="Sign in">
					<label>Username<input name="username" autoComplete="username" required maxLength={64} /></label>
					<label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={72} /></label>
				</ActionForm>
				<Link href="/">Back to hub</Link>
			</main>
			</div>
	);
}
