import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import LoadingBar from "@/components/LoadingBar";
import InstallPromptCapture from "@/components/InstallPromptCapture";
import ScrollAnimations from "@/components/ScrollAnimations";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TOTT - Watch Movies & Web Series",
  description: "TOTT is your ultimate destination for Movies, Web Series, Anime, and more.",
  applicationName: "TOTT",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icon.png",
    apple: "/icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "TOTT",
    statusBarStyle: "black-translucent",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: "#000000",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* Capture the install prompt the moment the browser fires it, before
            React hydrates. Streamed via useServerInsertedHTML so React never
            renders a raw <script> tag in the component tree. */}
        <InstallPromptCapture />
        <LoadingBar />
        <ScrollAnimations />
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
