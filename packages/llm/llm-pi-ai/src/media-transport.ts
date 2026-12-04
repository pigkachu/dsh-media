/**
 * Audio and video wire dialects, selected by route.
 *
 * OpenAI never specified audio or video input, so every gateway that added one
 * chose its own field placement and value semantics. `input_audio.data` holds
 * raw base64 on OpenAI, a complete `data:` URI on MiMo, and an arbitrary URI on
 * Gemini; the sampling knobs live inside `video_url` on SiliconFlow and as
 * item-level siblings on MiMo and Bailian; Kimi accepts neither bytes nor a URL
 * and requires an uploaded `ms://` file id. A key-to-key mapping cannot express
 * this, so each route gets an encoder that returns the finished content object
 * and names the knobs it could not carry.
 *
 * A route with no registered dialect returns `undefined` instead of guessing:
 * an unverified shape produces a confident-looking request that fails upstream.
 *
 * @module dsh-llm-pi-ai/media-transport
 */

/** A JSON value as it appears in a provider request body. */
export type MediaWireValue =
  | string
  | number
  | boolean
  | null
  | readonly MediaWireValue[]
  | { readonly [key: string]: MediaWireValue }

/** One encoded content object plus the request knobs the route could not carry. */
export interface EncodedMedia {
  /** Complete content object for the provider request, including its `type` tag. */
  readonly part: Readonly<Record<string, MediaWireValue>>
  /** Knob descriptions the route has no field for; the caller surfaces them to the user. */
  readonly dropped: readonly string[]
}

/** Route identity that selects one wire dialect. */
export interface MediaRoute {
  /** Provider base URL, as configured for the route. */
  readonly baseUrl: string
  /** Model id on that route; a relay can serve several upstreams behind one URL. */
  readonly model: string
}

/** Sampling knobs a request asks to carry; each route keeps the ones it understands. */
export interface MediaKnobs {
  /** Frames per second sampled from a video. */
  readonly fps?: number
  /** Hard cap on sampled frames. */
  readonly maxFrames?: number
  /** MiMo's resolution hint; `max` spends more tokens per frame. */
  readonly mediaResolution?: 'default' | 'max'
  /** Per-request detail hint, accepted above the item level by some routes. */
  readonly detail?: string
}

/** The media payload one block hands to a route. */
export interface MediaPayload {
  /** Base64-encoded bytes, without a `data:` prefix. */
  readonly data: string
  /** Wire media type, for example `video/mp4`. */
  readonly mediaType: string
}

/** Route-specific encoders; a missing function means the route has no field for that kind. */
interface Dialect {
  readonly audio?: (payload: MediaPayload) => EncodedMedia | undefined
  readonly video?: (payload: MediaPayload, knobs: MediaKnobs) => EncodedMedia | undefined
}

/** MiMo's documented sampling range for video. */
const MIMO_FPS_MIN = 0.1
const MIMO_FPS_MAX = 10

/** Audio subtypes OpenAI accepts inline. */
const OPENAI_AUDIO_FORMATS: ReadonlySet<string> = new Set(['wav', 'mp3'])

/** Build the `data:` URI form most routes expect inside a payload field. */
function dataUri(payload: MediaPayload): string {
  return `data:${payload.mediaType};base64,${payload.data}`
}

/**
 * Map a wire media type onto the bare subtype a `format` field expects.
 * @param mediaType - wire media type, for example `audio/mpeg`.
 * @returns the subtype, with `mpeg` normalized to the `mp3` spelling OpenAI and MiMo use.
 */
function audioSubtype(mediaType: string): string {
  const slash = mediaType.lastIndexOf('/')
  const subtype = slash === -1 ? mediaType : mediaType.slice(slash + 1)
  return subtype === 'mpeg' ? 'mp3' : subtype
}

/** OpenAI's inline audio shape: raw base64 plus the required `format`; wav and mp3 only. */
function openAiAudio(payload: MediaPayload): EncodedMedia | undefined {
  const format = audioSubtype(payload.mediaType)
  if (!OPENAI_AUDIO_FORMATS.has(format)) return undefined
  return {
    part: { type: 'input_audio', input_audio: { data: payload.data, format } },
    dropped: [],
  }
}

/** OpenAI: raw base64 plus a required `format`; wav and mp3 only, and no video at all. */
const openai: Dialect = {
  audio: openAiAudio,
  video: () => undefined,
}

/**
 * TokenPlus relay: its OpenAI-compatible endpoint billed `audio_tokens` for a raw
 * base64 payload with `format: "wav"` (probe, 2026-12-03), so audio reuses the OpenAI
 * shape. Video was not probed, so this route keeps no video field instead of guessing.
 */
const tokenplus: Dialect = {
  audio: openAiAudio,
}

/** MiMo: the payload field carries a whole `data:` URI, there is no `format`, and both knobs sit beside `type`. */
const mimo: Dialect = {
  audio: payload => ({
    part: { type: 'input_audio', input_audio: { data: dataUri(payload) } },
    dropped: [],
  }),
  video: (payload, knobs) => {
    const part: Record<string, MediaWireValue> = {
      type: 'video_url',
      video_url: { url: dataUri(payload) },
    }
    const dropped: string[] = []
    if (knobs.fps !== undefined) {
      if (knobs.fps >= MIMO_FPS_MIN && knobs.fps <= MIMO_FPS_MAX) part.fps = knobs.fps
      else dropped.push(`fps=${knobs.fps} (MiMo accepts ${MIMO_FPS_MIN}-${MIMO_FPS_MAX})`)
    }
    if (knobs.mediaResolution !== undefined) part.media_resolution = knobs.mediaResolution
    if (knobs.maxFrames !== undefined) dropped.push('maxFrames (MiMo caps frames at 2048 and takes no field)')
    if (knobs.detail !== undefined) dropped.push('detail')
    return { part, dropped }
  },
}

/**
 * SiliconFlow: audio arrives as `audio_url`, whose `url` field its documentation
 * describes as accepting a URL or base64, so the bytes are sent bare; video knobs
 * live inside the `video_url` object.
 */
const siliconflow: Dialect = {
  audio: payload => ({
    part: { type: 'audio_url', audio_url: { url: payload.data } },
    dropped: [],
  }),
  video: (payload, knobs) => {
    const videoUrl: Record<string, MediaWireValue> = { url: dataUri(payload) }
    const dropped: string[] = []
    if (knobs.fps !== undefined) videoUrl.fps = knobs.fps
    if (knobs.maxFrames !== undefined) videoUrl.max_frames = knobs.maxFrames
    if (knobs.mediaResolution !== undefined) dropped.push('mediaResolution')
    if (knobs.detail !== undefined) dropped.push('detail')
    return { part: { type: 'video_url', video_url: videoUrl }, dropped }
  },
}

/**
 * Bailian: `input_audio` carries a data URL rather than bare base64, and its
 * `format` names the subtype. Only the Qwen-Omni models take audio over the
 * OpenAI-compatible endpoint; the dedicated Qwen-Audio models speak the
 * DashScope protocol alone, so a route naming one of them is not this dialect's
 * concern. Video keeps item-level knobs, where `fps` and `nframes` are mutually
 * exclusive upstream.
 */
const bailian: Dialect = {
  audio: payload => ({
    part: {
      type: 'input_audio',
      input_audio: { data: dataUri(payload), format: audioSubtype(payload.mediaType) },
    },
    dropped: [],
  }),
  video: (payload, knobs) => {
    const part: Record<string, MediaWireValue> = {
      type: 'video_url',
      video_url: { url: dataUri(payload) },
    }
    const dropped: string[] = []
    if (knobs.fps !== undefined) part.fps = knobs.fps
    if (knobs.maxFrames !== undefined) part.max_frames = knobs.maxFrames
    if (knobs.mediaResolution !== undefined) dropped.push('mediaResolution')
    if (knobs.detail !== undefined) dropped.push('detail')
    return { part, dropped }
  },
}

/**
 * Gemini: a blob is tolerated in the audio field with any MIME type, and video
 * has no dedicated field at all. Sampling is request-level, so every per-item
 * knob is reported as dropped.
 */
const gemini: Dialect = {
  audio: payload => ({
    part: { type: 'input_audio', input_audio: { data: dataUri(payload), format: payload.mediaType } },
    dropped: [],
  }),
  video: (payload, knobs) => {
    const dropped: string[] = []
    if (knobs.fps !== undefined) dropped.push('fps')
    if (knobs.maxFrames !== undefined) dropped.push('maxFrames')
    if (knobs.mediaResolution !== undefined) dropped.push('mediaResolution')
    if (knobs.detail !== undefined) dropped.push('detail (Gemini takes it per request, not per item)')
    return {
      part: { type: 'input_audio', input_audio: { data: dataUri(payload), format: payload.mediaType } },
      dropped,
    }
  },
}

/** One route pattern and the dialect it selects. */
interface DialectEntry {
  readonly pattern: RegExp
  readonly dialect: Dialect
}

/**
 * URL-keyed dialects. Order matters only where patterns could overlap; each of
 * these matches a distinct host suffix.
 */
const DIALECTS: readonly DialectEntry[] = [
  { pattern: /(^|\.)api\.openai\.com$/i, dialect: openai },
  { pattern: /(^|\.)xiaomimimo\.com$/i, dialect: mimo },
  { pattern: /(^|\.)siliconflow\.(cn|com)$/i, dialect: siliconflow },
  { pattern: /(^|\.)(dashscope\.aliyuncs\.com|maas\.aliyuncs\.com)$/i, dialect: bailian },
  { pattern: /(^|\.)generativelanguage\.googleapis\.com$/i, dialect: gemini },
  { pattern: /(^|\.)tokenplus\.cn$/i, dialect: tokenplus },
]

/**
 * Resolve the dialect for one route.
 *
 * Kimi is deliberately registered with no encoders: its video field accepts
 * only an uploaded `ms://` file id, and its API has no audio input, so there is
 * nothing this module could inline. GLM stays absent for the same reason: no
 * probe has confirmed its field placement. The TokenPlus relay is registered for
 * audio only, matching the one shape a probe confirmed.
 *
 * @param route - provider base URL and model id.
 * @returns the dialect, or `undefined` when the route has no verified wire shape.
 */
export function resolveMediaDialect(route: MediaRoute): Dialect | undefined {
  let host: string
  try {
    host = new URL(route.baseUrl).hostname
  } catch {
    return undefined
  }
  for (const entry of DIALECTS) {
    if (entry.pattern.test(host)) return entry.dialect
  }
  return undefined
}

/**
 * Encode one audio block for a route.
 * @param route - provider base URL and model id.
 * @param payload - base64 bytes and their wire media type.
 * @returns the content object and dropped knobs, or `undefined` when the route has no audio field.
 */
export function encodeAudio(route: MediaRoute, payload: MediaPayload): EncodedMedia | undefined {
  return resolveMediaDialect(route)?.audio?.(payload)
}

/**
 * Encode one video block for a route.
 * @param route - provider base URL and model id.
 * @param payload - base64 bytes and their wire media type.
 * @param knobs - sampling hints this request wants to carry.
 * @returns the content object and dropped knobs, or `undefined` when the route has no video field.
 */
export function encodeVideo(
  route: MediaRoute,
  payload: MediaPayload,
  knobs: MediaKnobs,
): EncodedMedia | undefined {
  return resolveMediaDialect(route)?.video?.(payload, knobs)
}
