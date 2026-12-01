// The project has no @types/node; these are the few Node APIs scripts/pack-cli.ts uses.
declare module "node:fs" {
  export function readdirSync(p: string): string[];
  export function readFileSync(p: string): Uint8Array;
  export function readFileSync(p: string, enc: "utf8"): string;
  export function statSync(p: string): { isDirectory(): boolean; isFile(): boolean };
  export function writeFileSync(p: string, data: string): void;
}
declare module "node:path" {
  export function join(...p: string[]): string;
  export function resolve(...p: string[]): string;
}
declare const process: { argv: string[]; exit(code: number): never; cwd(): string };
