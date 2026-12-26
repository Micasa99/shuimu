// 在本机起一个只属于本仓库的 PostgreSQL，不碰别的实例。演示（local.ts）和测试（test.ts）共用。
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const bin = [process.env.PG_BIN, ...['17', '16', '15'].flatMap(v => [`/opt/homebrew/opt/postgresql@${v}/bin`, `/usr/local/opt/postgresql@${v}/bin`, `/usr/lib/postgresql/${v}/bin`, `/usr/pgsql-${v}/bin`]), spawnSync('pg_config', ['--bindir'], { encoding: 'utf8' }).stdout?.trim()]
  .find(d => d && existsSync(join(d, 'initdb')))
export const DDL = ['schema', 'channels', 'platform'].map(f => join(import.meta.dirname, `../deploy/postgres/${f}.sql`))

/** 目录里的一个实例：up 起来（第一次先建库 shuimu），psql 跑语句，down 停下。 */
export function pgAt(dir: string, port: string | number, options = '') {
  if (!bin) { console.error('没有找到 PostgreSQL 15 或更新的版本。macOS 上运行 brew install postgresql@17，再来一次。'); process.exit(1) }
  const run = (name: string, args: string[]) => execFileSync(join(bin, name), args, { env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'ignore', 'inherit'] })
  const psql = (db: string, ...args: string[]) => run('psql', ['-q', '-h', '127.0.0.1', '-p', String(port), '-U', 'shuimu', '-d', db, '-v', 'ON_ERROR_STOP=1', ...args])
  const isUp = () => spawnSync(join(bin, 'pg_ctl'), ['-D', dir, 'status']).status === 0
  return {
    url: `postgres://shuimu@127.0.0.1:${port}/shuimu`, psql,
    up() {
      const first = !existsSync(join(dir, 'PG_VERSION'))
      if (first) run('initdb', ['-D', dir, '-U', 'shuimu', '-A', 'trust', '-E', 'UTF8', '--locale=C'])
      if (!isUp()) run('pg_ctl', ['-D', dir, '-w', '-l', `${dir}.log`, '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c max_connections=200 ${options}`, 'start'])
      if (first) psql('postgres', '-c', 'CREATE DATABASE shuimu')
      return first
    },
    down() { if (isUp()) run('pg_ctl', ['-D', dir, '-m', 'fast', 'stop']) },
  }
}
