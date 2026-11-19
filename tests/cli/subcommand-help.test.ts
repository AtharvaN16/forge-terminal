// Every subcommand answers --help with its usage, and --help never runs one
// (07-cli #7: `forge menu install --help` would have installed the menu).
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { parseArgs, subcommandHelp } from '../../src/cli/args.js'
import { parseMenuArgs } from '../../src/menu/command.js'
import { makeTempDir } from '../helpers/fixtures.js'
import { TSX_CLI } from '../helpers/run-forge.js'

const SUBCOMMANDS = [
  'probe',
  'clip',
  'transcribe',
  'watch',
  'config',
  'extensions',
  'update',
  'uninstall',
  'mcp',
  'menu',
  'palette',
  'scale',
  'card',
]

/** What parseArgs printed before ending the parse as help. */
function helpOf(argv: string[]): { out: string; code?: string } {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  try {
    parseArgs(argv)
    return { out: '' }
  } catch (e) {
    return {
      out: write.mock.calls.map((c) => String(c[0])).join(''),
      code: (e as { code?: string }).code,
    }
  } finally {
    write.mockRestore()
  }
}

describe('forge <subcommand> --help', () => {
  it.each(SUBCOMMANDS)('%s has a usage', (sub) => {
    expect(subcommandHelp([sub, '--help'])).toMatch(new RegExp(`forge ${sub}\\b`))
    expect(subcommandHelp([sub, '-h'])).toBe(subcommandHelp([sub, '--help']))
  })

  it.each(SUBCOMMANDS.filter((s) => s !== 'mcp' && s !== 'menu'))(
    'parseArgs prints it for %s and ends as help, not as a command',
    (sub) => {
      const { out, code } = helpOf([sub, '--help'])
      expect(out).toMatch(new RegExp(`forge ${sub}\\b`))
      expect(code).toBe('commander.helpDisplayed')
    },
  )

  it('wherever --help comes: forge watch in --to webp --help', () => {
    expect(helpOf(['watch', 'in', '--to', 'webp', '--help']).code).toBe('commander.helpDisplayed')
  })

  it('after -- it is a file name', () => {
    expect(subcommandHelp(['probe', '--', '--help'])).toBeUndefined()
  })

  it('no help, no usage', () => {
    expect(subcommandHelp(['probe', 'a.jpg'])).toBeUndefined()
    expect(subcommandHelp(['photo.jpg', '--help'])).toBeUndefined()
  })
})

describe('forge menu install|remove', () => {
  it('takes nothing else', () => {
    expect(() => parseMenuArgs(['install', 'x'])).toThrow(
      expect.objectContaining({ code: 'invalid-arguments' }),
    )
    expect(parseMenuArgs(['install'])).toEqual({ kind: 'install' })
  })

  it.each([
    ['menu', 'install', '--help'],
    ['mcp', '--help'],
  ])(
    'forge %s %s … prints usage and exits 0, doing nothing',
    async (...argv) => {
      // A home and config of its own: were --help ever to install, it must
      // land here, never in this Mac's ~/Library/Services.
      const home = await makeTempDir()
      const run = spawnSync(
        process.execPath,
        [TSX_CLI, join(process.cwd(), 'src', 'index.ts'), ...argv],
        {
          encoding: 'utf8',
          timeout: 20_000,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, 'config') },
        },
      )
      expect(run.status).toBe(0)
      expect(run.stdout).toMatch(new RegExp(`forge ${argv[0]}\\b`))
      expect(readdirSync(home)).toEqual([])
    },
    30_000,
  )
})
