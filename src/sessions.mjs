import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { realpath } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { field, formats, target, within } from './records.mjs'

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
export function sessionId(handle) {
  const id = String(handle || '').replace(/^orca_session_id:/,'')
  return uuid.test(id) ? id : ''
}

export async function localClient(cli) {
  const cliFile=await realpath(cli)
  const clientPath=path.resolve(path.dirname(cliFile),'../app.asar.unpacked/out/cli/runtime/client.js')
  const {RuntimeClient}=createRequire(import.meta.url)(clientPath)
  return new RuntimeClient(undefined,15000,null,null)
}

function refs(text) {
  const found = new Map()
  function add(label, raw) {
    if (!raw || raw.length > 4096) return
    if (!found.has(raw)) found.set(raw, label)
  }
  for (const m of text.matchAll(/!?\[([^\]\n]+)\]\((?:<([^>\n]+)>|([^\s)]+))\)/g)) add(m[1], m[2] || m[3])
  const plain = text.replace(/!?\[[^\]\n]*\]\((?:<[^>\n]+>|[^\s)]+)\)/g, ' ')
  for (const m of plain.matchAll(/\x60([^\x60\n]+)\x60/g)) add('',m[1])
  for (const m of plain.matchAll(/https?:\/\/[^\s<>\x60"'\])，。；）]+/gi)) add('',m[0].replace(/[.,;]+$/, ''))
  for (const m of plain.matchAll(/(?:^|\s)(\/[^\s<>\x60"'，。；）]+\.(?:md|pdf|docx?|xlsx?|pptx?|html?|png|jpe?g|gif|webp|svg|csv|zip))(?=$|[\s，。；）])/gim)) add('',m[1])
  return found
}

export async function mentions(session, messages, roots, files) {
  const found = new Map()
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    for (const [raw, label] of refs(message.text)) {
      let locator = raw
      if (!/^https?:/i.test(raw)) {
        try { locator = decodeURI(raw) } catch {}
      }
      const root = path.isAbsolute(locator) ? roots.find(r=>within(r,locator)) : session.root
      const web=/^https?:\/\//i.test(locator)
      let dest
      if(web || root) dest=await target(root || '/',root || '/',locator)
      else if(formats.test(locator) && !/^[a-z][a-z\d+.-]*:/i.test(locator)){
        dest={file:locator,available:false,unlocated:true,kind:/\.(png|jpe?g|gif|webp|svg)$/i.test(locator)?'图片':'文件'}
      }
      if (!dest) continue
      const ref = dest.url || dest.file
      if (found.has(ref)) continue
      const id = createHash('sha256').update(session.id+'\0'+ref).digest('hex')
      const item = {id,session:session.id,title:label || (dest.url ? new URL(dest.url).hostname : path.basename(ref)),bot:session.bot || '未注明',
        project:session.project,source:session.title,stamp:session.stamp,type:'mention',...dest}
      if (root && dest.file && dest.available) files.set(id,{...item,root})
      found.set(ref,item)
    }
  }
  return [...found.values()]
}

export function sessionReader(orca, read, context, getClient, listChats) {
  let catalog = new Map()
  orca.panels.handle('sessions.list', async () => {
    const {bots,roots,files}=await context()
    const next=new Map(), warnings=[]
    const result=await read('agent','list')
    if(result.truncated) warnings.push('Orca 的会话列表已截断。')
    for(const a of result.agents){
      const id=sessionId(a.orcaSessionId)
      if(!id || (a.hostId && a.hostId!=='local')) continue
      const root=roots.find(p=>a.worktreeId?.endsWith('::'+p))
      next.set(id,{id,title:a.title || a.workspace || id,project:a.repo || a.workspace || '',stamp:a.updatedAt || 0,
        bot:'',root,preview:a.lastAssistantMessage || '',kind:a.kind,worktree:a.worktreeId,pane:a.paneKey})
    }
    for(const bot of bots){
      try {
        const {chats}=await listChats(bot)
        for(const c of chats){
          const id=sessionId(c.id)
          if(!id) continue
          const old=next.get(id)||{}
          next.set(id,{...old,id,bot:bot.name,kind:'chat',title:c.title || old.title || id,
            stamp:c.lastActivityAt || old.stamp || 0,project:old.project || '',preview:c.lastSaid || old.preview || ''})
        }
      } catch { warnings.push('未能列出 '+bot.name+' 的会话。') }
    }
    catalog=next
    const sessions=[],items=[]
    for(const s of next.values()) {
      sessions.push({id:s.id,title:s.title,bot:s.bot,stamp:s.stamp,project:s.project})
      items.push(...await mentions(s,[{role:'assistant',text:s.preview}],roots,files))
    }
    return {sessions:sessions.sort((a,b)=>b.stamp-a.stamp),items,warnings}
  })
  async function readSession(id,includeText){
    if(!sessionId(id)) throw new Error('无效的 Session ID')
    const data=await read('agent','read','orca_session_id:'+id,'--limit','100')
    const {roots,files,bots}=await context()
    let s=catalog.get(id)
    if(!s){
      const place=(await read('agent','show','orca_session_id:'+id).catch(()=>({places:[]}))).places[0]
      s={id,title:place?.title || id,bot:'',project:place?.repo || '',stamp:place?.updatedAt || 0,
        root:roots.find(p=>place?.worktreeId?.endsWith('::'+p)),kind:place?.kind,worktree:place?.worktreeId,pane:place?.paneKey}
      if(bots.some(b=>b.name===place?.workspace)){
        const {chats}=await listChats(bots.find(b=>b.name===place.workspace)).catch(()=>({chats:[]}))
        const c=chats.find(chat=>chat.id===id)
        if(c){s.title=c.title;s.bot=place.workspace}
      }
      catalog.set(id,s)
    }
    const messages=data.entries.filter(e=>e.kind==='message' && ['assistant','user'].includes(e.role) && typeof e.text==='string')
    const items=await mentions(s,messages,roots,files)
    if(!includeText)return {items,limited:Boolean(data.limited)}
    // Keep the response inside the panel bridge's size limit.
    return {title:s.title,bot:s.bot,limited:Boolean(data.limited),items,
      messages:messages.slice(-24).map(m=>({role:m.role,text:m.text.slice(0,3200),short:m.text.length>3200})),trimmed:messages.length>24}
  }
  orca.panels.handle('sessions.read',({id})=>readSession(id,true))
  orca.panels.handle('sessions.scan',({id})=>readSession(id,false))
  orca.panels.handle('sessions.open',async ({id})=>{
    const session=sessionId(id)
    if(!session) throw new Error('无效的 Session ID')
    const location=await read('agent','show','orca_session_id:'+session).catch(error=>{
      if(error.cause==='agent_unknown') throw new Error('本机 Orca 找不到这个 Session。')
      throw error
    })
    if(location.kind==='terminal'){
      const place=location.places.find(p=>(!p.hostId||p.hostId==='local') && p.worktreeId && p.paneKey)
      if(!place) throw new Error('Orca 找不到这个 Session 的原终端。')
      const selector=place.worktreeId.startsWith('folder:')?place.worktreeId:'id:'+place.worktreeId
      const {terminals}=await read('terminal','list','--worktree',selector)
      const terminal=terminals.find(t=>t.tabId+':'+t.leafId===place.paneKey)
      if(!terminal) throw new Error('原终端已关闭。')
      await read('terminal','switch','--terminal',terminal.handle)
      return {opened:true}
    }

    // The installed desktop client routes the same reveal operation Orca uses for existing chats.
    let client
    try { client=await getClient() }
    catch { throw new Error('当前 Orca 版本未提供原生 Session 定位。') }
    const {result}=await client.call('agentSession.reveal',{sessionId:session})
    if(!result?.ok || result.sessionId!==session) throw new Error(result?.refusal?.message || 'Orca 无法打开这个 Session。')
    const workspaceId=result.workspaceId
    const {result:tabs}=await client.call('session.tabs.list',{worktree:workspaceId})
    const tab=tabs.tabs.find(t=>t.type==='agent-session' && t.sessionId===session)
    if(!tab)throw new Error('Orca 没有返回这个 Session 的标签页。')
    const current=()=>orca.host.call('workspace.readContext',{})
    if((await current())?.workspaceId!==workspaceId){
      await orca.host.call('workspace.open',{workspaceId})
      for(let pass=0;(await current())?.workspaceId!==workspaceId;pass++){
        if(pass===19)throw new Error('Orca 尚未切到 Session 所在的工作区。')
        await delay(100)
      }
    }
    await client.call('session.tabs.activate',{worktree:workspaceId,tabId:tab.id,navigation:'host'})
    return {opened:true}
  })
  return id=>readSession(id,false)
}

export async function taskSessions(read,run) {
  const {messages,count}=await read('orchestration','inbox','--run',run,'--limit','300','--full')
  const bindings = [], dispatchers = []
  for(const m of messages){
    const id=sessionId(['question','dispatch','handoff'].includes(m.type)?m.to_handle:m.from_handle)
    let payload
    try {payload=typeof m.payload==='string'?JSON.parse(m.payload):m.payload} catch {}
    const task=String(payload?.taskId || m.task_id || field(m.body||'','Task ID')).match(/^task_[\w-]+/)?.[0]
    const sender=sessionId(m.from_handle)
    if(task && sender && id && sender!==id && ['question','dispatch','handoff'].includes(m.type)
      && !dispatchers.some(d=>d.task===task && d.id===sender))dispatchers.push({task,id:sender})
    if(!task||!id||bindings.some(b=>b.task===task&&b.id===id))continue
    bindings.push({task,id,title:m.subject || id})
  }
  return {bindings,dispatchers,limited:count>messages.length || messages.length===300}
}
