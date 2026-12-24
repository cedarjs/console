import fs from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'

/**
 * Loads the app's env files into `process.env`, in the same way as Cedar's CLI:
 *
 * - `.env` and `.env.defaults` don't replace variables that are already set,
 *   and `.env` wins over `.env.defaults`
 * - `.env.<NODE_ENV>` replaces variables that are already set
 */
export function loadEnvFiles(basePath: string) {
  Object.assign(process.env, {
    ...readEnvFile(path.join(basePath, '.env.defaults')),
    ...readEnvFile(path.join(basePath, '.env')),
    ...process.env,
  })

  if (process.env.NODE_ENV) {
    Object.assign(
      process.env,
      readEnvFile(path.join(basePath, `.env.${process.env.NODE_ENV}`)),
    )
  }
}

function readEnvFile(filePath: string) {
  return fs.existsSync(filePath)
    ? parseEnv(fs.readFileSync(filePath, 'utf-8'))
    : {}
}
