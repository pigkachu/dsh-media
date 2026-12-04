import { describe, expect, it } from 'vitest'
import { convertMessages } from '@earendil-works/pi-ai/api/openai-completions'

/**
 * The vendored adapter must emit the harness-encoded wire object verbatim.
 * Without it every gateway receives OpenAI's audio shape, which is wrong for
 * MiMo, SiliconFlow, and Bailian in different ways.
 */
const model = {
  id: 'm',
  api: 'openai-completions' as const,
  provider: 'test',
  baseUrl: 'https://api.xiaomimimo.com/v1',
  input: ['text', 'audio', 'video'] as const,
  contextWindow: 8192,
  maxTokens: 1024,
}
const compat = { supportsMidConvoSystemMessages: false }
const options = {}

/* oxlint-disable typescript/no-unnecessary-type-assertion -- pi-ai types the receiver with a resolved
   compat and options object carrying twenty-plus required fields the route supplies; this test hands over
   only the switches the conversion reads, so both arguments stay opaque and the assertions are load-bearing. */
function contentOf(item: Record<string, unknown>): unknown {
  return convertMessages(
    model as never,
    { messages: [{ role: 'user', timestamp: 0, content: [item] }] } as never,
    compat as never,
    options as never,
  ).at(-1)?.content
}
/* oxlint-enable typescript/no-unnecessary-type-assertion */

describe('openai-completions media passthrough', () => {
  it('emits the supplied transport object verbatim', () => {
    const transport = { type: 'input_audio', input_audio: { data: 'data:audio/wav;base64,QUJD' } }
    expect(contentOf({ type: 'audio', data: 'QUJD', mimeType: 'audio/wav', transport }))
      .toEqual([transport])
  })

  it('falls back to the OpenAI shape when no transport is supplied', () => {
    expect(contentOf({ type: 'audio', data: 'QUJD', mimeType: 'audio/wav' }))
      .toEqual([{ type: 'input_audio', input_audio: { data: 'QUJD', format: 'wav' } }])
  })

  it('passes a video transport through unchanged', () => {
    const transport = { type: 'video_url', video_url: { url: 'data:video/mp4;base64,QUJD' }, fps: 2 }
    expect(contentOf({ type: 'video', data: 'QUJD', mimeType: 'video/mp4', transport }))
      .toEqual([transport])
  })
})
