import crypto from "node:crypto";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

interface GuestIndexProps {
  searchParams: Promise<{ debug?: string; demo?: string }>;
}

export default async function GuestIndexPage({
  searchParams,
}: GuestIndexProps) {
  const params = await searchParams;
  const sessionId = `s-${crypto.randomUUID()}`;
  const wantDebug = params.debug === "true" || params.demo !== undefined;
  redirect(
    wantDebug ? `/guest/${sessionId}?debug=true` : `/guest/${sessionId}`
  );
}
