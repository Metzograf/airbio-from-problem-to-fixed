import { redirect } from "next/navigation";
import { findCaseIdWithConversation } from "@/lib/data";
import { createGuestSessionId } from "@/components/demo/guest-session-id";

export const dynamic = "force-dynamic";

interface DemoRedirectProps {
  searchParams: Promise<{
    debug?: string;
    demo?: string;
    pre?: string;
    case?: string;
  }>;
}

/**
 * `/demo` was the single-session mobile chat. It now forwards to the
 * session-based guest chat. Old links keep working:
 * - `/demo` -> `/guest` (apartment list, then a live session from Support)
 * - `/demo?demo` or `?pre` or `?debug=true` -> live session with the scripted
 *   guest message panel
 * - `/demo?case=Sxx` -> live session with the panel preset to that case.
 *   Unknown case ids fall back to the default panel instead of failing.
 */
export default async function DemoRedirectPage({
  searchParams,
}: DemoRedirectProps) {
  const params = await searchParams;
  const caseId = params.case ? findCaseIdWithConversation(params.case) : null;
  if (caseId) {
    const sessionId = createGuestSessionId();
    redirect(
      `/guest/${sessionId}?debug=true&debugCase=${encodeURIComponent(caseId)}`
    );
  }
  const wantDebug =
    params.debug === "true" ||
    params.demo !== undefined ||
    params.pre !== undefined;
  redirect(wantDebug ? "/guest?debug=true" : "/guest");
}
