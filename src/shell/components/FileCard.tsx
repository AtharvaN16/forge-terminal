import { Box } from 'ink'
import stringWidth from 'string-width'
import { FORMATS } from '../../core/formats.js'
import type { SourceInfo } from '../../core/types.js'
import { formatBytes } from '../../core/units.js'
import { lastSegment } from '../../utils/last-segment.js'
import { printable } from '../../utils/printable.js'
import type { StagedLink } from '../link-stage.js'
import { cardFacts } from '../stage.js'
import { Text } from '../Text.js'
import { useTheme } from '../ThemeContext.js'
import { colourProp } from '../theme.js'
import { bandFor, CARD_WIDTH, middleEllipsis } from '../width.js'

/**
 * A dropped file, framed, with its format inlined into the top border as a
 * tag.
 *
 * Below the compact band (<60 columns) the frame is dropped entirely rather
 * than spending four of the columns the filename needs — spec §13 says
 * content is truncated rather than wrapped, and a border is not content.
 */
export function FileCard({
  source,
  width,
  dim = false,
  link,
}: {
  source: SourceInfo
  width: number
  /** Stepped back: the file is being worked on, and the work is what to read now. */
  dim?: boolean
  /** The link the file was downloaded from: its site on the edge, its title, its uploader. */
  link?: StagedLink | undefined
}) {
  const palette = useTheme()
  const band = bandFor(width)
  const name = link?.title || printable(lastSegment(source.path) ?? source.path)
  const label = link?.site ?? FORMATS[source.format].label

  const facts = [link?.uploader, cardFacts(source)].filter(Boolean).join(' · ')

  // Spec §13: the compact band drops the frame *and* the format and
  // dimensions, keeping only what identifies the file and how big it is.
  // Two lines of metadata is exactly what there is no room for here.
  if (band === 'compact') {
    return (
      <Text>
        <Text color={colourProp(palette.fg)}>{middleEllipsis(name, Math.max(8, width - 12))}</Text>
        <Text color={colourProp(palette.dim)}>{` · ${formatBytes(source.bytes)}`}</Text>
      </Text>
    )
  }

  return <CardFrame label={label} name={name} facts={facts} width={width} dim={dim} />
}

/**
 * The card's frame alone: the tag in the top border, the name, the facts.
 * A link not yet downloaded is drawn with it (video links spec §2).
 */
export function CardFrame({
  label,
  name,
  facts,
  width,
  dim = false,
}: {
  label: string
  name: string
  facts: string
  width: number
  dim?: boolean
}) {
  const palette = useTheme()
  // Total drawn width, borders included. Capped so a wide terminal gets a
  // card rather than a rule stretching to the far edge.
  const outer = Math.min(width, CARD_WIDTH)
  const inner = outer - 2 // the two vertical border glyphs
  const textWidth = inner - 2 // one column of padding on each side

  // The top border's inner run is '─ ' + tag + ' ' + rule, so the rule takes
  // whatever those three columns and the tag leave. Getting this wrong by one
  // shears the frame — there is a test pinning every line to one width.
  const rule = '─'.repeat(Math.max(0, inner - stringWidth(label) - 3))

  const row = (text: string) => {
    const shown = middleEllipsis(text, textWidth)
    return `${shown}${' '.repeat(Math.max(0, textWidth - stringWidth(shown)))}`
  }

  return (
    <Box flexDirection="column">
      <Text>
        <Text color={colourProp(palette.border)}>{'╭─ '}</Text>
        <Text color={colourProp(palette.tag)}>{label}</Text>
        <Text color={colourProp(palette.border)}>{` ${rule}╮`}</Text>
      </Text>
      <Text>
        <Text color={colourProp(palette.border)}>{'│ '}</Text>
        <Text color={colourProp(dim ? palette.dim : palette.fg)}>{row(name)}</Text>
        <Text color={colourProp(palette.border)}>{' │'}</Text>
      </Text>
      <Text>
        <Text color={colourProp(palette.border)}>{'│ '}</Text>
        <Text color={colourProp(palette.dim)}>{row(facts)}</Text>
        <Text color={colourProp(palette.border)}>{' │'}</Text>
      </Text>
      <Text color={colourProp(palette.border)}>{`╰${'─'.repeat(inner)}╯`}</Text>
    </Box>
  )
}
