import fs from 'node:fs'
import path from 'node:path'

// The same order as in Cedar's dev server and builds
const EXTENSIONS = ['.js', '.tsx', '.ts', '.jsx', '.mjs', '.mts', '.cjs']

/**
 * Finds the file that an import of `importPath` refers to in a Cedar app:
 *
 * - `users.js` can be `users.ts`, `users.mjs` can be `users.mts`, and the
 *   extension can be left out
 * - a directory is its index file, or the file with the same name as the
 *   directory (`services/users` is `services/users/users.ts`)
 */
export function resolveApiFile(importPath: string): string | undefined {
  const withoutExtension = importPath.replace(/\.jsx?$/, '')
  const dirName = path.basename(importPath)

  return [
    importPath,
    importPath.replace(/\.mjs$/, '.mts'),
    ...EXTENSIONS.map((ext) => withoutExtension + ext),
    ...EXTENSIONS.map((ext) => path.join(importPath, 'index' + ext)),
    ...EXTENSIONS.map((ext) => path.join(importPath, dirName + ext)),
  ].find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile())
}
