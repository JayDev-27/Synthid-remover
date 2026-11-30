'use client';

import React, { useState } from 'react';
import { Plus } from 'lucide-react';

export type FaqItem = { q: string; a: string };

export function Faq({ items }: { items: FaqItem[] }) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" aria-labelledby="faq-title" className="section bg-surface">
      <div className="shell-narrow">
        <h2 id="faq-title" className="reveal t-headline">
          Questions, <span className="text-muted">answered.</span>
        </h2>
        <ul className="mt-12 border-t border-hairline">
          {items.map((item, i) => {
            const isOpen = open === i;
            const id = `faq-${i}`;
            return (
              <li key={item.q} className="border-b border-hairline">
                <h3>
                  <button
                    type="button"
                    id={`${id}-btn`}
                    aria-expanded={isOpen}
                    aria-controls={`${id}-panel`}
                    onClick={() => setOpen(isOpen ? null : i)}
                    className="flex w-full items-center justify-between gap-6 py-6 text-left text-[clamp(1.0625rem,1.6vw,1.3125rem)] font-semibold tracking-[-0.018em] transition-colors hover:text-accent"
                  >
                    <span>{item.q}</span>
                    <Plus
                      aria-hidden="true"
                      className={`h-5 w-5 shrink-0 text-muted transition-transform duration-500 ease-apple ${isOpen ? 'rotate-45' : ''}`}
                    />
                  </button>
                </h3>
                <div id={`${id}-panel`} role="region" aria-labelledby={`${id}-btn`} className="faq-panel" data-open={isOpen}>
                  <div>
                    <p className="whitespace-pre-line pb-7 pr-10 text-[17px] leading-[1.6] text-muted" hidden={!isOpen}>
                      {item.a}
                    </p>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
