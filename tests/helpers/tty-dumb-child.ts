/**
 * Runs the real CLI entrypoint as a `TERM=dumb` terminal would: both streams
 * TTYs, but a terminal that cannot draw the full-screen app (B7, 2026-11).
 * See tty-gate-child.ts for why the import is dynamic.
 */
Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true })
Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true })
process.env.TERM = 'dumb'

await import('../../src/index.js')
