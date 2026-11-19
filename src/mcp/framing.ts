import { Transform, type TransformCallback } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import {
  isJSONRPCNotification,
  isJSONRPCRequest,
  isJSONRPCResponse,
  ProtocolErrorCode,
} from '@modelcontextprotocol/server'

/**
 * The JSON-RPC 2.0 reply to a line that is not a message: -32700 when it is
 * not JSON, -32600 when it is JSON but not a request, notification or
 * response. The id is the line's own when it has one it can be read from.
 */
export function rejectionFor(line: string): string | null {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return reply(null, ProtocolErrorCode.ParseError, 'Parse error')
  }
  if (isJSONRPCRequest(value) || isJSONRPCNotification(value) || isJSONRPCResponse(value)) {
    return null
  }
  const id = (value as { id?: unknown } | null)?.id
  return reply(
    typeof id === 'string' || typeof id === 'number' ? id : null,
    ProtocolErrorCode.InvalidRequest,
    'Invalid Request',
  )
}

function reply(id: string | number | null, code: number, message: string): string {
  return `${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`
}

/**
 * Stands between stdin and the SDK's stdio transport, which drops a line it
 * cannot read without a word. Good lines pass through unchanged; for any
 * other, `answer` gets the error reply the spec asks for.
 */
export function screenLines(answer: (reply: string) => void): Transform {
  const decoder = new StringDecoder('utf8')
  let partial = ''
  const screen = (line: string, push: (s: string) => void) => {
    if (line.trim() === '') return
    const rejection = rejectionFor(line)
    if (rejection === null) push(`${line}\n`)
    else answer(rejection)
  }
  return new Transform({
    transform(chunk: Buffer | string, _enc, done: TransformCallback) {
      partial += typeof chunk === 'string' ? chunk : decoder.write(chunk)
      let nl = partial.indexOf('\n')
      while (nl !== -1) {
        screen(partial.slice(0, nl).replace(/\r$/, ''), (s) => this.push(s))
        partial = partial.slice(nl + 1)
        nl = partial.indexOf('\n')
      }
      done()
    },
    flush(done: TransformCallback) {
      // An unterminated last line is never a message (the transport needs the
      // newline too), so it is left unanswered, as the SDK leaves it.
      done()
    },
  })
}
