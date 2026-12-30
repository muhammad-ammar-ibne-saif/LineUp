import Link from "next/link";
import { SignOut } from "@/components/shell-controls";
import { buttonClass } from "@/components/ui";

const REASONS: Record<string, [title: string, text: string]> = {
  workspace_pending: ["Waiting for approval", "Your workspace is being checked. You can sign in as soon as it is approved."],
  workspace_suspended: ["Workspace suspended", "Your data is safe. Contact the platform team to restore access."],
  feature_off: ["Not in your plan", "Your call center's plan does not include this. Your owner can ask the platform team to add it."],
  workspace_closed: ["Workspace closed", "This workspace is no longer in use."],
};

export default async function Unavailable({ searchParams }: PageProps<"/unavailable">) {
  const { reason } = await searchParams;
  const [title, text] = REASONS[String(reason)] ?? ["No access", "Your role does not include this page. Ask your manager if you need it."];
  return (
    <main className="mx-auto grid min-h-[70dvh] max-w-md content-center gap-3 px-4">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-muted">{text}</p>
      <div className="mt-3 flex gap-2">
        {!String(reason).startsWith("workspace_") && <Link href="/" className={buttonClass()}>Go back</Link>}
        <SignOut />
      </div>
    </main>
  );
}
