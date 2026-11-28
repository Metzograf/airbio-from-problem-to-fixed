import { cookies } from "next/headers";
import { CompanyInboxWorkspace } from "@/components/CompanyInboxWorkspace";
import {
  constantTimeMatches,
  isOperatorSecretConfigured,
  issueServerOperatorToken,
  OPERATOR_SESSION_COOKIE,
} from "@/lib/operator-auth";

export const dynamic = "force-dynamic";

interface CompanySessionPageProps {
  params: Promise<{ sessionId: string }>;
}

export default async function CompanySessionPage({
  params,
}: CompanySessionPageProps) {
  const { sessionId } = await params;
  const expectedToken = issueServerOperatorToken();

  if (!isOperatorSecretConfigured()) {
    return (
      <CompanyInboxWorkspace
        initialSessionId={sessionId}
        operatorToken={expectedToken}
      />
    );
  }

  const cookieStore = await cookies();
  const existing = cookieStore.get(OPERATOR_SESSION_COOKIE)?.value ?? "";
  const unlocked = constantTimeMatches(existing, expectedToken);

  return (
    <CompanyInboxWorkspace
      initialSessionId={sessionId}
      operatorToken={unlocked ? expectedToken : undefined}
      requiresOperatorUnlock={!unlocked}
    />
  );
}
