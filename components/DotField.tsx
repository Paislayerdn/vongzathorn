"use client";

import { useEffect, useRef } from "react";
import styles from "./DotField.module.css";

const SPACING = 16;
const RADIUS = 105;
const DOT_DIAMETER = 3;
const BASE_SIZE = DOT_DIAMETER / 2;
const GROWTH = 4;
const FAR_OPACITY = .1;
const NEAR_OPACITY = .7;

export function DotField() {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		const context = canvas?.getContext("2d");
		if (!canvas || !context) return;

		const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
		let width = 0;
		let height = 0;
		let columns = 0;
		let radii = new Float32Array(0);
		let pointerX = -1000;
		let pointerY = -1000;
		let frame = 0;

		function draw() {
			if (!canvas || !context) return;
			frame = 0;
			context.clearRect(0, 0, width, height);
			context.fillStyle = getComputedStyle(canvas).color;
			const restingDots = new Path2D();
			let moving = false;
			for (let i = 0; i < radii.length; i++) {
				const x = (i % columns) * SPACING + SPACING / 2;
				const y = Math.floor(i / columns) * SPACING + SPACING / 2;
				const distanceSquared = (x - pointerX) ** 2 + (y - pointerY) ** 2;
				const proximity = motion.matches || distanceSquared >= RADIUS ** 2
					? 0 : 1 - Math.sqrt(distanceSquared) / RADIUS;
				const target = BASE_SIZE + GROWTH * proximity * proximity;
				const next = radii[i] + (target - radii[i]) * .22;
				radii[i] = Math.abs(target - next) < .02 ? target : next;
				if (Math.abs(radii[i] - target) > .02) moving = true;
				const strength = Math.max(0, Math.min(1, (radii[i] - BASE_SIZE) / GROWTH));
				if (strength < .001) {
					restingDots.moveTo(x + radii[i], y);
					restingDots.arc(x, y, radii[i], 0, Math.PI * 2);
				} else {
					context.beginPath();
					context.arc(x, y, radii[i], 0, Math.PI * 2);
					context.globalAlpha = FAR_OPACITY + (NEAR_OPACITY - FAR_OPACITY) * strength;
					context.fill();
				}
			}
			context.globalAlpha = FAR_OPACITY;
			context.fill(restingDots);
			context.globalAlpha = 1;
			if (moving) frame = requestAnimationFrame(draw);
		}

		function schedule() {
			if (!frame) frame = requestAnimationFrame(draw);
		}

		function resize() {
			if (!canvas || !context) return;
			width = canvas.clientWidth;
			height = canvas.clientHeight;
			const ratio = Math.min(window.devicePixelRatio || 1, 2);
			canvas.width = Math.round(width * ratio);
			canvas.height = Math.round(height * ratio);
			context.setTransform(ratio, 0, 0, ratio, 0, 0);
			columns = Math.ceil(width / SPACING);
			radii = new Float32Array(columns * Math.ceil(height / SPACING)).fill(BASE_SIZE);
			schedule();
		}

		function move(event: PointerEvent) {
			if (event.pointerType !== "mouse" || motion.matches) return;
			pointerX = event.clientX;
			pointerY = event.clientY;
			schedule();
		}

		function leave() {
			pointerX = -1000;
			pointerY = -1000;
			schedule();
		}

		function pointerOut(event: PointerEvent) {
			if (!event.relatedTarget) leave();
		}

		resize();
		const observer = new ResizeObserver(resize);
		observer.observe(canvas);
		window.addEventListener("resize", resize);
		window.addEventListener("pointermove", move, { passive: true });
		window.addEventListener("pointerout", pointerOut);
		window.addEventListener("blur", leave);
		window.addEventListener("vva-theme-change", schedule);
		motion.addEventListener("change", leave);
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			window.removeEventListener("resize", resize);
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerout", pointerOut);
			window.removeEventListener("blur", leave);
			window.removeEventListener("vva-theme-change", schedule);
			motion.removeEventListener("change", leave);
		};
	}, []);

	return <canvas ref={canvasRef} className={styles.field} aria-hidden="true" />;
}
