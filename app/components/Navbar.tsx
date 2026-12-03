'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Moon, Sun, Github, Menu, X } from 'lucide-react';
import { useTheme } from 'next-themes';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

const links = [
  { id: 'overview', label: 'Overview' },
  { id: 'layers', label: 'How it works' },
  { id: 'specs', label: 'Specs' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'faq', label: 'FAQ' },
];

export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`brand-mark overflow-visible ${className}`}>
      <defs>
        <linearGradient id="bm" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5eead4" />
          <stop offset=".5" stopColor="#60a5fa" />
          <stop offset="1" stopColor="#c4b5fd" />
        </linearGradient>
      </defs>
      {/* Ring draws itself in, then a highlight travels around it */}
      <rect className="brand-ring" x="2.5" y="2.5" width="19" height="19" rx="5.5" pathLength={100} fill="none" stroke="url(#bm)" strokeWidth="1.8" />
      <rect className="brand-sweep" x="2.5" y="2.5" width="19" height="19" rx="5.5" pathLength={100} fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
      <g className="brand-core-wrap">
        <rect className="brand-core" x="8" y="8" width="8" height="8" rx="2" fill="url(#bm)" />
      </g>
    </svg>
  );
}

export const Navbar: React.FC = () => {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const pathname = usePathname();

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const isHome = pathname === '/' || pathname === '';

  const go = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    setOpen(false);
    if (!isHome) return;
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    window.history.replaceState(null, '', `${basePath}/#${id}`);
  };

  const iconBtn =
    'flex h-9 w-9 items-center justify-center rounded-full text-ink/80 transition-colors hover:bg-ink/10 hover:text-ink';

  return (
    <header
      className={`nav-glass fixed inset-x-0 top-0 z-50 transition-[box-shadow] duration-500 ${
        scrolled || open ? 'shadow-[0_1px_0_rgb(var(--hairline)/0.7)]' : ''
      }`}
    >
      <div className="shell flex h-[52px] items-center justify-between gap-4">
        <a href={`${basePath}/`} className="brand-link group flex items-center gap-2 rounded-lg" aria-label="SynthID Remover home">
          <BrandMark className="h-[22px] w-[22px]" />
          <span className="text-[17px] font-semibold tracking-[-0.02em] transition-opacity duration-300 group-hover:opacity-80">SynthID Remover</span>
        </a>

        <nav aria-label="Primary" className="hidden items-center gap-7 text-[13px] text-ink/80 lg:flex">
          {links.map((l) => (
            <a key={l.id} href={`${basePath}/#${l.id}`} onClick={(e) => go(e, l.id)} className="nav-link transition-colors hover:text-ink">
              {l.label}
            </a>
          ))}
          <Link href="/dashboard" className="nav-link transition-colors hover:text-ink">History</Link>
        </nav>

        <div className="flex items-center gap-1">
          <a
            href="https://github.com/JayDev-27/Synthid-remover"
            target="_blank"
            rel="noopener noreferrer"
            className={`${iconBtn} hidden sm:flex`}
            aria-label="Source code on GitHub"
          >
            <Github className="h-[18px] w-[18px]" />
          </a>
          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            className={`${iconBtn} [&>svg]:transition-transform [&>svg]:duration-500 hover:[&>svg]:rotate-45`}
            aria-label={mounted ? `Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme` : 'Toggle theme'}
          >
            {mounted ? (resolvedTheme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />) : <span className="h-[18px] w-[18px]" />}
          </button>
          <a href={`${basePath}/#workspace`} onClick={(e) => go(e, 'workspace')} className="btn btn-primary btn-sm ml-2">
            Try it free
          </a>
          <button
            type="button"
            className={`${iconBtn} lg:hidden`}
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="h-[18px] w-[18px]" /> : <Menu className="h-[18px] w-[18px]" />}
          </button>
        </div>
      </div>

      <div
        id="mobile-nav"
        hidden={!open}
        className="lg:hidden"
      >
        <nav aria-label="Mobile" className="shell flex flex-col pb-6 pt-2">
          {links.map((l) => (
            <a
              key={l.id}
              href={`${basePath}/#${l.id}`}
              onClick={(e) => go(e, l.id)}
              className="border-b border-hairline/70 py-3.5 text-[24px] font-semibold tracking-[-0.02em]"
            >
              {l.label}
            </a>
          ))}
          <Link href="/dashboard" onClick={() => setOpen(false)} className="border-b border-hairline/70 py-3.5 text-[24px] font-semibold tracking-[-0.02em]">
            History
          </Link>
          <a href="https://github.com/JayDev-27/Synthid-remover" target="_blank" rel="noopener noreferrer" className="py-3.5 text-[24px] font-semibold tracking-[-0.02em]">
            GitHub
          </a>
        </nav>
      </div>
    </header>
  );
};
