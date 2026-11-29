import { CompanyInboxWorkspace } from "@/components/CompanyInboxWorkspace";
import { resolveOperatorAccess } from "../operator-access";

export const dynamic = "force-dynamic";

interface CompanySessionPageProps {
  params: Promise<{ sessionId: string }>;
}

export default async function CompanySessionPage({
  params,
}: CompanySessionPageProps) {
  const { sessionId } = await params;
  const access = await resolveOperatorAccess();

  return (
    <CompanyInboxWorkspace
      initialSessionId={sessionId}
      operatorToken={access.operatorToken}
      requiresOperatorUnlock={access.requiresOperatorUnlock}
      operatorAccessUnavailable={access.operatorAccessUnavailable}
    />
  );
}
