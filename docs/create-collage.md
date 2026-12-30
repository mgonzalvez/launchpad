# Creating a 3x3 Image Collage

## Prerequisites

- **ImageMagick** must be installed (`magick` command available)
- **Python 3** with **Pillow** must be installed (`python3 -c "from PIL import Image"`)
- All source images must be in the `uploads/` directory (project art from `content.json`)

## Image Layout

The 3x3 grid follows this layout — row order matters, so confirm it against the request before building:

```
[Row 1, Col 1]  [Row 1, Col 2]  [Row 1, Col 3]
[Row 2, Col 1]  [Row 2, Col 2]  [Row 2, Col 3]
[Row 3, Col 1]  [Row 3, Col 2]  [Row 3, Col 3]
```

Final size is always **1200x1200** (9 cells of 400x400, no borders).

## Step 0 — Pick the crop strategy from the source aspect ratio

**Always `identify` the sources first.** This decides everything downstream:

```bash
identify -format "%f %wx%h\n" uploads/ark-helior.png uploads/forgotten_paths.jpg ...
```

| Source shape | Example | Strategy |
|---|---|---|
| **Wide banner** (16:9, ~1024x576 or 1600x900) | Almost every Kickstarter/Gamefound page header | **Blurred-fill** (Step 2B) |
| **Roughly square** (within ~15% of 1:1) | Box art, card spreads | **Center crop** (Step 2A) |

**Do not default to a center crop.** Launchpad's sources are overwhelmingly 16:9 campaign banners with the game title set into the artwork, and a square center crop throws away ~44% of the width. On 2026-12-08 that turned "The Caroling Challenge" into "roling Challenge", "The Tracker: Wasteland Tales" into "CKER! AND TALES", and "Biozero: Tokyo" into "TOKYO IS FALLI". Blurred-fill keeps the whole image legible.

## Step 1 — Prepare source images

Ensure all 9 images exist in `uploads/`. Pull any missing ones from their source URLs (or run `node scripts/localize-images.js` if `content.json` still points at a signed hotlink). Flatten alpha onto white so transparent PNGs don't composite to black:

```bash
magick uploads/foo.png -background white -alpha remove /tmp/collage/foo.png
```

## Step 2A — Center crop (square sources only)

Force-fill to 400x400 with a center crop:

```bash
magick input.jpg -background white -alpha remove \
  -resize 400x400^ -gravity center -extent 400x400 output.png
```

- `-resize 400x400^` scales so **both** dimensions are at least 400px
- `-gravity center -extent 400x400` crops the center region

**Do NOT use** `-resize 400x400` alone — that fits the image inside 400x400 and letterboxes it, producing uneven cells.

## Step 2B — Blurred-fill (wide banners; the usual case)

Cover-crop and blur the same image into a full-bleed backdrop, then fit the **entire** image to 400px wide on top of it. Nothing is lost, and the fill makes the leftover space look deliberate instead of empty.

Do the whole collage in one Python pass — it is shorter than the ImageMagick equivalent:

```python
from PIL import Image, ImageDraw, ImageFont, ImageFilter

src = [("ark-helior.png", "Ark Helior"), ("forgotten_paths.jpg", "Forgotten Paths"), ...]  # row-major
import os
# Helvetica on macOS; Liberation Sans (Helvetica-metric) on Linux; DejaVu fallback
FONT = next(p for p in (
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
) if os.path.exists(p))
CELL, BAR, MAXW = 400, 80, 384

for i, (f, title) in enumerate(src, 1):
    im = Image.open(f"uploads/{f}").convert("RGB")

    # backdrop: cover-crop to the cell, blur hard, darken
    w, h = im.size
    s = max(CELL / w, CELL / h)
    bg = im.resize((round(w * s), round(h * s)), Image.LANCZOS)
    left, top = (bg.width - CELL) // 2, (bg.height - CELL) // 2
    bg = bg.crop((left, top, left + CELL, top + CELL)).filter(ImageFilter.GaussianBlur(18))
    bg = Image.eval(bg, lambda v: int(v * 0.45))

    # foreground: whole image fitted to cell width, centred in the area above the label bar
    fg = im.resize((CELL, round(h * CELL / w)), Image.LANCZOS)
    area = CELL - BAR
    bg.paste(fg, (0, max(0, (area - fg.height) // 2)))

    # Step 3 — label (see below), then save
    ...
    bg.save(f"/tmp/collage/cell{i}.png", "PNG")
```

A 16:9 source yields a 400x225 foreground centred in the 320px area above the bar (y≈47–272), so it never collides with the label.

## Step 3 — Add game title lower-third labels

Semi-transparent black bar across the bottom 80px, white centred text. Use Python/Pillow — ImageMagick `-annotate` needs Ghostscript, which is not installed on this machine.

```python
draw = ImageDraw.Draw(bg)
draw.rectangle([(0, area), (CELL, CELL)], fill=(0, 0, 0, 200))

# auto-shrink: start at 30pt and step down until the title fits MAXW
size = 30
while size > 16:
    font = ImageFont.truetype(FONT, size)
    b = ImageDraw.Draw(bg).textbbox((0, 0), title, font=font)
    if b[2] - b[0] <= MAXW:
        break
    size -= 1

tw, th = b[2] - b[0], b[3] - b[1]
draw.text(((CELL - tw) // 2 - b[0], area + (BAR - th) // 2 - b[1]),
          title, fill=(255, 255, 255), font=font)
```

Subtracting `b[0]`/`b[1]` from the centred position matters — Helvetica-family fonts' bbox origin is not the glyph's top-left, so omitting it pushes long titles up and left.

**Title shortening rules** (still apply — shorter titles stay at 30pt instead of shrinking):
- Strip taglines, subtitles and bracketed descriptors (`[A Solo 4x Card Game]`, `: The Card Game`, `: Uncover the truth`)
- Keep the core name: "The Tracker: Wasteland Tales" → "The Tracker", "Boss Bash: Solo Print & Play Boss Battler" → "Boss Bash"
- The auto-shrink loop is the safety net, not the plan; check the printed `pt=` value and shorten anything that dropped below 30

## Step 4 — Assemble rows, then the grid

```bash
magick /tmp/collage/cell1.png /tmp/collage/cell2.png /tmp/collage/cell3.png +append /tmp/collage/row1.png
magick /tmp/collage/cell4.png /tmp/collage/cell5.png /tmp/collage/cell6.png +append /tmp/collage/row2.png
magick /tmp/collage/cell7.png /tmp/collage/cell8.png /tmp/collage/cell9.png +append /tmp/collage/row3.png

magick /tmp/collage/row1.png /tmp/collage/row2.png /tmp/collage/row3.png -append \
  uploads/pnp-collage-3x3-<month>-<day>.png
```

## Step 5 — Encode the web deliverable

Ship a JPEG; a 1200x1200 PNG runs ~1.5 MB where the JPEG lands near 350 KB with no visible difference at this size.

```bash
magick uploads/pnp-collage-3x3-dec-8.png -quality 88 uploads/pnp-collage-3x3-dec-8.jpg
```

Reference the `.jpg` from blog posts and social with a `?v=YYYYMMDDa` cache-buster.

## Step 6 — Verify, then actually look at it

```bash
identify uploads/pnp-collage-3x3-dec-8.jpg
# Expected: 1200x1200
```

Then render a small preview and **open it**:

```bash
magick uploads/pnp-collage-3x3-dec-8.jpg -resize 720x720 -quality 88 /tmp/preview.jpg
```

Check each cell for a chopped title, a blurred backdrop bleeding over the foreground, or a label colliding with art. Dimensions being correct does not mean the collage is correct — this is the step that catches a bad crop.

## Common Mistakes to Avoid

| Mistake | Result | Fix |
|---------|--------|-----|
| Center-cropping a 16:9 banner | Title sliced in half ("roling Challenge") | Use blurred-fill (Step 2B) for wide sources |
| `-resize 400x400` without `^` | Different-sized cells with padding | `^` plus `-gravity center -extent`, or blurred-fill |
| `+append` for all 9 at once | One row of 9 | Three rows of 3, then `-append` the rows |
| `-annotate` for text | Ghostscript errors | Python/Pillow |
| `.jpg` intermediates | Quality loss each step | `.png` intermediates, single JPEG encode at the end |
| Fixed 30pt label, long title | Text runs off the cell | Auto-shrink loop (Step 3) + shorten the title |
| Shipping without viewing the preview | Bad crops go unnoticed | Step 6 |
| Forgetting `git add uploads/` | Collage 404s on the live site | Stage the image in the same commit as anything referencing it |

## Filename Convention

`pnp-collage-3x3-<month>-<day>.png` / `.jpg`, e.g. `pnp-collage-3x3-dec-8.png`. Older files use `pnp-collage-3x3-live-<month>-<day>` when the grid is specifically live campaigns — keep that variant when it applies.