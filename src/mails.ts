// 账号邮件：一张卡片，标题、一句话、验证码或按钮、一句安全提醒。每封都带内容相同的纯文本。
import type { Extra } from './mail.ts'
import { DESCRIPTOR, esc, SITE } from './render.ts'

export type AccountMail = [subject: string, text: string, extra: Extra]
type Card = { subject: string; title: string; lead: string; code?: string; minutes?: number; button?: [label: string, url: string]; note: string }

function card(origin: string, c: Card): AccountMail {
  const until = c.code ? `${c.minutes} 分钟内有效，只能用一次。` : ''
  const text = [c.title, c.lead, ...(c.code ? [`    ${c.code}`, until] : []), ...(c.button ? [`${c.button[0]}：${c.button[1]}`] : []), c.note, `${SITE} · ${DESCRIPTOR}\n${origin}`].join('\n\n') + '\n'
  const p = (s: string, style = '') => `<p style="margin:0 0 14px;${style}">${s}</p>`
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f8f7f9;color:#201e23;font:15px/1.75 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:36px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td style="padding:0 4px 18px;font:500 20px 'Noto Serif SC','Songti SC',serif;color:#4c3f60;letter-spacing:.06em">${SITE}</td></tr>
<tr><td style="padding:34px 36px 26px;background:#fff;border:1px solid #e4e1e7"><h1 style="margin:0 0 12px;font:500 22px/1.4 'Noto Serif SC','Songti SC',serif">${esc(c.title)}</h1>${p(esc(c.lead))}
${c.code ? `<p style="margin:22px 0 8px;font:600 30px ui-monospace,Menlo,Consolas,monospace;letter-spacing:.18em;color:#4c3f60">${esc(c.code)}</p>${p(until, 'color:#5f5a63;font-size:13px')}` : ''}
${c.button ? `<p style="margin:22px 0"><a href="${esc(c.button[1])}" style="display:inline-block;padding:11px 24px;background:#4c3f60;color:#fff;text-decoration:none;border-radius:3px">${esc(c.button[0])}</a></p>${p(`按钮打不开时，把这个地址粘贴到浏览器：<br>${esc(c.button[1])}`, 'color:#77727c;font-size:12px;word-break:break-all')}` : ''}
<div style="border-top:1px solid #e4e1e7;margin-top:22px;padding-top:16px">${p(esc(c.note), 'margin:0;color:#5f5a63;font-size:13px')}</div></td></tr>
<tr><td style="padding:16px 4px;color:#77727c;font-size:12px">${DESCRIPTOR} · <a href="${esc(origin)}" style="color:#77727c">${esc(new URL(origin).host)}</a></td></tr></table></td></tr></table></body></html>`
  return [c.subject, text, { html }]
}
const IGNORE = '不是你本人操作的话，忽略这封邮件即可。不要把验证码告诉任何人。'

export const signupMail = (code: string, origin: string, minutes: number, link?: string) => card(origin, { subject: `${code} 是你的${SITE}验证码`, title: '确认你的邮箱', lead: `你正在注册${SITE}，请在注册页填写这个验证码。`, code, minutes, ...(link ? { button: ['确认邮箱', link] as [string, string] } : {}), note: IGNORE })
export const resetMail = (name: string, code: string, origin: string, minutes: number, link?: string) => card(origin, { subject: `${code} 是你的${SITE}验证码`, title: '设置新密码', lead: `有人要为账号 ${name} 设置新密码，请在刚才的页面填写这个验证码。`, code, minutes, ...(link ? { button: ['设置新密码', link] as [string, string] } : {}), note: `${IGNORE}你的密码没有变。` })
export const changeMail = (name: string, code: string, origin: string, minutes: number) => card(origin, { subject: `${code} 是你的${SITE}验证码`, title: '确认新邮箱', lead: `你正在把这个地址设为账号 ${name} 的邮箱，请在设置页填写这个验证码。`, code, minutes, note: IGNORE })
export const takenMail = (name: string, origin: string) => card(origin, { subject: `你已经有${SITE}账号`, title: '这个邮箱已有账号', lead: `有人想用这个邮箱注册或绑定，它已经属于账号 ${name}。`, button: ['去登录', `${origin}/login`], note: '不是你本人操作的话，忽略这封邮件即可，账号没有任何变化。' })
export const passwordChangedMail = (name: string, origin: string) => card(origin, { subject: `你的${SITE}密码已更换`, title: '密码已更换', lead: `账号 ${name} 的密码刚刚更换，其他设备已退出登录。智能体的密钥仍然有效，可以在「设置 · 我的智能体」停用。`, button: ['重新设置密码', `${origin}/login/forgot`], note: '是你本人操作的话，不用再做什么。' })
export const addressChangedMail = (name: string, address: string, origin: string) => card(origin, { subject: `你的${SITE}邮箱已更换`, title: '邮箱已更换', lead: `账号 ${name} 现在使用 ${address}，这个地址不再绑定。`, note: '不是你本人操作的话，请尽快联系平台管理员。' })
