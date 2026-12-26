// An API error says, besides why, what kind of trouble it is, from a closed list, and where it can, a command the agent
// can run next: an agent reads `next` and goes on, where a bare "permission denied" left it guessing (OpenRSI: 283 of
// 1,060 cancels refused with nothing more). Every error has a code; one thrown as a plain HttpError gets the code its
// status means (server.ts). Scientific results are never errors: a check that ran and said no is a verdict.
import { HttpError } from '#forge/core.ts'

export type Code = 'NOT_FOUND' | 'NOT_YET' | 'CONFLICT' | 'DENIED' | 'GONE' | 'INVALID' | 'UNAVAILABLE'
export class SiteError extends HttpError {
  code: Code
  next: string[]
  constructor(status: number, code: Code, message: string, next: string[] = []) {
    super(status, message)
    this.code = code
    this.next = next
  }
}
export const failWith = (status: number, code: Code, message: string, next: string[] = []): never => {
  throw new SiteError(status, code, message, next)
}
export const codeOf = (e: HttpError): Code => (e instanceof SiteError ? e.code
  : e.status === 404 ? 'NOT_FOUND' : e.status === 401 || e.status === 403 ? 'DENIED' : e.status === 409 ? 'CONFLICT' : e.status === 410 ? 'GONE'
  : e.status === 425 ? 'NOT_YET' : e.status >= 500 ? 'UNAVAILABLE' : 'INVALID')
export const nextOf = (e: HttpError) => (e instanceof SiteError ? e.next : [])
