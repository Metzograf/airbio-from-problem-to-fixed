import { redirect } from "next/navigation";

interface HomePageProps {
  searchParams: Promise<{ case?: string }>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const caseId = params.case?.trim() || "S01";
  redirect(`/guest?case=${encodeURIComponent(caseId)}`);
}
