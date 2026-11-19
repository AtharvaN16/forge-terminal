/**
 * The build's one change to Ink (src/shell/lasting-output-caches.ts says
 * why): ink/build/output.js makes its caches anew for every frame; this
 * hands each frame the lasting ones instead. If Ink stops reading as
 * expected the build stops, rather than ship a bundle that quietly lost it.
 */
const PER_FRAME = 'caches = new OutputCaches();'

/** ink/build/output.js's source, with its caches taken from `lastingModule`. */
export function patchInkOutput(source, lastingModule) {
  const at = source.indexOf(PER_FRAME)
  if (at === -1 || source.indexOf(PER_FRAME, at + 1) !== -1)
    throw new Error(
      `ink/build/output.js no longer has one "${PER_FRAME}": update scripts/ink-lasting-caches.mjs for this Ink`,
    )
  return `import { lastingOutputCaches as __forgeLastingCaches } from '${lastingModule}';\n${source.replace(
    PER_FRAME,
    'caches = __forgeLastingCaches(OutputCaches);',
  )}`
}
