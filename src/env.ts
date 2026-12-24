import fs from 'node:fs'
import path from 'node:path'

import { config as loadEnvFile } from 'dotenv'
import { config as loadDefaultEnvFiles } from 'dotenv-defaults'
import parseArgs from 'yargs-parser'

/**
 * Loads the app's env files into `process.env`, in the same way as Cedar's CLI:
 *
 * - `.env` and `.env.defaults` don't replace variables that are already set
 * - `.env.<NODE_ENV>` does, and so do the files from `--load-env-files`
 *
 * It uses the same packages as Cedar, because env file parsers differ. Some of
 * them end `PASSWORD=abc#123` at the `#`, for example.
 */
export function loadEnvFiles(basePath: string) {
  loadDefaultEnvFiles({
    path: path.join(basePath, '.env'),
    defaults: path.join(basePath, '.env.defaults'),
    multiline: true,
  })

  if (process.env.NODE_ENV) {
    const envPath = path.join(basePath, `.env.${process.env.NODE_ENV}`)

    if (fs.existsSync(envPath)) {
      loadEnvFile({ path: envPath, override: true })
    }
  }

  const args = parseArgs(process.argv.slice(2), { array: ['load-env-files'] })
  const suffixes: string[] = args['load-env-files'] ?? []

  for (const suffix of suffixes) {
    const envPath = path.join(basePath, `.env.${suffix}`)

    if (!fs.existsSync(envPath)) {
      throw new Error(
        `Couldn't find an .env file at '${envPath}' as specified by '--load-env-files'`,
      )
    }

    loadEnvFile({ path: envPath, override: true })
  }
}
