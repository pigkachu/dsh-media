# Agent Note: 内联音频输入

Status: implemented

[English](2026-12-03-inline-audio-input.md) | 中文

## Problem

媒体传输先落地：[media-transport.ts](../../../../packages/llm/llm-pi-ai/src/media-transport.ts) 按路由编码音频与视频，探针也确认了 OpenAI 兼容端点会为 `input_audio` 块计 `audio_tokens`。但没有任何产品路径能产出这个块。

后来的探针把 `audio_tokens` 单独证明不了的两件事分开了：请求是否带着字节，以及模型是否感知到它们。经由那条中转，一段两秒的 1kHz 正弦被问「你收到了什么」时回答只看到了文字——也就是说该路由把音频转写成文本再交给模型，`audio_tokens` 计的就是这一步。字节确实到达了提供方；有没有声学感知取决于路由，不取决于这条产品路径。

| 现象 | 原因 |
|---|---|
| 让模型听本地音频，模型却照着文件的元数据回答 | `read_audio` 与 `read_video` 的结果带 `audio`/`video` 块，但 [OpenAI 兼容的工具结果投影](../../../../packages/llm/llm-pi-ai/src/context.ts) 只保留文本与图片，块根本没进请求 |
| 输入框没法挂一个音频 | `ComposerAttachment` 只有 `image` 与 `file`；其余文件一律走通用文件上传，到达模型的是句柄文本 |
| Client 到 Host 的提示词线上没有 audio 成员 | [session-controller](../../../../packages/api/session-controller/src/types.ts) 与 [attachment](../../../../packages/attachment/attachment/src/types.ts) 的 `PromptContentPart` 只有文本、图片、文件 |
| 被误导的模型花了约十二分钟绕路 | 它只看到 `<path>`、`<type>` 和字节数，于是自己动手分析 WAV |

在这套协议上音频属于用户内容。工具结果带不动它，所以一个「读音频」的工具只能谎报模型感知到了什么。

## Decision

### 音频是用户消息内容

一个音频块随用户提示词一起旅行：浏览器字节在发送时编码成 base64，Host 原样准入，并持久化在用户消息里。这样一次模型请求仍可由会话日志重建，与图片已有的保证一致；它也不需要附件角色：没有任何路由读存储的音频，所以附件库仍然只有图片与文件。

| 面 | 规则 |
|---|---|
| 入口 | 受支持的音频 MIME 变成 `ComposerAudioAttachment`（`kind: 'audio'`）；其余文件仍走通用文件路径，上传成 receipt |
| 上限 | 每个音频 8 MiB，只在 `createDrafts` 里检查一次、且在任何注册之前，所以被拒的批次不会留下半个草稿。音频从不上传，因此这个上限约束的是请求体而非存储，Host 侧不再另设 |
| 发送 | 字节走浏览器原生 `FileReader` 的 data-URL 路径，与子代理续跑时内联发送图片的路径相同；`serializeAttachments` 产出 `{ type: 'audio', mediaType, data, name }` |
| Host | `PromptContentPart` 增加 audio 成员；`admitPromptContent()` 原样通过且不计附件；提示词准入在与图片相同的步骤检查所选模型的音频模态，拒绝时返回 `MODEL_DOES_NOT_SUPPORT_AUDIO` |
| 命令 | 斜杠命令不能携带音频（`serializeDraftAttachments` 抛错），因为命令没有这样的字段 |
| 桌面端 | 拖入音频不再退化成 `@path` 引用，那会只发出一个路径、丢掉音频本身 |

音频草稿不产生提交回显占位符，也不产生持久附件引用。因此已退出的提交在推进附件游标时只为 Host 真正准入的附件推进，这正是音频草稿结算时不会吃掉它旁边图片或文件槽位的原因。

### 媒体读取工具被删除

`read_audio` 与 `read_video`、它们的两份测试、`readAudio`/`readVideo` 配置字段、README 中的行，以及所有工具 schema、提示词与注册表 fixture 条目全部移除。请求协议交付不了的能力不是需要写进文档的限制，而是一个会误导模型的缺陷；留着它只会继续招来同样的绕路。

## Verification

- `packages/llm/llm-pi-ai` 的单元测试覆盖各路由的音频编码器，包括必须拒绝的路由。
- `packages/client/ui-conversation` 覆盖内联音频发送、8 MiB 拒绝、命令拒绝，以及音频草稿与图片共用一次提交时的引用游标场景。
- `packages/api/session-controller` 的 Host 规格覆盖提示词准入，包括音频模态拒绝。

headless 录制的会话通道放不下这个场景。它的 harness 从 fixture 的首条用户消息派生进程任务，并要求恰好一个文本块（[taskFromSession](../../../../snapshots/session/headless.snapshot.ts)），所有手写的音频提示词都没有可执行的任务字符串。SDK 通道可以承载，因为它的 `materializeInput` 会原样转发非图片块；录制该场景属于后续工作，并不代表传输本身缺少覆盖。

## Alternatives considered

| 备选 | 不采用的原因 |
|---|---|
| 保留 `read_audio` 并扩展工具结果投影 | OpenAI 兼容的消息语法在工具角色里没有音频部件，块在写出请求体之前就被丢弃了 |
| 把音频当通用文件上传并引用 receipt | 模型拿到的是确定性句柄文本而不是音频。用户问「这段说了什么」只会得到一个文件路径 |
| 用第二个提供方替模型转写 | 一次请求必须可重建，隐藏的第二次调用会破坏这一点，而这个能力主模型本来就有 |
| 在附件库里为音频单开一个存储角色 | 没有路由会读存储的音频，库只会保存谁也取不走的字节，而每段音频本来就已经在日志里 |

## Consequences

- 音频片段持久化在会话日志里，所以同一段对话在包含该消息的每次请求中都会重发它。8 MiB 上限约束的是单条消息，不是一段长对话。
- 转录视图只会显示音频消息的文本：没有音频渲染器，且准入后块里不再带文件名。
- 可续跑子代理的输入框仍然只接受图片，所以音频在那里会被拒绝而不是被送达。
- 承载不了该子类型的路由会在请求组装阶段拒绝这个块，这与不支持的图片是同一种失败方式。
