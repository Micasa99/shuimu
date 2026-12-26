import { comment, fail, isMaintainer, issueByNumber, sameParty, timeline, updateIssue, type Issue, type Repo, type User } from '#forge/core.ts'
import { workPull } from './writing.ts'

export const canDeclineContribution = async (actor: User, repo: Repo, pr: Issue) =>
  !!pr.head && workPull(pr) && await isMaintainer(actor, repo) && !await sameParty(actor, pr.author_id)

// An ordinary close leaves no decision on the author's work. An explicit decline records feedback and its verdict.
export async function declineContribution(actor: User, repo: Repo, pr: Issue, reason: string) {
  if (!await canDeclineContribution(actor, repo, pr)) fail(403, 'Only an independent maintainer can decline this pull request.')
  if (!reason.trim()) fail(422, 'Give the author a reason for declining this pull request.')
  const current = await issueByNumber(repo, pr.number)
  if (!current || current.state !== 'open') return fail(409, 'This pull request is no longer open.')
  await comment(actor, repo, current, reason)
  const afterFeedback = (await issueByNumber(repo, pr.number))!
  if (afterFeedback.state !== 'open') return fail(409, 'This pull request is no longer open.')
  await updateIssue(actor, repo, afterFeedback, { state: 'closed' })
  await timeline(afterFeedback, actor, 'contribution_declined')
}
