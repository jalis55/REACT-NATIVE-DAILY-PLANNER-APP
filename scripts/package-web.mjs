import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const directory = 'web-build'
const htmlPath = join(directory, 'index.html')
const registration = "/register-offline.js"
const worker = "/service-worker.js"

await writeFile(join(directory, registration),
  "if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(console.warn);\n")

const html = await readFile(htmlPath, 'utf8')
await writeFile(htmlPath, html.replace(/<title>[^<]*<\/title>/, '<title>Daily Planner</title>').replace('</body>', `<script src="${registration}" defer></script></body>`))

const files = (await readdir(directory, { recursive: true, withFileTypes: true }))
  .filter((file) => file.isFile())
  .map((file) => '/' + join(file.parentPath, file.name).slice(directory.length + 1).replaceAll('\\', '/'))
  .filter((path) => path !== worker)
  .sort()
const revision = createHash('sha256')
for (const file of files) revision.update(file).update(await readFile(join(directory, file)))

await writeFile(join(directory, worker), `
const CACHE = 'daily-planner-' + ${JSON.stringify(revision.digest('hex').slice(0, 16))};
const ASSETS = new Set(${JSON.stringify(files)});
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([...ASSETS])));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith('daily-planner-') && key !== CACHE)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.open(CACHE).then((cache) => cache.match('/index.html'))));
  } else if (ASSETS.has(url.pathname)) {
    event.respondWith(caches.open(CACHE).then((cache) =>
      cache.match(url.pathname).then((response) => response || fetch(event.request))));
  }
});
`)
