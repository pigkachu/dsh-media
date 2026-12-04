import { describe, expect, it } from 'vitest'
import { encodeAudio, encodeVideo, resolveMediaDialect } from '../src/media-transport.ts'
import type { MediaKnobs, MediaRoute } from '../src/media-transport.ts'

const WAV = { data: 'QUJD', mediaType: 'audio/wav' }
const MPEG = { data: 'QUJD', mediaType: 'audio/mpeg' }
const VIDEO = { data: 'QUJD', mediaType: 'video/mp4' }
const VIDEO_URI = 'data:video/mp4;base64,QUJD'
const NO_KNOBS: MediaKnobs = {}

function route(baseUrl: string, model = 'test-model'): MediaRoute {
  return { baseUrl, model }
}

const OPENAI = route('https://api.openai.com/v1')
const MIMO = route('https://api.xiaomimimo.com/v1')
const SILICONFLOW = route('https://api.siliconflow.cn/v1')
const BAILIAN = route('https://dashscope.aliyuncs.com/compatible-mode/v1')
const KIMI = route('https://api.moonshot.cn/v1')
const GEMINI = route('https://generativelanguage.googleapis.com/v1beta/openai/')
const GLM = route('https://open.bigmodel.cn/api/paas/v4')
const TOKENPLUS = route('https://api.tokenplus.cn/v1')
const RELAY = route('https://relay.example.com/v1')

describe('audio dialects', () => {
  it('sends raw base64 plus a required format to OpenAI', () => {
    expect(encodeAudio(OPENAI, WAV)).toEqual({
      part: { type: 'input_audio', input_audio: { data: 'QUJD', format: 'wav' } },
      dropped: [],
    })
  })

  it('normalizes the mpeg subtype to the mp3 spelling', () => {
    expect(encodeAudio(OPENAI, MPEG)?.part).toHaveProperty('input_audio.format', 'mp3')
  })

  it('accepts a bare subtype without a slash', () => {
    expect(encodeAudio(OPENAI, { data: 'QUJD', mediaType: 'mp3' })?.part)
      .toHaveProperty('input_audio.format', 'mp3')
  })

  it('refuses an audio type OpenAI does not accept', () => {
    expect(encodeAudio(OPENAI, { data: 'QUJD', mediaType: 'audio/flac' })).toBeUndefined()
  })

  it('wraps the payload in a data URI for MiMo and omits the format field', () => {
    const encoded = encodeAudio(MIMO, WAV)
    expect(encoded?.part).toEqual({
      type: 'input_audio',
      input_audio: { data: 'data:audio/wav;base64,QUJD' },
    })
    expect(encoded?.part).not.toHaveProperty('input_audio.format')
  })

  it('sends bare base64 in audio_url for SiliconFlow', () => {
    expect(encodeAudio(SILICONFLOW, WAV)).toEqual({
      part: { type: 'audio_url', audio_url: { url: 'QUJD' } },
      dropped: [],
    })
  })

  it('passes the full MIME type as the Gemini format', () => {
    expect(encodeAudio(GEMINI, WAV)?.part).toHaveProperty('input_audio.format', 'audio/wav')
  })

  it('sends a data URI plus the subtype format to Bailian', () => {
    expect(encodeAudio(BAILIAN, WAV)).toEqual({
      part: {
        type: 'input_audio',
        input_audio: { data: 'data:audio/wav;base64,QUJD', format: 'wav' },
      },
      dropped: [],
    })
    expect(encodeAudio(BAILIAN, MPEG)?.part).toHaveProperty('input_audio.format', 'mp3')
    // Unlike OpenAI, the subtype vocabulary is not restricted to wav and mp3.
    expect(encodeAudio(BAILIAN, { data: 'QUJD', mediaType: 'audio/flac' })?.part)
      .toHaveProperty('input_audio.format', 'flac')
  })

  it('has no audio field for Kimi, GLM, or a relay with an unverified shape', () => {
    for (const open of [KIMI, GLM, RELAY]) {
      expect(encodeAudio(open, WAV)).toBeUndefined()
    }
  })

  it('sends the OpenAI audio shape through the TokenPlus relay', () => {
    expect(encodeAudio(TOKENPLUS, WAV)).toEqual({
      part: { type: 'input_audio', input_audio: { data: 'QUJD', format: 'wav' } },
      dropped: [],
    })
    expect(encodeAudio(TOKENPLUS, MPEG)?.part).toHaveProperty('input_audio.format', 'mp3')
    expect(encodeAudio(TOKENPLUS, { data: 'QUJD', mediaType: 'audio/flac' })).toBeUndefined()
  })
})

describe('video dialects', () => {
  it('reports OpenAI as video-incapable', () => {
    expect(encodeVideo(OPENAI, VIDEO, NO_KNOBS)).toBeUndefined()
  })

  it('reports Kimi as video-incapable without an uploaded ms:// id', () => {
    expect(encodeVideo(KIMI, VIDEO, NO_KNOBS)).toBeUndefined()
  })

  it('places MiMo knobs beside the type tag and never inside video_url', () => {
    const encoded = encodeVideo(MIMO, VIDEO, { fps: 2, mediaResolution: 'max' })
    expect(encoded?.part).toEqual({
      type: 'video_url',
      video_url: { url: VIDEO_URI },
      fps: 2,
      media_resolution: 'max',
    })
    expect(encoded?.dropped).toEqual([])
  })

  it('reports each knob MiMo cannot carry', () => {
    const outOfRange = encodeVideo(MIMO, VIDEO, { fps: 12, maxFrames: 64, detail: 'high' })
    expect(outOfRange?.part).not.toHaveProperty('fps')
    expect(outOfRange?.dropped).toEqual([
      'fps=12 (MiMo accepts 0.1-10)',
      'maxFrames (MiMo caps frames at 2048 and takes no field)',
      'detail',
    ])
  })

  it('accepts the inclusive edges of the MiMo fps range', () => {
    expect(encodeVideo(MIMO, VIDEO, { fps: 0.1 })?.part).toHaveProperty('fps', 0.1)
    expect(encodeVideo(MIMO, VIDEO, { fps: 10 })?.part).toHaveProperty('fps', 10)
    expect(encodeVideo(MIMO, VIDEO, { fps: 0.09 })?.part).not.toHaveProperty('fps')
    expect(encodeVideo(MIMO, VIDEO, { fps: 10.1 })?.part).not.toHaveProperty('fps')
  })

  it('places SiliconFlow knobs inside the video_url object', () => {
    const encoded = encodeVideo(SILICONFLOW, VIDEO, { fps: 1, maxFrames: 64 })
    expect(encoded?.part).toEqual({
      type: 'video_url',
      video_url: { url: VIDEO_URI, fps: 1, max_frames: 64 },
    })
    expect(encoded?.part).not.toHaveProperty('fps')
    expect(encoded?.dropped).toEqual([])
  })

  it('reports the knobs SiliconFlow has no field for', () => {
    expect(encodeVideo(SILICONFLOW, VIDEO, { mediaResolution: 'max', detail: 'high' })?.dropped)
      .toEqual(['mediaResolution', 'detail'])
  })

  it('places Bailian knobs beside the type tag', () => {
    const encoded = encodeVideo(BAILIAN, VIDEO, { fps: 1, maxFrames: 64 })
    expect(encoded?.part).toEqual({
      type: 'video_url',
      video_url: { url: VIDEO_URI },
      fps: 1,
      max_frames: 64,
    })
    expect(encoded?.dropped).toEqual([])
  })

  it('reports the knobs Bailian has no field for', () => {
    expect(encodeVideo(BAILIAN, VIDEO, { mediaResolution: 'max', detail: 'high' })?.dropped)
      .toEqual(['mediaResolution', 'detail'])
  })

  it('drops every per-item knob for Gemini and reuses the audio field for the blob', () => {
    const encoded = encodeVideo(GEMINI, VIDEO, { fps: 1, maxFrames: 2, mediaResolution: 'max', detail: 'high' })
    expect(encoded?.part).toEqual({
      type: 'input_audio',
      input_audio: { data: VIDEO_URI, format: 'video/mp4' },
    })
    expect(encoded?.dropped).toEqual([
      'fps',
      'maxFrames',
      'mediaResolution',
      'detail (Gemini takes it per request, not per item)',
    ])
  })

  it('drops nothing for Gemini video when the caller supplies no sampling knob', () => {
    expect(encodeVideo(GEMINI, VIDEO, NO_KNOBS)?.dropped).toEqual([])
  })

  it('has no video field for a relay with an unverified shape or the audio-only TokenPlus route', () => {
    expect(encodeVideo(RELAY, VIDEO, NO_KNOBS)).toBeUndefined()
    expect(encodeVideo(TOKENPLUS, VIDEO, NO_KNOBS)).toBeUndefined()
  })
})

describe('route resolution', () => {
  it('rejects a base URL that is not a URL', () => {
    expect(resolveMediaDialect(route('not a url'))).toBeUndefined()
  })

  it('does not match a host that merely ends with a vendor name', () => {
    expect(resolveMediaDialect(route('https://evil-xiaomimimo.com/v1'))).toBeUndefined()
    expect(resolveMediaDialect(route('https://notapi.openai.com/v1'))).toBeUndefined()
  })

  it('matches a vendor subdomain and ignores the path', () => {
    expect(resolveMediaDialect(route('https://ws123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'))).toBeDefined()
    expect(resolveMediaDialect(route('https://dashscope.aliyuncs.com/compatible-mode/v1'))).toBeDefined()
    expect(resolveMediaDialect(route('https://api.siliconflow.com/v1'))).toBeDefined()
  })

  it('resolves by host only, so one relay URL cannot select an upstream dialect', () => {
    expect(resolveMediaDialect(route('https://relay.example.com/v1', 'glm-5.3-flash'))).toBeUndefined()
    // The relay's own host selects its audio-only dialect, whatever upstream it serves.
    expect(resolveMediaDialect(TOKENPLUS)).toBeDefined()
    expect(encodeVideo(TOKENPLUS, VIDEO, NO_KNOBS)).toBeUndefined()
  })
})
