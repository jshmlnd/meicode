/** Notes are private, and .env files hold secrets. */
export const completable = (doc: string | undefined): boolean =>
  doc !== undefined && !doc.startsWith(':') && !/(^|\/)\.env(\.[^/]*)?$/i.test(doc)
