import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import './globals.css';
import { Navbar } from './components/Navbar';
import { ThemeProvider } from './components/ThemeProvider';
import { MotionProvider, motionBootScript } from './components/Motion';
import { WaterFX } from './components/WaterFX';
import { WaterSurface } from './components/WaterSurface';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
const siteUrl = 'https://jaydev-27.github.io/Synthid-remover/';

export const metadata: Metadata = {
  metadataBase: new URL('https://jaydev-27.github.io'),
  title: 'SynthID Remover — Clean AI media, privately, in your browser',
  description:
    'Remove visible Gemini sparkle badges and video watermarks, purge C2PA Content Credentials and neutralize SynthID signals. Images, GIFs and video, processed 100% locally.',
  keywords: ['AI watermark remover', 'SynthID Remover', 'C2PA Content Credentials', 'Gemini watermark remover', 'EXIF stripper'],
  icons: {
    icon: `${basePath}/icon.svg`,
    shortcut: `${basePath}/icon.svg`,
    apple: `${basePath}/icon.svg`,
  },
  openGraph: {
    title: 'SynthID Remover',
    description: 'Clean AI media, privately, in your browser. Nothing is uploaded.',
    url: siteUrl,
    images: [{ url: `${basePath}/media/og.jpg`, width: 1200, height: 630 }],
    type: 'website',
  },
  twitter: { card: 'summary_large_image', images: [`${basePath}/media/og.jpg`] },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
    { media: '(prefers-color-scheme: light)', color: '#fbfbfd' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className="scroll-smooth">
      <head>
        <script dangerouslySetInnerHTML={{ __html: motionBootScript }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="flex min-h-screen flex-col">
        <a href="#main" className="skip-link">Skip to content</a>
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} disableTransitionOnChange>
          <MotionProvider />
          <WaterFX />
          <WaterSurface />
          <Navbar />
          <main id="main" className="flex-1">{children}</main>

          <footer className="bg-surface text-[12px] leading-[1.6] text-muted">
            <div className="shell py-10">
              <p className="max-w-3xl">
                SynthID Remover runs entirely in your browser. Files are read into local memory, processed, and handed
                back to you; nothing is uploaded. Use it responsibly, on media you own or have permission to modify.
              </p>
              <div className="mt-6 flex flex-col gap-4 border-t border-hairline pt-6 sm:flex-row sm:items-center sm:justify-between">
                <p>Open source · MIT licensed · Free, with no account.</p>
                <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
                  <a href={`${basePath}/#workspace`} className="hover:text-ink hover:underline">Workspace</a>
                  <a href={`${basePath}/#faq`} className="hover:text-ink hover:underline">FAQ</a>
                  <Link href="/dashboard" className="hover:text-ink hover:underline">History</Link>
                  <a href="https://github.com/JayDev-27/Synthid-remover" target="_blank" rel="noopener noreferrer" className="hover:text-ink hover:underline">
                    GitHub
                  </a>
                </nav>
              </div>
            </div>
          </footer>
        </ThemeProvider>
      </body>
    </html>
  );
}
