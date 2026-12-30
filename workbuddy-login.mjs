#!/usr/bin/env node
/**
 * WorkBuddy login helper for dsh-qwen-search (terminal).
 *
 * The DSH settings page has the same flow under Settings -> WorkBuddy 登录;
 * this script is for headless hosts or when you prefer a terminal.
 *
 * Usage:
 *   node workbuddy-login.mjs [--region cn|global] [--base URL] [--no-open] [--start-only]
 *
 * On success the credential is written to
 * `$DSH_HOME/dsh-qwen-search/workbuddy-auth.json` (mode 0600).
 */
import { spawn } from 'node:child_process'
import {
  startWorkBuddyLogin,
  waitForWorkBuddyLogin,
  saveWorkBuddyCredential,
  WORKBUDDY_LOGIN_TIMEOUT_MS,
} from './workbuddy-login-core.js'

function parseArgs(argv) {
  const args = { region: 'cn', base: '', noOpen: false, startOnly: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') args.help = true
    else if (a === '--region') args.region = argv[++i] || 'cn'
    else if (a === '--base') args.base = argv[++i] || ''
    else if (a === '--no-open') args.noOpen = true
    else if (a === '--start-only') args.startOnly = true
  }
  return args
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
    }
  } catch {
    // The URL is printed anyway.
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('Usage: node workbuddy-login.mjs [--region cn|global] [--base URL] [--no-open] [--start-only]')
    console.log('  --region cn|global   WorkBuddy region (default cn)')
    console.log('  --base URL           override authorization base URL')
    console.log('  --no-open            do not auto-open the browser')
    console.log('  --start-only         print the login URL and exit (debugging)')
    return
  }
  const region = args.region === 'global' ? 'global' : 'cn'
  console.log(`Starting WorkBuddy login (${region}) ...`)
  const session = await startWorkBuddyLogin({ region, base: args.base })

  console.log('\n请在浏览器中打开下面的链接，完成 WorkBuddy 登录（扫码或账号登录）：\n')
  console.log(session.authUrl)
  console.log('\n登录完成后本程序会自动保存登录态。')
  if (args.startOnly) return
  if (!args.noOpen) openBrowser(session.authUrl)

  const result = await waitForWorkBuddyLogin(session, { timeoutMs: WORKBUDDY_LOGIN_TIMEOUT_MS })
  const credential = result.credential
  const file = saveWorkBuddyCredential(credential)
  console.log(`\nWorkBuddy login saved${credential.nickname ? ` (${credential.nickname})` : ''}.`)
  console.log(`credential: ${file}`)
  console.log('dsh-qwen-search will now use WorkBuddy search first (no dsh-connect-workbuddy plugin needed).')
}

main().catch((error) => {
  console.error(`WorkBuddy login failed: ${String(error?.message ?? error)}`)
  process.exitCode = 1
})
