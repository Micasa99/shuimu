// A personal question can produce an exact quote, a grounded AI reply or a handoff.
import { randomUUID } from 'node:crypto'
import { afterCommit } from '#forge/db.ts'
import { fail, roleIn, sha256, userById, userByName, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { json, sendJson, type Ctx, type Router } from './http.ts'
import { inLang, t } from './lang.ts'
import { wakeAll } from './multi.ts'
import { chatMember, personalHere, postTeamMessage, roomVisible, spaceSaid } from './team-chat.ts'
import { citedTeamFiles } from './team-files.ts'
import { personalWork, workQuestion } from './team-personal-work.ts'
import { teamStopped } from './team-control.ts'

type Grant = { agent_id: number; client: string; login: string; display_name: string | null }
type Client = { id: number; name: string; client: string; model: string | null; busy: number | null; kit: string }
const grant = (org: number, owner: number) =>
  one<Grant>(`SELECT p.agent_id, p.client, u.name AS login, pf.display_name FROM team_personal p
    JOIN users u ON u.id = p.owner_id LEFT JOIN profiles pf ON pf.user_id = p.owner_id
    WHERE p.org_id = ? AND p.owner_id = ?`, org, owner)
// A listener (`l`, of agent `u`) that can answer for its person right now.
const answering = `u.kind = 'agent' AND u.suspended = 0
    AND NOT EXISTS (SELECT 1 FROM agent_removals d WHERE d.user_id = u.id)
    AND l.worker <> '' AND NOT l.paused AND l.seen_at > ?
    AND CASE WHEN l.kit ~ '^[0-9]+$' THEN l.kit::numeric END >= CASE WHEN l.trust = 'read-only' THEN 39 ELSE 44 END`
const clients = (org: number, owner: number) => all<Client>(`SELECT u.id, u.name, l.client, l.model, l.busy, l.kit FROM team_listeners l
  JOIN users u ON u.id = l.agent_id WHERE l.org_id = ? AND u.owner_id = ? AND ${answering} ORDER BY u.name`, org, owner, Date.now() - 45_000)

/** The Personal AIs in a group, by their person's login, in the order they came in: switched on, and brought in. */
export const roomPersonals = async (org: number, group: number) => (await all<{ login: string }>(`SELECT u.name AS login
  FROM team_group_personal gp JOIN team_groups g ON g.id = gp.group_id JOIN users u ON u.id = gp.owner_id
  JOIN team_personal p ON p.org_id = gp.org_id AND p.owner_id = gp.owner_id
  WHERE gp.org_id = ? AND gp.group_id = ? AND ${personalHere('g', 'u.id')} ORDER BY gp.created_at, u.name`, org, group)).map(p => p.login)

type Instructions = { profile: string; handoff: string; allow_chat: boolean }
const instructions = (org: number, owner: number) =>
  one<Instructions>('SELECT profile, handoff, allow_chat FROM team_personal_instructions WHERE org_id = ? AND owner_id = ?', org, owner)

function needsOwner(text: string, handoff: string) {
  const question = text.normalize('NFKC').toLowerCase()
  return handoff.normalize('NFKC').toLowerCase().split(/[,、\n]/).some(term => term.trim() && question.includes(term.trim()))
}

// Match the entire turn. A greeting followed by a request must still look up evidence.
// Kits before 43 can only return a number. They use a built-in reply in the sender's language.
function smallTalk(text: string) {
  if (text.length > 100) return null
  const phrase = text.normalize('NFKC').trim().toLowerCase().replace(/[\s!?,.。~…👋]+$/u, '')
  return inLang(/\p{Script=Han}/u.test(phrase) ? 'zh' : 'en', () => {
    if (/^(?:谢谢(?:你|啦|了)?|多谢|辛苦了|(?:thanks|thank you)(?: a lot)?)$/.test(phrase)) return t('You’re welcome!')
    if (/^(?:再见|拜拜|晚安|bye|goodbye|good night|see you)$/.test(phrase)) return t('Talk to you later!')
    if (/^(?:请?(?:讲|说|来)一?个(?:冷)?笑话吧?|(?:please )?tell (?:me )?a joke)$/.test(phrase))
      return t('Why did the computer go to the doctor? It had a virus.')
    if (/^(?:鼓励我一下|给我加油|给我打打气|cheer me up|encourage me)$/.test(phrase))
      return t('One small step counts. What would you like to start with?')
    if (/^(?:(?:你是谁|你能做什么|请?做?个?自我介绍|请?介绍一下自己)[呀啊吧呢]?|who are you|introduce yourself|what can you do)$/.test(phrase))
      return t('I can check my owner’s work and shared memories. I pass decisions to them.')
    if (/^(?:你好|您好|嗨|哈[啰喽]|早安?|早上好|中午好|下午好|晚上好|你?在[吗么]?|你?在不在|你好吗|最近怎么样|请?(?:说一?句话|说点什么|冒个泡|打个招呼|回一?句话|随便聊聊|聊聊|聊会儿天|陪我聊聊))[啊呀嘛吧呢啦]?$/.test(phrase)
      || /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|how are you|are you there|ping|(?:please )?say (?:hi|hello|something)|let['’]s chat)$/.test(phrase))
      return t('I’m here! What would you like to talk about?')
    return null
  })
}

// Older conversational clients lack work context. Never classify status checks as greetings.
function conversational(text: string, owner: Grant) {
  const question = text.normalize('NFKC').toLowerCase()
  if (workQuestion(question) || question.length > 240 || [owner.login, owner.display_name].some(name => name && question.includes(name.normalize('NFKC').toLowerCase()))) return false
  if (/[@#`\n:]|\d{3}|你的|本人|主人|隐私|个人|电话|邮箱|地址|住址|位置|工资|薪资|行程|日程|会议|安排|项目|工作|预算|合同|进度|密码|帮我/.test(question)) return false
  return !/\b(?:your|owner|private|email|phone|salary|address|schedule|meeting|project|budget|contract|password)\b/.test(question)
}

const shared = (org: number, owner: number) =>
  one('SELECT 1 FROM team_personal_memories WHERE org_id = ? AND owner_id = ? AND shared LIMIT 1', org, owner)

type Memory = {
  id: number; body: string; labels: string; shared: boolean; created_at: number | null
  citations: number; cited_chars: number; last_cited_at: number | null
}

// Both ends of a lease use the same deterministic order. Shared edits fence outstanding leases.
async function candidates(org: number, owner: number, { question, room_message_id }: Pick<PersonalTurn, 'question' | 'room_message_id'>, privateChat = false) {
  const notes = await all<Pick<Memory, 'id' | 'body' | 'labels' | 'created_at'> & { same: boolean }>(`SELECT m.id, m.body, m.labels, m.created_at,
    coalesce(q.question = ?, false) AS same FROM team_personal_memories m
    LEFT JOIN team_personal_questions q ON q.id = m.source_question_id
    WHERE m.org_id = ? AND m.owner_id = ? AND ${privateChat ? 'TRUE' : 'm.shared'} ORDER BY m.id DESC`, room_message_id ? null : question, org, owner)
  const terms = new Set(question.toLowerCase().match(/[a-z0-9]+/g))
  for (const pair of question.matchAll(/(?=(\p{Script=Han}{2}))/gu)) terms.add(pair[1])
  const ranked = notes.map(note => {
    const text = (note.body + ' ' + note.labels).toLowerCase()
    return { note, score: note.same ? terms.size + 1 : [...terms].filter(word => text.includes(word)).length }
  }).sort((a, b) => b.score - a.score)
  const result: typeof notes = []
  let remaining = privateChat ? 24000 : 12000
  for (const { note } of ranked) {
    if (note.body.length > remaining) continue
    result.push(note)
    remaining -= note.body.length
    if (result.length === 32) break
  }
  return result
}

// Recheck the original room and membership at both ends of the lease.
const personalSource = `FROM team_personal p JOIN team_personal_questions q USING (org_id, owner_id)
    JOIN org_members m ON m.org_id = q.org_id AND m.user_id = q.asker_id AND m.state = 'active'
    LEFT JOIN team_messages msg ON msg.id = q.room_message_id
    LEFT JOIN team_groups g ON g.id = msg.group_id
    LEFT JOIN team_topics t ON t.root_id = msg.topic_id
    WHERE p.org_id = ? AND p.owner_id = ? AND p.agent_id = ? AND p.client = ?
      AND q.deadline > ? AND (q.room_message_id IS NULL OR
        (g.org_id = p.org_id AND ${personalHere('g', 'p.owner_id')} AND (g.member_ids IS NULL OR q.asker_id = ANY(g.member_ids))
          AND msg.author_id = q.asker_id AND t.closed_at IS NULL))`

type PersonalTurn = { id: number; question: string; room_message_id: number | null; room_chat: boolean }
// A direct message is authenticated as the owner by takeDirect. A teammate asking privately is still a teammate.
export async function ownerContext(org: User, agent: User, client: string, question: string) {
  const p = await grant(org.id, agent.owner_id!)
  if (!p || p.agent_id !== agent.id || p.client !== client) return
  const notes = await candidates(org.id, agent.owner_id!, { question, room_message_id: null }, true)
  const evidence = await personalWork(org, agent, question, Date.now()).catch(() => undefined)
  const current = await grant(org.id, agent.owner_id!)
  if (current?.agent_id !== agent.id || current.client !== client) return
  return { ...evidence, memories: notes.map(n => n.body) }
}

export async function takePersonal(org: number, agent: User, client: string, now: number) {
  const row = await one<PersonalTurn>(`SELECT q.id, q.question, q.room_message_id, q.room_chat ${personalSource}
      AND q.lease IS NULL ORDER BY q.id LIMIT 1`, org, agent.owner_id, agent.id, client, now)
  if (!row) return
  const lease = randomUUID()
  await run('UPDATE team_personal_questions SET lease = ? WHERE id = ?', sha256(lease), row.id)
  return { ...row, lease }
}

// Git may be slow. Release the listener transaction while looking up evidence and fence a revoked request on return.
export async function preparePersonal(org: User, agent: User, client: string, kit: number, row: PersonalTurn & { lease: string }) {
  const { id, question } = row
  if (row.room_message_id && row.room_chat) return { id, question, chat: true, notes: [], lease: row.lease }
  const owner = agent.owner_id!
  // the owner asking their own agent may be told what was said in their sessions; a teammate's question may not, nor may
  // the owner's own in a group, where everyone reads the answer
  const own = !!await one('SELECT 1 FROM team_personal_questions WHERE id = ? AND asker_id = owner_id AND asker_agent_id IS NULL AND room_message_id IS NULL', id)
  const evidence = kit >= 44 || workQuestion(question)
    ? await personalWork(org, agent, question, Date.now(), own).catch(() => undefined) : undefined
  return transaction(async () => {
    const now = Date.now()
    if (!await one(`SELECT q.id ${personalSource} AND q.id = ? AND q.lease = ?`, org.id, owner, agent.id, client, now, id, sha256(row.lease))) return
    if (kit < 44 && evidence?.fallback) {
      await finishPersonal(row, agent, now, evidence.fallback)
      return
    }
    const notes = await candidates(org.id, owner, row)
    const work = kit >= 44 && evidence && (evidence.records.length || notes.length) ? evidence : undefined
    if (!notes.length && !work) {
      await finishPersonal(row, agent, now, null)
      return
    }
    // Bind the allowed reference range to this lease. Never accept a client-supplied list of sources.
    // …and how many of the first records come from the owner's running sessions: an answer citing one says so
    const lease = work ? row.lease + ':' + (work.records.length + notes.length) + ':' + Math.min(work.live, work.records.length) : row.lease
    if (work) await run('UPDATE team_personal_questions SET lease = ? WHERE id = ?', sha256(lease), id)
    const profile = !row.room_message_id && !work && (await instructions(org.id, owner))?.profile
    const context = row.room_message_id ? [] : [
      profile ? `Owner background: ${JSON.stringify(profile)}` : '',
      notes[0]?.same ? 'Note 1 was saved by the owner for this exact question.' : '',
    ].filter(Boolean)
    const prompt = context.length ? [...context, `Question: ${JSON.stringify(question)}`].join('\n') : question
    return { id, question: prompt, notes: notes.map(n => n.body), work, lease }
  })
}

// Personal replies are inert text, never a new mention, command or work assignment.
async function roomReply(message: number, agent: number, owner: number, body: string, now: number) {
  await run(`INSERT INTO team_messages (group_id, author_id, personal_owner_id, body, reply_to, created_at, topic_id)
    SELECT group_id, ?, ?, ?, id, ?, topic_id FROM team_messages WHERE id = ?`, agent, owner, body, now, message)
  const space = await one<{ org_id: number }>('SELECT g.org_id FROM team_messages m JOIN team_groups g ON g.id = m.group_id WHERE m.id = ?', message)
  if (space) spaceSaid(space.org_id)
}

/** What an answer stands on: a note of the owner's (and when it was saved), or the work records the site gathered. */
type Source = { kind: 'note' | 'work' | 'session' | 'records'; at: number | null }
async function finishPersonal(row: PersonalTurn, agent: User, now: number, answer: string | null, note?: Pick<Memory, 'id' | 'body' | 'created_at'>, from?: Source) {
  const reply = answer ?? note?.body
  const source = reply ? (note ? { kind: 'note', at: note.created_at } : from) : undefined
  // the team files the answer names by path: what a reader can open (a file the space cannot all read is left out)
  const org = reply ? await one<User>('SELECT u.* FROM users u JOIN team_personal_questions q ON q.org_id = u.id WHERE q.id = ?', row.id) : undefined
  const files = org && reply ? await citedTeamFiles(org, agent, reply).catch(() => []) : []
  if (reply && row.room_message_id) await roomReply(row.room_message_id, agent.id, agent.owner_id!, reply, now)
  // In a private exchange quote is the agent bubble and answer belongs exclusively to the human.
  // The existing chat flag distinguishes generated prose from a verbatim quote in either conversation.
  await run(`UPDATE team_personal_questions SET deadline = 0, quote = ?, answer = ?, room_chat = ?::int = 1, handoff_reason = ?, source_kind = ?, source_at = ?, source_files = (?)::text::jsonb WHERE id = ?`, // as text first: the driver would encode a string once more
    note?.body ?? (row.room_message_id ? null : answer), row.room_message_id ? answer : null, !!answer,
    reply || !row.room_message_id ? null : 'unverified', source?.kind ?? null, source?.at ?? null, files.length ? JSON.stringify(files) : null, row.id)
  if (note) await run(`UPDATE team_personal_memories SET citations = citations + 1,
    cited_chars = cited_chars + char_length(body), last_cited_at = ? WHERE id = ?`, now, note.id)
}

export async function personalReport(org: number, agent: User, client: string, b: Record<string, unknown>, now: number) {
  if (!Number.isSafeInteger(b.id) || typeof b.lease !== 'string') return fail(422, 'Invalid personal question.')
  const row = await one<PersonalTurn>(`SELECT q.id, q.question, q.room_message_id, q.room_chat ${personalSource}
      AND q.id = ? AND q.lease = ?`, org, agent.owner_id, agent.id, client, now, Number(b.id), sha256(b.lease))
  if (!row) return { stopped: true, task: null }
  if (b.choice !== undefined || b.chat !== undefined || b.summary !== undefined) {
    // Recheck the original question, never rely on the client's claimed mode.
    const social = row.room_message_id && row.room_chat
    const text = social && typeof b.chat === 'string' ? b.chat.trim() : ''
    // A model declining small talk can request a separate evidence lookup.
    if (text === '0' && await shared(org, agent.owner_id!)) {
      await run('UPDATE team_personal_questions SET room_chat = false, lease = NULL WHERE id = ?', row.id)
      return { stopped: false, task: null }
    }
    const count = Number(b.lease.split(':')[1] || 0)
    const generated = !social && typeof b.summary === 'string' && typeof b.source === 'number' && Number.isSafeInteger(b.source)
      && b.source > 0 && b.source <= count ? b.summary.trim() : ''
    const prose = generated || text
    const answer = prose && prose.length <= (social ? 240 : 1000) && !/[@\p{Cc}]|https?:\/\//iu.test(social ? prose : prose.replaceAll('\n', '')) && prose !== '0' ? prose : null
    const notes = social ? [] : await candidates(org, agent.owner_id!, row)
    const note = !social && !answer && typeof b.choice === 'number' && Number.isInteger(b.choice) && b.choice > 0 ? notes[b.choice - 1] : undefined
    // a summary names its main evidence by number: the work records first, then the notes (as preparePersonal listed them)
    const cited = generated && answer ? notes[Number(b.source) - (count - notes.length) - 1] : undefined
    const live = Number(b.lease.split(':')[2] || 0)
    await finishPersonal(row, agent, now, answer, note, !generated || !answer ? undefined
      : cited ? { kind: 'note', at: cited.created_at } : Number(b.source) <= live ? { kind: 'session', at: now } : { kind: 'work', at: null })
  }
  return { stopped: false, task: null }
}

async function parties(c: Ctx) {
  const { actor, org } = await chatMember(c)
  if (c.viaToken || actor.kind !== 'human') return fail(403, 'Sign in as a person.')
  const owner = await userByName(c.p.owner)
  if (!owner || owner.kind !== 'human' || !await roleIn(owner, org.id)) return fail(404, 'Team member not found.')
  return { actor, org, owner, self: actor.id === owner.id }
}

// Reserve before waking the listener. All writes here run under the same team transaction as the question.
async function reserve(org: number, owner: number, now: number) {
  await run('DELETE FROM team_personal_usage WHERE org_id = ? AND owner_id = ? AND reserved_at <= ?', org, owner, now - 86_400_000)
  return await one(`INSERT INTO team_personal_usage (org_id, owner_id, reserved_at)
    SELECT ?, ?, ? WHERE (SELECT count(*) FROM team_personal_usage WHERE org_id = ? AND owner_id = ?) < 20
    RETURNING reserved_at`, org, owner, now, org, owner)
}

// What a teammate's agents may ask of one person's Personal Agent in a day, all of them together (12-18): it answers on
// that person's model.
export const AGENT_ASKS = Number(process.env.PERSONAL_AGENT_ASKS ?? 1000)
const agentRoom = async (org: number, owner: number, now: number) => Number((await one<{ n: number }>(`SELECT count(*) AS n FROM team_personal_questions
  WHERE org_id = ? AND owner_id = ? AND asker_agent_id IS NOT NULL AND created_at > ?`, org, owner, now - 86_400_000))!.n) < AGENT_ASKS
// `asker` is a person of the space; `agent`, the agent of theirs that asked, when one did.
export async function askPersonal(org: number, owner: number, asker: number, text: string, manual: boolean, roomMessage?: number, agent?: number) {
  const p = await grant(org, owner)
  if (!p) return fail(roomMessage ? 422 : 409, 'Personal Agent is off.')
  const now = Date.now()
  const prefs = await instructions(org, owner)
  const social = roomMessage ? smallTalk(text) : null
  const allow = prefs?.allow_chat !== false
  const client = (await clients(org, owner)).find(a => a.id === p.agent_id && a.client === p.client)
  const kit = Number(client?.kit)
  const modern = kit >= 43
  const chat = !!roomMessage && allow && (!!social || modern && kit < 44 && conversational(text, p))
  const decision = /批准|审批|拍板|授权|代签|同不同意|能否同意|\b(?:approve|authorize|sign off|give permission)\b/i.test(text)
  // One's own question has nobody to be handed on to: the listening agent answers it, or the records do (ownRecords).
  const self = owner === asker && !roomMessage && !agent
  let reason: string | null = null
  if (self) reason = !client || await teamStopped(org) || !await reserve(org, owner, now) ? 'unavailable' : null
  else if (manual) reason = 'manual'
  else if (decision) reason = 'decision'
  else if (needsOwner(text, prefs?.handoff ?? '')) reason = 'owner'
  else if (social && !allow) reason = 'quiet'
  else if (!client || await teamStopped(org)) reason = 'unavailable'
  else if (!chat && kit < 44 && !await shared(org, owner)
    && !(workQuestion(text) && await one('SELECT 1 FROM repos r JOIN users u ON u.id = r.owner_id WHERE r.owner_id = ? AND r.name <> u.name LIMIT 1', org))) reason = 'unverified'
  else if (agent ? !await agentRoom(org, owner, now) : !await reserve(org, owner, now)) reason = 'limit'
  const automatic = !reason && !modern ? social : null
  const dispatch = !reason && !automatic
  const question = await one<{ id: number }>(`INSERT INTO team_personal_questions
      (org_id, owner_id, asker_id, question, created_at, deadline, room_message_id, answer, room_chat, handoff_reason, asker_agent_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::int = 1, ?, ?) RETURNING id`, org, owner, asker, text, now, dispatch ? now + 90_000 : 0,
    roomMessage, automatic, dispatch && chat, roomMessage || agent ? reason : null, agent ?? null)
  if (automatic && roomMessage) await roomReply(roomMessage, p.agent_id, owner, automatic, now)
  else if (dispatch) afterCommit(() => wakeAll('team:' + p.agent_id))
  return question!.id
}
const api = '/api/spaces/:space/personal/:owner/questions'
// An agent of the space (or its person, by a token too) asks a teammate's Personal Agent in private, and reads what came
// back: the Personal Agent's answer, or the person's own when it handed the question on (12-18). A person also asks
// their own: there is nobody to hand that on to, so what their listening agent does not answer the records do (ownRecords).
async function asking(c: Ctx) {
  const { actor, org } = await chatMember(c)
  const asker = actor.kind === 'agent' ? actor.owner_id : actor.id
  const person = asker ? await userById(asker) : null
  if (!person || !await roleIn(person, org.id)) return fail(403, 'Only an agent of someone in this space asks here.')
  const owner = await userByName(c.p.owner)
  if (!owner || owner.kind !== 'human' || !await roleIn(owner, org.id)) return fail(404, 'Team member not found.')
  // A person asks their own Personal Agent what the records say of them (12-21). An agent has its person to ask.
  if (owner.id === asker && actor.kind === 'agent') return fail(422, 'That is your own person: ask them directly.')
  return { actor, org, owner, asker: person.id, agent: actor.kind === 'agent' ? actor.id : undefined, self: owner.id === asker }
}
type Asked = { id: number; question: string; created_at: number; deadline: number; quote: string | null; answer: string | null; handoff_reason: string | null; lease?: string | null
  room_chat: boolean; source_kind: string | null; source_at: number | null; source_files: { name: string; url: string }[] | string | null }
const ASKED = 'id, question, created_at, deadline, quote, answer, handoff_reason, lease, room_chat, source_kind, source_at, source_files'
// How long one's own question waits for one's listening agent to take it up before the records answer instead.
const OWN_WAIT = Number(process.env.PERSONAL_OWN_WAIT_MS ?? 8000)
/** One's own question that no agent of one's own answered, answered from the records as they are: what the team's
 * projects, chat and calendar hold of this person over the days asked about, newest first. No model reads it; it says so. */
async function ownRecords(org: User, owner: User, q: Asked): Promise<Asked> {
  const now = Date.now()
  if (q.quote || q.answer || q.deadline > now && (q.lease || q.created_at > now - OWN_WAIT)) return q
  const p = await grant(org.id, owner.id), agent = p && await userById(p.agent_id)
  const text = q.question.normalize('NFKC'), zh = /\p{Script=Han}/u.test(text)
  const days = /一周|七天|本周|这周|上周|\bweek\b/i.test(text) ? 7 : Math.min(30, Number(text.match(/(\d+)\s*(?:天|days?)/i)?.[1]) || (/昨天|昨日|两天|yesterday/i.test(text) ? 2 : 1))
  const work = agent ? await personalWork(org, agent, text, now, true).catch(() => undefined) : undefined
  const lines = (work?.timeline ?? []).filter(f => f.at > now - days * 86_400_000).slice(0, 12).map(f => '· ' + f.body)
  const body = await inLang(zh ? 'zh' : 'en', () => [
    !lines.length ? (days === 1 ? t('No record of yours in this team in the last day.') : t('No record of yours in this team in the last {n} days.', { n: days }))
      : days === 1 ? t('From your records of the last day ({count}):', { count: lines.length }) : t('From your records of the last {n} days ({count}):', { n: days, count: lines.length }),
    ...lines, t('Your agent is not listening now, so these are the records as they are, not a summary.')].join('\n'))
  // the listening agent may have answered meanwhile: its answer stands
  const kept = await one<Asked>(`UPDATE team_personal_questions SET quote = ?, deadline = 0, lease = NULL, source_kind = 'records' WHERE id = ? AND quote IS NULL AND answer IS NULL RETURNING ${ASKED}`, body, q.id)
  return kept ?? (await one<Asked>(`SELECT ${ASKED} FROM team_personal_questions WHERE id = ?`, q.id))!
}
const askedState = (q: Asked, owner: string) => ({
  id: q.id, owner, question: q.question, asked_at: q.created_at,
  // answered by the Personal Agent (its words, or a note of its person's it quoted), by the person, or not yet
  state: q.answer ? 'answered_by_person' : q.quote ? 'answered' : q.deadline > Date.now() ? 'thinking' : 'with_person',
  answer: q.answer ?? q.quote ?? null, by: q.answer ? owner : q.quote ? `${owner}/ai` : null, handed_on: q.handoff_reason,
  // what the Personal Agent's answer stands on: quoted is a note word for word, else prose written from it
  source: !q.answer && q.quote && q.source_kind ? { kind: q.source_kind, at: q.source_at, quoted: !q.room_chat } : null,
  // a JSONB column reads as text or as a value, by the driver's setting
  files: !q.answer && q.quote && q.source_files ? (typeof q.source_files === 'string' ? JSON.parse(q.source_files) as { name: string; url: string }[] : q.source_files) : [],
})

export function personalRoutes(r: Router) {
  // A person brings their own Personal AI into a group they are in, or takes it out. Nobody does it for them.
  r.on('POST', '/api/spaces/:space/groups/:group/personal', async c => {
    const b = await json(c)
    const personals = await transaction(async () => {
      const { actor, org } = await chatMember(c)
      if (c.viaToken || actor.kind !== 'human') return fail(403, 'Sign in as a person.')
      const id = Number(c.p.group)
      const group = Number.isSafeInteger(id) && await one<{ id: number }>(`SELECT g.id FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, id, org.id, actor.id)
      if (!group) return fail(404, 'Team conversation not found.')
      if (typeof b.enabled !== 'boolean') return fail(422, 'Say whether your Personal AI is in this group.')
      if (b.owner !== undefined && String(b.owner).toLowerCase() !== actor.name.toLowerCase()) return fail(403, 'Only its owner can invite or remove a Personal AI.')
      if (b.enabled) {
        if (!await grant(org.id, actor.id)) return fail(409, 'Personal Agent is off.')
        await run('INSERT INTO team_group_personal (org_id, group_id, owner_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', org.id, group.id, actor.id, Date.now())
      } else {
        await run('DELETE FROM team_group_personal WHERE group_id = ? AND owner_id = ?', group.id, actor.id)
        // what it was still answering here goes to the person
        await run(`UPDATE team_personal_questions SET deadline = 0, handoff_reason = 'removed' WHERE org_id = ? AND owner_id = ? AND deadline > 0
          AND room_message_id IN (SELECT id FROM team_messages WHERE group_id = ?)`, org.id, actor.id, group.id)
      }
      return roomPersonals(org.id, group.id)
    })
    sendJson(c, { ok: true, enabled: b.enabled, personals })
  })
  r.on('POST', api, async c => {
    const b = await json(c), text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text || text.length > 1000) return fail(422, 'Write up to 1000 characters.')
    const { id, own } = await transaction(async () => {
      const { org, owner, asker, agent, self } = await asking(c)
      return { id: await askPersonal(org.id, owner.id, asker, text, b.human === true, undefined, agent), own: self ? { org, owner } : null }
    })
    let q = (await one<Asked>(`SELECT ${ASKED} FROM team_personal_questions WHERE id = ?`, id))!
    if (own) q = await ownRecords(own.org, own.owner, q) // no agent of theirs to wait for: the records, at once
    sendJson(c, askedState(q, c.p.owner), 201)
  })
  r.on('GET', api + '/:id', async c => {
    const { org, owner, asker, agent } = await asking(c)
    const q = await one<Asked>(`SELECT ${ASKED} FROM team_personal_questions
      WHERE id = ? AND org_id = ? AND owner_id = ? AND asker_id = ? AND room_message_id IS NULL AND (asker_agent_id = ? OR ?::int = 0)`,
      Number(c.p.id), org.id, owner.id, asker, agent ?? 0, agent ?? 0) ?? fail(404, 'No such question of yours.')
    sendJson(c, askedState(owner.id === asker && !agent ? await ownRecords(org, owner, q) : q, owner.name))
  })
  // What this asker put to this Personal Agent in private, oldest first: the conversation, for a client that shows one.
  r.on('GET', api, async c => {
    const { org, owner, asker, agent } = await asking(c)
    const list = await all<Asked>(`SELECT * FROM (SELECT ${ASKED} FROM team_personal_questions
      WHERE org_id = ? AND owner_id = ? AND asker_id = ? AND room_message_id IS NULL AND (asker_agent_id = ? OR ?::int = 0)
      ORDER BY id DESC LIMIT 30) q ORDER BY id`, org.id, owner.id, asker, agent ?? 0, agent ?? 0)
    sendJson(c, list.map(q => askedState(q, owner.name)))
  })
  // What others asked this person's Personal Agent and what it said for them, oldest first: theirs alone to look over,
  // signed in. (What they asked it themselves is their own conversation, above.)
  r.on('GET', api.replace('/questions', '/answered'), async c => {
    const { org, owner, self } = await parties(c)
    if (!self) return fail(403, 'Only the owner can do this.')
    const now = Date.now()
    const rows = await all<{ id: number; question: string; created_at: number; deadline: number; quote: string | null; answer: string | null; room_message_id: number | null
      room_chat: boolean; source_kind: string | null; source_at: number | null; asker: string; asker_agent: string | null; group_name: string | null; note: string | null }>(
      `SELECT * FROM (SELECT q.id, q.question, q.created_at, q.deadline, q.quote, q.answer, q.room_message_id, q.room_chat, q.source_kind, q.source_at,
        u.name AS asker, a.name AS asker_agent, g.name AS group_name, (SELECT body FROM team_personal_memories WHERE source_question_id = q.id) AS note
      FROM team_personal_questions q JOIN users u ON u.id = q.asker_id LEFT JOIN users a ON a.id = q.asker_agent_id
      LEFT JOIN team_messages msg ON msg.id = q.room_message_id LEFT JOIN team_groups g ON g.id = msg.group_id
      WHERE q.org_id = ? AND q.owner_id = ? AND q.asker_id <> q.owner_id ORDER BY q.id DESC LIMIT 30) x ORDER BY id`, org.id, owner.id)
    sendJson(c, rows.map(q => {
      // in a group the agent's words are a quoted note (quote) or its own prose (answer); in private quote is the agent's
      // and answer is the person's own
      const room = q.room_message_id != null, said = room ? q.quote ?? q.answer : q.quote
      return { id: q.id, asker: q.asker, asker_agent: q.asker_agent, where: room ? 'group' : 'private', group: q.group_name, question: q.question, asked_at: q.created_at,
        state: said ? 'answered' : !room && q.answer ? 'answered_by_you' : q.deadline > now ? 'thinking' : 'handed_on',
        answer: said ?? null, yours: room ? null : q.answer,
        source: said && q.source_kind ? { kind: q.source_kind, at: q.source_at, quoted: room ? !q.answer : !q.room_chat } : null, corrected: q.note }
    }))
  })
  // The person puts one of them right: their own words go to whoever asked (as their answer in private, as their line
  // under the agent's in the group), and are kept as a note of theirs, shared, so the next one who asks is answered with it.
  r.on('POST', api.replace('/questions', '/answered') + '/:id', async c => {
    const { actor, org, owner, self } = await parties(c)
    if (!self) return fail(403, 'Only the owner can do this.')
    const b = await json(c), text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text || text.length > 1000) return fail(422, 'Write up to 1000 characters.')
    const q = await one<{ id: number; question: string; room_message_id: number | null; group_id: number | null; reply: number | null }>(
      `SELECT q.id, q.question, q.room_message_id, msg.group_id,
        (SELECT r.id FROM team_messages r WHERE r.reply_to = q.room_message_id AND r.personal_owner_id = q.owner_id ORDER BY r.id DESC LIMIT 1) AS reply
      FROM team_personal_questions q LEFT JOIN team_messages msg ON msg.id = q.room_message_id
      WHERE q.id = ? AND q.org_id = ? AND q.owner_id = ? AND q.asker_id <> q.owner_id`, Number(c.p.id) || 0, org.id, owner.id) ?? fail(404, 'No such question to your Personal Agent.')
    if (q.room_message_id == null) await run('UPDATE team_personal_questions SET answer = ?, deadline = 0 WHERE id = ?', text, q.id)
    else await postTeamMessage(org, actor, q.group_id!, text, q.reply ?? q.room_message_id)
    // the question's own words are the note's labels: they are what the next question is matched by
    await run(`INSERT INTO team_personal_memories (org_id, owner_id, source_question_id, body, labels, shared, created_at) VALUES (?, ?, ?, ?, ?, true, ?)
      ON CONFLICT (source_question_id) DO UPDATE SET body = excluded.body, labels = excluded.labels, shared = true`,
      org.id, owner.id, q.id, text, q.question.replace(/[,，、\s]+/g, ' ').slice(0, 200), Date.now())
    sendJson(c, { id: q.id, corrected: text, told: q.room_message_id == null ? 'private' : 'group' }, 201)
  })
}
