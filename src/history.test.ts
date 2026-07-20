import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import type { REPLServer } from 'node:repl'

import {
  isREPLServerWithHistory,
  loadConsoleHistory,
  persistConsoleHistory,
} from './history.ts'

type FakeReplServer = REPLServer & { lines: string[]; history: string[] }

function fakeReplServer(lines: string[] = [], history: string[] = []) {
  return { lines, history } as unknown as FakeReplServer
}

describe('isREPLServerWithHistory', () => {
  test('is true for a REPL server with history and lines', () => {
    assert.equal(isREPLServerWithHistory(fakeReplServer()), true)
  })

  test('is false when history/lines are missing', () => {
    assert.equal(isREPLServerWithHistory({} as unknown as REPLServer), false)
  })
})

describe('persistConsoleHistory and loadConsoleHistory', () => {
  let historyFile: string

  beforeEach(() => {
    historyFile = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cedar-console-')),
      'console_history',
    )
  })

  afterEach(() => {
    fs.rmSync(path.dirname(historyFile), { recursive: true, force: true })
  })

  test('appends non-blank lines to the history file', () => {
    const r = fakeReplServer(['db.user.findMany()', '  ', 'db.post.count()'])

    persistConsoleHistory(r, historyFile)

    assert.equal(
      fs.readFileSync(historyFile, 'utf8'),
      'db.user.findMany()\ndb.post.count()\n',
    )
  })

  test('does nothing when the server has no history/lines', () => {
    persistConsoleHistory({} as unknown as REPLServer, historyFile)

    assert.equal(fs.readFileSync(historyFile, 'utf8'), '\n')
  })

  test('loads persisted history back in reverse order', async () => {
    fs.writeFileSync(historyFile, 'first\nsecond\nthird\n', 'utf8')
    const r = fakeReplServer([])

    await loadConsoleHistory(r, historyFile)

    assert.deepEqual(r.history, ['', 'third', 'second', 'first'])
  })

  test('is a no-op when the history file does not exist', async () => {
    const r = fakeReplServer([])

    await loadConsoleHistory(r, historyFile)

    assert.deepEqual(r.history, [])
  })
})
