// 所有网页。先登记的先匹配，最后一组是「/名字」：一个人、一个组织或一个项目。
import { redirect, type Ctx, type Router } from './http.ts'
import { accountRoutes } from './pages/account.ts'
import { activityRoutes } from './pages/activities.ts'
import { adminRoutes } from './pages/admin.ts'
import { callRoutes } from './pages/call.ts'
import { chatRoutes } from './pages/chat.ts'
import { demoRoutes } from './demo.ts'
import { exploreRoutes } from './pages/explore.ts'
import { editionRoutes } from './pages/edition.ts'
import { compareRoutes } from './pages/compare.ts'
import { guideRoutes } from './pages/guide.ts'
import { homePage } from './pages/home.ts'
import { orgActions, orgPage, orgRoutes, saveOrg } from './pages/orgs.ts'
import { personPage } from './pages/people.ts'
import { pinRoutes } from './pages/pins.ts'
import { plazaRoutes } from './pages/plaza.ts'
import { problemPages } from './pages/problem.ts'
import { problemRoutes } from './pages/problems.ts'
import { projectRoutes, projectTab, saveProject } from './pages/projects.ts'
import { recruitRoutes } from './pages/recruits.ts'
import { repoRoutes } from './pages/repo.ts'
import { fail } from './core.ts'
import { placeOf } from './spaces.ts'
import { teamInviteRoutes } from './team-invite-links.ts'

export function pageRoutes(r: Router) {
  r.on('GET', '/', homePage)
  accountRoutes(r)
  orgRoutes(r)
  problemRoutes(r)
  projectRoutes(r)
  callRoutes(r)
  recruitRoutes(r)
  activityRoutes(r)
  editionRoutes(r) // /challenge/* 排在征题入口之后
  compareRoutes(r)
  exploreRoutes(r)
  plazaRoutes(r)
  pinRoutes(r)
  guideRoutes(r)
  adminRoutes(r)
  demoRoutes(r)
  teamInviteRoutes(r)
  chatRoutes(r)
  problemPages(r)
  orgActions(r)
  repoRoutes(r)
  const at = (c: Ctx) => placeOf(c.p.owner)
  r.on('GET', '/:owner', async c => { const s = await at(c); return !s ? personPage(c) : s.kind === 'school' ? redirect(c, '/orgs') : s.kind === 'project' ? projectTab(c, s) : orgPage(c, s) })
  r.on('POST', '/:owner/settings', async c => { const s = await at(c) ?? fail(404, 'Page not found.'); return s.kind === 'project' ? saveProject(c, s) : saveOrg(c, s) })
}
