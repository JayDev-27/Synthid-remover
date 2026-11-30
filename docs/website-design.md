# Website design notes

The landing page (`app/page.tsx`) was redesigned in December 2026 around a premium product-page pattern: full-viewport chapters, big tight display type, generated hero art on an always-dark stage, and motion tied to scroll.

## Patterns borrowed, and why

| Pattern | Where | Why |
| --- | --- | --- |
| Pinned "scrollytelling" hero (sticky viewport inside a 220vh track, progress drives transform/opacity) | `Hero`, `.hero-track` | Lets one image carry two messages without a carousel. Only `transform`/`opacity` animate, so it never re-lays out. |
| Words that brighten as you read | `Statement`, `.words` | Paces a dense product description; content is fully visible without JS or with reduced motion. |
| Sticky media + stepping copy | `LayersChapter` | Explains three distinct watermark layers one at a time; collapses to stacked cards under 1024px. |
| Scroll-scrubbed before/after wipe | `Compare` | Shows the real result while scrolling, then hands control to drag, keyboard (real range input) and screen readers. |
| Bento spec grid | `Specs` | Scannable facts (limits, formats, modes) with one dominant claim. |
| Glass navigation (`backdrop-filter: saturate(180%) blur(20px)`) | `Navbar` | Keeps context without covering content; mobile menu is a disclosure with `aria-expanded` and Escape to close. |
| System font stack (SF on Apple devices, Inter elsewhere), negative tracking on display sizes | `globals.css` | Native-feeling type without shipping a licensed font. |

## Motion and accessibility rules

- `html.motion` is added before paint only when `prefers-reduced-motion` is not `reduce`; a 4s guard removes it if the bundle fails, so nothing stays hidden.
- With reduced motion, chapters render in their final state in normal document flow; the compare wipe rests at 50%.
- Pinned effects only run at 768px and wider; phones get a short, static layout.
- Token pairs clear WCAG AA in both themes (`--muted` 5.0:1 light, 8.1:1 dark). Focus is always visible.
- On GitHub Pages (`NEXT_PUBLIC_STATIC_EXPORT=1`) the workspace never calls the API routes, so files are never sent anywhere.

## References consulted

- Chrome for Developers: scrollytelling and scroll entry/exit guides (view timelines, `animation-range`, reduced-motion gating, transform/opacity only).
- WebKit blog: "A guide to Scroll-driven Animations with just CSS" (reveal ranges; keep large-field motion subtle).
- Public analyses of Apple product pages (chapter structure, pinned visuals, scrubbed animation, typography over effects).

## Image provenance

`public/media/*.webp` are original renders generated with the Codex CLI image tool (December 2026) from text prompts only: a glass plate shedding grain (hero), a plate corner being cleaned, exploded glass layers, a relaxing light waveform, and a glass cube holding light. No reference images, logos or brand assets were used, and the prompts excluded text, logos and sparkle/star icons.
