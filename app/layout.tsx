import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeSync } from "@/components/ThemeControls";
import { PortalTransitions } from "@/components/PortalTransitions";
import { themeBootstrap } from "@/core/theme";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
	title: {
		default: "Vongzathorn | VVA",
		template: "%s | VVA",
	},
	description: "Vongzathorn's personal portfolio of independent tools and experiences.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
	return (
		<html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable}`}>
			<head><script dangerouslySetInnerHTML={{ __html: themeBootstrap }} /></head>
			<body>
				<ThemeSync />
				<PortalTransitions>
					<div className="siteContent">{children}</div>
				</PortalTransitions>
			</body>
		</html>
	);
}
