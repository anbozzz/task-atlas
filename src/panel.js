'use strict'
const $ = id => document.getElementById(id)
const icons = {
  tray:'M3 9V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v3M3 12h5l2 3h4l2-3h5v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  refresh:'M20 7v5h-5M19 11a7 7 0 1 0-2 6', all:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  file:'M6 3h8l5 5v13H6zM14 3v6h5M9 14h7M9 17h5', photo:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.1', link:'M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2',
  search:'M15 15l5 5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0', source:'M5 19V7m0 4h9a4 4 0 0 0 4-4V4m-4 4 4-4 4 4',
  chat:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z M7 9h10 M7 13h6'
}
function el(tag, cls, txt) {
  const node=document.createElement(tag)
  if(cls) node.className=cls
  if(txt!=null) node.textContent=txt
  return node
}
function icon(name) {
  const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg'), p=document.createElementNS(ns,'path')
  svg.setAttribute('class','symbol'); svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true')
  p.setAttribute('d',icons[name]); svg.append(p); return svg
}
function btn(cls, text, action, pressed) {
  const b=el('button',cls,text); b.onclick=action
  if(pressed!==undefined) b.setAttribute('aria-pressed',String(pressed))
  return b
}
const state={ view:'library', owner:'全部', search:'', kind:'全部', run:'', focus:'', rows:[], gates:[], pending:false, taskError:'', gateError:'', error:'', loading:false, data:null }
let taskRequest=0
let libraryControls
function feedback(){
  const node=$('feedback'); node.replaceChildren()
  for(const text of [state.error,...(state.data?.warnings||[])].filter(Boolean)) node.append(el('p','alert',text))
}
async function refresh(fresh=false) {
  if(state.loading)return
  state.loading=true; state.error=''; $('refresh').disabled=true; feedback()
  try{
    const data=await orca.plugin.request('board.load',{fresh},{timeoutMs:90000})
    state.data=data
    syncWorkspace(false)
    if(!data.runs.some(r=>r.id===state.run)) state.run=data.runs[0]?.id||''
    if(state.view==='progress') await loadTasks(state.run,state.focus)
    else if(state.view==='discovery')await showDiscovery(true)
    else {discoveryState.data=null;discoveryState.items.clear()}
  }catch(err){state.error='无法读取本机记录。'+String(err.message||err)}
  finally{
    state.loading=false; $('refresh').disabled=false;feedback()
    if(state.view==='library')render()
  }
}
async function loadTasks(run, focus='') {
  const token=++taskRequest
  const rows=state.data.tasks.filter(task=>task.run===run)
  const links=rows.flatMap(task=>task.sessions.map(session=>({...session,task:task.id})))
  Object.assign(state,{view:'progress',run,focus,pending:true,rows,gates:[],links,linkWarning:'',taskError:'',gateError:''})
  window.scrollTo(0,0)
  render()
  try{
    if(!run || state.data.runs.find(r=>r.id===run)?.logsOnly)return
    const [tasks,gates,links]=await Promise.allSettled([orca.plugin.request('board.tasks',{run}),orca.plugin.request('board.gates',{run}),orca.plugin.request('sessions.taskLinks',{run})])
    if(token!==taskRequest)return
    const loadedLinks=links.status==='fulfilled'?links.value.bindings:[]
    for(const link of loadedLinks)if(!state.links.some(l=>l.task===link.task&&l.id===link.id))state.links.push(link)
    state.linkWarning=links.status==='rejected'?'Session 关联暂不可刷新':links.value.limited?'仅显示回执和近期交接记录中的 Session':''
    for(const it of state.data.items.filter(it=>it.run===run && it.task && it.session)){
      if(!state.links.some(l=>l.task===it.task&&l.id===it.session))state.links.push({id:it.session,task:it.task,title:it.bot+' · '+it.title})
    }
    if(tasks.status==='fulfilled')state.rows=tasks.value
    else state.taskError='Task 读取失败：'+String(tasks.reason?.message||tasks.reason)
    if(gates.status==='fulfilled')state.gates=gates.value
    else state.gateError='待决定项读取失败，请刷新重试'
  }finally{
    if(token===taskRequest && state.view==='progress'){
      state.pending=false;render()
      if(focus)$('area').querySelector('details.task[open]')?.scrollIntoView({block:'nearest'})
    }
  }
}
const receiptTypes={receipt:'回执',change:'改动文件',brief:'派单',index:'索引',indexed:'索引收录',artifact:'交付物',amendment:'变更',clarification:'澄清',record:'记录',mention:'Session 提及'}
const statusText={ready:'待派发',pending:'待开始',queued:'排队中',blocked:'受阻',running:'进行中',dispatched:'已派发',completed:'已完成',failed:'失败',cancelled:'已取消',canceled:'已取消'}
async function openItem(it){
  try{if(it.url)await orca.shell.openExternal(it.url);else await orca.plugin.request('board.open',it.type==='mention'?{id:it.id,session:it.session}:{id:it.id})}
  catch(err){state.error='打开失败：'+String(err.message||err);feedback()}
}
function record(it,jump=true){
  const row=el('article','record'), open=btn('open','',()=>openItem(it))
  const type=it.url?'link':it.kind==='图片'?'photo':'file', tile=el('span','type '+type)
  tile.append(icon(type)); const cap=el('span','caption')
  cap.append(el('span','name',it.url&&it.type==='mention'&&new URL(it.url).hostname===it.title?(it.source+' · 网页链接'):it.title),el('span','sub',[it.project,it.bot+(it.inferred?'（据角色）':''),receiptTypes[it.type],it.stamp?new Date(it.stamp).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'}):'',it.older?'历史版本':it.latestRevision?'最新登记':'',it.available?'':it.unlocated?'路径待定位':'文件缺失'].filter(Boolean).join(' · ')))
  const objective=state.data?.runs.find(r=>r.id===it.run)?.objective
  if(objective && jump){const line=el('span','sourceTitle',objective);line.title=objective;cap.append(line)}
  if(output(it)&&it.verdict){
    const evidence=it.verdict==='PASS'?'本版已验收':it.verdict==='FAIL'?'本版验收未通过':'无本版验收记录'
    const tag=el('span','badge '+(it.verdict==='PASS'?'pass':''),evidence)
    if(it.review)tag.title=it.review
    cap.append(tag)
  }
  open.title=it.url||it.file||it.source;open.disabled=!it.available;open.append(tile,cap);row.append(open)
  const session=it.session||it.relatedSession
  if(session)row.append(sessionButton(session,it.source||it.title,it.session?'打开 Session':'关联 Session'))
  if(it.review){
    const proof=state.data.items.find(r=>r.type==='receipt' && r.run===it.run && r.project===it.project && r.source===it.review)
    if(proof)row.append(btn('inlineBtn','验收记录',()=>openItem(proof)))
  }
  if(jump){const name=it.task?'定位 Task':'查看 Run',b=btn('icon muted','',()=>loadTasks(it.run,it.task));b.title=name;b.setAttribute('aria-label',name+' · '+it.title);b.append(icon('source'));row.append(b)}
  return row
}
function groupTitle(name,total){const box=el('div','title');box.append(el('h2','',name),el('span','count',String(total)));return box}
function details(title,open=false){const d=el('details','extras');d.open=open;d.append(el('summary','',title));return d}
function reportOutput(it){
  return it.type==='receipt' && (/^\d+[a-z]?-(?:s1-research|s2-doc_reviewer|s5-verifier)-receipt-/i.test(it.source)||/报告/.test(it.title))
}
function output(it){return it.type==='artifact'||it.type==='indexed'}
const internalPath=/(?:^|[\\/])(?:harness-logs[\\/]|\.orca-harness-state\.json$|README\.md$|\d+[a-z]?-s\d+-[^/]+-(?:brief|receipt)-)/i
const deliveryKinds=[['全部','全部类型'],['文件','文档与文件'],['图片','图片'],['链接','链接']]
let pageSize=3, taskPage=4
const closed=t=>['completed','failed','cancelled','canceled'].includes(t.status)
function drawResults(host){
  const {items,tasks,runs}=state.data, owner=state.owner, term=state.search.trim().toLowerCase()
  const mine=it=>owner==='全部'||it.bot===owner
  const names=new Map(runs.map(r=>[r.id,r.objective]))
  function match(...values){return !term||values.some(v=>v?.toLowerCase().includes(term))}
  const belongs=t=>owner==='全部'||t.people.includes(owner)||t.planners.includes(owner)
  const recordsByTask=new Map()
  for(const item of items){
    const key=item.run+'/'+item.task
    if(!recordsByTask.has(key))recordsByTask.set(key,[])
    recordsByTask.get(key).push(item)
  }
  const relevant=tasks.filter(t=>belongs(t)&&match(t.id,t.run,t.title,names.get(t.run),...t.people,...(recordsByTask.get(t.run+'/'+t.id)||[]).map(i=>i.title)))
  const taskKeys=new Set(tasks.filter(belongs).map(t=>t.run+'/'+t.id))
  const files=items.filter(i=>(mine(i)||taskKeys.has(i.run+'/'+i.task))&&(output(i)||reportOutput(i))&&!i.older&&match(i.title,i.project,names.get(i.run),i.bot)).sort((a,b)=>b.stamp-a.stamp)
  const reports=items.filter(i=>mine(i)&&i.type==='receipt'&&!reportOutput(i)&&match(i.title,i.project,names.get(i.run))).sort((a,b)=>b.stamp-a.stamp)
  host.replaceChildren()
  const title=owner==='全部'?'全部 Task':owner+' 的 Task'
  const heading=groupTitle(title,relevant.length)
  const toFiles=btn('inlineBtn','交付 '+files.length+' ↓',()=>host.querySelector('.deliveries').scrollIntoView({block:'start'}))
  heading.append(toFiles);host.append(heading)
  const picks=el('div','filters')
  const fallback=owner!=='全部' && !term && !relevant.length
  if(fallback){
    host.append(el('p','muted','这个 Bot 暂无关联 Task。'))
    const overview=groupTitle('全部 Bot 的 Task',tasks.length)
    overview.append(btn('inlineBtn','查看全部 ›',()=>chooseOwner('全部')))
    host.append(overview)
  }
  const visible=fallback?tasks:relevant
  const phases=[['open','未完成',visible.filter(t=>!closed(t))],['closed','已结束',visible.filter(closed)]]
  const phase=state.phase || (phases[0][2].length?'open':'closed')
  for(const [key,label,list] of phases)picks.append(btn('chip',label+' '+list.length,()=>{state.phase=key;taskPage=4;drawResults(host)},key===phase))
  host.append(picks)
  const rows=phases.find(p=>p[0]===phase)[2]
  const shortlist=rows.slice(0,taskPage)
  for(const run of [...new Set(shortlist.map(t=>t.run))]){
    const group=el('section','work'),header=el('div','goalhead')
    const name=btn('goalname','Run · '+(names.get(run)||run),()=>loadTasks(run));name.title='查看 Run 的全部 Task'
    header.append(name);group.append(header)
    for(const t of shortlist.filter(t=>t.run===run)){
      const outputs=(recordsByTask.get(run+'/'+t.id)||[]).filter(i=>(output(i)||reportOutput(i))&&!i.older)
      const row=btn('taskline','',()=>loadTasks(run,t.id))
      const tag=el('span','phase '+(t.status==='blocked'||t.status==='failed'?'attention':t.status==='completed'?'done':''),
        t.sessions.length&&['ready','pending'].includes(t.status)?'已交接':statusText[t.status]||t.status)
      const caption=el('span','taskname',t.title)
      if(owner!=='全部' && t.planners.includes(owner))caption.append(el('small','sub','由'+owner+'安排'))
      row.append(tag,caption,el('span','chev','›'))
      group.append(row)
      for(const i of outputs.slice(0,2)){const link=btn('taskfile','↳ '+i.title,()=>openItem(i));link.disabled=!i.available;group.append(link)}
      if(t.sessions.length===1){
        const session=t.sessions[0]
        group.append(sessionButton(session.id,session.title,'打开 Session','inlineBtn tasklink'))
      }else if(t.sessions.length>1){
        group.append(btn('inlineBtn tasklink',t.sessions.length+' 个 Session ›',()=>loadTasks(run,t.id)))
      }
    }
    host.append(group)
  }
  if(!rows.length)host.append(el('p','empty',term?'没有匹配的 Task。':'当前没有'+(phase==='open'?'未完成':'已结束')+'的 Task。'))
  if(rows.length>taskPage)host.append(btn('more','查看其余 '+(rows.length-taskPage)+' 个 Task',()=>{taskPage+=20;drawResults(host)}))
  const known=new Set(items.filter(mine).filter(output).map(i=>i.file||i.url))
  const shared=(state.data.shared||[]).filter(i=>{
    const key=i.file||i.url
    if(!mine(i)||!i.available||internalPath.test(key)||!match(i.title,i.bot,i.source)||known.has(key))return false
    if(i.url && ['localhost','127.0.0.1','[::1]'].includes(new URL(i.url).hostname) && new URL(i.url).hostname===i.title)return false
    known.add(key);return true
  })
  const deliveries=el('section','deliveries')
  const filters=el('div','filters'), listing=el('div')
  filters.setAttribute('role','group');filters.setAttribute('aria-label','交付类型')
  const old=items.filter(i=>(mine(i)||taskKeys.has(i.run+'/'+i.task))&&output(i)&&i.older&&match(i.title,i.project,names.get(i.run)))
  function drawDeliveries(){
    const matchesKind=i=>state.kind==='全部'||i.kind===state.kind
    const outputs=files.filter(matchesKind), mentions=shared.filter(matchesKind)
    listing.replaceChildren()
    for(const i of outputs.slice(0,pageSize))listing.append(record(i))
    if(!outputs.length)listing.append(el('p','empty',term||state.kind!=='全部'?'没有匹配的登记交付。':'还没有登记交付。'))
    if(outputs.length>pageSize)listing.append(btn('more','更多交付物',()=>{pageSize+=15;drawDeliveries()}))
    if(mentions.length){
      listing.append(groupTitle('最近在 Session 中分享',mentions.length))
      for(const i of mentions.slice(0,pageSize))listing.append(record(i,false))
      if(mentions.length>pageSize)listing.append(btn('more','更多分享',()=>{pageSize+=15;drawDeliveries()}))
    }
    for(const [label,records] of [['工作报告',reports],['历史版本',old]]){
      const matches=records.filter(matchesKind)
      if(!matches.length)continue
      const drawer=details(label+' · '+matches.length)
      drawer.ontoggle=()=>{if(drawer.open && drawer.children.length===1)for(const i of matches)drawer.append(record(i))}
      listing.append(drawer)
    }
  }
  for(const [key,label] of deliveryKinds){
    filters.append(btn('chip',label,event=>{
      state.kind=key;pageSize=3
      for(const button of filters.children)button.setAttribute('aria-pressed',String(button===event.currentTarget))
      drawDeliveries()
    },state.kind===key))
  }
  deliveries.append(groupTitle(owner==='全部'?'交付物':owner+' 相关的交付',files.length),filters,listing)
  deliveries.append(btn('inlineBtn','从 Session 找文件和链接',()=>{discoveryState.filter=state.search;showDiscovery()}))
  host.append(deliveries);drawDeliveries()
}
function chooseOwner(owner){
  Object.assign(state,{owner,view:'library',phase:'',search:'',focus:''})
  pageSize=3;taskPage=4;render()
}
let chatSearch={query:'',hits:[],pending:false,error:'',limited:false}, chatTimer
function searchChats(text){
  const query=text.trim().slice(0,240)
  if(chatSearch.query===query)return
  clearTimeout(chatTimer)
  const pending={query,hits:[],pending:Boolean(query),error:'',limited:false}
  chatSearch=pending
  if(!query)return
  chatTimer=setTimeout(async ()=>{
    try{
      const result=await orca.plugin.request('chats.search',{query})
      pending.hits=result.chats
      pending.limited=result.limited
    }catch{pending.error='Orca 的正文索引暂不可用。'}
    finally{
      pending.pending=false
      if(chatSearch===pending && state.view==='library')render()
    }
  },180)
}
let chatLimit=6
function showChats(host){
  const term=state.search.trim().slice(0,240).toLowerCase()
  const indexed=chatSearch.hits
  const byId=new Map(indexed.map(chat=>[chat.id,chat]))
  const local=state.data?.chats||[]
  const matchesTitle=chat=>[chat.title,chat.bot,chat.project,chat.id].some(value=>value?.toLowerCase().includes(term))
  const rows=local.filter(chat=>term?matchesTitle(chat):state.chatOnly).map(chat=>({...chat,...byId.get(chat.id)}))
  const seen=new Set(rows.map(chat=>chat.id))
  for(const chat of indexed)if(!seen.has(chat.id))rows.push(chat)
  const filterBot=state.owner!=='全部' && (!term||state.chatCurrentBot)
  const scoped=filterBot?rows.filter(chat=>chat.bot===state.owner):rows
  const section=el('section','chatResults')
  const heading=groupTitle('Chat',scoped.length)
  if(state.owner!=='全部' && term)heading.append(btn('chip','仅当前 Bot',()=>{
    state.chatCurrentBot=!state.chatCurrentBot;chatLimit=6;render()
    host.querySelector('.title button')?.focus()
  },!!state.chatCurrentBot))
  section.append(heading)
  if(chatSearch.pending)section.append(el('p','muted','正在搜索 Chat 正文…'))
  if(chatSearch.error)section.append(el('p','alert',chatSearch.error))
  if(!scoped.length && !chatSearch.pending){
    section.append(el('p','empty',state.loading?'正在读取本机 Chat…':term?'没有匹配的 Chat。':'当前没有可显示的 Chat。'))
  }
  for(const chat of scoped.slice(0,chatLimit)){
    const row=el('article','chatCard')
    const tile=el('span','type chat');tile.append(icon('chat'))
    const text=el('div','sessionName')
    const title=chat.title.replace(/^your owner's agent:\s*/i,'')
    text.append(el('span','name',title))
    const meta=chat.bot||chat.project
    if(meta)text.append(el('small','sub',meta))
    if(chat.snippet){
      const snippet=el('p','chatSnippet')
      for(const [index,part] of chat.snippet.split(/\[\[([^\]]+)\]\]/).entries()){
        snippet.append(index%2?el('mark','',part):document.createTextNode(part))
      }
      text.append(snippet)
    }
    row.append(tile,text,sessionButton(chat.id,title,'打开 Chat'))
    section.append(row)
  }
  if(scoped.length>chatLimit)section.append(btn('more','更多 Chat',()=>{chatLimit+=12;render()}))
  if(chatSearch.limited)section.append(el('p','muted','正文索引还有更多结果。可输入更具体的关键词。'))
  host.append(section)
}
function library(host){
  if(!libraryControls){
    const section=el('section','section'),grid=el('div','roster')
    const search=el('label','search'),input=el('input')
    input.type='search';input.placeholder='搜索 Chat、Run、Task 或交付物'
    input.setAttribute('aria-label',input.placeholder)
    input.oninput=()=>{
      state.search=input.value;pageSize=3;taskPage=4;chatLimit=6
      searchChats(state.search);render()
    }
    const mode=el('div','libraryModes'),chats=el('div'),results=el('div')
    search.append(icon('search'),input);section.append(grid,search,mode,chats,results)
    libraryControls={section,grid,input,mode,chats,results}
  }
  const {section,grid,input,mode,chats,results}=libraryControls
  if(section.parentNode!==host)host.replaceChildren(section)
  const roster=state.data?.bots||[]
  if(grid.dataset.roster!==JSON.stringify([roster,state.owner])){
    grid.dataset.roster=JSON.stringify([roster,state.owner]);grid.replaceChildren()
    for(const bot of [{name:'全部',avatar:''},...roster]){
    const b=btn('pick','',()=>chooseOwner(bot.name),state.owner===bot.name),a=el('span','avatar')
    if(bot.avatar){const img=el('img');img.alt='';img.src=bot.avatar;a.append(img)}
    else if(bot.name==='全部')a.append(icon('all'));else a.textContent=bot.name.slice(0,1)
    b.append(a,el('span','',bot.name));grid.append(b)
    }
  }
  if(input.value!==state.search)input.value=state.search
  if(chatSearch.query!==state.search.trim().slice(0,240))searchChats(state.search)
  if(mode.dataset.chat!==String(!!state.chatOnly)){
    mode.dataset.chat=String(!!state.chatOnly)
    mode.replaceChildren(...[['工作台',false],['Chat',true]].map(([name,on])=>btn('chip',name,()=>{
      state.chatOnly=on;chatLimit=6;render();mode.querySelector('[aria-pressed="true"]').focus()
    },!!state.chatOnly===on)))
  }
  chats.replaceChildren()
  if(state.chatOnly||state.search.trim())showChats(chats)
  results.hidden=!!state.chatOnly
  if(state.chatOnly)return
  if(state.data)drawResults(results)
  else if(state.loading)results.replaceChildren(el('div','skeleton'),el('div','skeleton short'),el('p','muted','正在读取本机记录…'))
  else results.replaceChildren()
}
function openRunPicker(){
  const dialog=$('runPicker'), input=$('runFilter'), list=$('runChoices')
  const runs=state.data.runs
  function draw(){
    const query=input.value.trim().toLowerCase()
    const matching=runs.filter(run=>[run.objective,run.id].some(value=>value?.toLowerCase().includes(query)))
    if(!query){
      const current=matching.findIndex(run=>run.id===state.run)
      if(current>0)matching.unshift(...matching.splice(current,1))
    }
    list.replaceChildren()
    $('runCount').textContent=matching.length+' 个 Run'
    if(!matching.length)list.append(el('p','empty','没有匹配的 Run。'))
    for(const run of matching){
      const choice=btn('runChoice','',()=>{
        dialog.close()
        if(run.id!==state.run)void loadTasks(run.id)
      })
      const title=el('span','runChoiceTitle',run.objective||run.id)
      choice.append(title,el('small','runChoiceId',run.id))
      if(run.id===state.run){
        choice.setAttribute('aria-current','true')
        choice.append(el('span','runCurrent','当前'))
      }
      list.append(choice)
    }
    list.scrollTop=0
  }
  input.value=''
  input.oninput=draw
  input.onkeydown=event=>{
    if(event.isComposing)return
    if(event.key==='Escape'){
      event.preventDefault()
      dialog.close()
    }else if(event.key==='ArrowDown'){
      event.preventDefault()
      list.querySelector('button')?.focus()
    }else if(event.key==='Enter'){
      event.preventDefault()
      const first=list.querySelector('button')
      if(first && !first.nextElementSibling)first.click()
    }
  }
  draw()
  dialog.showModal()
  input.focus()
}
function progress(host){
  const section=el('section','runPage')
  const run=state.data.runs.find(r=>r.id===state.run)
  const nav=el('nav','runNav')
  const switchRun=btn('guidebtn runSwitch','切换 Run',openRunPicker)
  switchRun.setAttribute('aria-haspopup','dialog')
  nav.append(btn('inlineBtn','‹ 工作台',()=>{
    state.view='library';taskRequest++;render();window.scrollTo(0,0)
  }),switchRun)
  section.append(nav);host.append(section)
  const rows=state.rows,items=state.data.items.filter(i=>i.run===state.run)
  const hero=el('header','runHero')
  const meta=el('div','runMeta')
  meta.append(el('span','','Run'),el('span','runId',state.run))
  hero.append(meta,el('h2','runTitle',run?.objective||state.run))
  if(rows.length){
    const done=rows.filter(r=>r.status==='completed').length
    const stats=el('div','runStats'),meter=el('progress','runMeter')
    meter.max=rows.length;meter.value=done;meter.setAttribute('aria-label','已完成 Task')
    stats.append(el('strong','',done+' / '+rows.length),el('span','','Task 已完成'),meter)
    hero.append(stats)
  }
  const coordinator=state.data.chats.find(chat=>chat.id===run?.coordinator_handle?.replace(/^orca_session_id:/,''))
  if(coordinator)hero.append(sessionButton(coordinator.id,coordinator.title,'打开协调 Chat'))
  section.append(hero)
  for(const gate of state.gates){
    const note=el('aside','decision')
    const heading=el('h3','','待你决定')
    note.append(heading,el('p','',gate.question))
    const task=rows.find(row=>row.id===gate.task)
    if(task)note.append(btn('inlineBtn','查看关联 Task ›',()=>focusTask(task.id)))
    section.append(note)
  }
  if(state.pending)section.append(el('p','muted','正在更新 Run…'))
  if(state.taskError)section.append(el('p','alert',state.taskError))
  if(state.linkWarning)section.append(el('small','',state.linkWarning))
  if(state.gateError)section.append(el('p','alert',state.gateError))
  if(!rows.length && !state.pending && !state.taskError)section.append(el('p','empty','此 Run 暂无已登记的 Task'))
  function focusTask(id){
    const target=[...section.querySelectorAll('details[data-task]')].find(d=>d.dataset.task===id)
    if(!target)return
    target.open=true;state.focus=id
    target.querySelector('summary').focus({preventScroll:true})
    target.scrollIntoView({block:'nearest'})
  }
  const groups=[
    ['受阻与失败',['blocked','failed']],['执行中',['dispatched','running']],['已有 Session 交接',['handoff']],['尚未开始',['ready','pending','queued']],['已完成',['completed']],['其他状态',[]]
  ]
  const handed=new Set((state.links||[]).map(l=>l.task))
  const shown=new Set()
  for(const [title,codes] of groups){
    const phase=r=>handed.has(r.id) && ['ready','pending'].includes(r.status)?'handoff':r.status
    const subset=rows.filter(r=>codes.length?codes.includes(phase(r)):!shown.has(r.id));if(!subset.length)continue
    const lane=el('section','taskLane')
    lane.append(groupTitle(title,subset.length));section.append(lane)
    for(const t of subset){
      shown.add(t.id);const rel=items.filter(i=>i.task===t.id),d=el('details','task taskCard'),summary=el('summary')
      d.dataset.task=t.id
      d.dataset.status=t.status
      d.open=state.focus===t.id;d.ontoggle=()=>{if(d.open)state.focus=t.id;else if(state.focus===t.id)state.focus=''}
      const source=rel.find(i=>['receipt','brief'].includes(i.type)&&i.bot!=='未注明'),owner=t.owner||((source?.bot||'未注明')+(source?.inferred?'（据角色）':''))
      const sessions=state.links.filter(link=>link.task===t.id)
      const products=rel.filter(i=>(output(i)||reportOutput(i))&&!i.older)
      const taskStatus=handed.has(t.id)&&['ready','pending'].includes(t.status)?'已交接':statusText[t.status]||t.status
      const facts=el('div','taskFacts')
      facts.append(el('span','phase',taskStatus))
      if(owner!=='未注明')facts.append(el('span','',owner))
      if(sessions.length)facts.append(el('span','',sessions.length+(sessions.every(s=>s.kind==='chat')?' 个 Chat':' 个 Session')))
      if(products.length)facts.append(el('span','',products.length+' 项交付'))
      summary.append(facts,el('span','taskTitle',t.title),el('span','taskChevron','⌄'))
      d.append(summary)
      const body=el('div','taskBody')
      if(sessions.length){
        const list=el('section','taskSection')
        list.append(el('h3','',sessions.every(link=>link.kind==='chat')?'Chat':'Session'))
        for(const link of sessions){
          const label=link.bot?link.bot+' · '+link.title:link.title
          const row=el('div','sessionRow')
          row.append(el('span','sessionName',label),sessionButton(link.id,label,link.kind==='chat'?'打开 Chat':'打开 Session'))
          list.append(row)
        }
        body.append(list)
      }
      if(products.length){
        const list=el('section','taskSection')
        list.append(el('h3','','交付物'))
        for(const item of products)list.append(record(item,false))
        body.append(list)
      }
      if(t.result)body.append(el('h3','','结果'),el('p','taskResult',t.result))
      if(t.deps.length){
        const deps=el('section','taskSection')
        deps.append(el('h3','','前置 Task'))
        for(const id of t.deps){
          const dependency=rows.find(row=>row.id===id)
          deps.append(dependency?btn('inlineBtn',dependency.title+' ›',()=>focusTask(id)):el('small','',id))
        }
        body.append(deps)
      }
      const history=rel.filter(i=>!products.includes(i))
      if(history.length){const h=details('过程记录 · '+history.length);for(const i of history)h.append(record(i,false));body.append(h)}
      if(!sessions.length&&!rel.length&&!t.result)body.append(el('p','muted','暂无关联的 Session 或交付'))
      d.append(body);lane.append(d)
    }
  }
  const rest=items.filter(i=>!shown.has(i.task))
  if(rest.length){const d=details('工作记录 · '+rest.length,!rows.length);for(const it of rest)d.append(record(it,false));section.append(d)}
}
const discoveryState={data:null,loading:false,error:'',filter:'',undocumented:true,items:new Map(),scanned:new Set(),scanning:false,failed:0,version:0}
let sourceRequest=0
function sessionOwner(s){return s.bot||s.project||'本机 Session'}
function inScope(item){return state.owner==='全部'||item.bot===state.owner}
function sessionLabel(s){return sessionOwner(s)+' · '+s.title}
async function showDiscovery(reset=false){
  state.view='discovery'
  const ds=discoveryState
  if(!state.data || ds.loading || (ds.data&&!reset)){render();return}
  ds.loading=true;ds.error='';render()
  try{
    const data=await orca.plugin.request('sessions.list',undefined,{timeoutMs:120000})
    ds.data=data;ds.version++;ds.scanned.clear();ds.failed=0;ds.items=new Map(data.items.map(i=>[i.id,i]))
  }catch(err){ds.error='Session 列表读取失败：'+(err.message||err)}
  finally{ds.loading=false;render()}
}
function sessionButton(id,title,label='打开 Session',className='inlineBtn sessionButton'){
  const button=btn(className,label,async ()=>{
    button.disabled=true
    const dialog=$('sourceDialog')
    try{
      await orca.plugin.request('sessions.open',{id},{timeoutMs:35000})
      if(dialog.open)dialog.close()
    }catch(err){
      sourceRequest++
      $('sourceTitle').textContent=title||'Session'
      $('sourceBody').replaceChildren(el('p','alert','无法打开 Session。'+(err.message||err)),
        btn('inlineBtn','预览最近对话',()=>previewSession(id,title)))
      if(!dialog.open)dialog.showModal()
      dialog.scrollTop=0
    }finally{button.disabled=false}
  })
  button.title=title
  button.setAttribute('aria-label',label+' · '+title)
  return button
}
async function previewSession(id,title){
  const dialog=$('sourceDialog'),body=$('sourceBody'),token=++sourceRequest
  const ds=discoveryState,version=ds.version
  if(!dialog.open)dialog.showModal()
  $('sourceTitle').textContent=title||'Session'
  body.replaceChildren(sessionButton(id,title),el('p','muted','正在读取最近对话…'))
  dialog.scrollTop=0
  try{
    const reply=await orca.plugin.request('sessions.read',{id})
    if(token!==sourceRequest||!dialog.open)return
    if(version===ds.version)for(const it of reply.items)ds.items.set(it.id,it)
    body.replaceChildren(sessionButton(id,title))
    if(reply.title!==id)$('sourceTitle').textContent=reply.title
    if(reply.items.length){body.append(groupTitle('回复中提到',reply.items.length));for(const it of reply.items)body.append(record(it,false))}
    body.append(groupTitle('最近对话',reply.messages.length))
    if(reply.limited||reply.trimmed)body.append(el('small','','显示最近的对话片段。'))
    for(const m of reply.messages.slice().reverse()){
      body.append(el('b','',m.role==='assistant'?(reply.bot||'助手'):'用户'),el('p','bubble',m.text+(m.short?'…':'')))
    }
    if(!reply.messages.length)body.append(el('p','empty','最近记录中没有可展示的对话正文。'))
    if(state.view==='discovery')render()
  }catch(err){if(token===sourceRequest)body.append(el('p','alert','Session 预览读取失败：'+(err.message||err)))}
}
async function scanSessions(sessions){
  const ds=discoveryState
  if(ds.scanning)return
  ds.scanning=true;ds.failed=0
  const version=ds.version
  render()
  try{
    for(let i=0;i<sessions.length;i+=3){
      const batch=sessions.slice(i,i+3)
      await Promise.all(batch.map(async s=>{
        try {
          const reply=await orca.plugin.request('sessions.scan',{id:s.id})
          if(ds.version!==version)return
          for(const it of reply.items)ds.items.set(it.id,it)
          ds.scanned.add(s.id)
        } catch {if(ds.version===version)ds.failed++}
      }))
      if(ds.version!==version)break
    }
  }finally{ds.scanning=false;if(state.view==='discovery')render()}
}
function discovery(host){
  const ds=discoveryState
  host.append(btn('inlineBtn','‹ 返回 Task 和交付',()=>{state.view='library';render()}),el('h2','','从 Session 找文件和链接'))

  if(ds.loading)host.append(el('p','empty','正在读取 Session…'))
  if(ds.error)host.append(el('p','alert',ds.error))
  if(!ds.data)return
  const pending=ds.data.sessions.filter(s=>inScope(s)&&!ds.scanned.has(s.id))
  const next=pending.slice(0,12)
  const scan=btn('guidebtn',ds.scanning?'查找中…':next.length?'再查 '+next.length+' 个 Session':'Session 已查完',()=>scanSessions(next))
  scan.disabled=ds.scanning||ds.loading||!next.length;host.append(scan)
  if(ds.failed)host.append(el('small','alert',ds.failed+' 个 Session 暂不可读，可重试。'))
  for(const text of ds.data.warnings)host.append(el('p','alert',text))
  const label=el('label','search'),input=el('input');input.type='search';input.placeholder='输入文件名、项目名或聊天关键词';input.setAttribute('aria-label','搜索聊天或文件');input.value=ds.filter
  const list=el('div'), known=new Set(state.data.items.filter(output).map(it=>it.file||it.url))
  const opt=el('label','switch'), check=el('input');check.type='checkbox';check.checked=ds.undocumented
  opt.append(check,'只看交付清单里没有的');check.onchange=()=>{ds.undocumented=check.checked;fill()}
  function fill(){
    const term=ds.filter.trim().toLowerCase()
    if(!term){list.replaceChildren(el('p','muted','输入文件名、项目名或聊天里的关键词。'));return}

    const candidates=[...ds.items.values()].filter(i=>(ds.showInternal||!internalPath.test(i.file||i.title||''))&&(!ds.undocumented||!known.has(i.file||i.url))&&inScope(i)&&[i.title,i.source,i.bot,i.file,i.url].some(x=>x?.toLowerCase().includes(term)))
    const sessions=ds.data.sessions.filter(s=>inScope(s)&&sessionLabel(s).toLowerCase().includes(term))
    list.replaceChildren()
    list.append(groupTitle('Session 中提到的文件和链接',candidates.length))
    if(!candidates.length)list.append(el('p','empty','暂时没有找到相关文件或链接。'))
    for(const it of candidates)list.append(record(it,false))
    list.append(groupTitle('匹配的 Session',sessions.length))
    for(const s of sessions){
      const wrap=el('div','record')
      const caption=el('div','sessionName')
      caption.append(el('span','name',s.title),el('small','sub',sessionOwner(s)))
      wrap.append(caption,sessionButton(s.id,s.title),btn('inlineBtn','预览',()=>previewSession(s.id,s.title)))
      list.append(wrap)
    }
  }
  label.append(icon('search'),input);input.oninput=()=>{ds.filter=input.value;fill()}
  if(state.owner!=='全部')host.append(btn('chip',state.owner+' ×',()=>{state.owner='全部';render()},true))
  const detail=details('搜索范围');const show=el('input');show.type='checkbox';show.checked=!!ds.showInternal
  const internal=el('label','switch');internal.append(show,'包含过程文件');show.onchange=()=>{ds.showInternal=show.checked;fill()}
  detail.append(opt,internal,scan);host.append(label,list,detail);fill()
}

function render(){
  const a=$('area')
  if(state.view!=='progress' && $('runPicker').open)$('runPicker').close()
  if(state.view==='library'){library(a);return}
  a.replaceChildren()
  if(state.data)(state.view==='discovery'?discovery:progress)(a)
}
$('brand').append(icon('tray'));$('refresh').append(icon('refresh'));$('refresh').onclick=()=>refresh(true)
$('guide').onclick=()=>$('guideDialog').showModal()
$('sourceDialog').addEventListener('close',()=>{sourceRequest++})
let contextId='', appliedContext=null
function syncWorkspace(redraw=true){
  if(!state.data || contextId===appliedContext)return
  const owner=state.data.scope[contextId] || '全部'
  appliedContext=contextId
  if(redraw)chooseOwner(owner)
  else state.owner=owner
}
orca.on('workspace.changed',({context})=>{contextId=context?.workspaceId||'';syncWorkspace()})
void refresh();render()
