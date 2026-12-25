import { Fragment, useState } from 'react'
import { getToolName, isToolUIPart, type ToolUIPart } from 'ai'
import { Attachment, AttachmentInfo, AttachmentPreview, AttachmentRemove, Attachments } from 'zjkm-ui-ai-elements/attachments'
import { Context, ContextContent, ContextContentHeader, ContextTrigger } from 'zjkm-ui-ai-elements/context'
import {
  PromptInput, PromptInputActionAddAttachments, PromptInputActionMenu, PromptInputActionMenuContent, PromptInputActionMenuTrigger,
  PromptInputBody, PromptInputFooter, PromptInputHeader, PromptInputProvider, PromptInputSubmit, PromptInputTextarea, PromptInputTools,
  usePromptInputAttachments
} from 'zjkm-ui-ai-elements/prompt-input'
import { Question, QuestionActions, QuestionInput, QuestionOption, QuestionOptions, QuestionPrompt, QuestionSubmit } from 'zjkm-ui-ai-elements/question'
import { Button } from '@/components/button'
import { List } from '@/components/list'
import { Markdown } from '@/components/markdown'
import { Message, MessageList } from '@/components/message-prompt-box'
import { ToolCallCard } from '@/components/tool-call-card'
import { Tooltip } from '@/components/tooltip'
import { toast } from '../ui/toast'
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
      <MessageList className="agent-chat">
        {messages.length === 0 && (
          <div className="empty text-center">
            <strong className="text-foreground">What should change?</strong>
            <p>Edits apply at once and can be taken back. Commands ask first.</p>
          </div>
        )}
        {messages.map((m) => (
          <Fragment key={m.id}>
            {m.role === 'user' ? <Sent message={m} /> : <Answer message={m} />}
            {checkpoints[m.id] && (
              <Tooltip variant="gooey" label="Put every file back to how it was before this run">
                <Button variant="ghost" size="sm" className="self-end" onClick={() => void restore(checkpoints[m.id]!)}>
                  Restore
                </Button>
              </Tooltip>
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
      </MessageList>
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
    <Message variant="gooey" from="user">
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
    </Message>
  )
}

function Answer({ message }: { message: AgentMessage }) {
  return message.parts.map((p, i) => {
    if (p.type === 'text') {
      return (
        p.text.trim() && (
          <Message key={i} variant="gooey" from="assistant" className="max-w-full">
            <Markdown text={p.text} />
          </Message>
        )
      )
    }
    if (!isToolUIPart(p)) return null
    return getToolName(p) === 'todo' ? null : <Call key={p.toolCallId} part={p as ToolUIPart} />
  })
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
  const lines = (sign: string, value: string) => value.split('\n').map((l) => `${sign} ${l}`).join('\n')
  const detail =
    name === 'edit_file' ? `${lines('-', text('find'))}\n${lines('+', text('replace'))}`
    : name === 'write_file' ? text('content')
    : name === 'run_command' ? text('command')
    : ''
  const result = part.state === 'output-error' ? part.errorText : part.state === 'output-available' ? String(part.output) : ''
  const id = part.toolCallId
  const command = asked?.kind === 'command' ? asked.command : undefined
  return (
    <div role={command === undefined ? undefined : 'alert'}>
      <ToolCallCard
        variant="gooey"
        name={VERBS[name] ?? name}
        status={command === undefined ? (STATUS[part.state] ?? 'running') : 'approval'}
        summary={subject}
        // What is approved must be seen whole.
        input={command === undefined ? detail || undefined : <pre className="agent-command">{command}</pre>}
        output={result || undefined}
        open={command !== undefined || open}
        onOpenChange={setOpen}
        onApprove={() => answer(id, 'run')}
        onDeny={() => answer(id, 'no')}
      />
      {command !== undefined && (
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          title="Never ask again for exactly this command in this repository"
          onClick={() => answer(id, 'always')}
        >
          Always allow
        </Button>
      )}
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
  const left = items.filter((i) => i?.status !== 'done').length
  if (items.length === 0 || (left === 0 && !running)) return null
  return (
    <section aria-label="Tasks" className="agent-tasks">
      <List
        variant="gooey"
        defaultValue={['tasks']}
        sections={[
          {
            id: 'tasks',
            title: left === 1 ? '1 task left' : `${left} tasks left`,
            content: (
              <ul>
                {items.map((item, i) => (
                  <li key={i} className={item?.status === 'done' ? 'done' : item?.status === 'in_progress' ? 'now' : undefined}>
                    {String(item?.text)}
                  </li>
                ))}
              </ul>
            )
          }
        ]}
      />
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
