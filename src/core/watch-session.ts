import { existsSync } from 'node:fs'
import {
  type BatchRun,
  batchRows,
  type Existing,
  type KindAnswers,
  type LeftAlone,
  planBatch,
  planBatchFile,
  type Recipe,
  runBatch,
} from './batch.js'
import type { ForgeError } from './errors.js'
import { type PlanEvent, runPlan } from './execute-jobs.js'
import { type FolderScan, readFolderFile } from './folder.js'
import { resolveConcurrency } from './run.js'
import type { Job, Phase, Result, SourceInfo } from './types.js'
import { watchFolder } from './watch.js'

export type { KindAnswers, LeftAlone, Recipe } from './batch.js'

/** A convert's kind answers as a recipe; a recipe as it is. */
const recipeOf = (r: KindAnswers | Recipe): Recipe =>
  'op' in r && (r.op === 'convert' || r.op === 'compress' || r.op === 'edit')
    ? (r as Recipe)
    : { op: 'convert', answers: r as KindAnswers }

/**
 * Plans every file of a scan with its kind's answer (or a compress): the
 * jobs to run and what is left alone. `claimed` is filled with every output
 * planned, which is what keeps the watcher from picking up Forge's own
 * writes afterwards.
 */
export function planFolder(
  sources: SourceInfo[],
  answers: KindAnswers | Recipe,
  claimed: Set<string>,
  destination?: string,
): { jobs: Job[]; left: LeftAlone[] } {
  const { jobs, left } = planBatch(sources, recipeOf(answers), claimed, { destination })
  return { jobs, left }
}

/**
 * Converts (or compresses) what a folder holds now, before watching starts:
 * one write-safety pass and one pool over every job, as any batch.
 */
export async function convertFolder(
  scan: FolderScan,
  answers: KindAnswers | Recipe,
  opts: {
    destination?: string | undefined
    /** A name already on disk: left alone (a folder done before), numbered, or replaced. */
    existing?: Existing
    onEvent?: (event: PlanEvent) => void
    signal?: AbortSignal
    concurrency?: number
  } = {},
): Promise<BatchRun> {
  return runBatch(scan.sources, recipeOf(answers), opts)
}

/** What happened to a file that landed while watching, as it happens. */
export type WatchEvent =
  | { type: 'arrived'; path: string }
  /** `job` once there is one: before it, the file is being read and probed. */
  | { type: 'phase'; path: string; phase: Phase; job?: Job }
  | { type: 'converted'; path: string; result: Result }
  | { type: 'left'; path: string; reason: string }
  | { type: 'failed'; path: string; error: ForgeError }

export interface WatchSession {
  /** Stops watching, then waits for the files already being converted. */
  stop(): Promise<void>
}

/** Why a kind Forge cannot read is left alone. */
const unreadWhy = (kind: 'videos' | 'audio' | 'other', sniffed: string): string =>
  kind === 'other' ? (sniffed === 'text' ? 'a text file' : 'not supported') : 'not yet supported'

/**
 * Watches `dir` and converts (or compresses) each file that lands, up to
 * `concurrency` at a time (default as any batch: up to 4). `known` are the
 * files already handled; `claimed` the outputs Forge has written or is
 * writing, which are never picked up as new files. Every outcome is an event;
 * nothing is printed, nothing is drawn.
 */
export function startWatch(opts: {
  dir: string
  /** What is done to each file that lands: a convert's kind answers, or a recipe. */
  answers: KindAnswers | Recipe
  known: Iterable<string>
  claimed: Set<string>
  destination?: string | undefined
  onEvent: (event: WatchEvent) => void
  settleMs?: number
  pollMs?: number
  sweepMs?: number
  /**
   * How long a file that failed must stay unchanged, after it was handed
   * over, before the failure is said: a copy that paused longer than the
   * settle goes on in that time, and the file is tried again: 4 s.
   */
  holdMs?: number
  concurrency?: number
}): WatchSession {
  const limit = resolveConcurrency(opts.concurrency)
  const recipe = recipeOf(opts.answers)
  const queue: { path: string; changed: boolean }[] = []
  const running = new Set<Promise<void>>()
  let stopped = false
  const holdMs = opts.holdMs ?? 4000
  /** When each file was last handed over. */
  const handed = new Map<string, number>()
  /** Failures not said yet: the file may still be arriving. */
  const held = new Map<string, { error: ForgeError; timer: ReturnType<typeof setTimeout> }>()

  const say = (path: string): void => {
    const h = held.get(path)
    if (!h) return
    clearTimeout(h.timer)
    held.delete(path)
    opts.onEvent({ type: 'failed', path, error: h.error })
  }

  // A failed file is watched again: changed (a slow copy, a fix), it is tried
  // again. Said once it has stayed unchanged for `holdMs`.
  const fail = (path: string, error: ForgeError): void => {
    watcher.again(path)
    const wait = Math.max(0, (handed.get(path) ?? 0) + holdMs - Date.now())
    held.set(path, { error, timer: setTimeout(() => say(path), wait) })
  }

  /**
   * A file written again in place takes the names Forge gave it before, over
   * what Forge wrote then: the outputs are this session's own (`claimed`),
   * or not there. An output Forge did not write is left alone, as ever.
   */
  const ownOutputs = (source: SourceInfo): boolean => {
    const planned = planBatchFile(source, recipe, new Set(), {
      destination: opts.destination,
      existing: 'replace',
    })
    if (!('job' in planned)) return false
    const outs = planned.job.outputs
    if (!outs.some((o) => opts.claimed.has(o))) return false
    if (!outs.every((o) => opts.claimed.has(o) || !existsSync(o))) return false
    // Planned again below, in the same turn: the watcher never sees them free.
    for (const o of outs) opts.claimed.delete(o)
    return true
  }

  const convert = async (path: string, changed: boolean): Promise<void> => {
    // Tried again while its failure was held: the same file, not a new one.
    const retry = held.get(path)
    if (retry) {
      clearTimeout(retry.timer)
      held.delete(path)
    } else opts.onEvent({ type: 'arrived', path })
    opts.onEvent({ type: 'phase', path, phase: 'reading' })
    const read = await readFolderFile(path)
    if (read.kind === 'failed') {
      fail(path, read.failure.error)
      return
    }
    if (read.kind !== 'source') {
      opts.onEvent({ type: 'left', path, reason: unreadWhy(read.kind, read.sniffed) })
      return
    }
    const replacing = changed && ownOutputs(read.source)
    const { jobs, left } = replacing
      ? planBatch([read.source], recipe, opts.claimed, {
          destination: opts.destination,
          existing: 'replace',
        })
      : planFolder([read.source], recipe, opts.claimed, opts.destination)
    const [gone] = left
    if (gone) {
      opts.onEvent({ type: 'left', path, reason: gone.reason })
      return
    }
    const outcome = await runPlan(jobs, {
      force: replacing,
      concurrency: 1,
      ...(recipe.op === 'compress' && recipe.targetBytes !== undefined
        ? { targetBytes: recipe.targetBytes }
        : {}),
      onEvent: (event: PlanEvent) => {
        if (
          event.type === 'job:phase' &&
          'phase' in event.progress &&
          event.progress.phase !== 'page' &&
          event.progress.phase !== 'time' &&
          event.progress.phase !== 'tiles'
        ) {
          opts.onEvent({ type: 'phase', path, phase: event.progress.phase, job: event.job })
        }
      },
    })
    // Told as any batch tells a file: done, failed, or left alone and why.
    const [row] = batchRows([read.source], { outcome, left: [], claimed: opts.claimed, jobs })
    if (row?.result) opts.onEvent({ type: 'converted', path, result: row.result })
    else if (row?.state === 'left') opts.onEvent({ type: 'left', path, reason: row.reason ?? '' })
    else {
      const failure = [...outcome.refusals, ...outcome.failures][0]
      if (failure) {
        // Nothing was written: its names are free for the next try.
        for (const out of jobs.flatMap((j) => j.outputs))
          if (!existsSync(out)) opts.claimed.delete(out)
        fail(path, failure.error)
      }
    }
  }

  const next = (): void => {
    while (!stopped && running.size < limit && queue.length > 0) {
      const { path, changed } = queue.shift() as { path: string; changed: boolean }
      const task: Promise<void> = convert(path, changed)
        .catch(() => {})
        .finally(() => {
          running.delete(task)
          next()
        })
      running.add(task)
    }
  }

  const watcher = watchFolder(opts.dir, opts.known, {
    ...(opts.settleMs === undefined ? {} : { settleMs: opts.settleMs }),
    ...(opts.pollMs === undefined ? {} : { pollMs: opts.pollMs }),
    ...(opts.sweepMs === undefined ? {} : { sweepMs: opts.sweepMs }),
    ignore: (path) => opts.claimed.has(path),
    onFile: (path, changed) => {
      handed.set(path, Date.now())
      queue.push({ path, changed })
      next()
    },
  })

  return {
    async stop() {
      stopped = true
      watcher.close()
      queue.length = 0
      await Promise.all([...running])
      // Nothing more will arrive: every failure held is said.
      for (const path of [...held.keys()]) say(path)
    },
  }
}
