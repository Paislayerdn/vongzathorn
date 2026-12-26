"use client";

import { useEffect, useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY } from "@/core/theme";
import styles from "./ThemeControls.module.css";

type Theme = "light" | "dark";

function readTheme(): Theme {
	return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function storedTheme() {
	try {
		const theme = localStorage.getItem(THEME_STORAGE_KEY);
		return theme === "light" || theme === "dark" ? theme : null;
	} catch {
		return null;
	}
}

function applyTheme(theme: Theme) {
	document.documentElement.dataset.theme = theme;
	window.dispatchEvent(new Event("vva-theme-change"));
}

function subscribe(callback: () => void) {
	window.addEventListener("vva-theme-change", callback);
	return () => window.removeEventListener("vva-theme-change", callback);
}

export function ThemeSync() {
	useEffect(() => {
		const preference = window.matchMedia("(prefers-color-scheme: dark)");
		function syncSystem() {
			if (!storedTheme()) applyTheme(preference.matches ? "dark" : "light");
		}
		function syncStorage(event: StorageEvent) {
			if (event.key === THEME_STORAGE_KEY || event.key === null) {
				const saved = storedTheme();
				applyTheme(saved === "dark" || saved === "light" ? saved : preference.matches ? "dark" : "light");
			}
		}
		preference.addEventListener("change", syncSystem);
		window.addEventListener("storage", syncStorage);
		syncSystem();
		return () => {
			preference.removeEventListener("change", syncSystem);
			window.removeEventListener("storage", syncStorage);
		};
	}, []);
	return null;
}

export function ThemeToggle() {
	const theme = useSyncExternalStore(subscribe, readTheme, () => "light" as const);
	const next = theme === "dark" ? "light" : "dark";

	function toggle() {
		try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch {}
		applyTheme(next);
	}

	return (
		<button className={styles.toggle} type="button" onClick={toggle} aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}>
			{theme === "dark" ? (
				<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
					<circle cx="12" cy="12" r="4" />
					<path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19" />
				</svg>
			) : (
				<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
					<path d="M20 15.2A8.6 8.6 0 0 1 8.8 4a8.6 8.6 0 1 0 11.2 11.2Z" />
				</svg>
			)}
		</button>
	);
}
