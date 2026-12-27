/**
 * PROVENANCE: verbatim port of the ecology barrel from the same source
 * workspace as the other `drive-web-w1`-chain files in this directory --
 * `ecology/index.ts`, `exegesis-unified`, branch `drive-web-w1`, commit
 * `79f35e4`. Re-exports the five ecology-chain modules so a consumer can
 * `import { ... } from "@ecology"` instead of each submodule individually.
 * No existing code in this project imports the bare `@ecology` barrel today
 * (all current consumers import specific submodules, e.g. `@ecology/driveWeb`)
 * -- this file is added for parity with the source chain and for any future
 * consumer (e.g. the Task #65 translation layer) that wants the whole set.
 *
 * Two filename fixes vs. the source (matching this project's existing
 * camelCase convention, same as `plants.ts`/`animals.ts`'s `./driveWeb` fix):
 *   - `./drives` -> `./driveWeb`
 *   - `./functional-web` -> `./functionalWeb`
 */

export * from "./driveWeb";
export * from "./substrate";
export * from "./geology";
export * from "./plants";
export * from "./animals";
export * from "./functionalWeb";
