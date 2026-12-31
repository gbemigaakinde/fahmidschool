---
name: fahmid-public-design
description: Design rules for Fahmid School PUBLIC pages (home, about, academics, admissions, school life, gallery, news, contact, policy). Use for any layout or style change to them. Never for portal/staff pages.
---
# Scope
Public pages load public.css and public.js only. Never edit styles.css or script.js; private pages use them.
# Colour (from the crest)
Blue #16467f (brand, buttons), deep blue #0d2c52 (footer, headings), crest red #b81f2d (primary "apply" action only), sky #e8f4fa (one band per page), ink #1d242c, grey #56606b, line #d9dee4, white.
# Type
Source Serif 4 for headings, Source Sans 3 for text. H1 40-60px, H2 30-40px, H3 22px, body 17px/1.6. Headings 1.15. Line length under 68 characters. Sentence case.
# Space and layout
8px steps (8,16,24,32,48,64,96). Section padding 96 desktop, 64 mobile. Width 1160px, side gutter 24px. Radius 4px. Left aligned. Controls at least 48px tall. Mobile: side drawer below 1100px.
# Do
Real photos of pupils, ruled lists, one clear action per area, visible focus, 4.5:1 contrast, reduced motion.
# Never
Eyebrow labels, accent bars or side stripes, gradients on brand colour, emojis, decorative icons, star rows, letter avatars, card grids for text, pills, blobs, auto-scrolling, count-ups, fade-in on scroll, arrows on links, one coloured or italic word in a headline, invented facts.
# Check
Screenshot at 1440 and 390: no sideways scroll, no broken images, no orphan grid cells, menu works.
# Update (overrides anything above)
- Use styles.css (rules under body.pub, classes prefixed p-) and script.js (initPublicPage). No new files. Private pages must stay identical.
- Full-screen photo hero with text on it under a flat tint.
- Include: section and page transitions, parallax, scroll reveals and counts, cursor effects, draggable media reel, micro interactions. Respect reduced motion.
- Footer: cut-off translucent 3D FAHMID wordmark.
