"use client";

import { useRouter } from "next/navigation";
import { updateSettingsSchema, type Workspace } from "@callcenter/contracts";
import { useAnnounce } from "@/components/action";
import { ActionForm, Check, Field, Select, text } from "@/components/form";
import { timezoneOptions } from "./tenant-actions";

export function WorkspaceSettings({ workspace }: { workspace: Workspace }) {
  const router = useRouter();
  const announce = useAnnounce();
  return (
    <ActionForm
      className="max-w-lg"
      method="PUT"
      path={`/workspaces/${workspace.slug}/settings`}
      schema={updateSettingsSchema}
      read={(form) => ({ name: text(form, "name"), timezone: text(form, "timezone"), requireTwoFactor: form.has("requireTwoFactor") })}
      submitLabel="Save settings"
      onDone={() => {
        announce("Settings saved");
        router.refresh();
      }}
    >
      <Field name="name" label="Company name" defaultValue={workspace.name} />
      <Select name="timezone" label="Timezone" options={timezoneOptions} defaultValue={workspace.timezone} />
      <Check
        name="requireTwoFactor"
        label="Require two-factor sign-in"
        hint="People without it must set it up before they can continue. Strongly recommended."
        defaultChecked={workspace.requireTwoFactor}
      />
    </ActionForm>
  );
}
