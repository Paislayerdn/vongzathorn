"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ModuleMap } from "./ModuleMap";
import { DotField } from "./DotField";
import { SiteHeader } from "./SiteHeader";
import { SiteFooter } from "./SiteFooter";
import styles from "@/app/page.module.css";

export function HomeExperience({ year }: { year: number }) {
	const [focused, setFocused] = useState(false);
	const interacted = useRef(false);
	const focusButton = useRef<HTMLButtonElement>(null);
	const restoreButton = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!interacted.current) return;
		(focused ? restoreButton.current : focusButton.current)?.focus({ preventScroll: true });
	}, [focused]);

	function setMapFocus(value: boolean) {
		interacted.current = true;
		setFocused(value);
	}

	return (
		<div className={styles.page}>
			<DotField />
			<SiteHeader actions={
				<>
					<Link href="/account">Account</Link>
					{focused && (
						<button ref={restoreButton} className={styles.restore} type="button" onClick={() => setMapFocus(false)}>
							Show introduction
						</button>
					)}
				</>
			} />

			<main className={`${styles.main} ${focused ? styles.focused : ""}`}>
				<div className={styles.introWrap} inert={focused}>
					<section className={styles.intro} aria-labelledby="page-title">
						<div className={styles.eyebrow}><span /> Personal portfolio</div>
						<h1 id="page-title">Vongzathorn<span className={styles.period}>.</span></h1>
						<p className={styles.tagline}>Shared identity, independent experiences.</p>
						<p className={styles.description}>
							A personal collection of tools and spaces, each with its own purpose.
							Explore the modules through the map.
						</p>
						<button ref={focusButton} className={styles.focusButton} type="button" onClick={() => setMapFocus(true)}>
							Focus on diamonds <span aria-hidden="true">→</span>
						</button>
					</section>
				</div>
				<div className={styles.mapSlot}>
					<ModuleMap />
				</div>
			</main>

			<SiteFooter year={year} />
		</div>
	);
}
