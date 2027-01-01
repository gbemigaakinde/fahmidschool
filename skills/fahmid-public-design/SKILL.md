---
name: fahmid-public-design
description: Mandatory design rules for every Fahmid School PUBLIC page (home, about, academics, admissions, school life, gallery, news, contact, policy). Read fully before any layout, style, motion, copy or redesign work on them, including removing AI-looking design. Never for portal or staff pages.
---
# Standard
Premium, professional, specific to this school. No page may look plain, and no page may look AI-generated or like a template. This applies to every agent, including Claude.

# Shared by every public page (copy exactly from index.html)
- Header, side drawer and footer (including the FAHMID wordmark). Same markup, same classes.
- Current page: a span with class p-here and aria-current="page" (not a link) in the footer links and in the drawer, shown as a paper slip with a turned corner. The desktop top nav keeps its gliding highlight. No explanatory text.

# Hero (all pages except home)
- Keep each page's current hero text and structure: breadcrumb, heading, one line.
- Pictures and animation are those of the sign-in page on a phone, on phones AND desktop: its six photographs, grayscale, faint (0.24 phone, about 0.42 desktop), 6s hold, 1.8s cross-fade, focus 50% 30%.
- On desktop the photographs sit in a 4:3 frame on the right that fades into the background, so faces are never sliced. Use .p-phero and .p-slides and publicSlides().

# Before designing any page (in this order)
1. Research on the web, for that page's purpose: layouts, effects, section transitions, motion, scroll events, paper effects and the types of each. Do not design from memory.
2. State the decision for each section: the idea, why it suits the content, the interaction.
3. Unslop: go through the existing page section by section, list every AI or template sign, remove it.
4. Rearchitect each section. Do not restyle the old structure.
5. Build, screenshot at 1440 and 390, test every interaction.

# Every page is its own design
- Share colours, fonts, header, drawer and footer. Do NOT reuse the home page's section designs (pour, paper book, programme cards, photo reel) on other pages.
- Each section behaves like something that fits its content. About uses: a folded letter with a hopping 3D pupil, a signboard that is renamed, value cards that swing open, a pinned note joined to cards by ropes, 3D rooms that build on scroll, a company registration card. Other pages need their own.
- Interaction must serve the purpose (choose, compare, reveal, turn, find), work by touch, mouse and keyboard, and never hide information needed to act.

# Look
- Blue #16467f, deep #0d2c52, crest red #b81f2d (apply action, small marks), sky #e8f4fa, ink #1d242c, grey #56606b. Materials (paper, chalkboard green, wood frame) are welcome when they belong to the object.
- Source Serif 4 headings, Source Sans 3 text. Body 17px or more, radius 4px, controls 48px, width 1160px.

# Motion
- Scroll-linked effects use CSS view timelines with a finished static state as fallback. Never pin or hijack scroll.
- Animate transform, opacity, clip-path. No loader screens or artificial delay. Honour prefers-reduced-motion.

# AI signs to remove
Rows of identical icon cards, icons in circles, eyebrow labels, short divider bars, side stripes, gradient text or glows, glass blur, pill badges, everything centred, the same block rhythm repeated, pages of plain text with rules between, count-ups, fade-up on every block, letter avatars, arrows on links, em dashes, vague slogans, invented facts, names or figures.

# Finish
Report what was tested and what was not. Change only the pages asked for.
