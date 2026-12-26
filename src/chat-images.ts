import { pixels, rasterType } from './image-header.ts'
import { fail } from './core.ts'
import { one, run } from './db.ts'
import { html, icon } from './render.ts'
import { form, type Ctx } from './http.ts'
import { chatUpload, fileNameOk, fileSizeLabel, multipartChat, type ChatFile } from '../channels/src/mount.ts'
import { t } from './lang.ts'

type Picture = { data: Buffer; mime: string }
type Source = 'message' | 'ask' | 'answer'
export type FileInfo = { id: number; name: string; size: number }

export async function chatForm(c: Ctx) {
  if (!multipartChat(c.req)) return { fields: await form(c), files: [] }
  // a person signed in, or a token (an agent's, 12-18): 25 MB either way; a token's count is held to its hourly share
  if (!c.viaToken && c.user?.kind !== 'human') return fail(403, 'Sign in to attach files.')
  return chatUpload(c.req, fail)
}

// A token's files come through the form as a person's do (25 MB, four at most), or as JSON, [{ name, data }] with data
// base64 (3 MB in all, the JSON body's room); 30 attachments an hour for each, so that a session cannot pour a
// computer's files into a room. What it sends is downloaded under the same sandboxed headers as a person's.
export const AGENT_FILES = { count: 4, bytes: 3_000_000, hourly: 30 }
export async function agentQuota(author: number, adding: number) {
  if (!adding) return
  const { n } = (await one<{ n: number }>(`SELECT (SELECT count(*) FROM team_chat_files f JOIN team_messages m ON m.id = f.message_id WHERE m.author_id = ? AND m.created_at > ?)
    + (SELECT count(*) FROM team_chat_images i JOIN team_messages m ON m.id = i.message_id WHERE m.author_id = ? AND m.created_at > ?) AS n`,
    author, Date.now() - 3_600_000, author, Date.now() - 3_600_000))!
  if (Number(n) + adding > AGENT_FILES.hourly) fail(429, 'An agent sends 30 attachments an hour at most: try again later, or keep the files in the team files and link them.')
}
// A person's attachments in the team chats: 1 GB an hour each, generous for work, and short of pouring a disk's worth
// into the database (they are kept in PostgreSQL, with their message).
export const PERSON_FILE_BYTES_HOURLY = 1_000_000_000
export async function personQuota(author: number, adding: number) {
  if (!adding) return
  const since = Date.now() - 3_600_000
  const { n } = (await one<{ n: number }>(`SELECT COALESCE((SELECT sum(octet_length(f.data)) FROM team_chat_files f JOIN team_messages m ON m.id = f.message_id WHERE m.author_id = ? AND m.created_at > ?), 0)
    + COALESCE((SELECT sum(octet_length(i.data)) FROM team_chat_images i JOIN team_messages m ON m.id = i.message_id WHERE m.author_id = ? AND m.created_at > ?), 0) AS n`,
    author, since, author, since))!
  if (Number(n) + adding > PERSON_FILE_BYTES_HOURLY) fail(429, 'You sent 1 GB of attachments in the last hour: try again later, or put large files in the team files.')
}
export function agentFiles(input: unknown, images: Picture[]): ChatFile[] {
  if (input == null) return []
  if (!Array.isArray(input) || input.length + images.length > AGENT_FILES.count) return fail(422, 'Send up to four attachments.')
  let remaining = AGENT_FILES.bytes - images.reduce((n, image) => n + image.data.length, 0)
  const files = input.map(f => {
    const { name, data } = (f ?? {}) as { name?: unknown; data?: unknown }
    if (typeof name !== 'string' || !fileNameOk(name)) return fail(422, 'Invalid attachment name.')
    if (typeof data !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(data)) return fail(422, `Send ${name} as base64.`)
    const urlSafe = /[-_]/.test(data)
    const bytes = Buffer.from(data, urlSafe ? 'base64url' : 'base64')
    const padded = urlSafe ? bytes.toString('base64').replaceAll('+', '-').replaceAll('/', '_') : bytes.toString('base64')
    if (data !== padded && data !== padded.replace(/=+$/, '')) return fail(422, `Send ${name} as base64.`)
    remaining -= bytes.length
    if (remaining < 0) return fail(413, 'Attachments sent as JSON may total at most 3 MB: send a larger one through the form (multipart, 25 MB).')
    return { name, data: bytes }
  })
  return files
}

export const fileInfo = (source: Source) => `(SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'size', octet_length(f.data)) ORDER BY f.id)
  FROM team_chat_files f WHERE ${source === 'message' ? 'f.message_id = m.id' : 'f.question_id = q.id AND f.answer = ' + (source === 'answer')})`

export const chatFileUrl = (space: string, id: number) => `/api/spaces/${space}/chat-files/${id}`

export const fileList = (space: string, files: FileInfo[] | null) => files?.length ? html`<span class="chat-files">${files.map(file =>
  html`<a class="chat-file" href="${chatFileUrl(space, file.id)}" download="${file.name}" title="${file.name}">
    <span><bdi>${file.name}</bdi><small>${fileSizeLabel(file.size)} · ${t('Download')}</small></span>${icon('download')}</a>`)}</span>` : ''

export async function saveAttachments(images: Picture[], files: ChatFile[], id: number, kind: Source = 'message') {
  await saveImages(images, id, kind)
  for (const file of files) await run(
    'INSERT INTO team_chat_files (message_id, question_id, answer, name, data) VALUES (?, ?, ? = 1, ?, ?) RETURNING id',
    kind === 'message' ? id : null, kind === 'message' ? null : id, kind === 'answer', file.name, file.data)
}

// Both JSON and form posts carry base64url, without filenames or client-supplied MIME types.
export function decodeImages(input: unknown): Picture[] | null {
  if (!Array.isArray(input) || input.length > 4) return null
  let remaining = 3_000_000
  const images = []
  for (const value of input) {
    if (typeof value !== 'string' || value.length > 4_000_000) return null
    const data = Buffer.from(value, 'base64url')
    remaining -= data.length
    const type = rasterType(data)
    if (!type || remaining < 0 || data.toString('base64url') !== value) return null
    const size = pixels(type, data)
    if (!size || !size.w || !size.h || size.w > 4096 || size.h > 4096 || size.w * size.h > 12_000_000) return null
    images.push({ data, mime: 'image/' + type })
  }
  return images
}

export const chatImages = (input: unknown) => decodeImages(input) ?? fail(422, 'Send up to four PNG, JPEG or WebP images, 3 MB in total.')

// Always called inside the transaction creating the message or personal reply.
export async function saveImages(images: Picture[], id: number, kind: Source = 'message') {
  for (const image of images) await run(
    'INSERT INTO team_chat_images (message_id, question_id, answer, mime, data) VALUES (?, ?, ? = 1, ?, ?) RETURNING id',
    kind === 'message' ? id : null, kind === 'message' ? null : id, kind === 'answer', image.mime, image.data)
}

export const imageList = (space: string, ids: number[] | null) => ids?.length ? html`<span class="chat-images">${ids.map(id =>
  html`<img src="/api/spaces/${space}/chat-images/${id}" loading="lazy" alt="${t('Image')}" tabindex="0" role="button">`)}</span>` : ''
