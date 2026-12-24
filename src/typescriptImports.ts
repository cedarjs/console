import { registerHooks } from 'node:module'

/**
 * Lets `.js` and `.jsx` import specifiers resolve to `.ts` and `.tsx` files.
 *
 * Cedar apps import their own TypeScript files with a `.js` extension, e.g.
 * `import { logger } from './logger.js'` for `logger.ts`. Node only looks for
 * the exact file name.
 */
export function registerTypeScriptImports() {
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context)
      } catch (error) {
        const isPath = /^(\.{0,2}\/|file:|[a-z]:[\\/])/i.test(specifier)

        if (!isPath || !/\.jsx?$/.test(specifier)) {
          throw error
        }

        try {
          return nextResolve(specifier.replace(/\.js(x?)$/, '.ts$1'), context)
        } catch {
          // The original error names the file that the app tried to import
          throw error
        }
      }
    },
  })
}
