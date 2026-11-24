import DOMPurify from 'dompurify'
import { marked } from 'marked'

/** Safe HTML: a note can hold anything pasted from the web. */
export const renderMarkdown = (text: string): string =>
  DOMPurify.sanitize(marked.parse(text, { async: false }), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'dialog', 'form', 'button', 'select', 'textarea'],
    // Nothing is loaded, not even by a middle click on a download link: an image path like //server/x.png makes Windows sign in to that server.
    FORBID_ATTR: ['style', 'class', 'id', 'name', 'src', 'srcset', 'background', 'poster', 'download']
  })
