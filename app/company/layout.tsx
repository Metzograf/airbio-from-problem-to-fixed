import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Arbio Pingpong",
  description:
    "Arbio operations inbox for coordinating guest problems across teams from first report to confirmed fix.",
};

export default function CompanyLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
