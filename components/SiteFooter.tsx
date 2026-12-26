import styles from "./SiteFooter.module.css";

export function SiteFooter({ year }: { year: number }) {
	return (
		<footer className={styles.footer}>
			<span>© {year} Vongzathorn</span>
			<span>Personal portfolio</span>
		</footer>
	);
}
