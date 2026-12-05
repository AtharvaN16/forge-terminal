/**
 * The browsers whose sign-in yt-dlp can borrow (`--cookies-from-browser`,
 * spec 2026-12-04-video-links-design §5), and how Forge names them. Arc and
 * other Chromium browsers keep their own keychain entry, which yt-dlp
 * cannot open, so they are not here.
 */
export const SIGN_IN_BROWSERS = {
  chrome: 'Chrome',
  safari: 'Safari',
  firefox: 'Firefox',
  brave: 'Brave',
  edge: 'Edge',
  chromium: 'Chromium',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
} as const

export type SignInBrowser = keyof typeof SIGN_IN_BROWSERS

export const isSignInBrowser = (v: unknown): v is SignInBrowser =>
  typeof v === 'string' && Object.hasOwn(SIGN_IN_BROWSERS, v)

export const browserName = (b: SignInBrowser): string => SIGN_IN_BROWSERS[b]
