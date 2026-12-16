import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

const url = process.argv.at(-1)
const profile = join(
  process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
  'libmedia-react-player',
  'chrome-vaapi',
)

const chrome = spawn(
  'google-chrome',
  [
    `--user-data-dir=${profile}`,
    '--use-gl=angle',
    '--use-angle=gl',
    '--enable-features=AcceleratedVideoDecodeLinuxGL',
    url,
  ],
  { detached: true, stdio: 'ignore' },
)

chrome.on('error', (error) => {
  console.error(`Could not launch Google Chrome: ${error.message}`)
  process.exitCode = 1
})
chrome.unref()
