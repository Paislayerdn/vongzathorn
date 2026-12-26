import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import styles from "./page.module.css";

export const metadata: Metadata = {
	title: "Timekeeper",
};

export default function TimekeeperPage() {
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
