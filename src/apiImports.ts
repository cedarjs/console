import fs from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { types } from 'node:util'

/**
 * Makes `import()` load the app's api files with `require`.
 *
 * The app's files can use TypeScript, the `src/` alias and other things that
 * Node can't load on its own. The console uses Babel to transpile them, and
 * Babel's hook only runs for files that are loaded with `require`.
 *
 * Going through `require` also means that `import()` and `require` share module
 * instances, so services use the same `db` as the console.
 */
export function registerApiImports(apiSrcPath: string) {
  const require = createRequire(import.meta.url)
  // Node resolves symlinks in the URLs it passes to `load`
  const apiSrcDir = fs.realpathSync(apiSrcPath) + path.sep

  return registerHooks({
    load(url, context, nextLoad) {
      if (
        !url.startsWith('file:') ||
        !context.conditions.includes('import') ||
        !/\.[jt]sx?$/.test(new URL(url).pathname)
      ) {
        return nextLoad(url, context)
      }

      const filePath = fileURLToPath(url)

      if (!filePath.startsWith(apiSrcDir)) {
        return nextLoad(url, context)
      }

      const apiModule = require(filePath)
      // Like in Node, the default export of a CommonJS file is `module.exports`
      const isCommonJs =
        !apiModule.__esModule && !types.isModuleNamespaceObject(apiModule)
      const names = Object.keys(apiModule).filter(
        (name) => name !== '__esModule' && !(isCommonJs && name === 'default'),
      )

      return {
        format: 'module',
        shortCircuit: true,
        source: [
          `import { createRequire } from 'node:module'`,
          `const exports = createRequire(import.meta.url)(${JSON.stringify(filePath)})`,
          ...names.map(
            (name, i) =>
              `const e${i} = exports[${JSON.stringify(name)}]\n` +
              `export { e${i} as ${JSON.stringify(name)} }`,
          ),
          isCommonJs ? 'export default exports' : '',
        ].join('\n'),
      }
    },
  })
}
