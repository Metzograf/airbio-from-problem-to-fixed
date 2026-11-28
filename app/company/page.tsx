import { cookies } from "next/headers";
import { CompanyInboxWorkspace } from "@/components/CompanyInboxWorkspace";
import {
  constantTimeMatches,
  isOperatorSecretConfigured,
  issueServerOperatorToken,
  OPERATOR_SESSION_COOKIE,
} from "@/lib/operator-auth";

export const dynamic = "force-dynamic";

export default async function CompanyPage() {
  const expectedToken = issueServerOperatorToken();
  if (!isOperatorSecretConfigured()) {
    return <CompanyInboxWorkspace operatorToken={expectedToken} />;
  }

  const cookieStore = await cookies();
  const existing = cookieStore.get(OPERATOR_SESSION_COOKIE)?.value ?? "";
  const unlocked = constantTimeMatches(existing, expectedToken);

  return (
    <CompanyInboxWorkspace
      operatorToken={unlocked ? expectedToken : undefined}
      requiresOperatorUnlock={!unlocked}
    />
  );
}
