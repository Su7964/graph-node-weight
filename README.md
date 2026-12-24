# Graph Node Weight

> 中文说明：[README.zh-CN.md](README.zh-CN.md)

An Obsidian community plugin that colors nodes in the **Graph View / Local Graph** by weight, which is determined by two factors:

- **Automatic weight**: how many times a note is referenced by other notes through internal links (`[[...]]`) (its inbound backlink count).
- **Manual weight**: a 1–5 level weight marker written in the note body that explicitly sets the note's weight.

Colors from low to high: **white → blue → purple → pink → red**. Node sizes keep Obsidian's native behavior; this plugin does not scale them.

```
auto score   = auto strength × min(1, log₂(1 + inbound backlinks) ÷ log₂(17))   (default strength 0.60, range 0–0.60)
manual score = (level - 1) ÷ 4                                                (level 1 → 0, 2 → 0.25, 3 → 0.5, 4 → 0.75, 5 → 1)
total score  = min(1, auto score + manual score)
tier         = floor(total score × 5)   → 0 white / 1 blue / 2 purple / 3 pink / 4 red
```

> A note without a manual marker has a manual score of `0` and is not mistaken for a level; a note with neither inbound links nor a marker falls in the white tier.

---

## Color tiers

| Tier | Color | Hex | Manual marker alone | Backlinks alone (default strength 0.60) |
| --- | --- | --- | --- | --- |
| 0 | White | `#FFFFFF` | Level 1 / no marker | 0–1 links |
| 1 | Blue | `#4C9AFF` | Level 2 | 2–5 links |
| 2 | Purple | `#A66BFF` | Level 3 | 6–15 links |
| 3 | Pink | `#FF6FB5` | Level 4 | 16+ links (auto score caps at 0.60) |
| 4 | Red | `#FF4D4F` | Level 5 | Not reachable from backlinks alone at default strength; raise strength to ≥ 0.80 and 16+ links can reach red |

Manual and automatic scores are **added together**, so a high manual level stacks with inbound links to raise the tier, for example:

| Note | Total score | Color |
| --- | --- | --- |
| No backlinks, no marker | 0.00 | White |
| `%%weight:1%%`, no backlinks | 0.00 | White |
| `%%weight:2%%`, no backlinks | 0.25 | Blue |
| No marker, 3 inbound links | 0.29 | Blue |
| No marker, 8 inbound links | 0.42 | Purple |
| `%%weight:2%%`, 2 inbound links | 0.48 | Purple |
| `%%weight:3%%`, no backlinks | 0.50 | Purple |
| No marker, 16+ inbound links | 0.60 | Pink |
| `%%weight:4%%`, no backlinks | 0.75 | Pink |
| `%%weight:4%%`, 1 inbound link | 0.90 | Red |
| `%%weight:5%%`, no backlinks | 1.00 | Red |

> Default tier colors are defined in `WEIGHT_PALETTE` in `src/colors.ts`. Change the hex values or reorder them and run `npm run build` again.

---

## Features

| Feature | Details |
| --- | --- |
| Automatic weight | Counts inbound backlinks from `resolvedLinks` and maps them smoothly with `log2`, saturating after 16 links |
| Manual 1–5 weight | Write a marker in the note body: level 1 white, 2 blue, 3 purple, 4 pink, 5 red; multiple markers default to the highest level |
| Input autocomplete | Typing the prefix (default `%%`) in the editor pops up levels 1–5 with their colors; press Enter to insert the full marker |
| Command palette | `插入手动权重标记（1–5）`, `刷新图谱节点颜色`, toggle automatic weight, toggle manual weight |
| Configurable syntax | Built-in comment syntax `%%weight:5%%`, double-bracket syntax `[[weight:5]]`, custom prefix/suffix, or a custom regular expression |
| Ignored regions | Markers inside code blocks, inline code, URLs, and YAML frontmatter are never recognized |
| Native colors preserved | Hover highlights, the local-graph center node, tags, unresolved links, and attachment nodes are not recolored |
| Reversible | Disabling the plugin or its master switch restores each node's native `getFillColor()` |

---

## Manual weight syntax

### Default syntax (comment style, recommended)

Write this in the note body:

```markdown
%%weight:5%%
```

In reading view and Live Preview, `%%...%%` is an Obsidian comment, so it is **invisible and does not affect layout**. Only the digits `1`–`5` are accepted; spaces or tabs around the digit are allowed:

```markdown
%%weight: 5 %%    ✅ valid
%%weight:5%%      ✅ valid
%%weight:0%%      ❌ ignored
%%weight:6%%      ❌ ignored
%%weight:5.0%%    ❌ ignored
%%weight：5%%     ❌ ignored (full-width colon is not an ASCII colon)
```

### Five weight levels and their colors

| Level | Marker | Color when used alone | Manual score |
| --- | --- | --- | --- |
| 1 | `%%weight:1%%` | White | 0 |
| 2 | `%%weight:2%%` | Blue | 0.25 |
| 3 | `%%weight:3%%` | Purple | 0.50 |
| 4 | `%%weight:4%%` | Pink | 0.75 |
| 5 | `%%weight:5%%` | Red | 1.00 |

### Handling multiple marker conflicts

When a note contains multiple manual markers, the **When a note has multiple markers** setting decides which one wins:

| Strategy | Behavior |
| --- | --- |
| Highest level (default) | `%%weight:2%% %%weight:5%%` → 5 (red) |
| Lowest level | Same → 2 (blue) |
| First in the note | Same → 2 (blue) |
| Last in the note | Same → 5 (red) |

### Other built-in syntaxes

- **Double brackets**: `[[weight:5]]` (switch via Settings → syntax preset).
  ⚠️ Note: `[[weight:5]]` is also an internal link, so Obsidian resolves it as an unresolved link node named `weight:5`. If you do not want to pollute the graph, use the default `%%weight:5%%` or a custom regex instead.
- **Custom**: fill in **marker prefix** and **marker suffix** freely (for example prefix `{{w:` and suffix `}}`), or provide a custom regular expression with at least one capture group whose value is parsed as 1–5 (other groups are ignored).
- When a custom regex is invalid, lacks a capture group, or both prefix and suffix are empty, the plugin does not throw or crash; it **degrades automatically**: first to a rule generated from the prefix/suffix, then to `%%weight:5%%`, and shows a notice in the settings tab and at startup.

### Places that are never recognized

- YAML frontmatter (`--- ... ---` or `--- ... ...` at the start of a document)
- Fenced code blocks (`` ``` `` and `` ~~~ ``, including fences nested inside blockquotes or lists and longer fences such as ```` ```` ````)
- Inline code (`` `code` ``, ```` ``code`` ````)
- Bare URLs, `<autolink>`, `obsidian://`, `ftp://`, `mailto:`, and `www.` addresses
- The URL destination part of Markdown links and images (the link part of `[text](link)`; markers in the text part still count)
- Reference-style link definitions (`[ref]: url`)

---

## Installation

### Manual installation (development/testing)

1. Build the plugin:

   ```bash
   npm install
   npm run build
   ```

   The output is `main.js` in the project root (`manifest.json` and `styles.css` already exist).

2. Create the plugin folder inside your vault:

   ```
   <your vault>/.obsidian/plugins/graph-node-weight/
   ```

3. Copy `main.js`, `manifest.json`, and `styles.css` into that folder.

4. Restart Obsidian, turn off Restricted mode under **Settings → Community plugins**, and enable **Graph Node Weight**.

   > You can also put the whole project folder into `.obsidian/plugins/` and rename it to `graph-node-weight`, but make sure you have run `npm run build` to generate `main.js`.

### Install from GitHub Release (no build required)

Repository: <https://github.com/Su7964/graph-node-weight>

1. Open [Releases](https://github.com/Su7964/graph-node-weight/releases/latest) and download `main.js`, `manifest.json`, and `styles.css`.
2. Create `<your vault>/.obsidian/plugins/graph-node-weight/` and put the three files in it.
3. Restart Obsidian, turn off Restricted mode under **Settings → Community plugins**, and enable **Graph Node Weight**.

### Install with BRAT (automatic updates following Releases)

1. Install the community plugin **BRAT** (Beta Reviewers Auto-update Tester).
2. In BRAT settings click **Add Beta plugin** and enter `Su7964/graph-node-weight`.
3. Go back to the community plugins list and enable **Graph Node Weight**.

---

## Settings

Path: **Settings → Community plugins → Graph Node Weight**

| Setting | Default | Range | Description |
| --- | --- | --- | --- |
| Enable node color adjustment | On | Toggle | Master switch; turning it off restores the native color of all nodes |
| Enable automatic weight | On | Toggle | Whether inbound backlink counts raise the color tier |
| Automatic weight strength | 0.60 | 0–1 | Maximum auto score; with 16+ backlinks the auto score equals this value. At the default 0.60 backlinks alone reach the pink tier; at ≥ 0.80, 16+ backlinks can reach the red tier; 0 is equivalent to disabling automatic weight |
| Enable manual weight | On | Toggle | Whether 1–5 level markers are read and applied |
| When a note has multiple markers | Highest level | 4 strategies | Conflict handling for multiple markers |
| Syntax preset | Obsidian comment `%%weight:5%%` | 3 presets | Comment / double brackets / custom |
| Marker prefix / suffix | `%%weight:` / `%%` | Any string | The numeric level is inserted between prefix and suffix |
| Custom regex | Empty | Regex | Used first when non-empty; needs a capture group whose value is parsed as 1–5 |
| Input autocomplete | On | Toggle | Show 1–5 level suggestions while typing the prefix |

The top of the settings tab also has a **compatibility status** bar showing the number of attached graph renderers, colored nodes, and any degradation notice. Settings use Obsidian's declarative settings API (requires Obsidian 1.13.0+), so they are searchable in settings search. Every change takes effect immediately and redraws the graph (rapid changes are serialized into `data.json`).

> Adjust node size in **Settings → Appearance / Graph** or the graph view's own settings panel. This plugin no longer takes over node sizes; `baseSize`, `minSize`, `maxSize`, and `manualMultipliers` saved by older versions are ignored automatically.

---

## Commands

| Command | Description |
| --- | --- |
| `Graph Node Weight: 插入手动权重标记（1–5）` (Insert manual weight marker) | In editing mode (source or Live Preview), opens a level picker and inserts the marker (each choice shows its color) |
| `Graph Node Weight: 刷新图谱节点颜色` (Refresh graph node colors) | Clears the manual weight cache, recounts backlinks, and redraws |
| `Graph Node Weight: 切换自动权重（反向链接）` (Toggle automatic weight) | Toggles automatic weight |
| `Graph Node Weight: 切换手动权重（1–5 级标记）` (Toggle manual weight) | Toggles manual weight |

---

## How it works and compatibility

- **Do not try to change node colors with CSS**: Obsidian's graph is rendered with WebGL/PIXI. Each node's color comes from its `getFillColor()` method (returning `{ rgb, a }`), which `render()` writes into `circle.tint`.
- The plugin inspects open graph views (`graph` and `localgraph`) to get their `view.renderer`, and wraps each node's `getFillColor()`: it calls the native method for the base color and alpha, then replaces `rgb` with the weight tier color (keeping the native `a`). It also wraps `renderer.setData` / `renderer.initGraphics` so newly added nodes are patched immediately after the graph data is rebuilt.
- **Native colors win** for: hover highlights, the local-graph center node (`type === "focused"`), tags (`tag`), unresolved links (`unresolved`), and attachments (`attachment`), which return their native colors. Regular note nodes override graph group colors while the plugin is enabled.
- **Degrade instead of crashing**: any failure (renderer structure changes, non-writable `getFillColor`, rebuilt nodes) is caught and falls back to native colors, with a console message and a notice in the settings tab; `onunload` restores each node's native `getFillColor`.
- Weight sources: automatic weight comes from `app.metadataCache.resolvedLinks` (Obsidian already excludes code blocks/frontmatter and counts repeat appearances); manual weight reads notes asynchronously on demand with `vault.cachedRead`, up to 16 concurrent reads. Until a note is read it is colored by automatic weight, then the graph is redrawn.
- Event-driven: `metadataCache.resolved` (debounced recompute), `vault.modify/delete/rename` (clear or migrate cache), `layout-change`/`active-leaf-change`, plus a 1-second safety sweep to attach to newly opened or rebuilt graphs.
- Written entirely in TypeScript with no third-party runtime dependencies.
- Minimum app version: 1.13.0 (declarative settings). Desktop and mobile (`isDesktopOnly: false`). The renderer hook was verified on Obsidian 1.16.2; if another version differs, it degrades safely to native colors.

---

## Development

```bash
npm install        # install dependencies
npm run dev        # watch and generate main.js with sourcemaps
npm run build      # generate minified main.js
npm run typecheck  # TypeScript type check
npm test           # Vitest unit tests
npm run verify     # validate build output against manifest
npm run check      # typecheck + test + build + verify in one command
```

### Project structure

```
main.ts                  plugin entry: lifecycle, events, commands
src/settings.ts          settings model, defaults, validation, syntax compilation
src/colors.ts            five-color palette, backlink totals, color tier formula
src/markdown.ts          ignored-region masking and manual weight parsing
src/manual-cache.ts      lazy manual weight cache (concurrency limit/dedupe/rebuild)
src/weights.ts           weight service: link totals, cache, rename/delete handling
src/graph-patch.ts       graph node getFillColor patch and safe degradation
src/editor-suggest.ts    input autocomplete and level picker modal
src/settings-tab.ts      settings tab and color palette description
tests/                   Vitest unit tests
```

---

## Conflicts and caveats

1. **White nodes in light themes**: The white tier (`#FFFFFF`) is clearly visible on the dark graph background; in light themes the graph background is nearly white, so white nodes have very low contrast — switch to a dark theme to view them. If you need a light theme, edit `WEIGHT_PALETTE[0]` in `src/colors.ts` (for example to mid-gray `#8A8A8A`) and rebuild.
2. **Conflict with group colors**: while the plugin is enabled, weight colors of regular note nodes override Obsidian graph **groups**; tags, unresolved links, and attachments are unaffected.
3. **Conflict with comments/placeholders**: `%%...%%` is an Obsidian comment. If another plugin also parses `%%` comments, switch to a custom prefix (for example `{{w:` / `}}`) or the double-bracket syntax.
4. **Double-bracket syntax creates an internal link**: `[[weight:5]]` is counted in the graph and backlinks; use it only when you explicitly accept that side effect.
5. **Conflict with code/URLs**: markers there are never recognized; no escaping needed.
6. **Syntax configuration fallback order**: custom regex (invalid/no capture group) → rule generated from prefix/suffix → default `%%weight:N%%`. The settings tab shows the reason after falling back.
7. **Manual and automatic weights stack**: scores are added and capped at 1 (red); `automatic weight strength` decides the highest tier backlinks alone can reach.

---

## FAQ

**Node colors did not change?**
Make sure the master switch is on (the **compatibility status** at the top of the settings tab should show the attached graph views and node count). If the graph view was already open before enabling the plugin, switch back to the graph or run the command `刷新图谱节点颜色`. On a large vault, manual weights are read lazily in the background at first and the graph is redrawn after a moment. If the status bar says `getFillColor` is not writable, the internal graph structure differs in your Obsidian version; please share the status text and your version number with the author.

**Why did node sizes not change?**
This plugin only handles colors and no longer changes node sizes; node sizes are still controlled by the sliders in Obsidian's graph settings.

**Why does the backlink count differ from what I see in the graph?**
Automatic weight uses `metadataCache.resolvedLinks`, which only counts links pointing to existing notes in the vault; links to notes not yet created (small dots in the graph) are not counted.

**What happens to orphan nodes?**
They have 0 inbound links, so the automatic score is 0 → white; if a manual marker is present, they are colored by the manual score.

**What happens when a note is renamed or deleted?**
On delete, the cache for that path is removed and weights are recomputed; on rename, the manual cache is migrated (including bulk migration for folder prefixes), and link totals refresh after Obsidian re-resolves links.

---

## License

MIT
