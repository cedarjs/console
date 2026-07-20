import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import repl from "node:repl";
import type { REPLEval, REPLServer } from "node:repl";

import { registerApiSideBabelHook } from "@cedarjs/babel-config";
import { loadEnvFiles } from '@cedarjs/cli-helpers'
import { getPaths } from "@cedarjs/project-config";

interface REPLServerWithHistory extends REPLServer {
  history: string[];
  lines: string[];
}

function isREPLServerWithHistory(
  replServer: REPLServer,
): replServer is REPLServerWithHistory {
  return "history" in replServer && "lines" in replServer;
}

function loadPrismaClient(
  dbPath: string,
  replContext: Record<string, unknown>,
) {
  const createdRequire = createRequire(import.meta.url);
  // This module comes from the user project and is untyped here; we only need
  // an indexable object to attach Prisma's inspect symbol for REPL display.
  const { db } = createdRequire(dbPath);
  // workaround for Prisma issue: https://github.com/prisma/prisma/issues/18292
  db[Symbol.for("nodejs.util.inspect.custom")] = "PrismaClient";
  replContext.db = db;
}

function persistConsoleHistory(r: REPLServer, consoleHistoryFile: string) {
  const lines = isREPLServerWithHistory(r) ? r.lines : [];
  fs.appendFileSync(
    consoleHistoryFile,
    lines.filter((line: string) => line.trim()).join("\n") + "\n",
    "utf8",
  );
}

async function loadConsoleHistory(r: REPLServer, consoleHistoryFile: string) {
  try {
    const history = await fs.promises.readFile(consoleHistoryFile, "utf8");
    if (isREPLServerWithHistory(r)) {
      history
        .split("\n")
        .reverse()
        .map((line) => r.history.push(line));
    }
  } catch {
    // We can ignore this -- it just means the user doesn't have any history yet
  }
}

export function handler(_options?: Record<string, unknown>) {
  loadEnvFiles()
  const paths = getPaths();
  const consoleHistoryFile = path.join(paths.generated.base, "console_history");

  // Transpile on the fly
  registerApiSideBabelHook({
    plugins: [
      [
        "babel-plugin-module-resolver",
        {
          alias: {
            src: paths.api.src,
          },
        },
        "rwjs-console-module-resolver",
      ],
    ],
  });

  // REPL typings miss runtime `lines`/`history`, which we use for persisted
  // command history.
  type ReplWithHistory = REPLServer & {
    lines: string[];
    history: string[];
    // `eval` is typed as readonly in the Node.js typings but is in fact
    // reassignable at runtime
    eval: REPLEval;
  };
  const r = repl.start() as unknown as ReplWithHistory;

  // always await promises.
  // source: https://github.com/nodejs/node/issues/13209#issuecomment-619526317
  const defaultEval = r.eval;
  const asyncEval: REPLEval = (cmd, context, filename, callback) => {
    defaultEval.call(r, cmd, context, filename, async (err, result) => {
      if (err) {
        // propagate errors.
        callback(err, null);
      } else {
        try {
          callback(null, await Promise.resolve(result));
        } catch (err: unknown) {
          callback(err instanceof Error ? err : new Error(String(err)), null);
        }
      }
    });
  };
  r.eval = asyncEval;

  loadConsoleHistory(r, consoleHistoryFile);
  r.addListener("close", () => persistConsoleHistory(r, consoleHistoryFile));

  loadPrismaClient(path.join(paths.api.lib, "db"), r.context);
}
