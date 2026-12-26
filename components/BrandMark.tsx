import Image from "next/image";
import mark from "@/app/icon.svg";

export function BrandMark() {
	return <Image src={mark} alt="" width={40} height={40} unoptimized />;
}
