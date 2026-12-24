import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

const cliPath = path.join(import.meta.dirname, 'cli.ts')

describe('cedar-console', () => {
  let projectDir: string

  function writeFile(filePath: string, content: string) {
    const fullPath = path.join(projectDir, filePath)
    fs.mkdirSync(path.dirname(fullPath), { recursive: true })
    fs.writeFileSync(fullPath, content)
  }

  function runConsole(input: string) {
    return spawnSync(process.execPath, [cliPath], {
      cwd: projectDir,
      encoding: 'utf8',
      input,
      timeout: 60_000,
    })
  }

  beforeEach(() => {
    projectDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cedar-console-')),
    )

    // Babel looks for its plugins in the app's node_modules
    fs.symlinkSync(
      path.join(import.meta.dirname, '../node_modules'),
      path.join(projectDir, 'node_modules'),
      'junction',
    )

    writeFile('cedar.toml', '')
    writeFile('package.json', '{ "private": true, "type": "module" }')
    writeFile('api/package.json', '{ "private": true, "type": "module" }')
    writeFile('api/tsconfig.json', '{}')
    writeFile('.cedar/.keep', '')
    writeFile('api/src/lib/logger.ts', `export const prefix: string = 'user'\n`)
    writeFile(
      'api/src/lib/db.ts',
      `import { prefix } from './logger.js'

export const db = {
  user: { findMany: async (): Promise<string[]> => [prefix + '-1'] },
}
`,
    )
    writeFile(
      'api/src/services/users/users.ts',
      `import { db } from 'src/lib/db.js'

export const users = () => db.user.findMany()
`,
    )
  })

  afterEach(() => {
    fs.rmSync(projectDir, { recursive: true, force: true })
  })

  test('makes db available and awaits promises', () => {
    const result = runConsole('db.user.findMany()\n.exit\n')

    assert.equal(result.stderr, '')
    assert.match(result.stdout, /\[ 'user-1' \]/)
    assert.equal(result.status, 0)
  })

  test('can load services', () => {
    const result = runConsole(
      `const { users } = require('./api/src/services/users/users')\nusers()\n.exit\n`,
    )

    assert.equal(result.stderr, '')
    assert.match(result.stdout, /\[ 'user-1' \]/)
  })
})
