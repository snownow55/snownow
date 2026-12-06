import { Message } from "@/components/language-provider";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
export default function Page() {
  return (
    <Suspense fallback={<p role="status"><Message text="読み込み中…" /></p>}>
      <AuthForm mode="forgot" />
    </Suspense>
  );
}
