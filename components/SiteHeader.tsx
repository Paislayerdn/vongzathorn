import type { ReactNode } from "react";
import { BrandMark } from "./BrandMark";
import { ThemeToggle } from "./ThemeControls";
import styles from "./SiteHeader.module.css";

export function SiteHeader({ leading, actions }: { leading?: ReactNode; actions?: ReactNode }) {
	return (
		<header className={styles.header}>
			{leading ?? (
				<div className={styles.brand}>
					<BrandMark />
					<span>vongzathorn&apos;s corner: hub</span>
				</div>
			)}
			<div className={styles.actions}>
				{actions}
				<ThemeToggle />
			</div>
		</header>
	);
}
