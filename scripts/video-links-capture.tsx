/**
 * Captures for the video-links mockup (scripts/video-links-mockup.ts): the
 * real screens a pasted link would reuse once its video has arrived — a video
 * staged in convert, compress and edit, Convert to's boxes, Save as, the
 * working screen and Done — plus transcribe's link card today (looking up,
 * ready, needs yt-dlp, refused), from a stand-in yt-dlp. 80 × 24, dark, in a
 * temp HOME, so the real Desktop and config are never touched.
 *
 *   FORCE_COLOR=3 FORGE_NO_FIND=1 npx tsx scripts/video-links-capture.tsx → scripts/video-links-frames.json
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { render } from 'ink-testing-library'
import React from 'react'

const home = mkdtempSync(join(tmpdir(), 'forge-links-home-'))
mkdirSync(join(home, 'Desktop'))
mkdirSync(join(home, 'Downloads'))
process.env.HOME = home
process.env.FORGE_NO_UPDATE_CHECK = '1'
const { fakeYtDlp } = await import('../tests/helpers/fake-ytdlp.js')
// A stand-in yt-dlp that prints the facts, then waits: the card stays on "ready".
const yt = await fakeYtDlp({
  facts: { title: 'Morning run in Lisbon', uploader: 'natgeo', duration: 42, is_live: false },
  hang: true,
})
const { DEFAULT_PREFERENCES } = await import('../src/config/preferences.js')
const { App } = await import('../src/shell/App.js')
const { ansiRow } = await import('../tests/shell/home-cells.js')

const ESC = String.fromCharCode(27)
const ENTER = String.fromCharCode(13)
const DOWN = `${ESC}[B`
const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
const plain = (f: string | undefined) => (f ?? '').replace(SGR, '')
const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms))
type Cell = { ch: string; fg: string | null; bg: string | null; b: boolean }
const cells = (frame: string): Cell[][] =>
  frame
    .split('\n')
    .map((l) => ansiRow(l, 80).map((c) => ({ ch: c.ch, fg: c.fg, bg: c.bg, b: c.b })))

// The video as a link's download would land: named after its title.
const video = join(home, 'Downloads', 'Morning run in Lisbon.mp4')
execFileSync('ffmpeg', [
  '-v',
  'quiet',
  '-f',
  'lavfi',
  '-i',
  'testsrc2=duration=42:size=1280x720:rate=30',
  '-f',
  'lavfi',
  '-i',
  'sine=duration=42',
  '-shortest',
  '-pix_fmt',
  'yuv420p',
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  video,
])

const frames: Record<string, Cell[][]> = {}
const log: string[] = []

async function session(
  go: (s: {
    frame: () => string
    write: (s: string) => void
    snap: (k: string) => void
    until: (what: string, cond: () => boolean, ms?: number) => Promise<void>
  }) => Promise<void>,
) {
  const app = render(
    <App
      initialWidth={80}
      initialHeight={24}
      prefs={{ ...DEFAULT_PREFERENCES, theme: 'dark', defaultOutput: '~/Desktop' }}
    />,
  )
  const frame = () => plain(app.lastFrame())
  const until = async (what: string, cond: () => boolean, ms = 30_000) => {
    const end = Date.now() + ms
    while (!cond()) {
      if (Date.now() > end) throw new Error(`until gave up: ${what}\n${frame()}`)
      await settle(25)
    }
  }
  try {
    await until('home', () => frame().includes('1 convert'))
    await settle(1200)
    await go({
      frame,
      write: (s) => app.stdin.write(s),
      snap: (k) => {
        frames[k] = cells(app.lastFrame() ?? '')
        log.push(`--- ${k}\n${frame()}`)
      },
      until,
    })
  } catch (e) {
    log.push(`!!! ${String(e)}`)
  } finally {
    app.unmount()
  }
}

const mode = async (write: (s: string) => void, name: string) => {
  write(`/${name}`)
  await settle()
  write(ENTER)
  await settle(400)
}

try {
  // Convert: staged, Convert to's boxes, Save as, working, Done.
  await session(async ({ write, snap, until, frame }) => {
    snap('home')
    write(video)
    await settle(1500)
    snap('convertStaged')
    write(ENTER)
    await until('video picker', () => frame().includes('audio only'), 20_000)
    await settle(1200)
    snap('convertTo')
    write(ENTER)
    await settle(1500)
    snap('convertNext')
    for (let i = 0; i < 3 && !frame().includes('Save as'); i++) {
      write(ENTER)
      await settle(1200)
      snap(`convertStep${i}`)
    }
    snap('saveAs')
    write(ENTER)
    await settle(1500)
    snap('working')
    await until(
      'Done',
      () => frame().includes('continue editing') || / Done /.test(frame()),
      60_000,
    )
    await settle(800)
    snap('done')
  })
  // Compress: staged, its method.
  await session(async ({ write, snap, until, frame }) => {
    await mode(write, 'compress')
    write(video)
    await settle(1500)
    snap('compressStaged')
    write(ENTER)
    await until('By quality', () => frame().includes('By quality'), 20_000)
    await settle(800)
    snap('compressMethod')
  })
  // Edit: staged, its picker.
  await session(async ({ write, snap, until, frame }) => {
    await mode(write, 'edit')
    write(video)
    await settle(1500)
    snap('editStaged')
    write(ENTER)
    await until('edit picker', () => frame().includes('Trim') || frame().includes('Length'), 20_000)
    await settle(1200)
    snap('editPicker')
    // Rotate, then on through Save as, working and Done: edit's own colours.
    for (let i = 0; i < 10 && !/❯ Rotate/.test(frame()); i++) {
      write(DOWN)
      await settle(200)
    }
    write(ENTER)
    await settle(1200)
    snap('rotate')
    for (let i = 0; i < 3 && !frame().includes('Save as'); i++) {
      write(ENTER)
      await settle(1200)
    }
    snap('editSave')
    write(ENTER)
    await settle(700)
    snap('editWorking')
    await until(
      'edit Done',
      () => frame().includes('continue editing') || / Done /.test(frame()),
      90_000,
    )
    await settle(800)
    snap('editDone')
  })
  // Transcribe today: a YouTube link looked up, then ready.
  await session(async ({ write, snap, until, frame }) => {
    await mode(write, 'transcribe')
    write('https://youtu.be/jNQXAC9IVRw')
    await settle(150)
    if (!frame().includes('Looking up') && !frame().includes('natgeo')) write(ENTER)
    await settle(60)
    snap('tLooking')
    await until('facts', () => frame().includes('natgeo'), 10_000)
    await settle(800)
    snap('tReady')
  })
  // A link from another site: refused today.
  await session(async ({ write, snap, frame }) => {
    await mode(write, 'transcribe')
    write('https://www.instagram.com/reel/C9xKq2LsT4e/')
    await settle(300)
    if (!frame().includes('not a YouTube')) write(ENTER)
    await settle(1200)
    snap('tRefused')
  })
  // No yt-dlp: the need in the field, beside ↵ install.
  rmSync(join(yt.home, 'forge', 'extensions', 'yt-dlp'), { recursive: true, force: true })
  await session(async ({ write, snap, frame }) => {
    await mode(write, 'transcribe')
    write('https://youtu.be/jNQXAC9IVRw')
    await settle(300)
    if (!frame().includes('need')) write(ENTER)
    await settle(1500)
    snap('tNeeds')
  })
} finally {
  writeFileSync(new URL('./video-links-frames.json', import.meta.url), JSON.stringify(frames))
  console.log(log.join('\n'))
  process.exit(0)
}
