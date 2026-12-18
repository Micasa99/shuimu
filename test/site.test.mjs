import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { siteServer } from '../scripts/serve.mjs'
import { menu, resources, news, events, problems } from '../public/campus/library.js'

async function fixture(t) {
  const server = siteServer(fileURLToPath(new URL('../public/', import.meta.url)), '/shuimu/')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  return 'http://127.0.0.1:' + server.address().port + '/shuimu/'
}

test('the public site defaults to trial mode and cannot serve the collector', async t => {
  const root = await fixture(t)
  assert.equal((await fetch(root.slice(0, -1))).url, root)
  const page = await fetch(root + 'submit?demo=1')
  assert.equal(page.url, root + 'submit/?demo=1')
  const html = await page.text()
  assert.match(html, /connect-src 'none'; form-action 'none'/)
  assert.doesNotMatch(html, /<html[^>]*data-service/)
  for (const path of ['api/session', 'submit/api/submissions', 'submission/server.mjs', 'submit/%2e%2e%2fpackage.json']) {
    assert.equal((await fetch(root + path)).status, 404, path)
  }
  assert.equal((await fetch(root + 'submit/api/submissions', {method:'POST'})).status, 405)
  for (const path of ['submit/vendor/markdown-it.mjs', 'campus/portal.js']) {
    assert.match((await fetch(root + path)).headers.get('content-type'), /javascript/)
  }
})

test('both wake films support seeking, suffix requests and out-of-range probes', async t => {
  const root = await fixture(t)
  for (const file of ['wake.mp4', 'wake-dark.mp4']) {
    const url = root + 'campus/img/' + file
    const size = +(await fetch(url, {method:'HEAD'})).headers.get('content-length')
    assert(size > 0)
    for (const range of ['0-1', '-2', (size - 2) + '-']) {
      const response = await fetch(url, {headers:{range:'bytes=' + range}})
      assert.equal(response.status, 206)
      const start = range === '0-1' ? 0 : size - 2
      assert.equal(response.headers.get('content-range'), `bytes ${start}-${start+1}/${size}`)
      assert.equal((await response.arrayBuffer()).byteLength, 2)
    }
    assert.equal((await fetch(url, {headers:{range:'bytes='+size+'-'}})).status, 416)
  }
})

test('the campus index has unique IDs and no prototype links', () => {
  const items = [...resources, ...news, ...events, ...problems]
  const ids = new Set(items.map(item => item.id))
  assert.equal(ids.size, items.length)
  for (const group of menu.flatMap(section => section.groups)) {
    for (const [name, destination] of group.slice(1)) {
      assert.doesNotMatch(destination, /^(?:\/|http:)|\/v\//, name)
    }
  }
})
