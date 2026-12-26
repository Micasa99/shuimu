import { constants, copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export function sessionRuntime(root, extra = {}) {
  const bin = join(root, 'runtime'), node = join(bin, 'node'), fallback = join(bin, 'fallback')
  mkdirSync(fallback, { recursive: true })
  // sessionPath checks beside process.execPath first, and Node resolves symlinks.
  copyFileSync(process.execPath, node, constants.COPYFILE_FICLONE)
  for (const client of ['codex', 'claude']) {
    writeFileSync(join(fallback, client), `#!/bin/sh\necho "Missing test stub for ${client}" >&2\nexit 127\n`, { mode: 0o755 })
  }
  const envOf = home => ({
    HOME: home, SHUIMU_LANG: 'en', SHUIMU_APP_DIRS: '',
    PATH: [join(home, '.local', 'bin'), bin, fallback, '/usr/bin', '/bin'].join(delimiter),
    ...extra,
  })
  return { node, envOf }
}
