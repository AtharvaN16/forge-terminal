import { Box } from 'ink'
import type { ReactNode } from 'react'
import { HOME_MARGIN } from '../home-art.js'
import { FIELD_WIDTH, fieldBlank } from '../save-as-art.js'
import { Text } from '../Text.js'
import { useTheme } from '../ThemeContext.js'
import { Runs } from './Home.js'
import { Prompt } from './Prompt.js'

/**
 * Save as's field, for any one-line answer: filled, the block's width (76 at
 * 80 columns, four short of a narrower terminal), a blank row of its fill
 * above and below, and filled at every width — only no colour leaves it bare.
 * `after` follows the value on its line, quiet ("pages each → 4 files");
 * `right` sits at the field's right edge (the size field's units).
 */
export function FilledField({
  value,
  onChange,
  onSubmit,
  placeholder,
  isActive,
  width,
  after,
  right,
  keepOnSubmit,
  mask,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: (value: string) => void
  placeholder: string
  isActive: boolean
  /** The live terminal width. */
  width: number
  after?: ReactNode
  right?: ReactNode
  /** Leave the text in the field on ↵, for a caller that may refuse it. */
  keepOnSubmit?: boolean
  /** A password: drawn as dots, kept off the clipboard (see `Prompt`). */
  mask?: boolean
}) {
  const palette = useTheme()
  const noColour = (process.env.NO_COLOR ?? '') !== ''
  const plain = noColour || palette.selectionBg === ''
  const fieldWidth = Math.max(24, Math.min(FIELD_WIDTH, width - 2 * HOME_MARGIN))
  const fill = plain ? undefined : palette.selectionBg
  const pad = plain ? null : <Runs row={fieldBlank({ palette, width: fieldWidth })} />
  return (
    <Box marginTop={2} marginLeft={HOME_MARGIN} flexDirection="column">
      {pad}
      <Box width={fieldWidth} {...(fill ? { backgroundColor: fill } : {})}>
        <Text> </Text>
        <Prompt
          value={value}
          onChange={onChange}
          onSubmit={onSubmit}
          placeholder={placeholder}
          isActive={isActive}
          variant="inline"
          after={after}
          width={fieldWidth - 2}
          // A refused answer stays to be fixed; an accepted one moves on.
          keepOnSubmit={keepOnSubmit ?? true}
          mask={mask}
        />
        {right ? (
          <>
            <Box flexGrow={1} />
            {right}
          </>
        ) : null}
      </Box>
      {pad}
    </Box>
  )
}
