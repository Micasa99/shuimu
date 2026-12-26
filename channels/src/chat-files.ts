// The picker is shared with Team Space. Only signed-in people can reach the larger body limit.
import type { IncomingMessage } from 'node:http'

export type ChatFile = { name: string; data: Buffer }
type Fail = (status: number, message: string) => never
const maxBytes = 25 * 1024 * 1024
export const multipartChat = (req: IncomingMessage) => /^multipart\/form-data\b/i.test(req.headers['content-type'] ?? '')

// Original files are binary parts. Inline images still pass through the existing raster checks.
export async function chatUpload(req: IncomingMessage, fail: Fail) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    // Leave room for 3 MB of base64url images and the message envelope.
    if (size > maxBytes + 1_200_000) fail(413, 'Request body too large.')
    chunks.push(chunk)
  }
  const body = new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } })
  const parts = await body.formData().catch(() => fail(422, 'Invalid attachment form.'))
  const fields = new URLSearchParams(), files: ChatFile[] = []
  let remaining = maxBytes, count = 0
  for (const [key, value] of parts) {
    if (key === 'image' || key === 'file') {
      if (++count > 4) fail(422, 'Send up to four attachments.')
      remaining -= typeof value === 'string' ? Math.floor(value.length * 3 / 4) : value.size
      if (remaining < 0) fail(413, 'Attachments may total at most 25 MB.')
    }
    if (typeof value === 'string' && key !== 'file') {
      fields.append(key, value)
      continue
    }
    if (typeof value === 'string' || key !== 'file') return fail(422, 'Invalid file part.')
    const name = value.name
    if (!fileNameOk(name)) return fail(422, 'Invalid attachment name.')
    files.push({ name, data: Buffer.from(await value.arrayBuffer()) })
  }
  return { fields, files }
}

/** A name a file can be kept and downloaded under: no path, no control or direction characters. */
export const fileNameOk = (name: string) => !!name.trim() && name !== '.' && name !== '..' && name.length <= 255 && !/[\\/\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name)

export function downloadHeaders(name: string) {
  return {
    'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/'/g, '%27'),
    'cache-control': 'private, no-store', 'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; sandbox",
  }
}

export const fileSizeLabel = (size: number) => size < 1024 ? size + ' B'
  : size < 1024 * 1024 ? Number((size / 1024).toFixed(1)) + ' KB' : Number((size / 1024 / 1024).toFixed(1)) + ' MB'
