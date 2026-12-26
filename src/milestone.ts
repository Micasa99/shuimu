import { labelsOf } from './core.ts'

// Keep dates in the issue's Git metadata so a clone and the UI share the same schedule.
export const validDay = (date: string) => /^(19|20|21)\d\d-\d\d-\d\d$/.test(date)
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
const isDue = (label: string) => label.startsWith('due-') && validDay(label.slice(4))
export const dueDate = (issue: { labels: string }) => labelsOf(issue).find(isDue)?.slice(4) ?? null
