import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Arbio Guest Chat",
  description:
    "Mobile-first Arbio guest chat with text, photo upload, voice-to-text, and guided follow-up checks.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function GuestLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
