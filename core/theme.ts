export const THEME_STORAGE_KEY = "vva-theme";

export const themeBootstrap = `(() => {
	let theme;
	try { theme = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}); } catch {}
	if (theme !== "light" && theme !== "dark") {
		theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
	}
	document.documentElement.dataset.theme = theme;
})();`;
