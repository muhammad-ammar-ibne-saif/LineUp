import { z } from "zod";
import type { FeatureKey, Permission } from "./access.js";
import { PERMISSION_KEYS } from "./access.js";
import { emailSchema, idSchema, nameSchema, passwordSchema, timezoneSchema, type Currency, type Market } from "./common.js";
import type { InvoiceRow, TenantStatus } from "./platform.js";

export const inviteMemberSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  roleId: idSchema,
  teamId: idSchema.nullable(),
});
export type InviteMember = z.infer<typeof inviteMemberSchema>;

export const updateMemberSchema = z
  .object({
    roleId: idSchema,
    teamId: idSchema.nullable(),
    status: z.enum(["active", "suspended"]),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");
export type UpdateMember = z.infer<typeof updateMemberSchema>;

export const acceptInvitationSchema = z.object({
  name: nameSchema,
  password: passwordSchema,
});
export type AcceptInvitation = z.infer<typeof acceptInvitationSchema>;

export const invitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const saveTeamSchema = z.object({ name: nameSchema });
export type SaveTeam = z.infer<typeof saveTeamSchema>;

export const setRolePermissionsSchema = z.object({
  permissions: z.array(z.enum(PERMISSION_KEYS)).max(PERMISSION_KEYS.length),
});
export type SetRolePermissions = z.infer<typeof setRolePermissionsSchema>;

export const updateSettingsSchema = z.object({
  name: nameSchema,
  timezone: timezoneSchema,
  requireTwoFactor: z.boolean(),
});
export type UpdateSettings = z.infer<typeof updateSettingsSchema>;

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  market: Market;
  timezone: string;
  status: TenantStatus;
  requireTwoFactor: boolean;
  features: FeatureKey[];
  viewer: { membershipId: string | null; role: string; permissions: Permission[]; support: boolean };
  support: { adminName: string; reason: string; expiresAt: string } | null;
}

export interface WorkspaceOverview {
  seats: number;
  seatsUsed: number;
  pendingInvitations: number;
  withoutTwoFactor: number;
  teams: { id: string; name: string; members: number }[];
  features: { key: FeatureKey; enabled: boolean }[];
}

export type MemberStatus = "active" | "suspended";

export interface Member {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  teamId: string | null;
  teamName: string | null;
  status: MemberStatus;
  twoFactorEnabled: boolean;
}

export interface Invitation {
  id: string;
  name: string;
  email: string;
  roleName: string;
  expiresAt: string;
  expired: boolean;
}

export interface Role {
  id: string;
  key: string;
  name: string;
  members: number;
  permissions: Permission[];
}

export interface Team {
  id: string;
  name: string;
  members: number;
}

export interface MemberDirectory {
  members: Member[];
  invitations: Invitation[];
  roles: Role[];
  teams: Team[];
  seats: number;
}

export interface WorkspaceBilling {
  planName: string;
  currency: Currency;
  seats: number;
  monthlyMinor: number;
  creditMinor: number;
  invoices: Omit<InvoiceRow, "tenantId" | "tenantName">[];
}

export interface InvitationPreview {
  workspaceName: string;
  email: string;
  name: string;
  roleName: string;
  /** The person already has an account, so they sign in instead of choosing a password. */
  hasAccount: boolean;
}
