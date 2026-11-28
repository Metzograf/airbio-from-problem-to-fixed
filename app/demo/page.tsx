import { redirect } from "next/navigation";

interface DemoRedirectProps {
  searchParams: Promise<{ debug?: string; demo?: string; pre?: string }>;
}

export default async function DemoRedirectPage({
  searchParams,
}: DemoRedirectProps) {
  const params = await searchParams;
  const wantDebug =
    params.debug === "true" ||
    params.demo !== undefined ||
    params.pre !== undefined;
  redirect(wantDebug ? "/guest?debug=true" : "/guest");
}
