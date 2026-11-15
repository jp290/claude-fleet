# Pages and diagrams

Read this when you make something for a person to look at: a page you send them a link to, a diagram, a picture of
what changed. For a screen they will use, `made-with-love` leads; its few words, calm and stranger test hold here too.

They open your link between two other things, often on a phone, without your context. In one look they should know
what is new, where to click and what they should see.

## When a picture brings more than text

- **Draw when the thing has a shape:** a path with a branch, parts and what connects them, a before and after, a
  comparison along two axes. The test: someone reading the text would redraw it in their head. A list, one straight
  order of steps or a single sentence stays text, because a box around each word only adds distance.
- **A real screenshot beats a drawing when the question is how a screen looks:** a drawing claims, a screenshot shows.
- **One picture, one idea.** When it needs a legend, label the parts directly; when it holds two ideas, make two.

## How it looks

- **Start from the template below:** copy it, replace every `{…}`, delete each part, line or picture with nothing to
  say, also a click path when there is nothing to click. What stays keeps its order, so the person reads by position:
  what is new, links, click path, what they should see.
- **Everything stays in the one file:** no outside font, stylesheet or script, no diagram library, pictures beside the
  file. The page has to render when nothing else on that server does.
- **Draw a diagram as inline SVG with the template's classes,** 350 wide, running top to bottom, its `viewBox` as tall
  as it needs. Its text stays sharp and it wears the page's colours. The trap is a left-to-right flow: fine on a desktop,
  too small to read at 390 px. Read the smallest label in the 390 px picture.
- **SVG text doesn't wrap.** A long label runs over its box without any error; only the picture shows it. Shorten the
  label rather than shrink it.
- **Colour never says it alone:** the word says it, amber only marks what fails or ends.
- **Write in the person's language and with their names.** The template's English goes, its `lang` too.
- **Crop a screenshot to what you mean, then look at the crop.** A path, an account or a token in a picture is as
  exposed as in text, and a crop can cut a heading in half.
- **A page with a credential in a link stays readable only by you on the machine** (mode 0600), and you never quote it.
  A link that ends says until when.

## Check it before you send the link

1. **Open it through the address the person will use, not as a file:** a link on `localhost` doesn't open on their
   phone. Where pages are served is a fact of the machine, in its local binding (the personal pack `this-machine`, where
   one exists; a free seat carries it when the person names it at its open, or through its predecessor's `einrichten`; a lane or MAIN never reaches it). Without one, ask where.
2. **In a real browser at desktop width and at 390 px:** `document.documentElement.scrollWidth` equals `innerWidth`,
   every `img` has a `naturalWidth` above 0, the console has no error.
3. **Look at both screenshots yourself.** Say from the picture alone what this is and what to do with it. A measure can't
   see a cut label or a bright picture that drowns the sentence.
4. **If you can't open it or can't look at it, it isn't finished:** say that instead of sending the link.

Your report carries the link, the two pictures and one sentence on what they should see. Keep the pictures outside the
served page unless it shows them.

## The template

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>{What is new, in a few words}</title>
<link rel="icon" href="data:,">
<style>
  /* Fleet's board: its black ground, its type, its colours. */
  :root { color-scheme: dark;
    --void: #000; --surface: #111113; --edge: #26262b;
    --ink: #e7e7ea; --prose: #d4d4d8; --mute: #8b8b94;
    --accent: #7aa2f7; --amber: #e0af68; --r: 10px;
    --sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif;
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
  body { margin: 0; background: var(--void); color: var(--prose); font: 16px/1.5 var(--sans);
    -webkit-font-smoothing: antialiased; overflow-wrap: anywhere; text-wrap: pretty; }
  main { max-width: 640px; margin: 0 auto;
    padding: max(32px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) max(48px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left)); }
  .new { margin: 0 0 6px; color: var(--amber); font-size: 13px; font-weight: 600; }
  h1 { margin: 0; color: var(--ink); font-size: 26px; line-height: 1.25; font-weight: 600; letter-spacing: -.01em; }
  h2 { margin: 32px 0 8px; color: var(--ink); font-size: 16px; font-weight: 600; }
  p { margin: 8px 0; }
  ul, ol { margin: 8px 0; padding-left: 24px; }
  li { margin: 6px 0; }
  li::marker { color: var(--mute); }
  a { color: var(--accent); }
  a:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
  code { font: 14px var(--mono); color: var(--ink); }
  .links { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 24px; }
  .go, .also { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 10px 20px;
    border-radius: var(--r); font-weight: 600; text-decoration: none; }
  .go { background: var(--accent); color: var(--void); }
  .also { background: var(--surface); border: 1px solid var(--edge); color: var(--ink); }
  .until { flex-basis: 100%; color: var(--mute); font-size: 14px; }
  figure { margin: 16px 0 0; }
  img { display: block; max-width: 100%; height: auto; border: 1px solid var(--edge); border-radius: var(--r); }
  figcaption { margin-top: 6px; color: var(--mute); font-size: 14px; }
  svg { display: block; width: 100%; max-width: 392px; height: auto; }
  svg text { fill: var(--ink); font: 14px var(--sans); }
  .box { fill: var(--surface); stroke: var(--edge); }
  .arrow { fill: none; stroke: var(--mute); }
  .fail { stroke: var(--amber); }
  text.fail { fill: var(--amber); stroke: none; }
  @media (max-width: 480px) { .go, .also { flex: 1 1 100%; } h1 { font-size: 24px; } }
</style>
</head>
<body>
<main>
  <p class="new">New · {date}</p>
  <h1>{What is new, in one sentence, as the person would say it}</h1>

  <div class="links">
    <a class="go" href="{link}">{Open what}</a>
    <a class="also" href="{link}">{Another link}</a>
    <span class="until">{Until when the link works, if it ends}</span>
  </div>

  <h2>Click path</h2>
  <ol>
    <li>{The first click, with the name on the screen}</li>
    <li>{The next one}</li>
  </ol>

  <h2>What you should see</h2>
  <p>{What is there after the last click, and what would mean it failed}</p>
  <figure>
    <img src="{picture beside this file}" alt="{What the picture shows}">
    <figcaption>{One line, only if the picture needs it}</figcaption>
  </figure>
  <figure>
    <svg viewBox="0 0 350 116" role="img" aria-label="{What the diagram says}">
      <rect class="box" x="1" y="1" width="348" height="44" rx="10"/>
      <text x="175" y="28" text-anchor="middle">{First}</text>
      <path class="arrow" d="M175 45v24m-5-6 5 6 5-6"/>
      <rect class="box" x="1" y="71" width="348" height="44" rx="10"/>
      <text x="175" y="98" text-anchor="middle">{Then}</text>
    </svg>
    <figcaption>{One line, only if the diagram needs it}</figcaption>
  </figure>
</main>
</body>
</html>
```
