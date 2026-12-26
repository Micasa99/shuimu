// 没来得及看的消息合成一封邮件。多数老师不会天天打开站点，靠它知道有人提问、交来成果、等自己确认。
// 十五分钟里在站上看过的不发；八小时里最多一封；在设置里可以关。
import { chat as k } from '../channels/src/mount.ts'
import * as core from './core.ts'
import type { User } from './core.ts'
import { all, one, run } from './db.ts'
import { ready, send } from './mail.ts'
import { happened } from './notices.ts'
import { WHY, talker } from './pages/plaza.ts'
import { shownNames } from './people.ts'
import { SITE } from './render.ts'

const WAIT = 15 * 60_000, EVERY = 8 * 3_600_000, MOST = 12
export const mailed = async (u: { id: number }) => !(await one<{ off: number }>('SELECT off FROM digests WHERE user_id = ?', u.id))?.off
export const setMailed = (u: { id: number }, on: boolean) => run('INSERT INTO digests (user_id, off) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET off = excluded.off', u.id, on ? 0 : 1)

type Line = { at: number; who: string | null; text: string; href: string }
async function unseen(u: User, since: number): Promise<Line[]> {
  const m = await talker(u), talk = await k.inboxRows(await k.inboxOf(m, 40), m), dms = new Set<string>()
  return [...(await happened(u, false)).rows.filter(r => r.fresh).map(r => ({ at: r.at, who: r.who, text: r.text, href: r.href })),
    // 私信只说谁发来的，不把内容写进邮件；同一个人的合成一条
    ...talk.filter(x => (x.item.reason !== 'dm' || (!dms.has(x.row.login) && dms.add(x.row.login)))).map(({ item, row }) => ({ at: Number(item.created_at), who: row.login, text: WHY[item.reason] ?? '有新消息', href: item.reason === 'dm' ? `/messages/${row.login}` : '/inbox' }))]
    .filter(x => x.at > since).sort((a, b) => b.at - a.at)
}
export async function mailUnseen(origin: string) {
  if (!ready(origin)) return
  const now = Date.now(), fresh = (at: string) => `${at} > COALESCE(d.sent_at, 0) AND ${at} < ${now - WAIT}`
  const due = await all<{ id: number; address: string; since: number }>(`SELECT u.id, m.address, COALESCE(d.sent_at, 0) AS since FROM users u JOIN emails m ON m.user_id = u.id LEFT JOIN digests d ON d.user_id = u.id
    WHERE u.kind = 'human' AND COALESCE(d.off, 0) = 0 AND COALESCE(d.sent_at, 0) < ? AND (EXISTS (SELECT 1 FROM tells t WHERE t.user_id = u.id AND t.seen = 0 AND ${fresh('t.created_at')})
      OR EXISTS (SELECT 1 FROM notifications n JOIN events e ON e.id = n.event_id WHERE n.user_id = u.id AND n.id > u.seen_notification AND ${fresh('e.created_at')})
      OR EXISTS (SELECT 1 FROM channels_inbox i WHERE i.login = u.name AND i.done_at IS NULL AND ${fresh('i.created_at')})) ORDER BY u.id LIMIT 50`, now - EVERY)
  for (const x of due) {
    const u = await core.userById(x.id), list = u ? await unseen(u, Number(x.since)) : []
    // 先记下再发：中途断了宁可少一封，不重复发
    await run('INSERT INTO digests (user_id, sent_at) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET sent_at = excluded.sent_at', x.id, now)
    if (!u || !list.length) continue
    const shown = await shownNames([u.name, ...list.map(l => l.who)]), say = (l: Line) => `${l.who ? `${shown(l.who)} ` : ''}${l.text}`
    await send(x.address, `${SITE}：${list.length > 1 ? `${list.length} 条新消息` : say(list[0]).slice(0, 80)}`, `${shown(u.name)}，你好：

${list.slice(0, MOST).map(l => `${say(l)}\n${origin}${l.href}`).join('\n\n')}${list.length > MOST ? `\n\n还有 ${list.length - MOST} 条` : ''}

全部消息：${origin}/inbox

八小时里最多发一封。不想收，可以在设置里关掉：${origin}/settings/account
`).catch(e => console.error(`digest: ${(e as Error).message}`))
  }
}
