import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PDFDict as Dict, PDFDocument, PDFObject, PDFRef as Ref } from 'pdf-lib'
import { conversionFailed, encryptedSource, lockForbids } from '../core/errors.js'
import { loadPdfLib } from './libs.js'
import { unlocks } from './pdfium.js'

/**
 * A password-protected PDF's page operations, on a Mac: Apple's PDFKit opens
 * it, Forge changes the pages, and PDFKit locks the result with the same
 * password (helpers/pdf-lock). No library Forge can ship writes an encrypted
 * PDF (pdf-lib has no encryption; pdfium's wasm build cannot save), so off a
 * Mac a locked PDF still only converts to images.
 *
 * The password reaches the helper on stdin, never in its arguments, and the
 * unlocked bytes come back on stdout: nothing unlocked is written to disk
 * except as the locked output.
 */

/** What the original's lock was, so the copy gets the same one. */
export interface Lock {
  /** The file needs a password to open at all. */
  open: boolean
  /** The password given is the owner's (full rights), not only the opener's. */
  owner: boolean
  /** PDFKit's PDFAccessPermissions bits: what someone without the owner's password may do. */
  permissions: number
}

/** Page management (merge, split, extract, delete, rotate), or changes to the content (compress). */
export type LockNeeds = 'assembly' | 'changes'

const NAME = 'forge-pdf-lock'

/** Beside the bundle in dist/helpers (published), or the repo's dist when run from source. */
export function lockHelperPaths(here: string): string[] {
  return [
    join(here, 'helpers', NAME),
    join(here, '..', 'helpers', NAME),
    join(here, '..', '..', 'dist', 'helpers', NAME),
  ]
}

/** The helper, when this is a Mac and it was built. FORGE_PDF_LOCK_HELPER (tests) pins one. */
export function lockHelper(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const pinned = env.FORGE_PDF_LOCK_HELPER
  if (pinned !== undefined) return pinned !== '' && existsSync(pinned) ? pinned : undefined
  if (platform !== 'darwin') return undefined
  return lockHelperPaths(dirname(fileURLToPath(import.meta.url))).find((p) => existsSync(p))
}

/** Whether a locked PDF's pages can be changed here. */
export const editsLockedPdfs = (): boolean => lockHelper() !== undefined

/** Whether this locked file opens without a password (it only limits what may be done). */
export async function opensWithoutPassword(path: string): Promise<boolean> {
  return unlocks(path, '')
}

/**
 * Whether this locked file needs a password for this change: to open at all,
 * or because its lock forbids the change (then the owner's password lifts it).
 * Off a Mac, or with no helper, it always does.
 */
export async function needsPasswordFor(path: string, needs: LockNeeds): Promise<boolean> {
  if (!(await opensWithoutPassword(path))) return true
  const helper = lockHelper()
  if (helper === undefined) return true
  const ran = await runHelper(helper, ['allows', path, needs], Buffer.alloc(0))
  return ran.status !== 0
}

/** One merged copy of several locked files: the strictest of their locks. */
export function joinLocks(locks: readonly Lock[]): Lock | undefined {
  if (locks.length === 0) return undefined
  return {
    open: locks.some((l) => l.open),
    owner: locks.every((l) => l.owner),
    permissions: locks.reduce((all, l) => all & l.permissions, 0xff),
  }
}

interface Ran {
  status: number | null
  stdout: Buffer
  stderr: string
}

function runHelper(helper: string, args: string[], input: Buffer): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(helper, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    child.stdout.on('data', (b: Buffer) => out.push(b))
    child.stderr.on('data', (b: Buffer) => {
      err = (err + b.toString()).slice(-2000)
    })
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout: Buffer.concat(out), stderr: err }))
    // A helper that exits early (a wrong password) closes stdin under us.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

/**
 * Opens a locked PDF: its unlocked bytes, and its lock. pdfium decides
 * whether the password opens it, as it does for Convert; PDFKit opens some
 * files with any password at all (an AES-256 one, measured), so its word is
 * not taken for that.
 */
export async function openLocked(
  path: string,
  password: string | undefined,
  needs: LockNeeds,
): Promise<{ bytes: Uint8Array; lock?: Lock }> {
  const helper = lockHelper()
  if (helper === undefined) throw encryptedSource(path)
  const open = !(await opensWithoutPassword(path))
  if (open && (password === undefined || password === ''))
    throw encryptedSource(path, { edits: true })
  if (open && !(await unlocks(path, password as string))) {
    throw encryptedSource(path, { attempted: true })
  }
  const header = `${JSON.stringify({ password: password ?? '', needs })}\n`
  const ran = await runHelper(helper, ['open', path], Buffer.from(header))
  if (ran.status === 2) throw encryptedSource(path, { attempted: password !== undefined })
  if (ran.status === 3) throw lockForbids(path, password !== undefined && password !== '')
  if (ran.status !== 0) throw conversionFailed(path, new Error(ran.stderr.trim() || NAME))
  const newline = ran.stdout.indexOf(0x0a)
  const said = JSON.parse(ran.stdout.subarray(0, newline).toString()) as {
    owner: boolean
    permissions: number
    encrypted?: boolean
  }
  const bytes = new Uint8Array(ran.stdout.subarray(newline + 1))
  // Not locked after all (only pdf-lib thought so): nothing to put back.
  if (said.encrypted === false && !open) return { bytes }
  return { bytes, lock: { open, owner: said.owner, permissions: said.permissions } }
}

/** Locks `bytes` as `lock` says, with `password`. */
export async function sealLocked(
  bytes: Uint8Array,
  password: string | undefined,
  lock: Lock,
  path: string,
): Promise<Uint8Array> {
  const helper = lockHelper()
  if (helper === undefined) throw encryptedSource(path)
  const header = `${JSON.stringify({ password: password ?? '', ...lock })}\n`
  const ran = await runHelper(helper, ['seal'], Buffer.concat([Buffer.from(header), bytes]))
  if (ran.status !== 0 || ran.stdout.length === 0) {
    throw conversionFailed(path, new Error(ran.stderr.trim() || NAME))
  }
  return new Uint8Array(ran.stdout)
}

/**
 * PDFKit's unlocked copy sometimes keeps a form's fields on the pages but
 * drops the form that lists them (measured), and then nothing fills them in.
 * The list is rebuilt from the fields the pages still carry.
 */
export async function restoreForm(doc: PDFDocument): Promise<void> {
  const { PDFName, PDFDict, PDFRef, PDFArray, PDFString } = await loadPdfLib()
  const catalog = doc.catalog
  if (catalog.has(PDFName.of('AcroForm'))) return
  const lookup = (ref: PDFObject | undefined): Dict | undefined =>
    ref instanceof PDFRef ? doc.context.lookupMaybe(ref, PDFDict) : undefined
  const isField = (d: Dict) => d.has(PDFName.of('T')) || d.has(PDFName.of('FT'))
  const roots = new Map<string, Ref>()
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      let ref: PDFObject | undefined = annots.get(i)
      let dict = lookup(ref)
      if (!dict || dict.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue
      // Up to the field at the top: a widget's /Parent is its field, never a page.
      for (let parent = dict.get(PDFName.of('Parent')); ; parent = dict.get(PDFName.of('Parent'))) {
        const up = lookup(parent)
        if (!up || !isField(up)) break
        ref = parent
        dict = up
      }
      if (isField(dict) && ref instanceof PDFRef) roots.set(ref.toString(), ref)
    }
  }
  if (roots.size === 0) return
  catalog.set(
    PDFName.of('AcroForm'),
    doc.context.obj({ Fields: [...roots.values()], DA: PDFString.of('/Helv 0 Tf 0 g') }),
  )
}
