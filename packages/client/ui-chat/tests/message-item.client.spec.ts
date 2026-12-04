import { describe, expect, it } from 'vitest'
import { contentParts } from '../src/client/chat/MessageItem.tsx'

describe('user message content parts', () => {
  it('keeps text, images, files, and audio clips in prompt order', () => {
    const attachment = { attachmentId: 'sha256:' + 'a'.repeat(64), mediaType: 'image/png', bytes: 4, name: 'a.png' }
    const file = { attachmentId: 'sha256:' + 'b'.repeat(64), name: 'notes.txt', bytes: 12 }
    const parts = contentParts([
      { type: 'text', text: 'look' },
      { type: 'image', attachment },
      { type: 'file', attachment: file },
      { type: 'audio', mediaType: 'audio/wav', data: 'QUJDRA==' },
      { type: 'tool-addition', toolName: 'search' },
    ])
    expect(parts.text).toBe('look')
    expect(parts.attachments).toEqual([
      { type: 'image', image: { attachment } },
      { type: 'file', file },
      { type: 'audio', audio: { mediaType: 'audio/wav', bytes: 6 } },
    ])
    expect(parts.rest).toEqual([{ type: 'tool-addition', toolName: 'search' }])
  })
})
