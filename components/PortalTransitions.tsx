"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import styles from "./PortalTransitions.module.css";

type Portal = {
	href: string;
	pathname: string;
	fromPath: string | null;
	image: string;
	color: string;
	rect: DOMRect;
	filter: string;
};

type PortalOptions = Pick<Portal, "href" | "image" | "color">;
type StartPortal = (options: PortalOptions, source: HTMLAnchorElement) => boolean;
const PortalContext = createContext<StartPortal | null>(null);

export function PortalTransitions({ children }: { children: ReactNode }) {
	const router = useRouter();
	const pathname = usePathname();
	const [portal, setPortal] = useState<Portal | null>(null);
	const layer = useRef<HTMLDivElement>(null);
	const shape = useRef<HTMLDivElement>(null);
	const picture = useRef<HTMLDivElement>(null);
	const busy = useRef(false);
	const destinationReady = useRef<(() => void) | null>(null);

	const start: StartPortal = (options, source) => {
		if (busy.current) return true;
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
				typeof source.animate !== "function" ||
				new URL(options.href, window.location.href).pathname === pathname) return false;

		const rect = source.getBoundingClientRect();
		if (!rect.width) return false;
		const image = source.querySelector("img");
		busy.current = true;
		setPortal({
			...options,
			pathname: new URL(options.href, window.location.href).pathname,
			fromPath: pathname,
			rect,
			filter: image ? getComputedStyle(image).filter : "none",
		});
		return true;
	};

	useEffect(() => {
		if (!portal || !shape.current || !picture.current || !layer.current) return;
		const currentPortal = portal;
		const shapeElement = shape.current;
		const pictureElement = picture.current;
		const layerElement = layer.current;
		const animations: Animation[] = [];
		let cancelled = false;
		let timeout: ReturnType<typeof setTimeout> | undefined;

		// The top layer also sits above fixed headers and their stacking contexts.
		if (typeof layerElement.showPopover === "function") {
			try {
				layerElement.showPopover();
			} catch {
				layerElement.removeAttribute("popover");
			}
		}

		async function expand() {
			timeout = setTimeout(() => setPortal(null), 15000);
			shapeElement.style.visibility = "visible";

			const width = document.documentElement.clientWidth;
			const height = window.innerHeight;
			// A diamond with this diagonal covers every corner, with room to spare.
			const side = width + height + 96;
			const scale = side / currentPortal.rect.width;
			const x = (width - side) / 2 - currentPortal.rect.left;
			const y = (height - side) / 2 - currentPortal.rect.top;
			const colorOffset = Math.min(1, 1 / Math.max(1, scale - 1));
			const grow = shapeElement.animate(
				[
					{ transform: "translate(0, 0) scale(1)" },
					{ transform: `translate(${x}px, ${y}px) scale(${scale})` },
				],
				{ duration: 700, easing: "cubic-bezier(.65, 0, .2, 1)", fill: "forwards" },
			);
			// The picture is fully blended into its average color at 2× its original size.
			const fade = pictureElement.animate([
				{ opacity: 1, offset: 0 },
				{ opacity: 0, offset: colorOffset },
				{ opacity: 0, offset: 1 },
			], {
				duration: 700, easing: "cubic-bezier(.65, 0, .2, 1)", fill: "forwards",
			});
			animations.push(grow, fade);
			await Promise.all([grow.finished, fade.finished]);
			if (cancelled) return;

			// Keep the fully covering diamond in place until the destination commits.
			const ready = new Promise<void>((resolve) => { destinationReady.current = resolve; });
			router.push(currentPortal.href);
			await ready;
			if (cancelled) return;
			clearTimeout(timeout);
			const reveal = layerElement.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: 480, easing: "ease-out", fill: "forwards",
			});
			animations.push(reveal);
			await reveal.finished;
			if (!cancelled) setPortal(null);
		}

		void expand().catch(() => {
			if (!cancelled) {
				setPortal(null);
			}
		});
		return () => {
			cancelled = true;
			destinationReady.current?.();
			destinationReady.current = null;
			busy.current = false;
			animations.forEach((animation) => animation.cancel());
			clearTimeout(timeout);
			if (typeof layerElement.hidePopover === "function") {
				try { layerElement.hidePopover(); } catch {}
			}
		};
	}, [portal, router]);

	useEffect(() => {
		if (!portal || pathname === portal.fromPath) return;
		if (pathname === portal.pathname) {
			destinationReady.current?.();
			return;
		}
		const frame = requestAnimationFrame(() => setPortal(null));
		return () => cancelAnimationFrame(frame);
	}, [pathname, portal]);

	return (
		<PortalContext.Provider value={start}>
			{children}
			{portal && createPortal(
				<div ref={layer} className={styles.layer} popover="manual" aria-hidden="true">
					<div
						ref={shape}
						className={styles.shape}
						style={{ left: portal.rect.left, top: portal.rect.top, width: portal.rect.width, height: portal.rect.height, backgroundColor: portal.color }}
					>
						<div ref={picture} className={styles.picture} style={{ backgroundImage: `url("${portal.image}")`, filter: portal.filter }} />
					</div>
				</div>,
				document.body,
			)}
		</PortalContext.Provider>
	);
}

export function PortalLink({ href, image, color, label, className, style, children }: PortalOptions & {
	label: string;
	className?: string;
	style?: CSSProperties;
	children: ReactNode;
}) {
	const start = useContext(PortalContext);
	const link = useRef<HTMLAnchorElement>(null);
	return (
		<Link
			ref={link}
			href={href}
			className={className}
			style={style}
			aria-label={label}
			onNavigate={(event) => {
				if (link.current && start?.({ href, image, color }, link.current)) event.preventDefault();
			}}
		>
			{children}
		</Link>
	);
}
