import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { getToolName, isToolUIPart, type ToolUIPart } from 'ai'
import { create } from 'zustand'
import { Attachment, AttachmentInfo, AttachmentPreview, Attachments } from 'zjkm-ui-ai-elements/attachments'
import { Question, QuestionActions, QuestionInput, QuestionOption, QuestionOptions, QuestionPrompt, QuestionSubmit } from 'zjkm-ui-ai-elements/question'
import { AgentPlan } from '@/components/agent-plan'
import { Button } from '@/components/button'
import { ChatThread } from '@/components/chat-thread'
import { ContextMeter } from '@/components/context-meter'
import { DiffViewer } from '@/components/diff-viewer'
import { EmptyState } from '@/components/empty-state'
import { Markdown } from '@/components/markdown'
import { PromptBox } from '@/components/message-prompt-box'
import { PermissionRequest } from '@/components/permission-request'
import { PromptLibrary } from '@/components/prompt-library'
import { Thinking } from '@/components/thinking'
import { ToolCallCard } from '@/components/tool-call-card'
import { Tooltip } from '@/components/tooltip'
import { baseName } from '../editor/actions'
import { errorText } from '../errors'
import { fileIcon, iconUrl } from '../explorer/icons'
import { rank } from '../palette/rank'
import { toast } from '../ui/toast'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { useChoice } from './models'
import { type AgentMessage, useAgent } from './state'
import { Changes } from './Changes'
import { restore } from './restore'
import { PROMPTS } from './prompts'
import { again, answer, send, stop, toPart } from './run'
import type { Asked } from './tools'

/** What is typed and not sent. Apart from the chat, which would draw every message again on every key. */
const useDraft = create<{ text: string }>()(() => ({ text: '' }))

const failed = (e: unknown) => void toast(errorText(e))

export function Chat() {
  const messages = useAgent((s) => s.messages)
  const running = useAgent((s) => s.running)
  const status = useAgent((s) => s.status)
  const error = useAgent((s) => s.error)
  const checkpoints = useAgent((s) => s.checkpoints)
  const root = useStore((s) => s.root)
  if (!root) return <EmptyState variant="stack" size="sm" color="var(--bg-active)" icon={<Icon name="files" />} title="No folder is open" description="Open a folder to work with the AI." />
  const drawn = new Map(messages.map((m) => [m.id, m]))
  return (
    <ChatThread
      variant="minimal"
      size="sm"
      className="agent-chat"
      messages={messages.map((m, i) => ({
        id: m.id,
        from: m.role === 'user' ? 'user' : 'assistant',
        text: m.role === 'user' ? asked(m) : m.parts.flatMap((p) => (p.type === 'text' && p.text.trim() ? [p.text] : [])).join('\n\n'),
        streaming: running && i === messages.length - 1 && m.role !== 'user',
        error: i === messages.length - 1 ? (error ?? undefined) : undefined,
        actions: checkpoints[m.id] && (
          <Tooltip label="Put every file back to how it was before this run">
            <Button variant="ghost" size="sm" onClick={() => void restore(checkpoints[m.id]!)}>
              Restore
            </Button>
          </Tooltip>
        )
      }))}
      renderAnswer={({ id }) => {
        const message = drawn.get(id)
        return message && (message.role === 'user' ? <Sent message={message} /> : answered(message, running && message === messages.at(-1)))
      }}
      onRetry={running ? undefined : (id) => void again(id).catch(failed)}
      onEdit={running ? undefined : (id, text) => void again(id, text).catch(failed)}
      empty={<Start />}
      footer={
        <>
          {status && <p className="agent-status">{status}</p>}
          <Changes />
        </>
      }
    >
      <Tasks />
      <Input />
    </ChatThread>
  )
}

function Start() {
  const stars = useChoice((s) => s.stars)
  return (
    <>
      <EmptyState variant="stack" size="sm" color="var(--bg-active)" icon={<Icon name="preview" />} title="What should change?" description="Edits apply at once and can be taken back. Commands ask first." />
      <PromptLibrary
        variant="list"
        size="sm"
        className="border-0 bg-transparent text-left"
        prompts={PROMPTS}
        useLabel="Put in the box"
        onUse={(text) => useDraft.setState({ text })}
        favorites={stars}
        onFavoritesChange={(stars) => useChoice.setState({ stars })}
      />
    </>
  )
}

const FILE = /^<file name="(.*)">\n/

/** What was typed, without the attached files. */
const asked = ({ parts: [first] }: AgentMessage) => (first?.type === 'text' ? first.text : '')

function Sent({ message }: { message: AgentMessage }) {
  const files = message.parts.flatMap((p, i) => {
    const name = i > 0 && p.type === 'text' ? FILE.exec(p.text)?.[1] : undefined
    if (name) return [{ type: 'file' as const, id: String(i), filename: name, mediaType: 'text/plain', url: '' }]
    return p.type === 'file' ? [{ ...p, id: String(i) }] : []
  })
  return (
    <>
      {asked(message) && <p className="agent-text">{asked(message)}</p>}
      {files.length > 0 && (
        <Attachments variant="inline">
          {files.map((f) => (
            <Attachment key={f.id} data={f}>
              <AttachmentPreview />
              <AttachmentInfo />
            </Attachment>
          ))}
        </Attachments>
      )}
    </>
  )
}

/** Nothing until there is something to see, so the thread shows that it waits. */
function answered(message: AgentMessage, live: boolean): ReactNode {
  const drawn = message.parts.flatMap((p, i) => {
    if (p.type === 'text') return p.text.trim() ? [<Markdown key={i} text={p.text} />] : []
    if (p.type === 'reasoning') return p.text.trim() ? [<Thinking key={i} size="sm" text={p.text} active={live && p.state === 'streaming'} />] : []
    if (!isToolUIPart(p) || getToolName(p) === 'todo') return []
    return [<Call key={p.toolCallId} part={p as ToolUIPart} />]
  })
  return drawn.length > 0 ? <div className="agent-answer">{drawn}</div> : undefined
}

const VERBS: Record<string, string> = {
  read_file: 'Read', list_files: 'List files', search: 'Search', edit_file: 'Edit', write_file: 'Write', delete_file: 'Delete',
  run_command: 'Run', read_problems: 'Read problems', ask_user: 'Question', load_skill: 'Skill', read_skill_file: 'Skill file'
}

const STATUS: Partial<Record<ToolUIPart['state'], 'done' | 'error'>> = { 'output-available': 'done', 'output-error': 'error' }

function Call({ part }: { part: ToolUIPart }) {
  const asked = useAgent((s) => s.asked[part.toolCallId])
  const [open, setOpen] = useState(false)
  const name = getToolName(part)
  // While it streams in, any part of it may be missing.
  const input = (part.input ?? {}) as Record<string, unknown>
  const text = (key: string) => (typeof input[key] === 'string' ? input[key] : '')
  const subject = text('path') || text('command') || text('query') || text('contains') || text('question') || text('name')
  const detail =
    name === 'write_file' ? text('content')
    : name === 'run_command' ? text('command')
    : ''
  const result = part.state === 'output-error' ? part.errorText : part.state === 'output-available' ? String(part.output) : ''
  const id = part.toolCallId
  if (asked?.kind === 'command') {
    return (
      <div role="alert">
        <PermissionRequest
          title="Run this command?"
          detail={asked.command}
          onceLabel="Allow"
          // Its keys answer wherever the card was clicked, so a stray A would allow a command for good.
          shortcuts={false}
          onAnswer={(a) => answer(id, a === 'once' ? 'run' : a === 'always' ? 'always' : 'no')}
        />
      </div>
    )
  }
  if (asked?.kind === 'change') {
    return (
      <div role="alert">
        <PermissionRequest
          title={`Change ${asked.path}?`}
          description="Your tools read this file as instructions, so a change to it can make them run something."
          detail={asked.detail}
          language="text"
          onceLabel="Change"
          alwaysLabel=""
          denyLabel="Don't change"
          shortcuts={false}
          onAnswer={(a) => answer(id, a === 'once' ? 'run' : 'no')}
        />
      </div>
    )
  }
  return (
    <div>
      <ToolCallCard
        name={VERBS[name] ?? name}
        status={STATUS[part.state] ?? 'running'}
        summary={subject}
        input={detail || undefined}
        output={
          name === 'edit_file' && part.state !== 'output-error'
            ? <DiffViewer className="rounded-xl" size="sm" defaultView="inline" title={baseName(subject)} before={text('find')} after={text('replace')} />
            : result || undefined
        }
        open={open}
        onOpenChange={setOpen}
      />
      {asked?.kind === 'question' && <Asking id={id} asked={asked} />}
    </div>
  )
}

function Asking({ id, asked }: { id: string; asked: Extract<Asked, { kind: 'question' }> }) {
  return (
    <Question className="mt-2" onSubmit={(r) => answer(id, [...r.selectedValues, ...(r.text ? [r.text] : [])].join('\n'))}>
      <QuestionPrompt>{asked.question}</QuestionPrompt>
      {asked.options.length > 0 && (
        <QuestionOptions>
          {[...new Set(asked.options)].map((o) => (
            <QuestionOption key={o} value={o} />
          ))}
        </QuestionOptions>
      )}
      <QuestionInput aria-label="Your answer" placeholder={asked.options.length > 0 ? 'Or something else' : 'Your answer'} />
      <QuestionActions>
        <QuestionSubmit>Answer</QuestionSubmit>
      </QuestionActions>
    </Question>
  )
}

/** The agent's latest list. */
function Tasks() {
  const messages = useAgent((s) => s.messages)
  const running = useAgent((s) => s.running)
  const call = messages
    .flatMap((m) => m.parts)
    .findLast((p) => p.type === 'tool-todo' && (p as ToolUIPart).state !== 'input-streaming') as ToolUIPart | undefined
  const items = (call?.input as { items?: unknown } | undefined)?.items
  if (!Array.isArray(items)) return null
  if (items.length === 0 || (!running && items.every((i) => i?.status === 'done'))) return null
  return (
    <AgentPlan
      variant="focus"
      size="sm"
      title="Tasks"
      className="m-2 w-auto shrink-0"
      steps={items.map((item, i) => ({
        id: String(i),
        label: String(item?.text),
        status: item?.status === 'done' ? 'done' : item?.status === 'in_progress' ? 'active' : 'pending'
      }))}
    />
  )
}

function Input() {
  const text = useDraft((s) => s.text)
  const running = useAgent((s) => s.running)
  const model = useChoice((s) => s.agent)
  const files = useFiles(text.includes('@'))
  const mentions = useCallback(
    (typed: string) =>
      rank(files, typed).map(({ label: path }) => ({
        id: path, name: path, title: baseName(path), detail: path.slice(0, -baseName(path).length - 1),
        icon: <img src={iconUrl(fileIcon(baseName(path)))} alt="" draggable={false} className="size-4 shrink-0" />
      })),
    [files]
  )
  return (
    <PromptBox
      className="agent-input"
      value={text}
      onValueChange={(text) => useDraft.setState({ text })}
      placeholder={model ? 'Ask for a change, @ for a file' : 'Pick a model first'}
      mentions={mentions}
      streaming={running}
      onStop={stop}
      onSend={async (text, files) => {
        try {
          await send(text, await Promise.all(files.map(toPart)))
        } catch (e) {
          failed(e)
          throw e
        }
      }}
    >
      <Used />
    </PromptBox>
  )
}

const NONE: { label: string; run: () => void }[] = []

/** The files of the folder, read anew for every message that mentions one. */
function useFiles(wanted: boolean) {
  const [files, setFiles] = useState(NONE)
  useEffect(() => {
    if (!wanted) return
    let stale = false
    window.meicode.search.files().then((all) => !stale && setFiles(all.map((label) => ({ label, run: () => {} }))), failed)
    return () => void (stale = true)
  }, [wanted])
  return files
}

/** How full the model's context is after the last step. */
function Used() {
  const usage = useAgent((s) => s.messages.findLast((m) => m.metadata?.usage)?.metadata?.usage)
  const context = useChoice((s) => s.agent?.context)
  const used = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0)
  if (!usage || used === 0) return null
  if (!context) return <span className="agent-used">{used.toLocaleString('en-US')} tokens</span>
  return (
    <ContextMeter
      size="sm"
      used={used}
      total={context}
      parts={[{ label: 'Input', value: usage.inputTokens ?? 0 }, { label: 'Output', value: usage.outputTokens ?? 0 }]}
    />
  )
}
