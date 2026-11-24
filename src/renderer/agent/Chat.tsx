import { code } from '@streamdown/code'
import { Fragment, useEffect, useRef, useState } from 'react'
import { getToolName, isToolUIPart, type ToolUIPart } from 'ai'
import { Attachment, AttachmentInfo, AttachmentPreview, AttachmentRemove, Attachments } from 'zjkm-ui-ai-elements/attachments'
import { Checkpoint, CheckpointIcon, CheckpointTrigger } from 'zjkm-ui-ai-elements/checkpoint'
import { Confirmation, ConfirmationAction, ConfirmationActions, ConfirmationTitle } from 'zjkm-ui-ai-elements/confirmation'
import { Context, ContextContent, ContextContentHeader, ContextTrigger } from 'zjkm-ui-ai-elements/context'
import { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } from 'zjkm-ui-ai-elements/conversation'
import { Message, MessageContent, MessageResponse } from 'zjkm-ui-ai-elements/message'
import {
  PromptInput, PromptInputActionAddAttachments, PromptInputActionMenu, PromptInputActionMenuContent, PromptInputActionMenuTrigger,
  PromptInputBody, PromptInputFooter, PromptInputHeader, PromptInputProvider, PromptInputSubmit, PromptInputTextarea, PromptInputTools,
  usePromptInputAttachments
} from 'zjkm-ui-ai-elements/prompt-input'
import { Question, QuestionActions, QuestionInput, QuestionOption, QuestionOptions, QuestionPrompt, QuestionSubmit } from 'zjkm-ui-ai-elements/question'
import {
  Queue, QueueItem, QueueItemContent, QueueItemIndicator, QueueList, QueueSection, QueueSectionContent, QueueSectionLabel, QueueSectionTrigger
} from 'zjkm-ui-ai-elements/queue'
import { Tool, ToolContent, ToolHeader } from 'zjkm-ui-ai-elements/tool'
import { toast } from 'zjkm-ui/toaster'
import { useStore } from '../store'
import { useChoice } from './models'
import { type AgentMessage, useAgent } from './state'
import { Changes } from './Changes'
import { restore } from './restore'
import { answer, send, stop } from './run'
import type { Asked } from './tools'

export function Chat() {
  const messages = useAgent((s) => s.messages)
  const status = useAgent((s) => s.status)
  const error = useAgent((s) => s.error)
  const checkpoints = useAgent((s) => s.checkpoints)
  const root = useStore((s) => s.root)
  if (!root) return <p className="empty">Open a folder to work with the AI.</p>
  return (
    <>
      <Conversation className="agent-chat">
        <ConversationContent className="gap-4 p-3">
          {messages.length === 0 && <ConversationEmptyState title="What should change?" description="Edits apply at once and can be taken back. Commands ask first." />}
          {messages.map((m) => (
            <Fragment key={m.id}>
              <Message from={m.role}>
                <MessageContent>{m.role === 'user' ? <Sent message={m} /> : <Answer message={m} />}</MessageContent>
              </Message>
              {checkpoints[m.id] && (
                <Checkpoint>
                  <CheckpointIcon />
                  <CheckpointTrigger tooltip="Put every file back to how it was before this run" onClick={() => void restore(checkpoints[m.id]!)}>
                    Restore
                  </CheckpointTrigger>
                </Checkpoint>
              )}
            </Fragment>
          ))}
          {status && <p className="agent-status">{status}</p>}
          {error && (
            <p className="agent-error" role="alert">
              {error}
            </p>
          )}
          <Changes />
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <Tasks />
      <PromptInputProvider>
        <Input />
      </PromptInputProvider>
    </>
  )
}

const FILE = /^<file name="(.*)">\n/

function Sent({ message }: { message: AgentMessage }) {
  const files = message.parts.flatMap((p, i) => {
    const name = i > 0 && p.type === 'text' ? FILE.exec(p.text)?.[1] : undefined
    if (name) return [{ type: 'file' as const, id: String(i), filename: name, mediaType: 'text/plain', url: '' }]
    return p.type === 'file' ? [{ ...p, id: String(i) }] : []
  })
  return (
    <>
      {message.parts.map((p, i) => p.type === 'text' && !(i > 0 && FILE.test(p.text)) && <p key={i} className="agent-text">{p.text}</p>)}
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

/** Pictures, and diagrams with pictures, would be loaded from wherever the answer says. */
const PLAIN = { plugins: { code }, components: { img: () => null } }

function Answer({ message }: { message: AgentMessage }) {
  return message.parts.map((p, i) => {
    if (p.type === 'text') return <MessageResponse key={i} {...PLAIN}>{p.text}</MessageResponse>
    if (!isToolUIPart(p)) return null
    return getToolName(p) === 'todo' ? null : <Call key={p.toolCallId} part={p as ToolUIPart} />
  })
}

const VERBS: Record<string, string> = {
  read_file: 'Read', list_files: 'List files', search: 'Search', edit_file: 'Edit', write_file: 'Write', delete_file: 'Delete',
  run_command: 'Run', read_problems: 'Read problems', ask_user: 'Question', load_skill: 'Skill', read_skill_file: 'Skill file'
}

function Call({ part }: { part: ToolUIPart }) {
  const asked = useAgent((s) => s.asked[part.toolCallId])
  const name = getToolName(part)
  // While it streams in, any part of it may be missing.
  const input = (part.input ?? {}) as Record<string, unknown>
  const text = (key: string) => (typeof input[key] === 'string' ? input[key] : '')
  const subject = text('path') || text('command') || text('query') || text('contains') || text('question') || text('name')
  const lines = (sign: string, value: string) => value.split('\n').map((l) => `${sign} ${l}`).join('\n')
  const detail =
    name === 'edit_file' ? `${lines('-', text('find'))}\n${lines('+', text('replace'))}`
    : name === 'write_file' ? text('content')
    : name === 'run_command' ? text('command')
    : ''
  const result = part.state === 'output-error' ? part.errorText : part.state === 'output-available' ? String(part.output) : ''
  return (
    <>
      <Tool>
        <ToolHeader
          type={part.type}
          state={part.state}
          className="agent-tool"
          title={`${VERBS[name] ?? name} ${subject}`.trim()}
          aria-label={`${VERBS[name] ?? name} ${subject}`.trim()}
        />
        <ToolContent>
          {detail && <pre>{detail}</pre>}
          {result && <pre>{result}</pre>}
        </ToolContent>
      </Tool>
      {asked && <Asking id={part.toolCallId} asked={asked} />}
    </>
  )
}

function Asking({ id, asked }: { id: string; asked: Asked }) {
  if (asked.kind === 'question') {
    return (
      <Question onSubmit={(r) => answer(id, [...r.selectedValues, ...(r.text ? [r.text] : [])].join('\n'))}>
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
  if (asked.kind === 'change') {
    const title = `The agent wants to change ${asked.path}, which your tools read as instructions:`
    return <Approval id={id} title={title} text={asked.detail} no="Don't change" yes="Change" />
  }
  return <Approval id={id} title="The agent wants to run this in PowerShell:" text={asked.command} no="Don't run" yes="Run" always />
}

/** Nothing can be allowed before all of it could be seen. */
function Approval(props: { id: string; title: string; text: string; no: string; yes: string; always?: boolean }) {
  const { id, title, text, no, yes, always } = props
  const pre = useRef<HTMLPreElement>(null)
  const [seen, setSeen] = useState(false)
  const look = () => {
    const { scrollTop, clientHeight, scrollHeight } = pre.current!
    if (scrollTop + clientHeight >= scrollHeight - 2) setSeen(true)
  }
  useEffect(look, [])
  return (
    <Confirmation approval={{ id }} state="approval-requested">
      <ConfirmationTitle>{title}</ConfirmationTitle>
      <pre ref={pre} className="agent-command" tabIndex={0} aria-label="What it wants" onScroll={look}>
        {text}
      </pre>
      {!seen && <p className="agent-status">Scroll to the end of the {always ? 'command' : 'change'} first.</p>}
      <ConfirmationActions>
        <ConfirmationAction variant="outline" onClick={() => answer(id, 'no')}>
          {no}
        </ConfirmationAction>
        {always && (
          <ConfirmationAction
            variant="outline"
            disabled={!seen}
            title="Never ask again for exactly this command in this repository"
            onClick={() => answer(id, 'always')}
          >
            Always allow
          </ConfirmationAction>
        )}
        <ConfirmationAction disabled={!seen} onClick={() => answer(id, 'run')}>
          {yes}
        </ConfirmationAction>
      </ConfirmationActions>
    </Confirmation>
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
  const left = items.filter((i) => i?.status !== 'done').length
  if (items.length === 0 || (left === 0 && !running)) return null
  return (
    <section aria-label="Tasks">
      <Queue className="agent-tasks">
        <QueueSection>
          <QueueSectionTrigger>
            <QueueSectionLabel count={left} label={left === 1 ? 'task left' : 'tasks left'} />
          </QueueSectionTrigger>
          <QueueSectionContent>
            <QueueList>
              {items.map((item, i) => (
                <QueueItem key={i}>
                  <div className="flex gap-2">
                    <QueueItemIndicator completed={item?.status === 'done'} className={item?.status === 'in_progress' ? 'bg-primary' : undefined} />
                    <QueueItemContent completed={item?.status === 'done'} title={String(item?.text)}>
                      {String(item?.text)}
                    </QueueItemContent>
                  </div>
                </QueueItem>
              ))}
            </QueueList>
          </QueueSectionContent>
        </QueueSection>
      </Queue>
    </section>
  )
}

function Input() {
  const running = useAgent((s) => s.running)
  const saving = useAgent((s) => s.running && s.messages.at(-1)?.role !== 'user' && s.status === 'Saving a checkpoint…')
  const model = useChoice((s) => s.agent)
  return (
    <PromptInput
      multiple
      className="agent-input"
      onSubmit={async ({ text, files }) => {
        if (!text.trim() && files.length === 0) return
        try {
          await send(text.trim(), files)
        } catch (e) {
          toast((e as Error).message)
          // Keeps what was typed.
          throw e
        }
      }}
    >
      <Files />
      <PromptInputBody>
        <PromptInputTextarea aria-label="Message" placeholder={model ? 'Ask for a change' : 'Pick a model first'} readOnly={saving} />
      </PromptInputBody>
      <PromptInputFooter>
        <PromptInputTools>
          <PromptInputActionMenu>
            <PromptInputActionMenuTrigger aria-label="Attach" />
            <PromptInputActionMenuContent>
              <PromptInputActionAddAttachments label="Attach files" />
            </PromptInputActionMenuContent>
          </PromptInputActionMenu>
          <Used />
        </PromptInputTools>
        <PromptInputSubmit status={running ? 'streaming' : 'ready'} onStop={stop} />
      </PromptInputFooter>
    </PromptInput>
  )
}

function Files() {
  const { files, remove } = usePromptInputAttachments()
  if (files.length === 0) return null
  return (
    <PromptInputHeader>
      <Attachments variant="inline">
        {files.map((f) => (
          <Attachment key={f.id} data={f} onRemove={() => remove(f.id)}>
            <AttachmentPreview />
            <AttachmentInfo />
            <AttachmentRemove label={`Remove ${f.filename}`} />
          </Attachment>
        ))}
      </Attachments>
    </PromptInputHeader>
  )
}

/** How full the model's context is after the last step. */
function Used() {
  const usage = useAgent((s) => s.messages.findLast((m) => m.metadata?.usage)?.metadata?.usage)
  const context = useChoice((s) => s.agent?.context)
  const used = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0)
  if (!usage || used === 0) return null
  if (!context) return <span className="agent-used">{used.toLocaleString('en-US')} tokens</span>
  return (
    <Context usedTokens={used} maxTokens={context} usage={usage}>
      <ContextTrigger />
      <ContextContent>
        <ContextContentHeader />
      </ContextContent>
    </Context>
  )
}
