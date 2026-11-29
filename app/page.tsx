import { redirect } from "next/navigation";

interface HomePageProps {
  searchParams: Promise<{ case?: string }>;
}

/**
 * `/` opens the predefined S01 case in the guest simulator. It is the fully
 * scripted, data-grounded case and runs without any API key, so the start
 * page always works. The live session flow starts at bare `/guest`.
 */
export default async function HomePage({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const caseId = params.case?.trim() || "S01";
  redirect(`/guest?case=${encodeURIComponent(caseId)}`);
}
