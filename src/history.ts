import fs from 'node:fs'
import type { REPLServer } from 'node:repl'

interface REPLServerWithHistory extends REPLServer {
  history: string[]
  lines: string[]
}

export function isREPLServerWithHistory(
  replServer: REPLServer,
): replServer is REPLServerWithHistory {
  return 'history' in replServer && 'lines' in replServer
}

export function persistConsoleHistory(
  r: REPLServer,
  consoleHistoryFile: string,
) {
  const lines = isREPLServerWithHistory(r) ? r.lines : []
  fs.appendFileSync(
    consoleHistoryFile,
    lines.filter((line: string) => line.trim()).join('\n') + '\n',
    'utf8',
  )
}

export async function loadConsoleHistory(
  r: REPLServer,
  consoleHistoryFile: string,
) {
  try {
    const history = await fs.promises.readFile(consoleHistoryFile, 'utf8')
    if (isREPLServerWithHistory(r)) {
      history
        .split('\n')
        .reverse()
        .map((line) => r.history.push(line))
    }
  } catch {
    // We can ignore this -- it just means the user doesn't have any history yet
  }
}
