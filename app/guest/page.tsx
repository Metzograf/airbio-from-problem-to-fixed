import { listCasesWithConversations, loadGuestCaseBundle } from "@/lib/data";
import { AppShell } from "@/components/AppShell";
import { GuestChatWorkspace } from "@/components/GuestChatWorkspace";

interface GuestPageProps {
  searchParams: Promise<{ case?: string }>;
}

export default async function GuestPage({ searchParams }: GuestPageProps) {
  const params = await searchParams;
  const cases = listCasesWithConversations();
  const requested = params.case?.trim().toUpperCase() || "S01";
  const selectedCase = cases.find((c) => c.id === requested) ?? cases[0];
  const bundle = loadGuestCaseBundle(selectedCase.id);

  return (
    <AppShell cases={cases} selectedCaseId={bundle.caseId}>
      <GuestChatWorkspace key={bundle.caseId} bundle={bundle} />
    </AppShell>
  );
}
