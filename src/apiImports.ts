import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { parseSync } from 'oxc-parser'
import { transformSync } from 'oxc-transform'
import tsconfigPaths from 'tsconfig-paths'

import { resolveApiFile } from './resolveApiFile.ts'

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
  const apiDir = fs.realpathSync(paths.api.base)
  const jobsDir = path.join(
    apiDir,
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

      const { name, query } = splitQuery(specifier)
      const importPath = getImportPath(name, parentPath, paths)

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
        // Node loads a file once per query
        url: new URL(query, pathToFileURL(fs.realpathSync(filePath))).href,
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

      if (
        !filePath?.startsWith(apiDir + path.sep) ||
        !isAppFile(filePath) ||
        !/\.([jt]sx?|mts)$/.test(filePath)
      ) {
        return nextLoad(url, context)
      }

      return {
        format: 'module',
        source: transpile(filePath, jobsDir),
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

/**
 * Splits `./thing.js?v=1` into `./thing.js` and `?v=1`. Like in Vite, a `#`
 * starts a query too, unless it's the first character. Then it's an alias, like
 * `#lib/thing`.
 */
function splitQuery(specifier: string) {
  // A `?` in a glob matches any character
  const index = specifier.includes('**')
    ? -1
    : specifier.slice(1).search(/[?#]/)

  return index === -1
    ? { name: specifier, query: '' }
    : { name: specifier.slice(0, index + 1), query: specifier.slice(index + 1) }
}

/** Turns relative, `src/`, `api/` and `file:` imports into absolute paths */
function getImportPath(specifier: string, parentPath: string, paths: ApiPaths) {
  if (specifier.startsWith('file:')) {
    return fileURLToPath(specifier)
  }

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

  return specifier
}

function transpile(filePath: string, jobsDir: string) {
  const { code, map, errors } = transformSync(
    filePath,
    fs.readFileSync(filePath, 'utf-8'),
    {
      // Imports these in files that use them without declaring or importing
      // them. Like in Cedar, that's not supported in `.mts` files.
      inject: filePath.endsWith('.mts')
        ? undefined
        : { gql: 'graphql-tag', context: ['@cedarjs/context', 'context'] },
      sourcemap: true,
    },
  )

  if (errors.length > 0) {
    throw new SyntaxError(
      errors.map((error) => error.codeframe ?? error.message).join('\n'),
    )
  }

  const sourceMap = Buffer.from(JSON.stringify(map)).toString('base64')

  return (
    addJobPaths(code, filePath, jobsDir) +
    `\n//# sourceMappingURL=data:application/json;base64,${sourceMap}`
  )
}

/**
 * Adds the `name` and `path` that job workers use to find a job to the job
 * definitions that a file exports.
 */
function addJobPaths(code: string, filePath: string, jobsDir: string) {
  if (!code.includes('createJob')) {
    return code
  }

  const jobPath = path
    .relative(jobsDir, filePath)
    .replaceAll(path.sep, '/')
    .replace(/\.\w+$/, '')

  const { program } = parseSync('job.js', code)
  let result = code

  // Goes from the last job to the first, to not change the positions of the
  // ones that are left
  for (const statement of program.body.toReversed()) {
    if (
      statement.type !== 'ExportNamedDeclaration' ||
      statement.declaration?.type !== 'VariableDeclaration'
    ) {
      continue
    }

    for (const {
      id,
      init,
    } of statement.declaration.declarations.toReversed()) {
      if (
        id.type !== 'Identifier' ||
        init?.type !== 'CallExpression' ||
        init.callee.type !== 'MemberExpression' ||
        init.callee.property.type !== 'Identifier' ||
        init.callee.property.name !== 'createJob' ||
        init.arguments[0]?.type !== 'ObjectExpression'
      ) {
        continue
      }

      // After the other properties, because one of them can be a spread of
      // another job
      const definition = init.arguments[0]
      const lastProperty = definition.properties.at(-1)
      const position = lastProperty?.end ?? definition.start + 1

      result =
        result.slice(0, position) +
        (lastProperty ? ', ' : '') +
        `name: ${JSON.stringify(id.name)}, path: ${JSON.stringify(jobPath)}` +
        result.slice(position)
    }
  }

  return result
}

/**
 * Creates the module for `import services from 'src/services/**\/*.{js,ts}'`.
 *
 * It has one key per file, e.g. `users_users` for `users/users.ts`.
 */
function createGlobModule(glob: string) {
  const baseDir = glob.slice(0, glob.indexOf('*'))
  const files = fs
    .globSync(glob)
    .filter(
      (file) =>
        !/\.(test|scenarios|d)\./.test(path.basename(file)) &&
        fs.statSync(file).isFile(),
    )

  const imports = files.map(
    (file, i) =>
      `import * as m${i} from ${JSON.stringify(pathToFileURL(fs.realpathSync(file)).href)}`,
  )
  const properties = files.map((file, i) => {
    const key = file
      .slice(baseDir.length)
      .replace(/\.(js|ts)$/, '')
      .replace(/[^a-zA-Z0-9]/g, '_')

    // The key can start with a digit, so it has to be quoted
    return `${JSON.stringify(key)}: m${i}`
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
