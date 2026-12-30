import type { Metadata } from "next";
import { ForgotForm } from "@/features/auth-forms";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPassword() {
  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight">Reset your password</h1>
      <ForgotForm />
    </>
  );
}
