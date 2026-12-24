import fs from 'node:fs'
import { findPackageJSON, registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { transformSync } from 'esbuild'
import type { Loader } from 'esbuild'
import tsconfigPaths from 'tsconfig-paths'

import { resolveApiFile } from './resolveApiFile.ts'

type Format = 'module' | 'commonjs'

interface ApiPaths {
  /** The app's root directory */
  base: string
  api: {
    base: string
    src: string
    jobs: string
  }
}

const GLOB_PROTOCOL = 'cedar-glob:'

/**
 * Makes `import` and `require` support what Cedar apps can use in their api
 * files: TypeScript, JSX, `src/` and tsconfig `paths` aliases, directory named
 * modules, glob imports, and `gql` and `context` without importing them.
 */
export function registerApiImports(paths: ApiPaths) {
  // Node uses real paths in the URLs of the files it loads
  const appDirs = [paths.base, fs.realpathSync(paths.base)]
  const jobsDir = path.join(
    fs.realpathSync(paths.api.base),
    path.relative(paths.api.base, paths.api.jobs),
  )
  const matchTsconfigPath = createTsconfigPathMatcher(paths.api.base)

  const isAppFile = (filePath: string) =>
    appDirs.some((dir) => filePath.startsWith(dir + path.sep)) &&
    !filePath.includes(`${path.sep}node_modules${path.sep}`)

  return registerHooks({
    resolve(specifier, context, nextResolve) {
      // There's no parent URL for `require` calls typed in the console
      const parentPath = context.parentURL
        ? toFilePath(context.parentURL)
        : path.join(process.cwd(), 'repl')

      if (!parentPath || !isAppFile(parentPath)) {
        return nextResolve(specifier, context)
      }

      const importPath = getImportPath(specifier, parentPath, paths)

      if (importPath.includes('**') && path.isAbsolute(importPath)) {
        return {
          url: GLOB_PROTOCOL + encodeURIComponent(importPath),
          shortCircuit: true,
        }
      }

      const filePath = path.isAbsolute(importPath)
        ? resolveApiFile(importPath)
        : matchTsconfigPath(importPath)

      if (!filePath) {
        return nextResolve(specifier, context)
      }

      return {
        url: pathToFileURL(fs.realpathSync(filePath)).href,
        shortCircuit: true,
      }
    },

    load(url, context, nextLoad) {
      if (url.startsWith(GLOB_PROTOCOL)) {
        return {
          format: 'module',
          source: createGlobModule(
            decodeURIComponent(url.slice(GLOB_PROTOCOL.length)),
          ),
          shortCircuit: true,
        }
      }

      const filePath = toFilePath(url)

      if (!filePath || !isAppFile(filePath) || !/\.[jt]sx?$/.test(filePath)) {
        return nextLoad(url, context)
      }

      const format = getFormat(url)

      return {
        format,
        source: transpile(filePath, format, jobsDir),
        shortCircuit: true,
      }
    },
  })
}

function toFilePath(urlOrPath: string | undefined) {
  if (urlOrPath?.startsWith('file:')) {
    return fileURLToPath(urlOrPath)
  }

  return urlOrPath && path.isAbsolute(urlOrPath) ? urlOrPath : undefined
}

/** Turns everything but package names into absolute paths */
function getImportPath(specifier: string, parentPath: string, paths: ApiPaths) {
  if (/^\.{1,2}(\/|$)/.test(specifier)) {
    return path.resolve(path.dirname(parentPath), specifier)
  }

  if (specifier.startsWith('src/')) {
    return path.join(paths.api.base, specifier)
  }

  // Yarn and npm link the api workspace in `node_modules`, but pnpm doesn't
  if (specifier.startsWith('api/')) {
    return path.join(paths.base, specifier)
  }

  return toFilePath(specifier) ?? specifier
}

function getFormat(url: string): Format {
  const packageJsonPath = findPackageJSON(url)
  const packageJson: { type?: string } = packageJsonPath
    ? JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))
    : {}

  return packageJson.type === 'module' ? 'module' : 'commonjs'
}

function transpile(filePath: string, format: Format, jobsDir: string) {
  const extension = path.extname(filePath)
  const loaders: Record<string, Loader> = { '.ts': 'ts', '.tsx': 'tsx' }

  const { code } = transformSync(fs.readFileSync(filePath, 'utf-8'), {
    loader: loaders[extension] ?? 'jsx',
    format: format === 'module' ? 'esm' : 'cjs',
    // Makes Node see the named exports of CommonJS modules
    platform: 'node',
    target: 'node24',
    jsx: 'automatic',
    sourcefile: filePath,
    sourcemap: 'inline',
    // esbuild only replaces names that the file doesn't declare or import
    define: { gql: '__cedarGql', context: '__cedarContext' },
  })

  return autoImports(code, format) + addJobPaths(code, filePath, jobsDir)
}

/**
 * Imports `gql` and `context` in files that use them without importing them.
 *
 * Doesn't add any lines, to not change the line numbers of the code.
 */
function autoImports(code: string, format: Format) {
  let imports = ''

  if (code.includes('__cedarGql')) {
    imports +=
      format === 'module'
        ? `import __cedarGql from 'graphql-tag';`
        : `const { gql: __cedarGql } = require('graphql-tag');`
  }

  if (code.includes('__cedarContext')) {
    imports +=
      format === 'module'
        ? `import { context as __cedarContext } from '@cedarjs/context';`
        : `const { context: __cedarContext } = require('@cedarjs/context');`
  }

  return imports
}

/**
 * Adds the `name` and `path` that job workers use to find a job to the job
 * definitions in a file.
 *
 * The code comes from esbuild, so its formatting is always the same.
 */
function addJobPaths(code: string, filePath: string, jobsDir: string) {
  const jobPath = path
    .relative(jobsDir, filePath)
    .replaceAll(path.sep, '/')
    .replace(/\.\w+$/, '')

  return code.replace(
    /\b(\w+) = [\w$.]+\.createJob\(\{/g,
    (match, name) =>
      `${match} name: ${JSON.stringify(name)}, path: ${JSON.stringify(jobPath)},`,
  )
}

/**
 * Creates the module for `import services from 'src/services/**\/*.{js,ts}'`.
 *
 * It has one key per file, e.g. `users_users` for `users/users.ts`.
 */
function createGlobModule(glob: string) {
  const baseDir = glob.slice(0, glob.indexOf('*'))
  const files = fs.globSync(glob, {
    exclude: (name) => /\.(test|scenarios|d)\./.test(name),
  })

  const imports = files.map(
    (file, i) =>
      `import * as m${i} from ${JSON.stringify(pathToFileURL(fs.realpathSync(file)).href)}`,
  )
  const properties = files.map((file, i) => {
    const key = file
      .slice(baseDir.length)
      .replace(/\.(js|ts)$/, '')
      .replace(/[^a-zA-Z0-9]/g, '_')

    return `${key}: m${i}`
  })

  return `${imports.join('\n')}\nexport default { ${properties.join(', ')} }`
}

/** Finds the files that the `paths` in the api side's tsconfig refer to */
function createTsconfigPathMatcher(apiBase: string) {
  const config = tsconfigPaths.loadConfig(apiBase)

  if (config.resultType === 'failed') {
    return () => undefined
  }

  const aliases = Object.entries(config.paths).filter(
    // Cedar's own aliases. `src/` is handled separately, and the others are
    // only for types.
    ([alias]) => !/^(src|types|@cedarjs)\//.test(alias),
  )

  if (aliases.length === 0) {
    return () => undefined
  }

  const matchPath = tsconfigPaths.createMatchPath(
    config.absoluteBaseUrl,
    Object.fromEntries(aliases),
    undefined,
    false,
  )

  return (specifier: string) => {
    let filePath: string | undefined

    // `matchPath` calls this for each path that the specifier can refer to
    matchPath(specifier, undefined, (candidate) => {
      filePath ??= resolveApiFile(candidate)
      return filePath !== undefined
    })

    return filePath
  }
}
