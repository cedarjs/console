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
files you import. They're transpiled with esbuild, so a custom
`api/babel.config.js` isn't used.

## Requirements

- A Cedar project (must be run from the project root)

## Version compatibility

| `@cedarjs/console` | Cedar    |
| ------------------ | -------- |
| 1.x                | >= 5.0.0 |

## Background

This package was previously built into the Cedar CLI as `yarn cedar console`. It
was extracted as a standalone tool so it can evolve independently. If you were
using `cedar console`, replace it with the `npx`/`yarn dlx`/`pnpm dlx`
invocation above.
