import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { localClient, mentions, sessionId, sessionReader, taskSessions } from './sessions.mjs'
import { collect, field, within } from './records.mjs'

const exec = promisify(execFile)
const cli = process.env.ORCA_CLI_COMMAND || '/Applications/Orca.app/Contents/Resources/bin/orca'
async function read(...args) {
  const { stdout } = await exec(cli, [...args, '--environment', 'local', '--json'], { timeout: 20000, maxBuffer: 24 * 1024 * 1024 })
    .catch(error => {
      if (error.stdout) return {stdout:error.stdout}
      throw new Error('Orca 暂时没有响应，请重试。')
    })
  const reply = JSON.parse(stdout)
  if (!reply.ok) throw new Error(reply.error?.message || '无法读取 Orca', {cause:reply.error?.code})
  return reply.result
}
async function listRuns(request) {
  const runs = []
  let cursor
  do {
    const page = await request('orchestration.runList',{limit:100,cursor},['orchestration','run-list','--full','--limit','100',...(cursor?['--cursor',cursor]:[])])
    runs.push(...page.runs.map(({id,objective,coordinator_handle,updated_at})=>({id,objective:objective?.slice(0,360)||id,coordinator_handle,updated_at})))
    cursor = page.nextCursor
  } while (cursor)
  return runs
}
// The CLI exposes Bot IDs and names; avatar choices live in each local Bot profile.
async function botProfiles(request) {
  const { bots } = await request('bots.roster',{},['bot','list'])
  const home = path.join(os.homedir(), '.orca', 'bots')
  const assets = path.resolve(path.dirname(cli), '../app.asar.unpacked/out/renderer/assets')
  const [folders, names] = await Promise.all([
    readdir(home, {withFileTypes: true}).catch(() => []),
    readdir(assets).catch(() => [])
  ])
  const profiles = new Map(), paths=new Map()
  for (const dir of folders.filter(d => d.isDirectory())) {
    try {
      const profile = JSON.parse(await readFile(path.join(home, dir.name, 'bot.json'), 'utf8'))
      paths.set(profile.id,path.join(home,dir.name))
      const mascot = /^mascot:([A-Z][0-9]+)$/.exec(profile.avatar)?.[1]
      const file = mascot && names.find(n => n.startsWith(mascot + '-') && n.endsWith('.webp') && !/-(rim|cut)-/.test(n))
      if (file) profiles.set(profile.id, 'data:image/webp;base64,' + (await readFile(path.join(assets,file))).toString('base64'))
    } catch { /* Missing profiles still appear under the CLI name. */ }
  }
  return bots.map(b => ({id:b.id,name:b.name, folder:paths.get(b.id)||'', avatar:profiles.get(b.id) || ''}))
}
async function readTasks(request,run) {
    if (!/^run_[\w-]+$/.test(run)) throw new Error('无效的 Run ID')
    const rows = (await request('orchestration.taskList',{run},['orchestration','task-list','--run',run,'--full'])).tasks
    return rows.map(it => ({
      id: it.id, title: it.task_title || it.display_name || it.id, status: it.status,
      deps: Array.isArray(it.deps) ? it.deps : JSON.parse(it.deps || '[]'),
      owner: field(it.spec || '', 'Bot'), result: (it.result || '').slice(0, 300)
    }))
}

export default function activate(orca) {
  let client
  const getClient=()=>client??=localClient(cli)
  // Keep the CLI as a compatibility fallback when a packaged client or method changes.
  async function request(method,params,args){
    const runtime=await getClient().catch(()=>null)
    if(runtime){
      try { return (await runtime.call(method,params)).result }
      catch(error){if(!['method_not_found','invalid_argument','incompatible_runtime'].includes(error.code))throw error}
    }
    return read(...args)
  }
  const listChats=bot=>request('bots.chats',{botId:bot.id,all:true},['bot','chats','--bot',bot.name,'--all'])
  const readLinks=run=>taskSessions((...args)=>request('orchestration.inbox',{run,limit:300},args),run)
  let files = new Map(), localRoots = [], localBots = []
  let snapshot, updatedAt=0, loading
  async function load({fresh=false}={}) {
    if(!fresh && snapshot && Date.now()-updatedAt<15000)return snapshot
    if (!loading) loading=loadBoard().then(data=>{snapshot=data;updatedAt=Date.now();return data}).finally(()=>{loading=null})
    return loading
  }
  const restoreMentions=sessionReader(orca,read,async ()=>{
    if(!snapshot)await load()
    return {files,roots:localRoots,bots:localBots}
  },getClient,listChats)
  orca.panels.handle('sessions.taskLinks', async ({run}) => {
    if (!/^run_[\w-]+$/.test(run)) throw new Error('无效的 Run')
    return readLinks(run)
  })
  async function loadBoard() {
    let botWarning
    const [runs, trees, repos, bots, workspaces, agents] = await Promise.all([
      listRuns(request), request('worktree.list',{limit:10000},['worktree','list','--limit','10000']),
      request('repo.list',undefined,['repo','list']), botProfiles(request).catch(()=>{botWarning='本机 Bot 名单暂不可读，已保留项目记录。';return []}),
      Promise.resolve(orca.host?.call('workspace.list',{})).then(r=>r?.workspaces||[]).catch(()=>[]),
      request('agent.list',{},['agent','list']).then(r=>r.agents).catch(()=>[])
    ])
    const roots = [...trees.worktrees, ...repos.repos].filter(row => (!row.hostId || row.hostId === 'local') && row.path?.startsWith('/')).map(row => row.path)
    localRoots = [...new Set((await Promise.all(roots.map(r=>realpath(r).catch(()=>null)))).filter(Boolean))].sort((a,b)=>b.length-a.length)
    localBots = bots
    const {items, warnings} = await collect(localRoots)
    if(botWarning)warnings.push(botWarning)
    for(const item of items){
      if(item.inferred && !bots.some(b=>b.name===item.bot)) item.bot='角色 · '+item.bot
    }
    if (trees.truncated) warnings.push('工作区列表达到 Orca 返回上限')
    for (const id of new Set(items.map(item => item.run))) {
      if (!runs.some(run => run.id === id)) runs.push({id, objective: id + '（仅有日志）', logsOnly: true})
    }
    const sessionBot=new Map(), sessionTitles=new Map(), scope=new Map(), shared=[], sharedFiles=new Map(), chats=new Map()
    for(const agent of agents){
      const id=sessionId(agent.orcaSessionId)
      if(!id || (agent.hostId && agent.hostId!=='local'))continue
      if(agent.title)sessionTitles.set(id,agent.title)
      if(agent.kind==='chat')chats.set(id,{id,title:agent.title||agent.workspace||id,project:agent.repo||agent.workspace||'',stamp:agent.updatedAt||0})
    }
    await Promise.all(bots.map(async bot=>{
      const space=workspaces.find(w=>w.path===bot.folder && (!w.hostId || w.hostId==='local'))
      if(space)scope.set(space.id,bot.name)
      const result=await listChats(bot).catch(()=>({chats:[]}))
      for(const c of result.chats){
        if(!sessionId(c.id))continue
        sessionBot.set(c.id,bot.name)
        if(c.title)sessionTitles.set(c.id,c.title)
        chats.set(c.id,{...chats.get(c.id),id:c.id,bot:bot.name,title:c.title||chats.get(c.id)?.title||'未命名 Chat',stamp:c.lastActivityAt||0})
        if(c.lastSaid){
          const session={id:c.id,bot:bot.name,title:c.title||bot.name+'的会话',project:'',stamp:c.lastActivityAt||0}
          const recent=await mentions(session,[{role:'assistant',text:c.lastSaid}],localRoots,sharedFiles).catch(()=>[])
          shared.push(...recent)
        }
        const a=agents.find(a=>a.orcaSessionId===c.id && a.worktreeId?.startsWith('folder:'))
        if(a)scope.set(a.worktreeId,bot.name)
      }
    }))
    for(const it of items){
      const author=sessionBot.get(it.session)
      if(author && (it.inferred || it.bot==='未注明')){it.bot=author;it.inferred=false}
    }
    const tasks=[]
    const activeRuns=runs.filter(r=>!r.logsOnly)
    for(let start=0;start<activeRuns.length;start+=4){
      const group=activeRuns.slice(start,start+4)
      const pages=await Promise.allSettled(group.map(async r=>{
        const [rows,mail]=await Promise.all([readTasks(request,r.id),readLinks(r.id).catch(()=>({bindings:[],dispatchers:[]}))])
        return rows.map(t=>{
          const people=new Set([t.owner].filter(Boolean))
          const records=items.filter(it=>it.run===r.id && it.task===t.id)
          const related=new Map(mail.bindings.filter(l=>l.task===t.id).map(l=>[l.id,l.title]))
          for(const it of records){
            if(it.bot!=='未注明' && ['brief','receipt','artifact'].includes(it.type))people.add(it.bot)
            const id=sessionId(it.session)
            if(id && !related.has(id))related.set(id,it.title)
          }
          const sessions=[...related].map(([id,title])=>({id,title:sessionTitles.get(id)||title,bot:sessionBot.get(id)||'',kind:chats.has(id)?'chat':agents.find(a=>a.orcaSessionId===id)?.kind||''}))
          for(const session of sessions)if(session.bot)people.add(session.bot)
          const coordinator=sessionBot.get(sessionId(r.coordinator_handle))
          const planners=new Set(mail.dispatchers.filter(d=>d.task===t.id).map(d=>sessionBot.get(d.id)).filter(Boolean))
          if(coordinator)planners.add(coordinator)
          return {...t,people:[...people],planners:[...planners],sessions,run:r.id}
        })
      }))
      pages.forEach((page,i)=>{
        const run=group[i]
        if(page.status==='rejected'){warnings.push('任务暂不可读 · '+run.objective);return}
        tasks.push(...page.value)
      })
    }
    const byTask=new Map(tasks.map(task=>[task.run+'/'+task.id,task]))
    for(const item of items){
      if(item.session)continue
      const task=byTask.get(item.run+'/'+item.task)
      const related=task?.sessions.filter(s=>s.bot && s.bot===item.bot)
      if(related?.length===1)item.relatedSession=related[0].id
    }
    files = new Map(items.filter(it => it.file && it.available).map(it => [it.id, it]))
    for(const [id,item] of sharedFiles)files.set(id,item)
    return { runs, shared, chats:[...chats.values()].sort((a,b)=>b.stamp-a.stamp), bots:bots.map(({id,folder,...bot})=>bot), scope:Object.fromEntries(scope), tasks, warnings, items: items.map(({root, series, ...it}) => it) }
  }
  orca.panels.handle('board.load', load)
  orca.panels.handle('chats.search', async ({query})=>{
    const term=typeof query==='string'?query.trim().slice(0,240):''
    if(!term)return {chats:[],limited:false}
    const result=await read('search','--query='+term,'--scope','conversation','--limit','40')
    if(!Array.isArray(result.hits))throw new Error('Orca 的正文索引暂不可用。')
    const chats=[]
    const catalog=new Map(snapshot?.chats.map(chat=>[chat.id,chat]))
    for(const hit of result.hits){
      // A provider's transcript ID cannot be used to open a native Orca Chat.
      const id=sessionId(hit.structuredSession?.sessionId)
      if(!id || chats.some(chat=>chat.id===id))continue
      const known=catalog.get(id)
      const project=hit.cwd?path.basename(hit.cwd):''
      chats.push({id,title:known?.title||hit.title||'未命名 Chat',bot:known?.bot||'',project:known?.project||project,
        stamp:known?.stamp||hit.updatedAt||0,snippet:hit.evidence?.snippet?.slice(0,220)||''})
    }
    return {chats,limited:Boolean(result.page?.hasMore || result.truncated?.candidates)}
  })
  orca.panels.handle('board.tasks', ({run})=>readTasks(request,run))
  orca.panels.handle('board.gates', async ({run}) => {
    if (!/^run_[\w-]+$/.test(run)) throw new Error('无效的 Run')
    const { gates } = await request('orchestration.gateList',{run},['orchestration','gate-list','--run',run,'--full'])
    return gates.filter(g => g.status === 'pending').map(g => ({task:g.task_id || '', question:g.question || ''}))
  })
  orca.panels.handle('board.open', async ({id,session}) => {
    if(!snapshot)await load()
    if(!files.has(id) && session)await restoreMentions(session)
    const item = files.get(id)
    if (!item) throw new Error('文件记录已过期，请刷新后重试')
    const file = await realpath(item.file)
    if (file !== item.file || !within(item.root, file) || !(await stat(file)).isFile()) throw new Error('文件位置已变更，请刷新')
    // Quick Look only previews files, including archives and HTML.
    const child = execFile('/usr/bin/qlmanage', ['-p', file], { timeout: 0 })
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
    return {opened: true}
  })
}
