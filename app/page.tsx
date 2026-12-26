import { HomeExperience } from "@/components/HomeExperience";

export default function Home() {
	return <HomeExperience year={new Date().getFullYear()} />;
}
