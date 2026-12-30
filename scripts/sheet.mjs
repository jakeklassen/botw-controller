// node scripts/sheet.mjs "take=run&from=1&to=1.6&n=12&view=side" [name]
// Needs the dev server. Writes review/<name>.png using a throwaway Chrome profile.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [query, name = 'sheet'] = process.argv.slice(2)
const p = new URLSearchParams(query)
const cols = Number(p.get('cols') ?? 6),
  n = Number(p.get('n') ?? 12)
const page = p.get('page') ?? 'sheet'
const height =
  Number(p.get('height')) || Math.floor(Math.floor(1560 / cols) * 1.12) * Math.ceil(n / cols)
const chrome =
  process.env.CHROME ??
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find(existsSync)
mkdirSync('review', { recursive: true })
mkdirSync('tmp', { recursive: true })
const profile = mkdtempSync(join(resolve('tmp'), 'sheet-'))
const out = resolve('review', name + '.png')
try {
  execFileSync(
    chrome,
    [
      '--headless=new',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--hide-scrollbars',
      `--window-size=1560,${height}`,
      '--virtual-time-budget=20000',
      '--screenshot=' + out,
      'http://localhost:5180/' + page + '.html?' + query,
    ],
    { stdio: 'ignore', timeout: 90000 },
  )
} finally {
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    // Chrome can hold a lock for a moment on Windows
  }
}
console.log(out)
