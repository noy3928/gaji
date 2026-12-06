// Builds the Obsidian plugin into build/obsidian. Pass a vault path to also install it there.
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const out = 'build/obsidian'
rmSync(out, { recursive: true, force: true })
await build({
  entryPoints: ['src/obsidian/main.ts'],
  outdir: out,
  bundle: true,
  format: 'cjs',
  target: 'es2020',
  external: ['obsidian', 'electron'],
  minify: true,
  logLevel: 'warning',
})
renameSync(join(out, 'main.css'), join(out, 'styles.css'))
copyFileSync('manifest.json', join(out, 'manifest.json'))
console.log(`Built ${out}`)

const vault = process.argv[2]
if (vault) {
  const dest = join(vault, '.obsidian/plugins/gaji')
  mkdirSync(dest, { recursive: true })
  for (const f of ['main.js', 'styles.css', 'manifest.json']) copyFileSync(join(out, f), join(dest, f))
  console.log(`Installed ${dest}`)
}
