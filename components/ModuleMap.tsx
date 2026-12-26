import Image from "next/image";
import { PortalLink } from "./PortalTransitions";
import styles from "./ModuleMap.module.css";

const MAP_WIDTH = 560;
const MAP_HEIGHT = 520;
const TILE_SIZE = 210;
const TEMPORARY_DESTINATION = "/timekeeper";

const tiles = [
	{ x: 168, y: 148, name: "L2D", image: "l2d.jpg", color: "#7894a4" },
	{ x: 392, y: 148, name: "Artworks", image: "artworks.png", color: "#875f5e" },
	{ x: 168, y: 372, name: "Games", image: "games.png", color: "#d2dddb" },
	{ x: 392, y: 372, name: "Default", image: "default.png", color: "#252525" },
	{ x: 280, y: 260, name: "Timekeeper", image: "timekeeper.jpg", color: "#aaa7a0" },
] as const;

export function ModuleMap() {
	return (
		<section className={styles.map} aria-label="Modules">
			<div className={styles.board} style={{ aspectRatio: `${MAP_WIDTH} / ${MAP_HEIGHT}` }}>
				{tiles.map((tile) => {
					const position = {
						left: `${(tile.x - TILE_SIZE / 2) / MAP_WIDTH * 100}%`,
						top: `${(tile.y - TILE_SIZE / 2) / MAP_HEIGHT * 100}%`,
						width: `${TILE_SIZE / MAP_WIDTH * 100}%`,
					};
					const content = (
						<>
							<span className={styles.imageWrap}>
								<Image
									src={`/images/modules/${tile.image}`}
									alt=""
									fill
									sizes="(max-width: 800px) 38vw, 290px"
									className={styles.image}
								/>
							</span>
							<span className={styles.shade} />
							<span className={styles.label}>
								{tile.name}<span aria-hidden="true"> ↗</span>
							</span>
							<svg className={styles.edge} viewBox="0 0 100 100" aria-hidden="true">
								<path d="M50 1 99 50 50 99 1 50Z" vectorEffect="non-scaling-stroke" />
							</svg>
						</>
					);
					return (
						<PortalLink key={tile.name} href={TEMPORARY_DESTINATION} image={`/images/modules/${tile.image}`} color={tile.color}
							className={`${styles.tile} ${styles.active}`} style={position} label={`Open ${tile.name} portal to Timekeeper`}>
							{content}
						</PortalLink>
					);
				})}
			</div>
		</section>
	);
}
