import { existsSync } from 'node:fs'
import { chmod, copyFile, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isForgeError } from '../../src/core/errors.js'
import {
  byteCounter,
  fetchSound,
  fetchVideo,
  type LinkEvent,
  readFacts,
  type YouTubeEvent,
  ytDlpMissing,
} from '../../src/engines/video-link.js'
import { setChosenPath } from '../../src/extensions/own.js'
import { installed } from '../../src/extensions/paths.js'
import { fakeYtDlp } from '../helpers/fake-ytdlp.js'
import { makeTempDir } from '../helpers/fixtures.js'

const URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const saved = process.env.XDG_CONFIG_HOME
afterEach(() => {
  if (saved === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = saved
})

const callsOf = async (path: string) =>
  (await readFile(path, 'utf8'))
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as string[])

const codeOf = async (p: Promise<unknown>) => {
  const e = await p.catch((x: unknown) => x)
  return isForgeError(e) ? `${e.code}: ${e.detail}` : String(e)
}

/** A fake yt-dlp is a #! script, which Windows cannot start; fetchSound is the same everywhere. */
describe.skipIf(process.platform === 'win32')('fetchSound', () => {
  it('tells the facts first, then the bytes, then hands over the sound file', async () => {
    await fakeYtDlp({
      bytes: [
        [1024, 4096],
        [4096, 4096],
      ],
    })
    const events: YouTubeEvent[] = []
    const got = await fetchSound(URL, { onEvent: (e) => events.push(e) })
    expect(events).toEqual([
      { kind: 'facts', facts: { title: 'Me at the zoo', uploader: 'jawed', seconds: 19 } },
      { kind: 'bytes', done: 1024, total: 4096 },
      { kind: 'bytes', done: 4096, total: 4096 },
    ])
    expect(got.facts).toEqual({ title: 'Me at the zoo', uploader: 'jawed', seconds: 19 })
    expect(await readFile(got.path, 'utf8')).toBe('sound')
    await got.dispose()
    expect(existsSync(dirname(got.path))).toBe(false)
  })

  it('runs yt-dlp once, on Forge’s own node, for the sound alone', async () => {
    const { calls } = await fakeYtDlp({})
    await (await fetchSound(URL)).dispose()
    const [argv, ...more] = await callsOf(calls)
    expect(more).toEqual([])
    expect(argv).toContain(`node:${process.execPath}`)
    expect(argv).toContain('--no-playlist')
    expect(argv?.[argv.indexOf('-f') + 1]).toBe('bestaudio[ext=m4a]/bestaudio/best')
    expect(argv?.at(-1)).toBe(URL)
  })

  it.each([
    [
      "Private video. Sign in if you've been granted access to this video",
      'This video is private.',
    ],
    ['This video is unavailable', 'This video is unavailable.'],
    [
      'Sign in to confirm your age. This video may be inappropriate for some users.',
      'This video is age-restricted.',
    ],
    [
      'Join this channel to get access to members-only content like this video',
      'This video is for channel members only.',
    ],
    ['This live event will begin in 3 hours.', 'This video has not started yet.'],
  ])('refuses "%s" in plain words, without updating', async (error, words) => {
    const { calls } = await fakeYtDlp({ error })
    expect(await codeOf(fetchSound(URL))).toBe(`link-unavailable: ${words}`)
    expect(await callsOf(calls)).toHaveLength(1)
  })

  it('refuses a live stream', async () => {
    await fakeYtDlp({
      facts: { title: 'Live', uploader: 'x', duration: 0, is_live: true },
      hang: true,
    })
    expect(await codeOf(fetchSound(URL))).toBe('link-unavailable: This is a live stream.')
  })

  it('updates yt-dlp once and tries again when YouTube has changed under it', async () => {
    const { calls } = await fakeYtDlp({
      error: 'Unable to extract nsig function code',
      fixedByUpdate: true,
    })
    const got = await fetchSound(URL)
    await got.dispose()
    const runs = await callsOf(calls)
    expect(runs.map((a) => a.includes('--update'))).toEqual([false, true, false])
  })

  it('gives up after one update', async () => {
    const { calls } = await fakeYtDlp({ error: 'Unable to extract nsig function code' })
    expect(await codeOf(fetchSound(URL))).toMatch(
      /^link-unavailable: yt-dlp could not fetch this video/,
    )
    expect(await callsOf(calls)).toHaveLength(3)
  })

  it('stops, and leaves nothing behind, when asked to', async () => {
    await fakeYtDlp({ hang: true })
    const stop = new AbortController()
    let dir = ''
    const running = fetchSound(URL, {
      signal: stop.signal,
      onEvent: (e) => {
        if (e.kind === 'facts') stop.abort(new Error('stopped'))
      },
      onDir: (d) => {
        dir = d
      },
    })
    await expect(running).rejects.toThrow('stopped')
    expect(dir).not.toBe('')
    expect(existsSync(dir)).toBe(false)
  })

  it('never updates a yt-dlp of the user’s own, and uses it instead of Forge’s', async () => {
    const { home, calls } = await fakeYtDlp({ error: 'Unable to extract nsig function code' })
    const mine = join(await makeTempDir(), 'yt-dlp')
    await copyFile(join(home, 'forge', 'extensions', 'yt-dlp', '2026.08.19', 'yt-dlp'), mine)
    await chmod(mine, 0o755)
    await setChosenPath('yt-dlp', mine)
    expect(await codeOf(fetchSound(URL))).toMatch(
      /^link-unavailable: yt-dlp could not fetch this video/,
    )
    expect((await callsOf(calls)).map((a) => a.includes('--update'))).toEqual([false])
    expect(await installed('yt-dlp')).toBeUndefined()
  })

  it('says yt-dlp is not installed', async () => {
    process.env.XDG_CONFIG_HOME = await makeTempDir()
    expect(await codeOf(fetchSound(URL))).toMatch(/^extension-missing: /)
  })
})

const IG = 'https://www.instagram.com/reel/C9xKq2LsT4e/'
const FFMPEG = '/opt/homebrew/bin/ffmpeg'
const REEL = {
  title: 'Morning run in Lisbon #run #fyp',
  uploader: 'natgeo',
  duration: 42,
  is_live: false,
  extractor_key: 'Instagram',
  id: 'C9xKq2LsT4e',
  filesize_approx: 4000,
}

describe.skipIf(process.platform === 'win32')('fetchVideo', () => {
  it('asks for an MP4 that plays on any Mac, joined by ffmpeg', async () => {
    const { calls } = await fakeYtDlp({ facts: REEL })
    await (await fetchVideo(IG, FFMPEG)).dispose()
    const [argv] = await callsOf(calls)
    expect(argv?.[argv.indexOf('-f') + 1]).toBe(
      'bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b[vcodec^=avc1][acodec^=mp4a]/bv*+ba/b',
    )
    expect(argv?.[argv.indexOf('--merge-output-format') + 1]).toBe('mp4')
    expect(argv?.[argv.indexOf('--ffmpeg-location') + 1]).toBe(FFMPEG)
    expect(argv).toContain('--no-playlist')
    expect(argv).not.toContain('--cookies-from-browser')
    // Never an option, whatever the link says.
    expect(argv?.slice(-2)).toEqual(['--', IG])
  })

  it('names the file after the title, before its hashtags', async () => {
    await fakeYtDlp({ facts: REEL })
    const got = await fetchVideo(IG, FFMPEG)
    expect(got.path.endsWith('/Morning run in Lisbon.mp4')).toBe(true)
    expect(await readFile(got.path, 'utf8')).toBe('video')
    expect(got.facts).toEqual({
      title: 'Morning run in Lisbon #run #fyp',
      uploader: 'natgeo',
      seconds: 42,
      site: 'Instagram',
      id: 'C9xKq2LsT4e',
      bytes: 4000,
    })
    await got.dispose()
    expect(existsSync(dirname(got.path))).toBe(false)
  })

  it('counts the bytes against the size the site gave', async () => {
    await fakeYtDlp({
      facts: REEL,
      bytes: [
        [1000, 3000],
        [3000, 3000],
      ],
    })
    const events: LinkEvent[] = []
    await (await fetchVideo(IG, FFMPEG, { onEvent: (e) => events.push(e) })).dispose()
    expect(events.filter((e) => e.kind === 'bytes')).toEqual([
      { kind: 'bytes', done: 1000, total: 4000 },
      { kind: 'bytes', done: 3000, total: 4000 },
    ])
  })

  it('borrows the browser’s sign-in when asked', async () => {
    const { calls } = await fakeYtDlp({ facts: REEL })
    await (await fetchVideo(IG, FFMPEG, { signIn: 'chrome' })).dispose()
    const [argv] = await callsOf(calls)
    expect(argv?.[argv.indexOf('--cookies-from-browser') + 1]).toBe('chrome')
  })

  it.each([
    ['Requested content is not available, rate-limit reached or login required'],
    ['This content is only available for registered users. Use --cookies-from-browser'],
  ])('says the site wants you signed in for "%s", without updating', async (error) => {
    const { calls } = await fakeYtDlp({ error })
    expect(await codeOf(fetchVideo(IG, FFMPEG))).toBe(
      'link-sign-in: Instagram wants you signed in.',
    )
    expect(await callsOf(calls)).toHaveLength(1)
  })

  it('says so again, naming the browser, when its sign-in did not help', async () => {
    await fakeYtDlp({ error: 'login required' })
    const e = await fetchVideo(IG, FFMPEG, { signIn: 'chrome' }).catch((x: unknown) => x)
    expect(isForgeError(e) && e.detail).toBe('Instagram still wants you signed in.')
    expect(isForgeError(e) && e.shellHint).toBe(
      'Sign in to Instagram in Chrome, then paste the link again.',
    )
  })

  it('works once the sign-in is borrowed', async () => {
    await fakeYtDlp({ facts: REEL, error: 'login required', fixedBySignIn: true })
    const got = await fetchVideo(IG, FFMPEG, { signIn: 'chrome' })
    expect(got.facts.title).toBe('Morning run in Lisbon #run #fyp')
    await got.dispose()
  })

  it('says Safari’s sign-in needs Full Disk Access when it cannot be read', async () => {
    await fakeYtDlp({
      error: 'login required',
      stderr:
        "PermissionError: [Errno 1] Operation not permitted: '/Users/me/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'",
    })
    const e = await fetchVideo(IG, FFMPEG, { signIn: 'safari' }).catch((x: unknown) => x)
    expect(isForgeError(e) && `${e.code}: ${e.title} · ${e.detail}`).toBe(
      'link-sign-in-blocked: Cannot use Safari’s sign-in · Your terminal needs Full Disk Access.',
    )
  })

  it.each([
    ['Unsupported URL: https://example.com/', 'No video at this link.'],
    ['No video formats found!', 'No video in this post.'],
  ])('refuses "%s" in plain words', async (error, words) => {
    await fakeYtDlp({ error })
    expect(await codeOf(fetchVideo(IG, FFMPEG))).toBe(`link-unavailable: ${words}`)
  })
})

describe('readFacts', () => {
  it('keeps what the site said, and leaves out what it did not', () => {
    expect(readFacts({ title: 'A', uploader: 'b', duration: 3 })).toEqual({
      title: 'A',
      uploader: 'b',
      seconds: 3,
    })
    expect(readFacts({ title: 'A', filesize: null, filesize_approx: 12 }).bytes).toBe(12)
  })
})

describe('byteCounter', () => {
  it('adds up the picture’s and the sound’s downloads', () => {
    const count = byteCounter()
    expect(count('137 500 1000')).toEqual({ done: 500, total: 1000 })
    expect(count('137 1000 1000')).toEqual({ done: 1000, total: 1000 })
    expect(count('140 100 400')).toEqual({ done: 1100, total: 1400 })
  })

  it('never reports less than the size the site gave', () => {
    expect(byteCounter(5000)('137 500 1000')).toEqual({ done: 500, total: 5000 })
  })

  it('reads the older two-number line, and skips a line with no total', () => {
    const count = byteCounter()
    expect(count('NA NA')).toBeUndefined()
    expect(count('100 400')).toEqual({ done: 100, total: 400 })
  })
})

describe('no yt-dlp', () => {
  it('points at the extension wherever the catalogue has a build', () => {
    for (const [platform, arch] of [
      ['darwin', 'arm64'],
      ['darwin', 'x64'],
      ['linux', 'x64'],
      ['linux', 'arm64'],
      ['win32', 'x64'],
      ['win32', 'arm64'],
    ] as const) {
      expect(ytDlpMissing(platform, arch).code, `${platform}-${arch}`).toBe('extension-missing')
    }
  })

  it("asks for the user's own where there is no build", () => {
    const e = ytDlpMissing('linux', 'ia32')
    expect(e.code).toBe('link-unavailable')
    expect(e.detail).toBe('Video links on Linux need yt-dlp on your PATH.')
    expect(e.hint).toMatch(/PATH/)
    expect(ytDlpMissing('freebsd', 'x64').detail).toMatch(/^Video links on this system need/)
  })
})
