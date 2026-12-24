# @cedarjs/console

An interactive Cedar shell -- a REPL with your Cedar project's API side
pre-loaded.

## Usage

Run directly from your Cedar project root:

```bash
# npm
npx @cedarjs/console

# yarn
yarn dlx @cedarjs/console

# pnpm
pnpm dlx @cedarjs/console
```

The Prisma client is available as `db` in the REPL:

```js
> await db.user.findMany({ take: 5 })
> await db.post.count()
```

You can also import your services and lib files:

```js
> const { users } = await import('src/services/users/users')
> await users()
```

TypeScript, JSX, `src/` imports and Cedar's other import features work in the
files you import. A custom `api/babel.config.js` isn't used.

## Requirements

- A Cedar project (must be run from the project root)
- The project must use ESM, with `"type": "module"` in `api/package.json`. Use
  `@cedarjs/console@1` for CommonJS projects.

## Version compatibility

| `@cedarjs/console` | Cedar                   |
| ------------------ | ----------------------- |
| 2.x                | >= 5.0.0, ESM apps only |
| 1.x                | 5.x, 6.x, 7.x           |

## Background

This package was previously built into the Cedar CLI as `yarn cedar console`. It
was extracted as a standalone tool so it can evolve independently. If you were
using `cedar console`, replace it with the `npx`/`yarn dlx`/`pnpm dlx`
invocation above.
