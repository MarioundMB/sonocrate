import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return 'ERR ' + e.message + (e.stdout ?? '') } }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync('shots', { recursive: true })
const shot = (n) => writeFileSync(`shots/${n}.png`, execSync('adb exec-out screencap -p', { maxBuffer: 1e8 }))
const P = 'io.github.marioundmb.sonocrate'
const log = (...a) => console.log('##', ...a)
let bad = null
try {
  log(sh('adb install -r android/app/build/outputs/apk/debug/app-debug.apk').trim())
  sh('adb logcat -c'); sh(`adb shell am start -n ${P}/.MainActivity`); await wait(15000)
  const pid = sh(`adb shell pidof ${P}`).trim(); log('pid', pid); shot('1-start')
  sh(`adb forward tcp:9333 localabstract:webview_devtools_remote_${pid}`)
  log(sh('curl -s localhost:9333/json/version').slice(0, 300))
  // Mit dem WebView direkt über CDP sprechen
  const target = JSON.parse(sh('curl -s localhost:9333/json')).find((t) => t.type === 'page')
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
  let id = 0; const open = new Map()
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) open.get(d.id)?.(d); else if (d.method === 'Runtime.exceptionThrown') log('JS', JSON.stringify(d.params).slice(0, 400)); else if (d.method === 'Log.entryAdded') log('LOG', d.params.entry.text.slice(0, 250)) }
  const cdp = (method, params = {}) => new Promise((r) => { open.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
  const js = async (expression) => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result?.result?.value ?? JSON.stringify(r).slice(0, 300) }
  await cdp('Runtime.enable'); await cdp('Log.enable')
  const fill = (n, v) => js(`(()=>{const e=document.querySelector('[name=${n}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}));return e.value})()`)
  log('origin', await js('location.origin'), 'top', await js("getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-top')"))
  await fill('url', 'http://10.0.2.2:4600'); await js("document.querySelector('button.accent').click()"); await wait(6000)
  log('login', await js('document.body.innerText.slice(0,160)')); shot('2-login')
  await fill('username', 'test'); await fill('password', 'test-passwort'); await js("document.querySelector('button.accent').click()"); await wait(6000); shot('3-home')
  log('home', await js('document.body.innerText.slice(0,120)'))
  await js("document.querySelector('.card')?.click()||document.querySelector('.card a')?.click()"); await wait(3000)
  await js("document.querySelector('.play-btn').click()"); await wait(5000); shot('4-album')
  const time = "JSON.stringify([JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.startsWith('sonocrate.player'))]).index, navigator.mediaSession?.metadata?.title, document.visibilityState, document.querySelector('.mini')?.innerText])"
  log('playing', await js(time))
  sh('adb shell input keyevent KEYCODE_HOME'); await wait(2000)
  sh('adb shell cmd statusbar expand-notifications'); await wait(3000); shot('5-notification'); sh('adb shell cmd statusbar collapse')
  const state = () => { const d = sh('adb shell dumpsys media_session'); const i = d.indexOf('Sonocrate ' + P); return d.slice(i < 0 ? 0 : i, (i < 0 ? 0 : i) + 900).split('\n').filter((l) => /state=|description|package=/.test(l)).join(' | ') }
  log('media', state()); log('fgs', sh(`adb shell dumpsys activity services ${P}`).split('\n').filter((l) => /isForeground|types/.test(l)).join(' '))
  sh('adb shell input keyevent KEYCODE_SLEEP')
  await wait(75000)
  log('75s gesperrt', await js(time)); log('media', state())
  log('audio', sh('adb shell dumpsys audio').split('\n').filter((l) => /AudioPlaybackConfiguration.*state:started/.test(l)).slice(0, 4).join('\n'))
  sh('adb shell cmd media_session dispatch pause'); await wait(3000); log('nach pause', state())
  sh('adb shell cmd media_session dispatch play'); await wait(3000); log('nach play', state())
  sh('adb shell cmd media_session dispatch next'); await wait(3000); log('nach next', state(), await js(time))
  sh('adb shell input keyevent KEYCODE_WAKEUP'); await wait(1500); shot('6-lock')
} catch (e) { bad = e; log('FEHLER', e.stack) }
log('crash', sh('adb logcat -d -s AndroidRuntime:E Capacitor:E').slice(-3000))
process.exit(bad ? 1 : 0)
