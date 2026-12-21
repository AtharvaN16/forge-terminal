/**
 * Captures the real shell, screen by screen, at 80 × 26 dark, as cells — the
 * source for the README / social assets drawn in Figma.
 *
 *   FORCE_COLOR=3 FORGE_NO_FIND=1 npx tsx scripts/readme-assets-capture.tsx → /tmp/forge-readme/frames.json
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { render } from 'ink-testing-library'
import React from 'react'
import sharp from 'sharp'
import { DEFAULT_PREFERENCES } from '../src/config/preferences.js'
import { App } from '../src/shell/App.js'
import { setMotionForTests } from '../src/shell/motion.js'
import { makeTempDir } from '../tests/helpers/fixtures.js'
import { ansiRow } from '../tests/shell/home-cells.js'

const W = 80
const H = 26
const ESC = String.fromCharCode(27)
const ENTER = '\r'
const DOWN = `${ESC}[B`
const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
const plain = (f: string | undefined) => (f ?? '').replace(SGR, '')
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms))
const esc = (p: string) => p.replace(/ /g, '\\ ')

setMotionForTests?.(false)

const dir = await makeTempDir()
const photo = join(dir, 'IMG_2041.jpg')
// A phone-sized, busy picture so the sizes on Done are the real ones.
{
  const PW = 4032
  const PH = 3024
  const raw = Buffer.alloc(PW * PH * 3)
  let seed = 7
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let y = 0; y < PH; y++)
    for (let x = 0; x < PW; x++) {
      const i = (y * PW + x) * 3
      const grain = (rnd() - 0.5) * 26
      const wave = Math.sin(x / 210) * 22 + Math.cos(y / 170) * 22
      raw[i] = Math.max(0, Math.min(255, (x / PW) * 200 + 30 + wave + grain))
      raw[i + 1] = Math.max(0, Math.min(255, (y / PH) * 160 + 50 + wave + grain))
      raw[i + 2] = Math.max(0, Math.min(255, 180 - (x / PW) * 90 + wave + grain))
    }
  await sharp(raw, { raw: { width: PW, height: PH, channels: 3 } })
    .jpeg({ quality: 88 })
    .toFile(photo)
}
const sonoma = join(dir, 'sonoma.jpg')
copyFileSync(fileURLToPath(new URL('../mockups/colour-sonoma.jpg', import.meta.url)), sonoma)
const out = join(await makeTempDir(), 'Converted')
mkdirSync(out, { recursive: true })

const frames: Record<string, ReturnType<typeof ansiRow>[]> = {}
const log: string[] = []

async function session(name: string, steps: (s: Session) => Promise<void>) {
  const app = render(
    <App
      initialWidth={W}
      initialHeight={H}
      prefs={{ ...DEFAULT_PREFERENCES, theme: 'dark', defaultOutput: out }}
    />,
  )
  const frame = () => plain(app.lastFrame())
  const snap = (k: string) => {
    frames[`${name}.${k}`] = (app.lastFrame() ?? '').split('\n').map((l) => ansiRow(l, W))
    log.push(`--- ${name}.${k}\n${frame()}`)
  }
  const end = Date.now() + 20_000
  while (!frame().includes('1 convert')) {
    if (Date.now() > end) throw new Error('home never drew')
    await settle(25)
  }
  await settle(700)
  try {
    await steps({ app, frame, snap })
  } catch (e) {
    log.push(`!!! ${name}: ${(e as Error).message}\n${frame()}`)
  }
  app.unmount()
}
interface Session {
  app: ReturnType<typeof render>
  frame: () => string
  snap: (k: string) => void
}

await session('home', async ({ snap }) => {
  snap('convert')
})

await session('convert', async ({ app, frame, snap }) => {
  app.stdin.write(esc(photo))
  await settle(1500)
  snap('staged')
  app.stdin.write(ENTER)
  await settle(1500)
  snap('format')
  app.stdin.write(DOWN)
  await settle(4000)
  snap('format-webp')
  for (let i = 1; i <= 8 && !/Done/.test(frame()); i++) {
    app.stdin.write(ENTER)
    await settle(2000)
    snap(`step${i}`)
  }
})

const RIGHT = `${ESC}[C`
await session('edit', async ({ app, snap }) => {
  app.stdin.write('4')
  await settle(500)
  app.stdin.write(esc(photo))
  await settle(1500)
  app.stdin.write(ENTER)
  await settle(1500)
  snap('picker')
  app.stdin.write(DOWN)
  await settle(300)
  app.stdin.write(RIGHT)
  await settle(300)
  app.stdin.write(RIGHT)
  await settle(300)
  snap('boost')
})

await session('colour', async ({ app, frame, snap }) => {
  app.stdin.write('6')
  await settle(500)
  snap('home')
  app.stdin.write('a')
  await settle(500)
  app.stdin.write(esc(sonoma))
  await settle(400)
  app.stdin.write(ENTER)
  await settle(2500)
  snap('extract')
  void frame
})

await session('menu', async ({ app, snap }) => {
  app.stdin.write('/')
  await settle(500)
  snap('open')
})

mkdirSync('/tmp/forge-readme', { recursive: true })
writeFileSync('/tmp/forge-readme/frames.json', JSON.stringify(frames))
writeFileSync('/tmp/forge-readme/frames.txt', log.join('\n'))
console.log(log.join('\n'))
process.exit(0)
