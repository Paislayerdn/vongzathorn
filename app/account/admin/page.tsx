import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { SiteHeader } from "@/components/SiteHeader";
import {
	adminEditProfile, createAccount, resetPassword, setPermissions, setProjectCreation,
	setVisibility, updateAccount,
} from "@/core/auth/actions";
import { pageIdentity } from "@/core/auth/session";
import { rows } from "@/core/auth/supabase";
import { moduleKeys, type ModuleKey, type Profile } from "@/core/auth/types";
import styles from "../account.module.css";

export const metadata: Metadata = { title: "Account administration" };
type Access = { user_id: string; module_key: ModuleKey; allowed: boolean };
type Visibility = { module_key: ModuleKey; visible: boolean };
type Permission = { user_id: string; permission_key: string };

export default async function AdminPage() {
	const { identity, token } = await pageIdentity();
	if (identity.password_change_required) redirect("/account/password");
	if (identity.role === "user") redirect("/account");
	const [profiles, access, visibility, permissions] = await Promise.all([
		rows<Profile>("profiles?select=id,username,display_name,role,disabled,password_change_required&order=username", token),
		rows<Access>("module_access?select=user_id,module_key,allowed", token),
		rows<Visibility>("module_settings?select=module_key,visible", token),
		identity.role === "owner" ? rows<Permission>("global_permissions?select=user_id,permission_key", token) : Promise.resolve([]),
	]);
	return (
		<div className={styles.page}>
			<SiteHeader />
			<main className={styles.content}>
				<h1>Account administration</h1>
				<nav className={styles.nav}><Link href="/account">Back to account</Link></nav>
				<section className={styles.section}>
					<h2>Create account</h2>
					<ActionForm action={createAccount} submit="Create account">
						<label>Username<input name="username" required minLength={2} maxLength={64} /></label>
						<label>Display name<input name="displayName" required maxLength={120} /></label>
						<label>Role<select name="role" defaultValue="user">
							<option value="user">User</option>
							{identity.role === "owner" && <option value="admin">Admin</option>}
						</select></label>
					</ActionForm>
				</section>
				<section className={styles.section}>
					<h2>Module visibility</h2>
					{moduleKeys.map((key) => (
						<ActionForm key={key} action={setVisibility} submit="Save visibility">
							<input type="hidden" name="module" value={key} />
							<label>{key}<select name="visible" defaultValue={String(visibility.find((v) => v.module_key === key)?.visible ?? false)}>
								<option value="true">Visible</option><option value="false">Hidden</option>
							</select></label>
						</ActionForm>
					))}
				</section>
				{profiles.map((profile) => {
					const manageable = profile.role !== "owner" && (identity.role === "owner" || profile.role === "user");
					return (
						<section className={styles.section} key={profile.id}>
							<h2>{profile.display_name}</h2>
							<p>{profile.username} · {profile.role} · {profile.disabled ? "Disabled" : "Enabled"}
								{profile.password_change_required ? " · Password change required" : ""}</p>
							{manageable && <>
								<ActionForm action={adminEditProfile} submit="Save profile">
									<input type="hidden" name="target" value={profile.id} />
									<label>Username<input name="username" defaultValue={profile.username} required maxLength={64} /></label>
									<label>Display name<input name="displayName" defaultValue={profile.display_name} required maxLength={120} /></label>
								</ActionForm>
								<ActionForm action={updateAccount} submit="Update account">
									<input type="hidden" name="target" value={profile.id} />
									<label>Role<select name="role" defaultValue={profile.role}>
										<option value="user">User</option>
										{identity.role === "owner" && <option value="admin">Admin</option>}
									</select></label>
									<label>Status<select name="disabled" defaultValue={String(profile.disabled)}>
										<option value="false">Enabled</option><option value="true">Disabled</option>
									</select></label>
								</ActionForm>
								<details>
									<summary>Module access and permissions</summary>
									{moduleKeys.map((key) => (
										<ActionForm key={key} action={setPermissions} submit="Save access">
											<input type="hidden" name="target" value={profile.id} />
											<input type="hidden" name="module" value={key} />
											<label>{key}<select name="allowed" defaultValue={String(access.some((a) =>
												a.user_id === profile.id && a.module_key === key && a.allowed))}>
												<option value="true">Allowed</option><option value="false">Denied</option>
											</select></label>
										</ActionForm>
									))}
									{identity.role === "owner" && <ActionForm action={setProjectCreation} submit="Save permission">
										<input type="hidden" name="target" value={profile.id} />
										<label>Create projects<select name="allowed" defaultValue={String(permissions.some((p) =>
											p.user_id === profile.id && p.permission_key === "create_project"))}>
											<option value="true">Allowed</option><option value="false">Denied</option>
										</select></label>
									</ActionForm>}
								</details>
								{identity.role === "owner" && profile.id !== identity.user_id && <details>
									<summary>Reset password</summary>
									<ActionForm action={resetPassword} submit="Reset password">
										<input type="hidden" name="target" value={profile.id} />
										<label>Your current password<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
									</ActionForm>
								</details>}
							</>}
						</section>
					);
				})}
			</main>
		</div>
	);
}
