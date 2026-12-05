import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_PREFERENCES } from '../../src/config/preferences.js'
import { App } from '../../src/shell/App.js'
import { fakeYtDlp, type YtScenario } from '../helpers/fake-ytdlp.js'
import { makeTempDir } from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'

/**
 * Video links in the app (spec 2026-12-04-video-links-design,
 * mockups/video-links-2026-12-round2.html), against a stand-in yt-dlp that
 * hands over a real clip, and the machine's own ffmpeg.
 */
const ESC = String.fromCharCode(27)
const ENTER = String.fromCharCode(13)
const SGR = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms))
const LINK = 'https://www.instagram.com/reel/C9xKq2LsT4e/'
const REEL = {
  title: 'Morning run in Lisbon #run',
  uploader: 'natgeo',
  duration: 2,
  is_live: false,
  extractor_key: 'Instagram',
  id: 'C9xKq2LsT4e',
}

const savedXdg = process.env.XDG_CONFIG_HOME
afterEach(() => {
  if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = savedXdg
})

async function start(mode: string, scenario: YtScenario = {}) {
  const clip = await makeClip({ seconds: 2, ext: 'mp4' })
  const yt = await fakeYtDlp({ facts: REEL, file: clip, ...scenario })
  const dir = await makeTempDir()
  const app = render(
    <App
      initialWidth={80}
      initialHeight={24}
      prefs={{ ...DEFAULT_PREFERENCES, theme: 'dark', defaultOutput: dir }}
    />,
  )
  const frame = () => (app.lastFrame() ?? '').replace(SGR, '')
  const until = async (what: string, cond: () => boolean, ms = 20_000) => {
    const end = Date.now() + ms
    while (!cond()) {
      if (Date.now() > end) throw new Error(`until gave up: ${what}\n${frame()}`)
      await settle(25)
    }
  }
  await until('home', () => frame().includes('1 convert'))
  await settle(400)
  app.stdin.write(mode)
  await settle()
  /** Typed into the field, then ↵, as transcribe's tests give a link. */
  const paste = async (text: string) => {
    app.stdin.write(text)
    await settle()
    app.stdin.write(ENTER)
  }
  return { app, frame, until, dir, yt, paste }
}

describe.skipIf(!ffmpegHere || process.platform === 'win32')('video links on home', () => {
  it('edit: a pasted link becomes the video, Download first, saved under its title', async () => {
    const { app, frame, until, dir, paste } = await start('4')
    await paste(LINK)
    await until('staged', () => frame().includes('natgeo · 0:02 · 320×240'))
    expect(frame()).toContain('Instagram')
    expect(frame()).toContain('Morning run in Lisbon')
    expect(frame()).not.toContain('#run')
    expect(frame()).toContain('or paste another link')
    app.stdin.write(ENTER)
    await until('edit list', () => frame().includes('❯ Download'))
    expect(frame()).toMatch(/❯ Download/)
    expect(frame()).toContain('Saves the video as the site sends')
    // On its own: a blank row before Trim.
    const lines = frame().split('\n')
    const at = lines.findIndex((l) => l.includes('❯ Download'))
    expect(lines[at + 1]?.split('│')[0]?.trim()).toBe('')
    expect(lines[at + 2]).toContain('Trim')
    app.stdin.write(ENTER)
    await until('save as', () => frame().includes('Save as'))
    expect(frame()).toContain('Morning run in Lisbon')
    expect(frame()).not.toContain('Same location')
    await settle(300)
    app.stdin.write(ENTER)
    await until('done', () => frame().includes('↵ Home'), 40_000)
    expect(existsSync(join(dir, 'Morning run in Lisbon.mp4'))).toBe(true)
    // Saved as it came: only its size, no change to compare.
    expect(frame()).not.toContain('same size')
    expect(frame()).not.toMatch(/now .* was /)
    app.unmount()
  }, 90_000)

  it('convert: the link’s video goes to Convert to, as any MP4', async () => {
    const { app, frame, until, paste } = await start('1')
    await paste(LINK)
    await until('staged', () => frame().includes('natgeo · 0:02 · 320×240'))
    app.stdin.write(ENTER)
    await until('convert to', () => frame().includes('Convert to'))
    expect(frame()).toContain('HEVC')
    expect(frame()).toContain('Instagram')
    app.unmount()
  }, 60_000)

  it('↵ before the video is in: Downloading, then edit’s list by itself', async () => {
    const { app, frame, until, paste } = await start('4', { delayMs: 1500 })
    await paste(LINK)
    await until('facts', () => frame().includes('Morning run in Lisbon'))
    app.stdin.write(ENTER)
    await until('downloading', () => frame().includes('Downloading'))
    expect(frame()).toContain('esc')
    await until('edit list', () => frame().includes('❯ Download'), 20_000)
    app.unmount()
  }, 60_000)

  it('esc stops the download and empties home', async () => {
    const { app, frame, until, paste } = await start('4', { hang: true })
    await paste(LINK)
    await until('facts', () => frame().includes('Morning run in Lisbon'))
    app.stdin.write(ESC)
    await until('empty home', () => frame().includes('Drop a file here'))
    app.unmount()
  }, 60_000)

  it('no yt-dlp: the field says what the link needs, beside ↵ install', async () => {
    const { app, frame, until, yt, paste } = await start('4')
    await rm(join(yt.home, 'forge', 'extensions', 'yt-dlp'), { recursive: true, force: true })
    await paste(LINK)
    await until('needs', () => frame().includes('Video links need yt-dlp'))
    expect(frame()).toContain('install')
    app.unmount()
  }, 60_000)

  it('a site that wants you signed in: borrow the browser’s sign-in, remembered for the site', async () => {
    const { app, frame, until, yt, paste } = await start('4', {
      error: 'Requested content is not available, rate-limit reached or login required',
      fixedBySignIn: true,
    })
    await paste(LINK)
    await until('asks', () => frame().includes('Instagram wants you signed in.'))
    expect(frame()).toContain('Cannot get this video')
    expect(frame()).toMatch(/use \w+’s sign-in/)
    app.stdin.write(ENTER)
    await until('staged', () => frame().includes('natgeo · 0:02 · 320×240'))
    const saved = JSON.parse(await readFile(join(yt.home, 'forge', 'config.json'), 'utf8'))
    expect(Object.keys(saved.signIn ?? {})).toEqual(['Instagram'])
    app.unmount()
  }, 60_000)

  it('a file dropped after takes the link’s place: never a batch with a temp folder', async () => {
    const { app, frame, until, paste } = await start('1')
    await paste(LINK)
    await until('staged', () => frame().includes('natgeo · 0:02 · 320×240'))
    const other = await makeClip({ seconds: 1 })
    await paste(other)
    await until('replaced', () => frame().includes('clip.mov'))
    expect(frame()).not.toContain('Instagram')
    expect(frame()).not.toContain('MIXED')
    app.unmount()
  }, 60_000)

  it('a file dropped while the link is still coming wins: the download is let go', async () => {
    const { app, frame, until, paste } = await start('1', { delayMs: 1500 })
    await paste(LINK)
    await until('facts', () => frame().includes('Morning run in Lisbon'))
    const other = await makeClip({ seconds: 1 })
    app.stdin.write(other)
    await settle()
    await until('file', () => frame().includes('clip.mov'))
    // The download, had it not been let go, would land and take over.
    await settle(2500)
    expect(frame()).toContain('clip.mov')
    expect(frame()).not.toContain('Instagram')
    app.unmount()
  }, 60_000)

  it('Ctrl+N while Downloading starts over, and nothing carries on by itself', async () => {
    const { app, frame, until, paste } = await start('4', { delayMs: 1500 })
    await paste(LINK)
    await until('facts', () => frame().includes('Morning run in Lisbon'))
    app.stdin.write(ENTER)
    await until('downloading', () => frame().includes('Downloading'))
    app.stdin.write(String.fromCharCode(14))
    await until('home', () => frame().includes('Drop a file here'))
    await settle(2500)
    expect(frame()).toContain('Drop a file here')
    expect(frame()).not.toContain('❯ Download')
    app.unmount()
  }, 60_000)

  it('pdf: a link is refused, saying where it goes', async () => {
    const { app, frame, until, paste } = await start('3')
    await paste(LINK)
    await until('refused', () => frame().includes('PDF takes documents.'))
    app.unmount()
  }, 60_000)
})
