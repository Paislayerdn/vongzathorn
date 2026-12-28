export type Role = "owner" | "admin" | "user";
export type ModuleKey = "timekeeper" | "gallery" | "novel" | "l2d";
export type Identity = { user_id: string; role: Role; password_change_required: boolean };
export type Profile = {
	id: string;
	username: string;
	display_name: string;
	role: Role;
	disabled: boolean;
	password_change_required: boolean;
};
export type ActionResult = { error?: string; message?: string; initialPassword?: string };

export const moduleKeys: readonly ModuleKey[] = ["timekeeper", "gallery", "novel", "l2d"];
