import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Arbio Concierge",
  description: "Mobile-first live concierge chat grounded in Arbio operations.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function DemoLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <>{children}</>;
}
