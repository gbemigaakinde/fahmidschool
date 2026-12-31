---
name: fahmid-public-design
description: Design rules for Fahmid School PUBLIC pages (home, about, academics, admissions, school life, gallery, news, contact, policy). Read before any layout, style, motion, transition or copy change to them, and before removing AI-looking design. Never for portal or staff pages.
---
# The standard
Premium, professional, calm. Every element must look chosen for this school. index.html is the reference: copy its decisions before inventing new ones. If something could sit on any template site, redo it.

# Scope
- Public pages only. Use styles.css (rules under body.pub, classes prefixed p-) and script.js (initPublicPage). No new code files. Private pages must look and behave exactly as before.
- Change only what was asked or what is broken. Do not restructure working sections.

# Colour
Blue #16467f (brand, controls), deep #0d2c52 (headings, dark bands), crest red #b81f2d (the apply action only), sky #e8f4fa, tint #e9f0f8 (hover and selection), ink #1d242c, grey #56606b, line #d9dee4, white.

# Type and layout
- Source Serif 4 headings, Source Sans 3 text. H1 40-60px (hero may go to 88px), H2 30-40px, H3 22px, body 17px/1.6, line under 68 characters, sentence case.
- 8px steps. Sections 96px desktop, 64px mobile. Width 1160px, gutter 24px. Radius 4px. Controls at least 44px. Side drawer below 1100px.
- Text needs a clear order: title, supporting detail, body, action. Never set all of them in one colour and weight.
- Actions must look like buttons. One primary action per area.

# Motion
Motion explains a change. It is never decoration.
- Easing: cubic-bezier(.65,0,.15,1) for things that travel, cubic-bezier(.2,.7,.2,1) for things that arrive. Hover 200-300ms, selection 450-650ms, page change about 800ms.
- Selection glides: one indicator moves between options (nav highlight, stage selector). Do not fade one out and another in. Things that move together share one timeline.
- Page change: native view transition, the old page turns like a book leaf. No loader screens, logos, slogans or artificial delay. Each public page opts in with the small style tag in its head.
- Scroll: never pin or hijack it. Sections scroll normally.
- Performance: animate transform, opacity and clip-path. Stop canvases and loops that are off screen. Lazy load images below the fold, serve sized WebP with srcset.
- Signature pieces already in use (keep, do not multiply): hero pour with 3D objects, paper testimonial book, drifting photo reel, footer wordmark.
- Always honour prefers-reduced-motion.

# Controls
Carousel and media controls are line icons (1.75 stroke) in 48px square buttons with aria-label and title. No "1 of 5" counters or "Pause photos" text buttons. Actions such as Apply keep words.

# Signs of AI or template design: avoid, and remove on sight
- Eyebrow labels, tracked all-caps, one coloured or italic word in a headline.
- Accent bars, side stripes, underlines that grow under nav links or buttons. (Underlines on links inside body text are correct and stay.)
- Gradient washes, glows, blobs, glass blur, pill badges, emoji, decorative icons, star rows, letter avatars.
- Rows of identical rounded cards with soft shadows for plain text.
- Fade-and-slide on every block, hover lift on every card, buttons that chase the cursor in new work, loader screens.
- Arrows appended to text links, em dashes and filler copy, slogans, invented facts or figures.

# Before finishing
Screenshot with headless Chromium at 1440 and 390. Check: no sideways scroll, no broken images, no console errors, menu works, hover and selected states, keyboard focus visible, reduced motion. State plainly what was not tested.
