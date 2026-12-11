import type { Metadata } from "next";
import "./globals.css";
import { AppProviders } from "@/components/providers/app-providers";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  title: {
    default: "Techno - All Car Service",
    template: "%s | Techno - All Car Service",
  },
  description: "Techno all car service workshop management.",
  applicationName: "Techno - All Car Service",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: "/brand-icon.svg",
  },
  openGraph: {
    type: "website",
    siteName: "Techno - All Car Service",
    title: "Techno - All Car Service",
    description: "Techno all car service workshop management.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="h-full antialiased"
    >
      <body className="min-h-full bg-app-bg text-app-fg">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
