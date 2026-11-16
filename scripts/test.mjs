import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
mkdirSync('.test-out', { recursive: true })
await build({
  entryPoints: ['tests/run.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: '.test-out/run.cjs',
  jsx: 'automatic',
  alias: { '@core': './src/core' },
  plugins: [
    {
      name: 'electron-test-adapter',
      setup(b) {
        b.onResolve({ filter: /^\.\/uia$/ }, (args) =>
          /[/\\]injector\.ts$/.test(args.importer) ? { path: 'uia', namespace: 'paste-test' } : null
        )
        b.onLoad({ filter: /.*/, namespace: 'paste-test' }, () => ({
          contents: 'exports.sendPaste=(...args)=>globalThis.__pasteTest(...args)'
        }))
        b.onResolve({ filter: /^\.\/win32$/ }, (args) =>
          /[/\\]injector\.ts$/.test(args.importer)
            ? { path: 'win32', namespace: 'native-test' }
            : null
        )
        b.onLoad({ filter: /.*/, namespace: 'native-test' }, () => ({
          contents:
            'exports.clipboardSequence=()=>globalThis.__clipboardSequence??0;' +
            'exports.foregroundWindow=()=>globalThis.__foreground??"0";' +
            'exports.isKeyDown=()=>globalThis.__keyDown??false;' +
            'exports.user32=()=>globalThis.__user32??null'
        }))
        b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'test' }))
        b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
          contents:
            'const forward = name => new Proxy({}, {get: (_,key) => (...args) => globalThis.__electronTest[name][key](...args)}); exports.app=forward("app"); exports.safeStorage=forward("safeStorage"); exports.clipboard=forward("clipboard");'
        }))
      }
    }
  ]
})
const result = spawnSync(process.execPath, ['--test', '.test-out/run.cjs'], { stdio: 'inherit' })
process.exitCode = result.status ?? 1
