import path from 'node:path'
import { createReadStream } from 'node:fs'
import { readdir, readFile, stat, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const roles = { controller: '项目调度', doc_reviewer: '文档复核', builder: '实现', verifier: '测试', research: '取证' }
export const formats = /\.(md|txt|pdf|docx?|xlsx?|csv|pptx?|html?|png|jpe?g|webp|gif|svg|json|zip)$/i
const runName = /^run_[a-zA-Z0-9_-]+$/

export function field(body, label) {
  const line = body.split('\n').find(s => new RegExp('^\\s*(?:[-*]\\s+)?' + label + '\\s*[:：]', 'i').test(s.replace(/[\x60*]/g, '')))
  return line?.replace(/[\x60*]/g,'').split(/[:：]/).slice(1).join(':').trim() || ''
}
function section(body, heading) {
  const lines = body.split('\n')
  const start = lines.findIndex(s => new RegExp('^##\\s+(?:' + heading + ')', 'i').test(s))
  if (start < 0) return ''
  const tail = lines.slice(start + 1)
  const end = tail.findIndex(s => /^#{1,2}\s/.test(s))
  return tail.slice(0, end < 0 ? undefined : end).join('\n')
}
function pointers(body, loose) {
  const result = []
  for (const line of body.split('\n')) {
    const links = [...line.matchAll(/!?\[([^\]]+)\]\((?:<([^>]+)>|([^\s)]+))\)/g)]
    for (const m of links) result.push([m[1], m[2] || m[3]])
    if (loose) {
      const caption = line.match(/^\s*[-*]\s+\*\*(.+?)\*\*\s*[:：]/)?.[1] || ''
      for (const m of line.matchAll(/\x60([^\x60\n]+)\x60/g)) {
        result.push([/^https?:/.test(m[1]) ? caption : '', m[1]])
      }
    }
  }
  return result
}
export function within(root, file) {
  const rel = path.relative(root, file)
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))
}
async function directory(dir) {
  try { return await readdir(dir, { withFileTypes: true }) }
  catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []; throw e }
}
export async function target(root, dir, raw) {
  if (/^https?:\/\//i.test(raw)) {
    try { const u = new URL(raw); if (!u.username && !u.password) return { url: u.href, kind: '链接', available: true } } catch {}
    return null
  }
  if (!formats.test(raw) || raw.includes('*')) return null
  const file = path.resolve(root, raw)
  const choices = [file, path.resolve(dir, raw)]
  for (const candidate of choices) {
    if (!within(root, candidate)) continue
    try {
      const canonical = await realpath(candidate)
      if (within(root, canonical) && formats.test(canonical) && (await stat(canonical)).isFile()) {
        return { file: canonical, available: true, kind: kind(canonical) }
      }
    } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e }
  }
  return within(root, file) ? { file, available: false, kind: kind(file) } : null
}
function kind(file) { return /\.(png|jpe?g|webp|gif|svg)$/i.test(file) ? '图片' : '文件' }

async function readRun(root, run, dir) {
  const docs = [], seen = new Set(), checks = new Map()
  for (const entry of (await directory(dir)).sort((a,b) => a.name.localeCompare(b.name, 'en', { numeric: true }))) {
    if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue
    const file = path.join(dir, entry.name)
    const stamp = (await stat(file)).mtimeMs
    const body = await readFile(file, 'utf8')
    const parts = entry.name.match(/^\d+[a-z]?(?:-\d{8}-\d{6})?-s\d-([a-z_]+)-(brief|receipt|amendment|clarification)-/i)
    const task = field(body, 'Task ID').match(/^task_[\w-]+/)?.[0] || ''
    const session = field(body,'Session ID').match(/^(?:orca_session_id:)?([a-f\d-]{36})$/i)?.[1] || ''
    const isIndex = entry.name.toUpperCase() === 'INDEX.MD'
    const bot = field(body, 'Bot') || roles[parts?.[1].toLowerCase()] || '未注明'
    const logType = parts?.[2] || (isIndex ? 'index' : /报告|回执/.test(body.split('\n')[0]) ? 'receipt' : 'record')
    const verdict = field(body,'Verdict').toUpperCase()
    if(logType === 'receipt' && /^(PASS|FAIL)$/.test(verdict)){
      for(const line of section(body,'核验产物|Verified Artifacts').split('\n')){
        const hash=line.match(/\bsha256\s*[:=：]\s*([a-f\d]{64})\b/i)?.[1].toLowerCase()
        const refs=pointers(line,false)
        if(!hash || refs.length!==1) continue
        const dest=await target(root,dir,refs[0][1])
        if(dest?.file) checks.set(dest.file+'\0'+hash,{verdict,source:entry.name})
      }
    }
    async function add(label, raw, type, owner, explicit = false) {
      const dest = await target(root, dir, raw)
      if (!dest) return
      const ref = dest.file || dest.url
      const signature = [file, ref, type].join('\0')
      if (seen.has(signature)) return
      seen.add(signature)
      const title = label || (dest.url ? new URL(dest.url).host : path.basename(ref))
      docs.push({ id: createHash('sha256').update(signature).digest('hex'), run, task, bot: owner, title,
        type, stamp, session, inferred: owner !== '未注明' && !field(body, 'Bot'), project: path.basename(root), source: entry.name, root, ...dest,
        series: explicit && task ? [root, run, task, owner, title].join('\0') : '' })
    }
    await add(body.match(/^#\s+(.+)$/m)?.[1] || entry.name, file, logType, bot)
    if (logType === 'receipt') {
      for (const [label, raw] of pointers(section(body, '交付物'), false)) await add(label, raw, 'artifact', bot, true)
      for (const [label, raw] of pointers(section(body, 'Changed Files|改动文件'), true)) await add(label, raw, 'change', bot)
    }
    if (isIndex) for (const [label, raw] of pointers(section(body, '当前生效指针'), true)) {
      if (/^(?:.*\/)?\d+.*(?:brief|receipt|clarification|amendment).*\.md$/i.test(raw)) continue
      await add(label, raw, 'indexed', '未注明')
    }
  }
  const sums=new Map()
  for(const d of docs){
    if(!['artifact','indexed'].includes(d.type) || !d.file || !d.available)continue
    if(![...checks.keys()].some(k=>k.startsWith(d.file+'\0')))continue
    if(!sums.has(d.file)){
      try {
        const hash=createHash('sha256')
        for await(const chunk of createReadStream(d.file)) hash.update(chunk)
        sums.set(d.file,hash.digest('hex'))
      } catch { sums.set(d.file,'') }
    }
    const check=checks.get(d.file+'\0'+sums.get(d.file))
    if(check){ d.verdict=check.verdict; d.review=check.source }
  }
  return docs
}
export async function collect(roots) {
  const items = [], warnings = [], scanned = new Set()
  for (const value of new Set(roots)) {
    try {
      const root = await realpath(value)
      if (scanned.has(root)) continue
      scanned.add(root)
      const logs = path.join(root, 'harness-logs')
      for (const entry of await directory(logs)) {
        if (!entry.isDirectory() || !runName.test(entry.name)) continue
        const dir = await realpath(path.join(logs, entry.name))
        if (within(root, dir)) items.push(...await readRun(root, entry.name, dir))
      }
    } catch (e) { if (e.code !== 'ENOENT') warnings.push(path.basename(value) + '：' + e.message) }
  }
  const latest = new Set(), revised = new Set()
  for (const item of [...items].reverse()) {
    item.older = Boolean(item.series && latest.has(item.series))
    if (item.older) revised.add(item.series)
    if (item.series) latest.add(item.series)
  }
  for(const item of items)item.latestRevision=!item.older && revised.has(item.series)
  return { items, warnings }
}
