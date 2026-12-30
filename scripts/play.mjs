// Drives the real page over the DevTools protocol with real key events.
// node scripts/play.mjs            Needs the dev server. Writes review/play-*.png
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
const chrome =
  process.env.CHROME ??
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find(existsSync)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync('review', { recursive: true })
mkdirSync('tmp', { recursive: true })
const profile = mkdtempSync(join(resolve('tmp'), 'play-'))
const proc = spawn(
  chrome,
  [
    '--headless=new',
    '--remote-debugging-port=9333',
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--window-size=1280,760',
    'about:blank',
  ],
  { stdio: 'ignore' },
)
try {
  let page
  for (let i = 0; i < 40 && !page; i++) {
    await wait(250)
    page = await fetch('http://127.0.0.1:9333/json')
      .then((r) => r.json())
      .then((l) => l.find((t) => t.type === 'page'))
      .catch(() => null)
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const open = new Map(),
    errors = []
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.id) open.get(m.id)?.(m.result)
    else if (m.method === 'Runtime.exceptionThrown')
      errors.push(
        m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text,
      )
    else if (m.method === 'Runtime.consoleAPICalled' && /error|warn/.test(m.params.type))
      errors.push(m.params.args.map((a) => a.value).join(' '))
  }
  const send = (method, params = {}) =>
    new Promise((r) => {
      open.set(++id, r)
      ws.send(JSON.stringify({ id, method, params }))
    })
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.navigate', { url: 'http://localhost:5180/' })
  await wait(5000)
  const key = (code, down) =>
    send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: code })
  const meter = async () =>
    (
      await send('Runtime.evaluate', {
        expression:
          "document.getElementById('meter').textContent + ' | ' + document.getElementById('swap').textContent",
      })
    ).result.value
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(`review/play-${name}.png`, Buffer.from(r.data, 'base64'))
    console.log(name.padEnd(10), await meter())
  }
  await shot('idle')
  await key('KeyF', true)
  await key('KeyF', false)
  await key('KeyW', true)
  await wait(900)
  await shot('run')
  await key('ShiftLeft', true)
  await wait(900)
  await shot('sprint')
  await key('Space', true)
  await wait(200)
  await shot('jump')
  await key('Space', false)
  await key('ShiftLeft', false)
  await wait(500)
  await key('KeyW', false)
  await key('KeyS', true)
  await wait(110)
  await shot('reverse')
  await wait(700)
  await key('KeyV', true)
  await key('KeyV', false)
  await wait(400)
  await shot('previous')
  await key('KeyV', true)
  await key('KeyV', false)
  await wait(400)
  await shot('back')
  await key('KeyS', false)
  await wait(1200)
  await shot('stopped')
  const fps = await send('Runtime.evaluate', {
    awaitPromise: true,
    expression:
      'new Promise(r=>{let n=0,t=performance.now();const f=()=>{n++;performance.now()-t>2000?r(n/2):requestAnimationFrame(f)};f()})',
  })
  console.log('frames per second', fps.result.value)
  console.log(errors.length ? 'ERRORS\n' + [...new Set(errors)].join('\n') : 'no console errors')
  ws.close()
} finally {
  proc.kill()
  await wait(500)
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    /* locked briefly on Windows */
  }
}
