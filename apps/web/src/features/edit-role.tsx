"use client";

import { PERMISSION_KEYS, PERMISSIONS, setRolePermissionsSchema, type Permission, type Role } from "@callcenter/contracts";
import { ActionDialog } from "@/components/action";
import { Check } from "@/components/form";

export function EditRole({ at, role, own }: { at: string; role: Role; own: Permission[] }) {
  /** Disabled boxes are not submitted, so what they already grant is added back. */
  const locked = (key: Permission) => key === "workspace.read" || !own.includes(key);
  const kept = role.permissions.filter(locked);
  return (
    <ActionDialog
      trigger="Edit"
      look="quiet"
      title={`${role.name} access`}
      description="Changes apply at once to everyone with this role. You can only change access that you have yourself."
      method="PUT"
      path={`${at}/roles/${role.id}/permissions`}
      schema={setRolePermissionsSchema}
      read={(form) => ({ permissions: [...kept, ...form.getAll("permissions")] })}
      submitLabel="Save"
      done="Role saved"
    >
      <div>
        {PERMISSION_KEYS.map((key) => (
          <Check key={key} name="permissions" value={key} label={PERMISSIONS[key]} defaultChecked={role.permissions.includes(key)} disabled={locked(key)} />
        ))}
      </div>
    </ActionDialog>
  );
}
