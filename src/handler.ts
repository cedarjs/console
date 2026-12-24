import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import repl from 'node:repl'
import type { REPLEval, REPLServer } from 'node:repl'

import { registerApiSideBabelHook } from '@cedarjs/babel-config'
import { getPaths } from '@cedarjs/project-config'

import { registerApiImports } from './apiImports.ts'
import { loadEnvFiles } from './env.ts'
import { loadConsoleHistory, persistConsoleHistory } from './history.ts'
import { registerTypeScriptImports } from './typescriptImports.ts'

function loadPrismaClient(
  dbPath: string,
  replContext: Record<string, unknown>,
) {
  const createdRequire = createRequire(import.meta.url)
  // This module comes from the user project and is untyped here; we only need
  // an indexable object to attach Prisma's inspect symbol for REPL display.
  const { db } = createdRequire(dbPath)
  // workaround for Prisma issue: https://github.com/prisma/prisma/issues/18292
  db[Symbol.for('nodejs.util.inspect.custom')] = () => 'PrismaClient'
  replContext.db = db
}

export function handler(_options?: Record<string, unknown>) {
  const paths = getPaths()
  loadEnvFiles(paths.base)
  const consoleHistoryFile = path.join(paths.generated.base, 'console_history')

  registerTypeScriptImports()
  registerApiImports(paths.api.src)

  // pnpm puts Cedar's Babel plugins here, instead of in the app's node_modules
  const pnpmPath = path.join(paths.base, 'node_modules', '.pnpm')

  // These are passed on to @babel/register, but aren't in Cedar's types
  const babelRegisterOptions = {
    // Babel looks for its plugins from here
    cwd: fs.existsSync(pnpmPath) ? pnpmPath : paths.base,
    root: paths.base,
    ignore: [/[\\/]node_modules[\\/]/],
  }

  // Transpile on the fly
  registerApiSideBabelHook({
    ...babelRegisterOptions,
    plugins: [
      [
        'babel-plugin-module-resolver',
        {
          alias: {
            src: paths.api.src,
            // Yarn and npm link the api workspace in `node_modules`, but pnpm
            // doesn't
            api: paths.api.base,
          },
        },
        'rwjs-console-module-resolver',
      ],
    ],
  })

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

  loadPrismaClient(path.join(paths.api.lib, 'db'), r.context)
}
