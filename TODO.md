# TODO

## MCP preview images (agent self-check)

**Status:** design agreed in conversation 2026-10-13; parked. No spec or code yet.
**Estimate:** ~1½–2½ h (spec, plan, TDD build, review).

**Why.** After a crop, cutout or Boost, an agent only gets a file path, so it
cannot tell whether the result looks right. A small before/after image in the
tool result lets it catch a bad crop or a messy cutout before telling the user
it is done.

**Decided**

- **When:** on by default for visual edits — crop, trim, remove-background,
  sharpen, Boost. Off for plain convert and compress unless the call passes
  `preview: true`. `preview: false` always turns it off.
- **What:** one image per output, original left and result right, each panel
  at most 512 px (~700 tokens).
- **Batches:** previews for the first 4 outputs, then a text note ("previews
  for 4 of 50"); `previewAll: true` lifts the cap.

**Proposed (not yet approved)**

- Inline MCP image content blocks, not resources and not files on disk.
- Per operation:
  - crop and trim: both full images;
  - remove-background: result on a checkerboard;
  - sharpen and Boost: the same central area at full detail, the before
    enlarged plainly to match;
  - plain convert or compress with `preview: true`: both full images;
    non-image outputs (PDF, Word) skipped with a note.
- `structuredContent` / the `--json` contract unchanged; images are extra
  content blocks.
- A preview failure never fails the run: files are still written, and the text
  says "preview unavailable".
- Animated images: first frame.
- New `src/mcp/preview.ts`, called from `src/mcp/tools.ts` after a successful
  run; CLI and shell untouched.

**Next step:** approve the proposed design → spec in `docs/superpowers/specs/`
→ plan → build on a feature branch.

## Other agent-workflow ideas (not discussed in detail)

- One-command setup (`forge agent setup`): register the MCP server and install
  the skill.
- Dry run: list the files a command would write, before writing.
- MCP elicitation: ask the user directly about overwrite, password or
  extension download, where the client supports it.
- Docs drift: README's `forge_convert` row omits trim, crop and resize; consider
  a test that checks the README/SKILL against the tool schemas.

## Future features: things people use shady sites or paid apps for

**Status:** ideas only, listed 2026-11-22. Nothing designed. Each one starts
with a brainstorm (rules + one end-to-end flow) before any code.
**Test for each:** often needed + today it's a sketchy site or a subscription +
the file is one people would rather not upload.

**Strongest fits (suggested order)**

1. **QR codes** (everyone). Text or link → QR as SVG/PNG that never expires
   (QR sites sell "dynamic" codes that die after a trial). Also the reverse:
   read the link out of a screenshot with the existing Vision reader. Colour
   tie-in: colour, logo in the middle. Small.
2. **Captions burned into video** (creators). CapCut / VEED / Captions charge
   or watermark. Transcribe is already on-device and ffmpeg is here: add
   timed `.srt`/`.vtt` output and a "burn captions in" Edit row.
3. **Sensitive documents** (office, students). Real redaction (remove the text
   under the box, not just draw on it); document photo → straightened,
   cropped, black-and-white PDF (CamScanner / Adobe Scan); add or remove a PDF
   password (locked PDFs already ask for one).
4. **Icon and favicon sets** (developers, designers). One image → `.icns`,
   `.ico`, favicon set + manifest, iOS and Android icon sizes.

**Smaller wins**

- Strip location and metadata before sharing, and show what's in the file first.
- Shrink a video to a size limit (Discord, WhatsApp, email), as Compress
  already promises a size for images.
- iPhone ringtone (`.m4r`): pick a part of a song, write it out.
- Podcast loudness: Spotify / Apple Podcasts level, maybe on Clean up audio.

**Bigger bets (measure first)**

- Song key and BPM (Tunebat-style sites), no model needed.
- Split a song into vocals and instruments: models may break the 100 MB
  ceiling, measure before designing.
- EPUB ↔ PDF.

**Seen in competitors (Mac Toolbox, OneMacApp, 2026-11-22), not yet weighed**

- Video download beyond YouTube (X, TikTok), as its own tool, not only for transcribe.
- Screen and audio recording; dictation; translate; search files by meaning.
- Sign PDF, PDF to Word, blur faces, screenshot beautify.

**Already ruled out, don't re-add:** watermark, URL input, Downloads watcher,
Coolors-style generator / contrast / export.
