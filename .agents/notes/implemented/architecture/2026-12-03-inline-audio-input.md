# Agent Note: Inline audio input

Status: implemented

English | [中文](2026-12-03-inline-audio-input.zh.md)

## Problem

The media transport shipped first: [media-transport.ts](../../../../packages/llm/llm-pi-ai/src/media-transport.ts) encodes audio and video per route, and a probe confirmed that a relay serving an OpenAI-compatible endpoint bills `audio_tokens` for an `input_audio` block. No product path could produce that block.

A later probe separated two things that `audio_tokens` alone does not: whether the request carries the bytes, and whether the model perceives them. Through that relay a two-second 1 kHz tone, asked what it received, answered that it saw only text — so the route transcribes audio and hands the model a transcript, and `audio_tokens` bills that step. The bytes reach the provider; acoustic perception depends on the route, not on this product path.

| Symptom | Cause |
|---|---|
| A model asked to listen to a local clip answered from file metadata | `read_audio` and `read_video` results carried `audio`/`video` blocks, but [the OpenAI-compatible tool-result projection](../../../../packages/llm/llm-pi-ai/src/context.ts) keeps only text and images, so the blocks never reached the request |
| The composer could not attach a clip at all | `ComposerAttachment` had only `image` and `file`; every other file uploaded as a generic file and reached the model as handle text |
| The Client-to-Host prompt wire had no audio member | `PromptContentPart` in [session-controller](../../../../packages/api/session-controller/src/types.ts) and [attachment](../../../../packages/attachment/attachment/src/types.ts) listed text, image, and file only |
| The misled model spent about twelve minutes on a workaround | It saw only `<path>`, `<type>`, and a byte count, then wrote its own analyzer for the WAV |

Audio on this protocol is user content. A tool result cannot carry it, so a tool that reads audio can only lie about what the model perceives.

## Decision

### Audio is user-message content

One audio block travels inside the user prompt: browser bytes, base64-encoded at send time, admitted by the Host unchanged, and persisted in the user message. That keeps one model request reconstructable from the session log, the same guarantee images already have, and it needs no attachment role: no route reads stored audio, so the attachment store stays image-and-file only.

| Surface | Rule |
|---|---|
| Intake | An accepted audio MIME type becomes `ComposerAudioAttachment` (`kind: 'audio'`); everything else keeps the generic-file path, which uploads a receipt |
| Ceiling | 8 MiB per clip, enforced once in `createDrafts` before anything registers, so a refused batch leaves the draft untouched. Audio never uploads, so the ceiling is the request body, not a store limit, and the Host enforces none |
| Send | The bytes are read through the browser's native `FileReader` data-URL path, as an inline image on a subagent continuation already is; `serializeAttachments` emits `{ type: 'audio', mediaType, data, name }` |
| Host | `PromptContentPart` gained the audio member; `admitPromptContent()` passes it through and counts no attachment; prompt admission checks the selected model's audio modality in the same step as the image check and refuses with `MODEL_DOES_NOT_SUPPORT_AUDIO` |
| Commands | A slash command cannot carry audio (`serializeDraftAttachments` throws), because no command field accepts one |
| Desktop | An audio drop never falls back to an `@path` reference, which would send a path and drop the clip |

An audio draft produces no submission echo placeholder and no durable attachment reference. The retired submission's attachment cursor therefore advances only for attachments the Host actually admitted, which is why an audio draft settles without consuming the image or file slot beside it.

### The media readers are gone

`read_audio` and `read_video`, their two tests, the `readAudio`/`readVideo` config fields, their README rows, and every tool-schema, prompt, and registry fixture entry are removed. A capability the request protocol cannot deliver is not a limitation to document; it is a defect that misleads the model, and keeping it would have kept inviting the same workaround.

## Verification

- `packages/llm/llm-pi-ai` unittests cover the per-route audio encoders, including the routes that must decline.
- `packages/client/ui-conversation` covers inline audio send, the 8 MiB refusal, the command refusal, and the reference-cursor case where an audio draft and an image share one submission.
- `packages/api/session-controller` host specs cover prompt admission, including the audio modality refusal.

The headless recorded-session lane cannot host this scenario. Its harness derives the process task from the fixture's first user message and requires exactly one text block ([taskFromSession](../../../../snapshots/session/headless.snapshot.ts)), so an authored audio prompt has no task string to run. The SDK lane can carry it, because its `materializeInput` forwards any non-image block verbatim; recording that scenario is deferred work, not missing coverage of the transport itself.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Keep `read_audio` and extend the tool-result projection | The OpenAI-compatible message grammar has no audio part in a tool role; the block is dropped before the request body is written |
| Upload the clip as a generic file and cite its receipt | The model receives deterministic handle text, not audio. The user asking "what is said here" would get a file path |
| Have the model transcribe audio through a second provider | One request must stay reconstructable, and a hidden second call breaks that for a capability the primary model already has |
| Store audio durably in the attachment store with its own role | No route reads stored audio, so the store would hold bytes nothing can serve while every clip stayed in the log anyway |

## Consequences

- An audio clip is durable in the session log, so the same conversation re-sends it on every request that includes that message. The 8 MiB ceiling bounds one message, not a long conversation.
- The transcript shows an audio message as its text only: there is no audio renderer, and the block carries no filename after admission.
- A continuable subagent's composer still accepts images only, so a clip is refused there rather than delivered.
- Routes that cannot carry the subtype reject the block during request assembly, which is the same failure mode an unsupported image has.
