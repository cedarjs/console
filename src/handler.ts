import fs from 'node:fs'
import { setSourceMapsSupport } from 'node:module'
import path from 'node:path'
import repl from 'node:repl'
import type { REPLEval, REPLServer } from 'node:repl'
import { pathToFileURL } from 'node:url'

import { getPaths } from '@cedarjs/project-config'

import { registerApiImports } from './apiImports.ts'
import { loadEnvFiles } from './env.ts'
import { loadConsoleHistory, persistConsoleHistory } from './history.ts'
import { resolveApiFile } from './resolveApiFile.ts'

async function loadPrismaClient(libPath: string) {
  const dbPath = path.join(libPath, 'db')
  const dbFile = resolveApiFile(dbPath)

  if (!dbFile) {
    throw new Error(`Could not find ${dbPath}`)
  }

  // This module comes from the user project and is untyped here; we only need
  // an indexable object to attach Prisma's inspect symbol for REPL display.
  const { db } = await import(pathToFileURL(dbFile).href)
  // workaround for Prisma issue: https://github.com/prisma/prisma/issues/18292
  db[Symbol.for('nodejs.util.inspect.custom')] = () => 'PrismaClient'

  return db
}

function assertEsmApp(apiBase: string) {
  const packageJson: { type?: string } = JSON.parse(
    fs.readFileSync(path.join(apiBase, 'package.json'), 'utf-8'),
  )

  if (packageJson.type !== 'module') {
    throw new Error(
      'This version of @cedarjs/console only supports ESM apps, with ' +
        '`"type": "module"` in api/package.json. Use @cedarjs/console@1 for ' +
        'CommonJS apps.',
    )
  }
}

export async function handler(_options?: Record<string, unknown>) {
  const paths = getPaths()
  assertEsmApp(paths.api.base)
  loadEnvFiles(paths.base)
  const consoleHistoryFile = path.join(paths.generated.base, 'console_history')

  registerApiImports(paths)
  // Makes errors show the lines of the original files
  setSourceMapsSupport(true)

  const db = await loadPrismaClient(paths.api.lib)

  // REPL typings miss runtime `lines`/`history`, which we use for persisted
  // command history.
  type ReplWithHistory = REPLServer & {
    lines: string[]
    history: string[]
    // `eval` is typed as readonly in the Node.js typings but is in fact
    // reassignable at runtime
    eval: REPLEval
  }
  const r = repl.start() as unknown as ReplWithHistory

  r.context.db = db

  // always await promises.
  // source: https://github.com/nodejs/node/issues/13209#issuecomment-619526317
  const defaultEval = r.eval
  const asyncEval: REPLEval = (cmd, context, filename, callback) => {
    defaultEval.call(r, cmd, context, filename, async (err, result) => {
      if (err) {
        // propagate errors.
        callback(err, null)
      } else {
        try {
          callback(null, await Promise.resolve(result))
        } catch (err: unknown) {
          callback(err instanceof Error ? err : new Error(String(err)), null)
        }
      }
    })
  }
  r.eval = asyncEval

  loadConsoleHistory(r, consoleHistoryFile)
  r.addListener('close', () => persistConsoleHistory(r, consoleHistoryFile))
}
