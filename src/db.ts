// The database and the data directory are swarmforge's. ROOT is the site's own folder (public/, node_modules/).
import { join } from 'node:path'
import { jsonField } from '#forge/db.ts'

export { all, asJson, DATA, asBigint, iif, int, maxOf, same, jsonField, jsonIds, jsonMerge, jsonRows, jsonSet, jsonSubRows, once, one, run, transaction, upsert } from '#forge/db.ts'
export const jsonNumber = (col: string, key: string) => {
  return `(${jsonField(col, key)})::double precision`
}

export const ROOT = join(import.meta.dirname, '..')
