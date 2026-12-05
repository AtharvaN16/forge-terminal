import { existsSync } from 'node:fs'
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { fakeYtDlp } from '../helpers/fake-ytdlp.js'
import { makeTempDir } from '../helpers/fixtures.js'
import { ffmpegHere, makeClip } from '../helpers/media.js'
import { runForge } from '../helpers/run-forge.js'

/** Video links on the CLI (video links spec §6), against a stand-in yt-dlp handing over a real clip. */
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

describe('parseArgs, for links', () => {
  it('reads a link alone as a download', () => {
    expect(parseArgs([LINK])).toMatchObject({ kind: 'edit', inputs: [LINK], download: true })
  })

  it('carries the browser whose sign-in to use', () => {
    expect(parseArgs([LINK, '--cookies-from-browser', 'Chrome'])).toMatchObject({
      signIn: 'chrome',
    })
    expect(parseArgs([LINK, '--to', 'gif', '--cookies-from-browser', 'safari'])).toMatchObject({
      kind: 'convert',
      signIn: 'safari',
    })
  })

  it('refuses a browser yt-dlp cannot read', () => {
    expect(() => parseArgs([LINK, '--cookies-from-browser', 'arc'])).toThrow(/arc/)
  })

  it('reads a file here named like a site as that file, not a link', async () => {
    const here = await makeTempDir()
    const cwd = process.cwd()
    await writeFile(join(here, 'x.com'), 'not a link')
    process.chdir(here)
    try {
      expect(() => parseArgs(['x.com'])).toThrow(/No target format/)
    } finally {
      process.chdir(cwd)
    }
  })

  it('still asks for a target for a file alone', () => {
    expect(() => parseArgs(['clip.mp4'])).toThrow(/No target format/)
  })
})

describe.skipIf(!ffmpegHere || process.platform === 'win32')('the CLI, for links', () => {
  it('downloads a link alone into the current folder, under its title', async () => {
    await fakeYtDlp({ facts: REEL, file: await makeClip({ seconds: 2, ext: 'mp4' }) })
    const here = await makeTempDir()
    const run = await runForge([LINK], { cwd: here, timeoutMs: 60_000 })
    expect(run.exitCode, run.stderr).toBe(0)
    expect(await readdir(here)).toEqual(['Morning run in Lisbon.mp4'])
  })

  it('converts a link like a file, the result in the current folder', async () => {
    await fakeYtDlp({ facts: REEL, file: await makeClip({ seconds: 2, ext: 'mp4' }) })
    const here = await makeTempDir()
    const run = await runForge([LINK, '--to', 'gif'], { cwd: here, timeoutMs: 60_000 })
    expect(run.exitCode, run.stderr).toBe(0)
    expect(existsSync(join(here, 'Morning run in Lisbon.gif'))).toBe(true)
  })

  it('says when the site wants you signed in, and how to pass a browser', async () => {
    await fakeYtDlp({ error: 'login required' })
    const here = await makeTempDir()
    const run = await runForge([LINK], { cwd: here, timeoutMs: 60_000 })
    expect(run.exitCode).not.toBe(0)
    expect(run.stderr).toContain('Instagram wants you signed in.')
    expect(run.stderr).toContain('--cookies-from-browser')
  })

  it('refuses a playlist alone, naming it', async () => {
    const here = await makeTempDir()
    const run = await runForge(
      ['https://www.youtube.com/playlist?list=PL590L5WQmH8fJ54F369BLDSqIwcs-TCfs'],
      { cwd: here, timeoutMs: 60_000 },
    )
    expect(run.exitCode).not.toBe(0)
    expect(run.stderr).toContain('This is a playlist.')
  })

  it('refuses a playlist, naming it', async () => {
    const here = await makeTempDir()
    const run = await runForge(
      ['https://www.youtube.com/playlist?list=PL590L5WQmH8fJ54F369BLDSqIwcs-TCfs', '--to', 'gif'],
      { cwd: here, timeoutMs: 60_000 },
    )
    expect(run.exitCode).not.toBe(0)
    expect(run.stderr).toContain('This is a playlist.')
  })
})
