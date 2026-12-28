"use client";

import { useActionState, type ReactNode } from "react";
import type { ActionResult } from "@/core/auth/types";
import styles from "@/app/account/account.module.css";

export function ActionForm({ action, children, submit }: {
	action: (state: ActionResult, data: FormData) => Promise<ActionResult>;
	children: ReactNode;
	submit: string;
}) {
	const [state, formAction, pending] = useActionState(action, {});
	return (
		<form action={formAction} className={styles.form}>
			{children}
			<button type="submit" disabled={pending}>{pending ? "Working…" : submit}</button>
			{state.error && <p role="alert" className={styles.error}>{state.error}</p>}
			{state.message && <p role="status">{state.message}</p>}
			{state.initialPassword && <code className={styles.secret}>{state.initialPassword}</code>}
		</form>
	);
}
