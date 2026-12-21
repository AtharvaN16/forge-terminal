import type { PDFDict as Dict, PDFDocument, PDFObject, PDFPage, PDFRef } from 'pdf-lib'
import { loadPdfLib } from './libs.js'

/**
 * Copies pages into `out` with what lives outside them: the form fields on
 * them and the bookmarks that point at them.
 *
 * pdf-lib's `copyPages` copies a page and what it draws, nothing else. A
 * page's form fields are listed in the document's AcroForm, so a copied page
 * kept its field boxes but no viewer could fill them; the bookmarks are the
 * document's outline, so every extract, delete, split and merge dropped them.
 *
 * One copier for the pages and the fields, so a field and its box on a page
 * are one object in `out`, as they were in `src`. Appends to `out`'s own
 * form and outline, so a merge carries each source's.
 */
export async function copyPagesWithStructure(
  out: PDFDocument,
  src: PDFDocument,
  indices: readonly number[],
): Promise<PDFPage[]> {
  const pdfLib = await loadPdfLib()
  const { PDFArray, PDFDict, PDFName, PDFObjectCopier, PDFPage: Page, PDFRef: Ref } = pdfLib
  await src.flush()
  const copier = PDFObjectCopier.for(src.context, out.context)
  const srcPages = src.getPages()
  const pages: PDFPage[] = []
  /** Source page → its copy, for the bookmarks. */
  const pageOf = new Map<string, PDFRef>()
  for (const i of indices) {
    const from = srcPages[i]
    if (!from) continue
    const node = copier.copy(from.node)
    const ref = out.context.register(node)
    pages.push(Page.of(node, ref, out))
    pageOf.set(from.ref.toString(), ref)
  }

  // ---- form fields: the top field of every widget on a copied page.
  const srcForm = src.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
  if (srcForm) {
    const roots: PDFRef[] = []
    const seen = new Set<string>()
    for (const i of indices) {
      const annots = srcPages[i]?.node.Annots()
      if (!annots) continue
      for (const a of annots.asArray()) {
        if (!(a instanceof Ref)) continue
        let ref: PDFRef = a
        let dict = src.context.lookupMaybe(ref, PDFDict)
        if (!dict || dict.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue
        // Up to the field at the top: the one the form lists.
        for (let up = dict.get(PDFName.of('Parent')); up instanceof Ref; ) {
          const parent = src.context.lookupMaybe(up, PDFDict)
          if (!parent) break
          ref = up
          dict = parent
          up = parent.get(PDFName.of('Parent'))
        }
        if (!seen.has(ref.toString())) {
          seen.add(ref.toString())
          roots.push(ref)
        }
      }
    }
    if (roots.length) {
      let form = out.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)
      if (!form) {
        form = out.context.obj({})
        out.catalog.set(PDFName.of('AcroForm'), out.context.register(form))
      }
      let fields = form.lookupMaybe(PDFName.of('Fields'), PDFArray)
      if (!fields) {
        fields = out.context.obj([])
        form.set(PDFName.of('Fields'), fields)
      }
      for (const r of roots) fields.push(copier.copy(r))
      // How the fields draw: their default look and resources, the first
      // source's where several are merged.
      for (const key of ['DA', 'DR', 'NeedAppearances', 'Q']) {
        const value = srcForm.get(PDFName.of(key))
        if (value !== undefined && !form.has(PDFName.of(key))) {
          form.set(PDFName.of(key), copier.copy(value))
        }
      }
    }
  }

  // ---- bookmarks: those that point at a copied page, or hold one that does.
  const srcOutline = src.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict)
  const first = srcOutline?.get(PDFName.of('First'))
  if (first instanceof Ref && pageOf.size) {
    const named = src.catalog.lookupMaybe(PDFName.of('Dests'), PDFDict)
    /** Where a bookmark goes, as a destination array, read from Dest or a GoTo action. */
    const destOf = (item: Dict) => {
      let d: PDFObject | undefined = item.get(PDFName.of('Dest'))
      if (d === undefined) {
        const action = item.lookupMaybe(PDFName.of('A'), PDFDict)
        if (action?.get(PDFName.of('S')) === PDFName.of('GoTo')) d = action.get(PDFName.of('D'))
      }
      if (d instanceof Ref) d = src.context.lookup(d)
      if (d instanceof PDFName && named) d = named.get(d)
      if (d instanceof Ref) d = src.context.lookup(d)
      if (d instanceof PDFDict) d = d.get(PDFName.of('D'))
      return d instanceof PDFArray ? d : undefined
    }
    interface Node {
      title: PDFObject | undefined
      dest: PDFObject[] | undefined
      kids: Node[]
    }
    const walk = (ref: PDFObject | undefined, depth: number): Node[] => {
      const nodes: Node[] = []
      for (let at = ref, n = 0; at instanceof Ref && n < 10_000 && depth < 32; n++) {
        const item = src.context.lookupMaybe(at, PDFDict)
        if (!item) break
        const kids = walk(item.get(PDFName.of('First')), depth + 1)
        const d = destOf(item)
        const page = d?.get(0)
        const to = page instanceof Ref ? pageOf.get(page.toString()) : undefined
        if (to || kids.length) {
          nodes.push({
            title: item.get(PDFName.of('Title')),
            dest:
              to && d
                ? [
                    to,
                    ...d
                      .asArray()
                      .slice(1)
                      .map((o) => copier.copy(o)),
                  ]
                : undefined,
            kids,
          })
        }
        at = item.get(PDFName.of('Next'))
      }
      return nodes
    }
    const tree = walk(first, 0)
    if (tree.length) {
      let root = out.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict)
      if (!root) {
        root = out.context.obj({ Type: 'Outlines' })
        out.catalog.set(PDFName.of('Outlines'), out.context.register(root))
      }
      const rootRef = out.catalog.get(PDFName.of('Outlines')) as PDFRef
      /** Writes `nodes` as the children of `parent`, after any it has; returns how many items that is. */
      const write = (nodes: Node[], parent: PDFRef, parentDict: Dict) => {
        let prev = parentDict.get(PDFName.of('Last'))
        let count = 0
        for (const node of nodes) {
          const dict = out.context.obj({ Parent: parent })
          if (node.title !== undefined) dict.set(PDFName.of('Title'), copier.copy(node.title))
          if (node.dest) dict.set(PDFName.of('Dest'), out.context.obj(node.dest))
          const ref = out.context.register(dict)
          if (prev instanceof Ref) {
            dict.set(PDFName.of('Prev'), prev)
            out.context.lookupMaybe(prev, PDFDict)?.set(PDFName.of('Next'), ref)
          } else parentDict.set(PDFName.of('First'), ref)
          parentDict.set(PDFName.of('Last'), ref)
          prev = ref
          // Children closed (a negative count), as most viewers open them.
          const below = write(node.kids, ref, dict)
          if (below) dict.set(PDFName.of('Count'), out.context.obj(-below))
          count += 1
        }
        return count
      }
      const added = write(tree, rootRef, root)
      const had = root.get(PDFName.of('Count'))
      const before = had && 'asNumber' in had ? (had as { asNumber(): number }).asNumber() : 0
      root.set(PDFName.of('Count'), out.context.obj(Math.abs(before) + added))
    }
  }

  for (const page of pages) out.addPage(page)
  return pages
}
