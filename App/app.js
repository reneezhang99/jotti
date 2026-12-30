'use strict'
const $=(s,p=document)=>p.querySelector(s), all=(s,p=document)=>[...p.querySelectorAll(s)]
const main=$('main'),head=$('header'),foot=$('footer'),modal=$('dialog'),files=$('#files')
const bar=document.createElement('div');bar.id='tablebar';foot.before(bar)
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const uuid=()=>crypto.randomUUID(), native=window.webkit?.messageHandlers?.jotti
const db=new Map(), get=id=>db.get(id), items=(kind='note')=>[...db.values()].filter(n=>n.kind===kind&&!n.deleted).sort((a,b)=>b.time-a.time)
let current,doc,title,tab='Notes',range,dirty=false,undo=[],redo=[],lastEdit=0,alarm,toastTimer,drag,callbacks=[],filter='',favOnly=false
function notice(s){$('#toast').textContent=s;clearTimeout(toastTimer);if(!s.includes('failed'))toastTimer=setTimeout(()=>$('#toast').textContent='',3000)}
function send(data){if(native)native.postMessage(data);else if(data.id)localStorage.setItem('jotti.'+data.id,JSON.stringify(data))}
function pinOrder(a,b){return (a.pin||Infinity)-(b.pin||Infinity)||a.id.localeCompare(b.id)}
function pinnedNotes(){return [...db.values()].filter(n=>n.kind==='note'&&n.pin&&!n.archive&&!n.deleted).sort(pinOrder)}
function reorderPins(ids){
 const rows=pinnedNotes(),live=new Map(rows.map(n=>[n.id,n]))
 const order=[...new Set(ids)].filter(id=>live.has(id))
 // Keep pins added on another device while the sheet was open.
 for(const n of rows)if(!order.includes(n.id))order.push(n.id)
 if(order.every((id,i)=>rows[i].id===id))return
 flush()
 order.forEach((id,i)=>{
  const n=live.get(id)
  if(n.pin===i+1)return
  n.pin=i+1
  delete n.seed
  send(n) // Reordering doesn't change the note's last-edit date.
 })
 pins()
 if(current)sideList();else list()
}
function movePin(id,to){
 const ids=pinnedNotes().map(n=>n.id),from=ids.indexOf(id)
 if(from<0||to<0||to>=ids.length)return
 ids.splice(from,1);ids.splice(to,0,id);reorderPins(ids)
}
function pinOptions(n){
 if(!n.pin||n.archive)return ''
 const rows=pinnedNotes(),i=rows.indexOf(n)
 if(i<0)return ''
 const move=to=>{closeBox();movePin(n.id,to)}
 return (i>0?option('Move up',()=>move(i-1)):'')+(i<rows.length-1?option('Move down',()=>move(i+1)):'')
}
function pinDrag(el,n){
 if(!n?.pin||n.archive||n.deleted)return
 el.draggable=true
 el.ondragstart=e=>{
  drag=n;e.dataTransfer.effectAllowed='move'
  e.dataTransfer.setData('application/x-jotti-pin',n.id)
 }
 el.ondragover=e=>{
  if(!drag||drag===n)return
  e.preventDefault();e.dataTransfer.dropEffect='move'
  el.classList.add('dropPin')
 }
 el.ondragleave=e=>{if(!el.contains(e.relatedTarget))el.classList.remove('dropPin')}
 el.ondragend=()=>{drag=null;for(const row of all('.dropPin'))row.classList.remove('dropPin')}
 el.ondrop=e=>{
  e.preventDefault();el.classList.remove('dropPin')
  if(drag)movePin(drag.id,pinnedNotes().indexOf(n))
  drag=null
 }
}
let lastPins
function pins(){
 const rows=pinnedNotes().map(n=>({id:n.id,title:displayTitle(n)||'Untitled',icon:n.icon}))
 const key=JSON.stringify(rows)
 if(key!==lastPins){send({pins:rows});lastPins=key}
}
function save(n){if(get(n.id))delete n.seed;n.time=Date.now();db.set(n.id,n);send(n);if(n.kind==='note'){pins();if(current)sideList()}}
const noteIcons='🍒 🧸 🪩 🎀 🌷 🐚 🫧 🍓 ☕ 🥐 🍙 🍋 🌙 🪐 🌼 🐈 🐇 🐝 🐬 🦋 🍄 🌿 🪴 🌈 💌 🧵 🪡 🧶 🩰 🧳 🗽 🎧 🎨 📚 🖍️ 🛼 🎡 🧁 🥝 🍑 🦢 ✨ 🥨 🧋 🪷 📸 🛍️ 💫'.split(' ')
function randomNoteIcon(){
 const last=localStorage.lastNoteIcon
 const choices=noteIcons.filter(icon=>icon!==last)
 const icon=choices[Math.floor(Math.random()*choices.length)]
 localStorage.lastNoteIcon=icon
 return icon
}
function make(kind='note',title='',html='',icon=kind==='note'?randomNoteIcon():''){return {id:uuid(),kind,title,html,icon,time:Date.now()}}
function start(rows){
 for(const n of rows)db.set(n.id,n)
 home();pins()
 if(desktop.matches){let first=items().filter(n=>!n.archive).sort((a,b)=>a.pin&&b.pin?pinOrder(a,b):Number(!!b.pin)-Number(!!a.pin))[0];if(first)edit(first)}
}
function merge(rows){
 for(const n of rows){
 if(n.seed&&get(n.id)&&!get(n.id).seed)continue
 if(current?.id===n.id){
 if(n.html===current.html&&n.time===current.time){current.pin=n.pin;continue}
 if(dirty||document.activeElement===doc||document.activeElement===title){
 if(n.html!==current.html){save({...n,id:uuid(),title:n.title+' (other device)',deleted:false});notice('Other device edit kept as a separate copy')}
 continue
 }
 db.set(n.id,n);current=null;n.deleted?home():edit(n)
 }else db.set(n.id,n)
 }
 if(!current&&!modal.open)list();else if(current)sideList()
 pins()
}
function route([action,id]){closeBox();if(action==='new')newNote();else if(action==='quick')quick(get(id));else if(get(id)&&!get(id).deleted)edit(get(id))}
function incoming(q){
 flush()
 for(const [key,v] of Object.entries(q)){
 if([...db.values()].some(n=>n.received?.includes(key)))continue
 let n=get(v.target);if(!n||n.deleted)n=make('note','Shared with Jotti')
 n.received=[...(n.received||[]),key]
 n.html+=v.items.map(s=>/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(s)?gallery([s]):'<div>'+linkify(s)+'</div>').join('')
 save(n);if(current===n)renderDoc()
 }
 if(!current)list();notice('Added shared items')
}
function btn(text,fn,cls='',hint=''){let i=callbacks.push(fn)-1;return '<button class="'+cls+'" data-action="'+i+'" title="'+esc(hint||text)+'" aria-label="'+esc(hint||text)+'">'+text+'</button>'}
const option=(s,f,c='')=>btn(s,f,'option '+c)
document.addEventListener('click',e=>{let b=e.target.closest('button[data-action]');if(b&&!doc?.contains(b)){e.stopPropagation();callbacks[+b.dataset.action]?.(e)}})
function closeBox(){modal.classList.remove('zoom','picking');if(modal.open)modal.close()}
function box(label,body){modal.classList.remove('zoom','picking');remember();modal.innerHTML='<div class="row"><h2 class="grow">'+esc(label)+'</h2>'+btn('×',closeBox,'','Close')+'</div>'+body;if(!modal.open)modal.showModal();modal.scrollTop=0}
modal.onclick=e=>{if(e.target===modal&&e.clientY<modal.getBoundingClientRect().top)closeBox()}
function ask(label,value,fn,placeholder=''){
 box(label,'<input id="answer" placeholder="'+esc(placeholder)+'" value="'+esc(value)+'">'+btn('Done',()=>{let s=$('#answer').value.trim();closeBox();fn(s)},'primary'))
 let a=$('#answer');a.focus();a.select();a.onkeydown=e=>{if(e.key==='Enter')$('button.primary',modal).click()}
}
function phoneState(){
 if(!window.phoneControls)return
 const writing=!!current&&(document.activeElement===doc||document.activeElement===title)
 send({screen:current?'editor':tab,writing,dialog:modal.open,hidden:!!doc?.classList.contains('hideDone'),theme:localStorage.theme})
}
function toggleChecked(){doc.classList.toggle('hideDone');phoneState()}
function phoneSearch(value){
 if(current||!$('#list'))return
 filter=value.toLowerCase();main.scrollTop=0;list()
}
function shareNoteText(){
 flush()
 const copy=temp(current.html);refreshDates(copy)
 for(const el of all('.check,.bullet',copy))el.prepend(el.matches('.bullet')?'• ':el.matches('.done')?'☑ ':'☐ ')
 for(const el of all('a',copy))el.append(' ('+el.href+')')
 for(const el of all('div,p,h2,h3,h4,tr,br',copy))el.after('\n')
 for(const el of all('td',copy))el.after('\t')
 return [[current.icon,displayTitle(current)].filter(Boolean).join(' '),copy.textContent.trim()].filter(Boolean).join('\n\n')
}
if(window.phoneControls){
 document.documentElement.classList.add('ios')
 new MutationObserver(phoneState).observe(modal,{attributes:true,attributeFilter:['open']})
 document.addEventListener('focusin',phoneState)
 document.addEventListener('focusout',()=>queueMicrotask(phoneState))
}
function theme(v){
 localStorage.theme=v
 const root=document.documentElement
 root.dataset.theme=v
 root.style.colorScheme=v==='system'?'light dark':v==='laurel'?'light':v
}
theme(localStorage.theme||'system')
let cloudMessage='Local storage'
function syncStatus(s){cloudMessage=s;if($('#cloud'))$('#cloud').textContent=s}
function settings(){box('Settings','<p>iCloud</p><small id="cloud">'+esc(cloudMessage)+'</small><p>Appearance</p>'+['system','light','dark','laurel'].map(s=>btn(s[0].toUpperCase()+s.slice(1),()=>{theme(s);phoneState();settings()},localStorage.theme===s?'active':'')).join('')+'<p>New sections</p>'+['Expanded','Collapsed'].map(s=>btn(s,()=>{localStorage.fold=s;settings()},(localStorage.fold||'Expanded')===s?'active':'')).join('')+'<hr>'+option('Archived notes',()=>home('Archive'))+option('Recently deleted',()=>home('Trash')))}
function homeIcon(path){
 return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+'</svg>'
}
function phoneHome(){
 document.body.className='phoneHome'
 const isNotes=tab==='Notes'
 const dots=homeIcon('<path stroke-width="3.5" d="M7.5 12h.01M12 12h.01M16.5 12h.01"/>')
 const compose=homeIcon('<path d="M19 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h6M10 14l1-4 9-9 3 3-9 9z"/>')
 const library=homeIcon('<rect x="2" y="4" width="5" height="16" rx="1"/><rect x="9" y="4" width="4" height="16" rx="1"/><path d="M16 5l3-1 4 15-3 1z"/>')
 const search=homeIcon('<circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/>')
 const back=homeIcon('<path stroke-width="2.6" d="M15 4l-8 8 8 8"/>')
 head.innerHTML=btn(isNotes?library:back,()=>home(isNotes?'Library':'Notes'),'',''+(isNotes?'Library':'Notes'))+'<span class="grow"></span>'+btn(dots,()=>box('More',option('Quick add',()=>quick())+option('Archived notes',()=>home('Archive'))+option('Recently deleted',()=>home('Trash'))+option('Settings',settings)),'','More')
 foot.innerHTML='<label class="searchBox">'+search+'<input class="search" aria-label="Search '+esc(tab)+'" type="search" enterkeyhint="search" placeholder="Search" autocapitalize="off" spellcheck="false"></label>'+btn(compose,()=>newNote(),'','＋ New note')
 main.innerHTML='<div class="wrap"><h1>'+esc(tab)+'</h1><div id="total"></div><div id="list"></div></div>'
 $('.search').onkeydown=e=>{if(e.key==='Enter')e.target.blur()}

}
function home(where=tab){
 flush();closeBox();current=doc=title=range=null;tab=where;callbacks=[];filter='';bar.innerHTML='';document.body.className=''
 foot.className=''
 if(matchMedia('(pointer:coarse)').matches)phoneHome()
 else{
 head.innerHTML='<span class="grow"></span>'+btn('Quick add',()=>quick(),'accent')+btn('⚙',settings,'','Settings')
 foot.className='';foot.innerHTML=btn('Notes',()=>home('Notes'),tab==='Notes'?'active':'')+btn('Library',()=>home('Library'),tab==='Library'?'active':'')+'<span class="grow"></span>'+btn('＋ New note',()=>newNote(),'primary')
 main.innerHTML='<div class="wrap"><h1>'+tab+'</h1><input class="search" type="search" placeholder="Search '+tab.toLowerCase()+'"><div id="list"></div></div>'
 }
 listBase=callbacks.length;$('.search').oninput=e=>{filter=e.target.value.toLowerCase();main.scrollTop=0;list()};list();main.scrollTop=0;phoneState()
}
function temp(html){const el=document.createElement('div');el.innerHTML=html;return el}
function plain(html){const root=temp(html.replace(/<\/(div|h[234]|p|tr|td)>/gi,' '));refreshDates(root);return root.textContent.trim()}
// Keep derived text out of synced records. Discard previews when content changes.
const summaries=new WeakMap()
function summary(n){
 let entry=summaries.get(n)
 if(entry&&entry.day===dayShown&&entry.html===n.html&&entry.title===n.title)return entry
 const body=temp(n.html.replace(/<img\b[^>]*>/gi,''))
 refreshDates(body)
 let first=''
 for(const el of body.childNodes){first=el.textContent.trim();if(first)break}
 for(const el of body.querySelectorAll('div,h2,h3,h4,p,tr,td'))el.append(' ')
 entry={day:dayShown,html:n.html,title:n.title,first:first.slice(0,160),search:(displayTitle(n)+' '+body.textContent).toLowerCase()}
 summaries.set(n,entry)
 return entry
}
const shortTime=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'})
const weekday=new Intl.DateTimeFormat(undefined,{weekday:'long'})
const shortDate=new Intl.DateTimeFormat(undefined,{day:'numeric',month:'short',year:'2-digit'})
function dayNumber(date){return Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000}
// Lay out only nearby batches. Reserve the exact row heights so scrolling stays stable.
let batchObserver, warmTimer
function stopBatches(){
 batchObserver?.disconnect()
 batchObserver=null
 clearTimeout(warmTimer)
}
function warmSearch(rows){
 let i=0
 function slice(){
  const end=performance.now()+3
  while(i<rows.length&&performance.now()<end)summary(rows[i++])
  if(i<rows.length)warmTimer=setTimeout(slice,16)
 }
 warmTimer=setTimeout(slice,40)
}
let listBase=0,itemType=''
function list(){
 const el=$('#list');if(!el||modal.open)return;callbacks.length=listBase;stopBatches()
 const today=dayNumber(new Date())
 const matches=n=>!filter||summary(n).search.includes(filter)
 const phone=document.body.classList.contains('phoneHome')
 if(phone)$('#total').textContent=''
 const batches=[]
 let rendered=0
 function rowHTML(n){
 const d=new Date(n.time),age=today-dayNumber(d)
 const when=age<=0?shortTime.format(d):age===1?'Yesterday':age<=7?weekday.format(d):shortDate.format(d)
 const sample=summary(n).first||'No additional text'
 return '<article class="card noteRow" tabindex="0" data-id="'+n.id+'"><strong>'+esc([n.icon,displayTitle(n)||'New Note'].filter(Boolean).join(' '))+'</strong><div><time>'+esc(when)+'</time><span>'+esc(sample)+'</span></div>'+btn('•••',()=>menu(n),'more','Options for '+(displayTitle(n)||'Untitled'))+'</article>'
 }
 function group(label,arr,add){
 if(phone&&tab==='Notes'){
 if(!arr.length)return ''
 let html='<section class="noteGroup"><h2>'+label+'</h2><div>'
 for(let i=0;i<arr.length;i+=32){
  const batch=arr.slice(i,i+32)
  if(rendered<32){html+=batch.map(rowHTML).join('');rendered+=batch.length}
  else html+='<div data-batch="'+(batches.push(batch)-1)+'" style="height:'+batch.length*60+'px"></div>'
 }
 return html+'</div></section>'
 }
 let out='<div class="row"><h2 class="grow">'+label+'</h2>'+(add?btn('＋',add,'accent','Add '+label):'')+'</div>'
 if(!arr.length)return out+'<p class="muted">'+(filter?'No matches':'Nothing here yet')+'</p>'
 return out+'<div class="cards">'+arr.map(n=>{
 const img=n.kind==='outfit'?$('img',temp(n.html))?.src:null
 return '<article class="card" tabindex="0" data-id="'+n.id+'">'+(img?'<img src="'+esc(img)+'">':'<div class="emoji">'+esc(n.icon||'✎')+'</div>')+btn('•••',()=>menu(n),'more','Options for '+(displayTitle(n)||'Untitled'))+'<strong>'+esc(displayTitle(n)||'Untitled')+'</strong><p>'+esc(plain(n.html).slice(0,130))+'</p><small>'+(n.fav?'♥  ':'')+new Date(n.time).toLocaleDateString(undefined,{day:'numeric',month:'short'})+'</small></article>'
 }).join('')+'</div>'
 }
 let ns=items().filter(matches).filter(n=>!n.archive)
 if(tab==='Notes'){
 if(phone)$('#total').textContent=ns.length+(ns.length===1?' Note':' Notes')
 let p=ns.filter(n=>n.pin).sort(pinOrder)
 const recent=ns.filter(n=>!n.pin)
 let sections=''
 if(phone){
  const groups=new Map()
  for(const n of recent){
   const age=today-dayNumber(new Date(n.time))
   const label=age<=0?'Today':age===1?'Yesterday':age<=7?'Previous 7 Days':age<=30?'Previous 30 Days':'Older'
   if(!groups.has(label))groups.set(label,[])
   groups.get(label).push(n)
  }
  for(const [label,rows] of groups)sections+=group(label,rows)
 }else sections=group('Recent',recent)
 el.innerHTML=(p.length?group('Pinned',p):'')+sections
 if(phone){
  if(!filter&&batches.length)warmSearch(ns)
  if(batches.length){
   batchObserver=new IntersectionObserver((entries,observer)=>{
    if(observer!==batchObserver)return
    for(const {target,isIntersecting} of entries)if(isIntersecting){
     observer.unobserve(target)
     target.outerHTML=batches[target.dataset.batch].map(rowHTML).join('')
    }
   },{root:main,rootMargin:'1200px 0px'})
   for(const batch of all('[data-batch]',el))batchObserver.observe(batch)
  }
  el.onclick=e=>{
   const card=e.target.closest('.noteRow')
   if(card&&!e.target.closest('button'))edit(get(card.dataset.id))
  }
  el.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('.noteRow'))e.target.click()}
  el.oncontextmenu=e=>{
   const card=e.target.closest('.noteRow')
   if(card){e.preventDefault();menu(get(card.dataset.id))}
  }
  if(ns.length)return
 }
 if(phone&&!ns.length)el.innerHTML='<p class="noNotes">'+(filter?'No matching notes':'No notes yet')+'</p>'
 }else if(tab==='Library'){
 el.innerHTML=libraryItems()+btn(favOnly?'♥ Favourites':'♡ All outfits',()=>{favOnly=!favOnly;list()},'accent')+group('Outfits',items('outfit').filter(n=>matches(n)&&(!favOnly||n.fav)),()=>pick(images=>{for(let src of images)save(make('outfit','',gallery([src]),'👗'));list()}))+group('Saved sections',items('section').filter(matches),()=>newNote('section'))+option('Browse previous notes',()=>home('Notes'))
 }else el.innerHTML=group(tab==='Trash'?'Restore a note':'Archived',tab==='Trash'?[...db.values()].filter(n=>n.deleted&&matches(n)):items().filter(n=>n.archive&&matches(n)))
 for(let c of all('.card')){
 let n=get(c.dataset.id)
 c.onclick=e=>{if(!e.target.closest('button'))n.deleted?menu(n):edit(n)}
 c.onkeydown=e=>{if(e.key==='Enter')c.click()}
 c.oncontextmenu=e=>{e.preventDefault();menu(n)}
 pinDrag(c,n)
 }
}
function menu(n){
 let change=fn=>{flush();fn();save(n);home(tab)}
 box(displayTitle(n)||'Untitled',n.deleted?option('Restore',()=>change(()=>n.deleted=false)):
 (n.kind==='note'?pinOptions(n)+option(n.pin?'Unpin':'Pin to top',()=>change(()=>n.pin=n.pin?0:Date.now()))+option('Quick add',()=>quick(n))+option(n.archive?'Unarchive':'Archive',()=>change(()=>n.archive=!n.archive)):'')+
 (n.kind==='outfit'?option(n.fav?'Remove favourite':'♥ Favourite',()=>change(()=>n.fav=!n.fav)):'')+
 option('Change emoji',()=>emojiPicker(n))+
 option('Duplicate',()=>{flush();let copy={...n,id:uuid(),title:n.title+' copy',pin:0,received:[]};save(copy);edit(copy)})+
 option('Move to recently deleted',()=>change(()=>n.deleted=true),'danger'))
}
// Insert a fixed local calendar date, even when a note is opened in another time zone.
function localDay(d=new Date()){
 return [String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
function offsetDay(delta){
 let d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()+delta);return localDay(d)
}
function dateLabel(iso){
 const d=new Date(iso+'T12:00:00')
 if(isNaN(d)||localDay(d)!==iso)return iso
 const delta=dayNumber(d)-dayNumber(new Date())
 return ({'-1':'@yesterday',0:'@today',1:'@tomorrow'})[delta]||d.toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'})
}
function paintDate(el,iso){
 el.dateTime=iso;el.contentEditable='false';el.textContent=dateLabel(iso)
 el.setAttribute('role','button');el.tabIndex=0;el.title='Change date · '+iso
}
function refreshDates(root){
 for(const t of all('time[datetime]',root))if(t.textContent!==dateLabel(t.dateTime))paintDate(t,t.dateTime)
}
function titleParts(n){
 if(!n.titleDates?.length)return [n.title]
 let out=[],index=0
 for(const {at,iso,text} of n.titleDates){
 if(at<index||n.title.slice(at,at+text.length)!==text)continue
 out.push(n.title.slice(index,at),{iso});index=at+text.length
 }
 out.push(n.title.slice(index));return out
}
function displayTitle(n){return n.titleDates?.length?titleParts(n).map(x=>typeof x==='string'?x:dateLabel(x.iso)).join(''):n.title}
function readTitle(){
 let raw=title.textContent,dates=[],trim=raw.length-raw.trimStart().length
 for(const t of all('time[datetime]',title)){
 let r=document.createRange();r.selectNodeContents(title);r.setEndBefore(t)
 dates.push({at:r.toString().length-trim,iso:t.dateTime,text:t.textContent})
 }
 return {title:raw.trim(),titleDates:dates}
}
let dateRange,dayShown=localDay()
function rememberDate(){
 const s=getSelection()
 if(!current||!s.rangeCount||!s.isCollapsed)return
 if(title?.contains(s.anchorNode)||doc?.contains(s.anchorNode))dateRange=s.getRangeAt(0).cloneRange()
}
function putDate(iso,r,existing){
 if(!current)return
 if(existing){before();paintDate(existing,iso);mark(false);return}
 if(!r||!(doc.contains(r.startContainer)||title.contains(r.startContainer))){
 r=document.createRange();r.selectNodeContents(doc.lastElementChild||doc);r.collapse(false)
 }
 const target=title.contains(r.startContainer)?title:doc
 before()
 const t=document.createElement('time');paintDate(t,iso)
 r.deleteContents();r.insertNode(t)
 const after=document.createRange();after.setStartAfter(t);after.collapse(true)
 target.focus();getSelection().removeAllRanges();getSelection().addRange(after)
 rememberDate();remember();mark(false)
}
function datePicker(existing=null){
 const saved=dateRange?.cloneRange()
 function choose(iso){closeBox();putDate(iso,saved,existing)}
 box('Date','<input aria-label="Choose date" type="date" id="pickDay" min="0001-01-01" max="9999-12-31">'+
 [-1,0,1].map(d=>option(['Yesterday','Today','Tomorrow'][d+1],()=>choose(offsetDay(d)))).join('')+
 btn('Done',()=>{let input=$('#pickDay');if(input.value&&input.reportValidity())choose(input.value)},'primary'))
 $('#pickDay').value=existing?.dateTime||localDay()
}
function expandToday(event){
 if(event.isComposing||!['insertText','insertReplacementText','insertCompositionText'].includes(event.inputType))return
 const sel=getSelection(),node=sel.anchorNode,end=sel.anchorOffset
 if(!sel.isCollapsed||node?.nodeType!==Node.TEXT_NODE||end<6||!event.currentTarget.contains(node)||node.parentElement.closest('a,time'))return
 const match=node.data.slice(0,end).match(/@(today|yesterday|tomorrow)$/i)
 if(!match)return
 const start=end-match[0].length
 if((start&&/[\p{L}\p{N}_.@+-]/u.test(node.data[start-1]))||/[\p{L}\p{N}_]/u.test(node.data[end]||''))return
 let r=document.createRange();r.setStart(node,start);r.setEnd(node,end)
 putDate(offsetDay(({today:0,tomorrow:1,yesterday:-1})[match[1].toLowerCase()]),r)
}
function checkCalendar(){
 const day=localDay()
 if(day===dayShown)return
 dayShown=day
 if(current){refreshDates(title);refreshDates(doc);sideList()}
 else if($('#list'))list()
 pins()
}
document.addEventListener('selectionchange',rememberDate)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkCalendar()})
window.addEventListener('focus',checkCalendar)
setInterval(checkCalendar,15000)
function openDate(e){
 const t=e.target.closest('time[datetime]')
 if(!t||!current||!(title.contains(t)||doc.contains(t)))return
 e.preventDefault();e.stopPropagation();datePicker(t)
}
document.addEventListener('click',openDate,true)
document.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')openDate(e)},true)
function newNote(kind='note'){if(kind==='note')tab='Notes';let n=make(kind);edit(n);title.focus()}
function edit(n){
 stopBatches();flush();closeBox();current=n;dirty=false;undo=[];redo=[];lastEdit=0;range=null;callbacks=[]
 side.classList.remove('drawer');document.body.className='edit'
 head.innerHTML=btn('◫',toggleSide,'sideSwitch','Toggle sidebar')+btn('‹ '+tab,()=>home(),'accent')+'<span class="grow"></span>'+btn('↶',()=>historyMove(undo,redo),'','Undo')+btn('↷',()=>historyMove(redo,undo),'','Redo')+btn('＋',insertMenu,'accent','Insert')+btn('•••',editorMenu,'','Note options')
 main.innerHTML='<div class="sheet"><small id="stamp"></small><div class="noteTitle"><button id="emoji" title="Change emoji"></button><div id="title" contenteditable="plaintext-only" data-empty="Title"></div></div><div id="doc" contenteditable="true" role="textbox" aria-multiline="true"></div></div>'
 title=$('#title');doc=$('#doc');bar.innerHTML=''
 $('#emoji').onclick=()=>emojiPicker(n,$('#emoji'))
 renderDoc()
 foot.className='tools row'
 foot.innerHTML=btn('Aa',formatMenu,'','Formatting')+btn('<b>B</b>',bold,'bold','Bold')+btn('☑',()=>styleLine('check'),'','Checklist')+btn('⌄',toggleList,'','Toggle heading')+btn('• ≡',()=>styleLine('bullet'),'','Bullet list')+btn('⇤',()=>indent(-1),'','Outdent')+btn('⇥',()=>indent(1),'','Indent')+btn('＋ Items',chooseThings,'','Choose from My things')+btn('▦',addTable,'','Insert table')+btn('▧',addPhotos,'','Photos')+btn('§',sectionMenu,'','Section options')
 sideList()
 toolIcons();main.scrollTop=0;phoneState()
 title.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();caret(doc.firstElementChild,false)}}
 title.onbeforeinput=doc.onbeforeinput=e=>{if(e.target===doc&&e.inputType==='deleteContentBackward'&&uncheck(e))return;if(e.inputType.startsWith('history')){e.preventDefault();e.inputType==='historyUndo'?historyMove(undo,redo):historyMove(redo,undo)}else before(false)}
 title.oninput=e=>{expandToday(e);mark(false)}
 doc.oninput=e=>{
  expandToday(e)
  if(!doc.firstChild)doc.innerHTML='<div><br></div>'
  const typing=e.inputType==='insertText'||e.inputType==='insertCompositionText'
  if(typing){const line=block(getSelection().anchorNode);if(line?.dataset.key)line.classList.toggle('emptyToggle',!line.textContent.trim())}
  mark(!typing)
 }
 doc.onkeydown=keyPress
 doc.onpaste=paste
 doc.ondragover=e=>e.preventDefault()
 doc.ondrop=e=>{e.preventDefault();if(e.dataTransfer.files.length)readPhotos(e.dataTransfer.files,srcs=>insert(gallery(srcs)))}
 doc.onclick=e=>{
 let l=block(e.target)
 let tc=e.target.closest('td.check');if(tc&&e.clientX-tc.getBoundingClientRect().left<29){before();tc.classList.toggle('done');mark();return}
 if(e.target.closest('a')){e.preventDefault();linkMenu(e.target.closest('a'));return}
 if(e.target.tagName==='IMG'){photoMenu(e.target);return}
 if(l&&e.clientX-l.getBoundingClientRect().left<(l.dataset.key?(window.phoneControls?0:14):window.phoneControls?33:20)){
 if(l.matches('.check')){before();l.classList.toggle('done');mark()}
 if(l.matches('h3[data-key]')){localStorage['fold.'+l.dataset.key]=String(!l.classList.contains('closed'));fold()}
 }
 }
}
function renderDoc(){
 bar.innerHTML=''
 dateRange=null;title.replaceChildren()
 for(const part of titleParts(current)){
 if(typeof part==='string'){if(part)title.append(part)}
 else {const t=document.createElement('time');paintDate(t,part.iso);title.append(t)}
 }
 doc.innerHTML=current.html||'<div><br></div>';range=null;refreshDates(doc)
 $('#emoji').textContent=current.icon||'☺';$('#emoji').setAttribute('aria-label','Choose emoji')
 $('#emoji').style.fontSize=current.icon?'32px':'21px'
 $('#stamp').textContent=window.phoneControls?new Date(current.time).toLocaleString(undefined,{dateStyle:'long',timeStyle:'short'}):get(current.id)?new Date(current.time).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):''
 fold()
}
function snapshot(){
 if(!doc.querySelector('.folded,.closed'))return {...readTitle(),html:doc.innerHTML}
 let copy=doc.cloneNode(true)
 for(let el of all('.folded,.closed',copy))el.classList.remove('folded','closed')
 return {...readTitle(),html:copy.innerHTML}
}
function before(force=true){
 if(force||Date.now()-lastEdit>650){undo.push(snapshot());if(undo.length>40)undo.shift()}
 lastEdit=Date.now();redo=[]
}
function historyMove(from,to){
 if(!from.length)return
 to.push(snapshot());Object.assign(current,from.pop());renderDoc();mark();lastEdit=0
}
function mark(structural=true){dirty=true;clearTimeout(alarm);alarm=setTimeout(flush,300);if(structural&&doc)fold()}
function flush(){
 if(!dirty||!current)return
 Object.assign(current,snapshot());save(current);dirty=false
}
window.addEventListener('pagehide',flush)
document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()})
function fold(){
 let hidden=false,num=0,depth=-1,limit=null
 for(let el of doc.children){
 if(limit&&el.dataset.group!==limit){hidden=false;limit=null}
 if(el.matches('h2,h3,h4')){
 el.classList.toggle('emptyToggle',!!el.dataset.key&&!el.textContent.trim())
 let level=parseInt(el.style.marginLeft)||0
 if(hidden&&level>depth){el.classList.add('folded');continue}
 hidden=false;depth=level;limit=el.dataset.bounded?el.dataset.key:null
 if(el.dataset.key){hidden=(localStorage['fold.'+el.dataset.key]??String(localStorage.fold==='Collapsed'))==='true';el.classList.toggle('closed',hidden)}
 el.classList.remove('folded')
 }else el.classList.toggle('folded',hidden)
 if(el.matches('.number'))el.dataset.num=++num;else num=0
 }
}
function collapse(v){for(let h of all('h3[data-key]',doc))localStorage['fold.'+h.dataset.key]=String(v);fold()}
function block(node=range?.startContainer){
 if(!node||!doc?.contains(node)||node===doc)return null
 while(node.parentNode!==doc)node=node.parentNode
 return node.nodeType===1?node:null
}
function remember(){
 let s=getSelection()
 if(doc&&s.rangeCount&&doc.contains(s.anchorNode)&&doc.contains(s.focusNode))range=s.getRangeAt(0).cloneRange()
}
document.addEventListener('selectionchange',()=>{remember();if(doc){tableTools();$('.bold',foot)?.classList.toggle('active',document.queryCommandState('bold'))}})
foot.addEventListener('pointerdown',remember)
for(let el of [foot,bar,head])el.onmousedown=e=>{if(e.target.closest('button'))e.preventDefault()}
function caret(el,end=true){
 if(!el)return
 doc.focus();let r=document.createRange();r.selectNodeContents(el);r.collapse(!end);select(r)
}
function select(r){let s=getSelection();s.removeAllRanges();s.addRange(r);range=r.cloneRange()}
function restore(){closeBox();doc.focus();if(range&&doc.contains(range.startContainer))select(range);else caret(doc.lastElementChild)}
function insert(html){
 restore();before();let l=block()||doc.lastElementChild
 let wrap=temp(html+'<div><br></div>'),end=wrap.lastElementChild
 if(l&&!l.textContent&&!l.matches('figure,.gridbox,.check,h3')&&!l.querySelector('img'))l.replaceWith(...wrap.children)
 else if(l)l.after(...wrap.children);else doc.append(...wrap.children)
 mark();caret(end);end.scrollIntoView({block:'nearest'})
}
function selected(){
 if(!range||range.collapsed)return [block()||doc.lastElementChild].filter(Boolean)
 const nodes=Array.from(doc.children).filter(el=>range.intersectsNode(el))
 let end=nodes.at(-1)
 if(nodes.length>1&&end.contains(range.endContainer)){
  let prefix=range.cloneRange();prefix.setStart(end,0)
  if(!prefix.toString()&&!prefix.cloneContents().querySelector('br,img'))nodes.pop()
 }
 return nodes
}
function splitLines(el){
 if(el.matches('.gridbox,figure')||!el.querySelector('br')||!el.textContent)return [el]
 let parts=[],chosen=[],r=document.createRange();r.selectNodeContents(el)
 const offset=(node,pos)=>{
  if(!el.contains(node))return null
  let span=document.createRange();span.setStart(el,0);span.setEnd(node,pos)
  let f=span.cloneContents();return f.textContent.length+f.querySelectorAll('br').length
 }
 let start=offset(range.startContainer,range.startOffset)??0
 let end=offset(range.endContainer,range.endOffset)??Infinity
 let cursor=0
 function append(){
  let part=el.cloneNode(false);part.append(r.cloneContents())
  if(!part.textContent)part.innerHTML='<br>'
  parts.push(part)
  let stop=cursor+part.textContent.length
  if(range.collapsed ? start>=cursor&&start<=stop : start<=stop&&end>cursor)chosen.push(part)
  cursor=stop+1
 }
 for(let br of all('br',el)){r.setEndBefore(br);append();r.setStartAfter(br)}
 r.setEnd(el,el.childNodes.length)
 if(r.toString())append()
 el.replaceWith(...parts);return chosen.length?chosen:parts
}
function toggleList(){
 restore()
 if(!matchMedia('(pointer:coarse)').matches||!range?.collapsed)return styleLine('toggle')
 let row=block()
 const listRow=e=>e?.matches('div.check,div.bullet,div.number')
 const titleRow=e=>e?.matches('div:not(.check,.bullet,.number,.gridbox),p,h2,h3,h4')&&e.textContent.trim()
 if(!row||cell())return
 let first=listRow(row)?row:row.nextElementSibling
 if(!listRow(first)||(!listRow(row)&&!titleRow(row)))return styleLine('toggle')
 while(listRow(first.previousElementSibling)&&first.previousElementSibling.dataset.group===first.dataset.group)first=first.previousElementSibling
 let last=first
 while(listRow(last.nextElementSibling)&&last.nextElementSibling.dataset.group===first.dataset.group)last=last.nextElementSibling
 const heading=first.previousElementSibling
 if(heading?.dataset.key&&(!heading.dataset.bounded||heading.dataset.key===first.dataset.group)){
  const closed=!heading.classList.contains('closed')
  if(closed)caret(heading)
  localStorage['fold.'+heading.dataset.key]=String(closed);fold();return
 }
 if(titleRow(heading))first=heading
 let selection=document.createRange()
 selection.setStartBefore(first);selection.setEndAfter(last);select(selection)
 styleLine('toggle')
}
function styleLine(type){
 restore();before()
 const highlighted=range&&!range.collapsed
 let rows=selected().map(el=>({el,r:range.cloneRange()})).flatMap(({el,r})=>{range=r;return splitLines(el)})
 if(!rows.length)return
 if(type==='toggle'&&highlighted){
  let h=document.createElement('h3'),id=uuid()
  h.dataset.key=id;h.dataset.bounded='1';h.innerHTML='<br>'
  h.style.marginLeft=rows[0].style.marginLeft
  const first=rows[0]
  const titled=first.matches('div:not(.check,.bullet,.number,.gridbox),p,h2,h3,h4')&&first.textContent.trim()&&rows.slice(1).some(row=>row.matches('.check,.bullet,.number'))
  if(titled){
   h.innerHTML=first.innerHTML
   if(h.lastChild?.nodeName==='BR')h.lastChild.remove()
   first.replaceWith(h);rows.shift()
   while(rows.length&&!rows[0].textContent.trim()&&rows[0].matches('div:not(.check,.bullet,.number,.gridbox),h3')&&!rows[0].querySelector('img,table'))rows.shift().remove()
  }else first.before(h)
  for(let row of rows)row.dataset.group=id
  localStorage['fold.'+id]='false'
  mark();caret(h,!!titled);h.scrollIntoView({block:'nearest'});return
 }
 let remove=rows.every(row=>row.classList.contains(type)),out=[]
 for(let l of rows){
 if(l.matches('.gridbox,figure'))continue
 let e=document.createElement(type==='toggle'&&!l.dataset.key?'h3':type==='heading'?'h2':'div')
 if(e.tagName==='H3')e.dataset.key=uuid()
 for(let k of ['group','source'])if(l.dataset[k])e.dataset[k]=l.dataset[k]
 if(['check','bullet','number'].includes(type)&&!remove){e.className=type;if(type==='check'&&l.matches('.done'))e.classList.add('done')}
 e.innerHTML=l.innerHTML||'<br>';e.style.marginLeft=l.style.marginLeft;l.replaceWith(e);out.push(e)
 }
 mark()
 if(highlighted&&out.length){
  let r=document.createRange();r.setStart(out[0],0);r.setEnd(out.at(-1),out.at(-1).childNodes.length);select(r)
 }else caret(out.at(-1))
}
function indent(d){restore();before();for(let l of selected())l.style.marginLeft=Math.max(0,Math.min(120,(parseInt(l.style.marginLeft)||0)+d*24))+'px';mark()}
function keyPress(e){
 remember();if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='b'){e.preventDefault();bold();return}
 if(e.key==='Backspace'&&uncheck(e))return
 let l=block(),td=cell()
 if(!l||e.isComposing)return
 if((e.metaKey||e.ctrlKey)&&e.shiftKey&&e.key==='7'){e.preventDefault();styleLine('check');return}
 if(e.key==='Tab'){
 e.preventDefault()
 if(td){let cells=all('td',td.closest('table')),next=cells[cells.indexOf(td)+(e.shiftKey?-1:1)]
 if(next)caret(next);else if(!e.shiftKey)tableAction('row')}
 else indent(e.shiftKey?-1:1)
 }
 if(td)return
 if(e.key==='Backspace'&&l.matches('.check,.bullet,.number,h3')&&!l.textContent){e.preventDefault();styleLine('text')}
 if(e.key==='Enter'&&!e.shiftKey){
 e.preventDefault()
 if(!l.textContent&&l.matches('.check,.bullet,.number,h2,h3')){styleLine('text');return}
 if(l.dataset.bounded&&l.textContent&&l.nextElementSibling?.dataset.group===l.dataset.key&&range.collapsed){
 let tail=range.cloneRange();tail.setEnd(l,l.childNodes.length)
 if(!tail.toString()){caret(l.nextElementSibling,false);return}
 }
 before();let next=document.createElement('div')
 if(l.dataset.group)next.dataset.group=l.dataset.group
 if(l.matches('.check,.bullet,.number')){next.className=l.className;next.classList.remove('done');next.style.marginLeft=l.style.marginLeft}
 if(range&&l.contains(range.endContainer)){
 range.deleteContents();let r=range.cloneRange();r.setEnd(l,l.childNodes.length);next.append(r.extractContents())
 }
 if(!next.innerHTML)next.innerHTML='<br>';if(!l.innerHTML)l.innerHTML='<br>'
 if(l.dataset.key)localStorage['fold.'+l.dataset.key]='false'
 l.after(next);mark();caret(next,false);next.scrollIntoView({block:'nearest'})
 }
}
function formatMenu(){
 box('Format',option('Date',()=>datePicker())+[['Body','text'],['Heading','heading'],['Toggle heading','toggle'],['Checklist','check'],['Bullets','bullet'],['Numbered list','number']].map(([s,t])=>option(s,()=>styleLine(t))).join('')+'<hr>'+[['Bold','bold'],['Italic','italic'],['Underline','underline'],['Strikethrough','strikeThrough'],['Highlight','hiliteColor']].map(([s,t])=>btn(s,()=>{restore();before();document.execCommand(t,false,t==='hiliteColor'?'#ffe39a':null);mark()})).join('')+option('Add link',()=>ask('Paste a URL','',url=>{restore();before();document.execCommand('insertHTML',false,linkify(url));mark()})))
}
function editorMenu(){
 box('Note options',option('Insert date',()=>datePicker())+option('Settings',settings)+option('Collapse all',()=>{closeBox();collapse(true)})+option('Expand all',()=>{closeBox();collapse(false)})+option(doc.classList.contains('hideDone')?'Show checked items':'Hide checked items',()=>{doc.classList.toggle('hideDone');closeBox()})+option('Choose emoji',()=>emojiPicker(current))+option('Quick add',()=>quick(current))+option('Section options',sectionMenu)+option('Pin, emoji & more',()=>menu(current)))
}
function section(l=block()){
 if(!l)return []
 while(l.previousElementSibling&&!l.matches('h2,h3,h4'))l=l.previousElementSibling
 let root=l,arr=[l];while(l.nextElementSibling&&(!root.dataset.bounded||l.nextElementSibling.dataset.group===root.dataset.key)&&!l.nextElementSibling.matches('h2,h3,h4')){l=l.nextElementSibling;arr.push(l)}return arr
}
function fresh(html){
 let d=temp(html);refreshDates(d)
 for(let el of all('[data-key]',d)){
 let old=el.dataset.key;el.dataset.key=uuid()
 for(let row of all('[data-group]',d))if(row.dataset.group===old)row.dataset.group=el.dataset.key
 }
 for(let el of all('.done,.closed,.folded',d))el.classList.remove('done','closed','folded')
 return d.innerHTML
}
function sectionMenu(){
 let a=section(),l=block(),h=a[0]
 if(!h){notice('Place the cursor in a section first');return}
 let named=h.matches('h2,h3,h4'),name=named?h.textContent:'',html=fresh(a.slice(named?1:0).map(x=>x.outerHTML).join(''))
 function keep(k){if(k==='things')return saveThings(html,name);ask('Save to '+(k==='things'?'My things':'Saved sections'),name,s=>{if(s){save(make(k,s,html));notice('Saved to Library')}})}
 function move(nodes,d){closeBox();let edge=d<0?nodes[0].previousElementSibling:nodes.at(-1).nextElementSibling;if(!edge)return
 before();if(nodes.length>1||nodes[0].matches('h2,h3,h4')){let other=section(edge);edge=d<0?other[0]:other.at(-1)}
 if(d<0)edge.before(...nodes);else edge.after(...nodes);mark();caret(nodes[0])}
 box(name||'Section',option('Save to My things',()=>keep('things'))+option('Save as reusable section',()=>keep('section'))+option('Choose from My things',chooseThings)+(l&&!l.matches('h2,h3,h4')&&l.textContent.trim()?option('Save just this item',()=>itemForm(null,name,()=>notice('Saved to My things'),l.textContent.trim())):'')+(named?option('Link to type',()=>linkType(h)):'')+option('Move line up',()=>move([l],-1))+option('Move line down',()=>move([l],1))+option('Move section up',()=>move(a,-1))+option('Move section down',()=>move(a,1)))
}
function insertMenu(){
 box('Insert',option('Date',()=>datePicker())+option('Photos',addPhotos)+option('Table',addTable)+option('From My things',chooseThings)+option('From outfits',()=>browse('outfit'))+option('Saved section',()=>browse('section'))+option('Previous note',()=>browse('note'))+option('Toggle heading',toggleList))
}
function browse(kind){
 flush();let ns=items(kind).filter(n=>n!==current)
 box(({things:'My things',section:'Saved sections',outfit:'Outfits',note:'Previous notes'})[kind],ns.map(n=>option((kind==='outfit'&&$('img',temp(n.html))?'<img width="55" src="'+$('img',temp(n.html)).src+'"> ':'')+esc(n.icon+' '+(displayTitle(n)||'Untitled')),()=>{

 if(kind==='note'){
 let d=temp(n.html)
 box(displayTitle(n),option('Insert whole note',()=>insert(fresh(n.html)))+all('h2,h3,h4',d).map(h=>option(esc(h.textContent),()=>insert(fresh(section(h).map(el=>el.outerHTML).join(''))))).join(''));return
 }
 insert((kind==='section'?'<h3 data-key="'+uuid()+'">'+esc(n.title)+'</h3>':'')+fresh(n.html))
 })).join('')||'<p>Save something in your Library first.</p>')
}
function inventory(){
 const rows=items('item')
 // Read older collections as individual items. An edit or deletion shadows only that row.
 for(const old of items('things')){
  const lines=old.html.replace(/<br\s*\/?>|<\/(?:div|p|li)>/gi,'\n')
  const names=[...new Set(temp(lines).textContent.split('\n').map(x=>x.trim()).filter(Boolean))]
  names.forEach((title,i)=>{
   const id='legacy-'+old.id+'-'+i
   if(!db.has(id))rows.push({kind:'item',id,title,html:'',tags:[old.title||'Other'],time:old.time})
  })
 }
 return rows.sort((a,b)=>a.title.localeCompare(b.title,undefined,{sensitivity:'base'}))
}
function types(rows=inventory()){
 const tags=['Electronics','Tops','Bottoms','Shoes','Jackets','Accessories','Jewellery','Bags','Toiletries','Skincare','Makeup','Stationery']
 for(const n of rows)for(const t of n.tags)if(!tags.some(x=>same(x,t)))tags.push(t)
 return tags
}
function same(a,b){return a.trim().toLowerCase()===b.trim().toLowerCase()}
function tagList(s){
 const known=types(),tags=[]
 for(let part of s.split(',').map(x=>x.trim()).filter(Boolean)){
  if(!tags.some(t=>same(t,part)))tags.push(known.find(t=>same(t,part))||part)
 }
 return tags
}
function matchItem(n,type,q){
 return (!type||n.tags.some(t=>same(type,t)))&&[n.title,...n.tags].join(' ').toLowerCase().includes(q.toLowerCase())
}
function libraryItems(){
 const rows=inventory(),shown=rows.filter(n=>matchItem(n,itemType,filter))
 let pills=['',...types(rows)].map(t=>btn(esc(t||'All'),()=>{itemType=t;list()},t===itemType?'active':'')).join('')
 let content=shown.map(n=>btn('<strong>'+esc(n.title)+'</strong><span>'+n.tags.map(t=>'<small>'+esc(t)+'</small>').join('')+'</span>',()=>itemForm(n),'thing',esc(n.title))).join('')
 return '<div class="row"><h2 class="grow">My things <small>'+shown.length+'</small></h2>'+btn('＋ Add item',()=>itemForm(null,itemType),'accent','Add item')+'</div><div class="types">'+pills+'</div><div class="things">'+(content||'<p class="muted">'+(rows.length?'No matching items':'Add something you own or save items from a note.')+'</p>')+'</div>'
}
function itemForm(item,type='',after,initial=''){
 let tags=item?.tags||[type].filter(Boolean)
 function finish(n){closeBox();if(after)after(n);else if(!current)list()}
 function submit(){
  const name=$('#thingName').value.trim(),ts=tagList($('#thingTags').value)
  if(!name){$('#thingName').focus();return}
  const duplicate=inventory().find(n=>n.id!==item?.id&&same(n.title,name))
  if(duplicate){$('#thingError').textContent='Already in My things. Open that item to edit its tags.';return}
  let n={...(item||make('item')),title:name,tags:ts}
  save(n)
  if(!after){filter='';itemType='';if($('.search'))$('.search').value=''}
  finish(n)
 }
 box(item?'Edit item':'Add item','<label for="thingName">Name</label><input id="thingName" placeholder="Black Salomon" value="'+esc(item?.title||initial)+'"><label for="thingTags">Types</label><input id="thingTags" placeholder="Use commas for multiple tags" value="'+esc(tags.join(', '))+'"><div class="types" id="suggestions"></div><p id="thingError" role="status"></p><div class="row">'+(item?btn('Remove item',()=>{save({...item,deleted:true});finish()},'danger'):'')+'<span class="grow"></span>'+btn('Save',submit,'primary')+'</div>')
 let input=$('#thingTags'),suggest=$('#suggestions')
 const sync=()=>{const active=tagList(input.value);for(const b of suggest.children)b.classList.toggle('active',active.some(t=>same(t,b.textContent)))}
 for(let t of types()){
  let b=document.createElement('button');b.textContent=t
  b.onclick=()=>{let set=tagList(input.value);input.value=(set.some(x=>same(x,t))?set.filter(x=>!same(x,t)):[...set,t]).join(', ');sync()}
  suggest.append(b)
 }
 input.oninput=sync;sync()
 for(let field of [input,$('#thingName')])field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit()}
 $('#thingName').focus()
}
function saveThings(html,name){
 const lines=temp(html.replace(/<br\s*\/?>|<\/(?:div|p|li)>/gi,'\n')).textContent.split('\n').map(s=>s.trim()).filter(Boolean)
 if(!lines.length){itemForm(null,name,()=>notice('Saved to My things'));return}
 box('Save to My things','<small>One item per line</small><textarea rows="6" id="names">'+esc(lines.join('\n'))+'</textarea><label for="batchTags">Types for these items</label><input id="batchTags" placeholder="Shoes, Winter" value="'+esc(name)+'">'+btn('Done',()=>{
  const rows=inventory(),tags=tagList($('#batchTags').value),changed=new Set()
  for(let title of $('#names').value.split('\n').map(x=>x.trim()).filter(Boolean)){
   let n=rows.find(x=>same(x.title,title))
   if(!n){n={...make('item',title),tags:[]};rows.push(n)}
   for(let t of tags)if(!n.tags.some(s=>same(s,t)))n.tags.push(t)
   if(!changed.has(n.id)){save(n);changed.add(n.id)}
  }
  closeBox();notice('Saved '+changed.size+' to My things')
 },'primary'))
}
function linkType(h){
 box('Link to type',option('Use heading name',()=>{before();delete h.dataset.collection;delete h.dataset.type;mark();closeBox()})+types().map(t=>option(esc(t),()=>{before();h.dataset.type=t;mark();closeBox()})).join(''))
}
function chooseThings(){
 const a=section(),h=a[0]
 const hint=h?.dataset.type||get(h?.dataset.collection)?.title||h?.textContent||''
 itemPicker(types().find(t=>same(t,hint))||'',new Set(),a)
}
function itemPicker(type,chosen,a){
 const rows=inventory(),tags=types(rows)
 const used=n=>a.some(l=>n.id===l.dataset.source||same(n.title,l.textContent))
 box('My things','<select id="itemType" aria-label="Filter by type"><option value="">All types</option>'+tags.map(t=>'<option '+(type===t?'selected':'')+'>'+esc(t)+'</option>').join('')+'</select><input type="search" id="find" placeholder="Search items or tags"><div id="picks"></div>'+option('＋ Add a new item',()=>itemForm(null,type,n=>{chosen.add(n.id);itemPicker(type,chosen,a)},$('#find').value))+btn('Add selected',()=>{
  const html=rows.filter(n=>chosen.has(n.id)&&!used(n)).map(n=>'<div class="check" data-source="'+esc(n.id)+'"'+(a[0]?.dataset.bounded?' data-group="'+esc(a[0].dataset.key)+'"':'')+'>'+esc(n.title)+'</div>').join('')
  closeBox()
  if(html){if(a.length)caret(a.at(-1));insert(html)}
 },'primary')+' <small id="count"></small>')
 const count=()=>$('#count').textContent=chosen.size+' selected'
 function render(){
  const shown=rows.filter(n=>matchItem(n,type,$('#find').value))
  $('#picks').innerHTML=shown.map(n=>'<label><input type="checkbox" value="'+esc(n.id)+'" '+(used(n)?'disabled checked':chosen.has(n.id)?'checked':'')+'><span class="grow">'+esc(n.title)+'</span><small>'+esc(used(n)?'Added':n.tags.join(', '))+'</small></label>').join('')||'<p class="muted">No matching items</p>'
  count()
 }
 $('#picks').onchange=e=>{let b=e.target;b.checked?chosen.add(b.value):chosen.delete(b.value);count()}
 $('#itemType').onchange=e=>{type=e.target.value;render()}
 $('#find').oninput=render;render()
}
function quick(n=current){
 flush();let ns=items().filter(n=>!n.archive).sort((a,b)=>a.pin&&b.pin?pinOrder(a,b):Number(!!b.pin)-Number(!!a.pin))
 if(n&&!ns.includes(n))ns.unshift(n)
 box('Quick add','<textarea rows="3" id="thought" placeholder="Remember…"></textarea><select id="target">'+ns.map(x=>'<option value="'+x.id+'" '+(n===x?'selected':'')+'>'+esc(x.icon+' '+(displayTitle(x)||'Untitled'))+'</option>').join('')+'<option value="">New note</option></select><select id="where"></select><label><input type="checkbox" id="task" checked> Checklist item</label>'+btn('Add',()=>{
 let s=$('#thought').value.trim();if(!s)return
 let target=ns.find(x=>x.id===$('#target').value)||make()
 let d=temp(target.html),h=all('h2,h3,h4',d)[Number($('#where').value)]
 let l=document.createElement('div');l.innerHTML=linkify(s);if($('#task').checked)l.className='check'
 if(h)section(h).at(-1).after(l);else d.append(l)
 if(target===current)before()
 target.html=d.innerHTML;save(target);closeBox()
 if(target===current)renderDoc();else if(!current)list()
 notice('Added to '+(displayTitle(target)||'new note'))
 },'primary'))
 let target=$('#target')
 target.onchange=()=>{$('#where').innerHTML='<option value="-1">Bottom of note</option>'+all('h2,h3,h4',temp(ns.find(n=>n.id===target.value)?.html||'')).map((h,i)=>'<option value="'+i+'">'+esc(h.textContent)+'</option>').join('')}
 target.onchange();$('#thought').focus();$('#thought').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('button.primary',modal).click()}}
}
function linkify(s){
 return s.split(/(https?:\/\/[^\s<>"']+)/ig).map((x,i)=>{
 if(i%2)try{let u=new URL(x);return '<a href="'+esc(u.href)+'">'+esc(u.hostname.replace(/^www\./,''))+' ↗</a>'}catch{}
 return esc(x).replaceAll('\n','<br>')
 }).join('')
}
function linkMenu(a){box(a.hostname,'<a href="'+esc(a.href)+'">Open link ↗</a>'+option('Rename link',()=>ask('Link text',a.textContent,s=>{if(s){before();a.textContent=s;mark()}}))+option('Show full address',()=>{closeBox();before();a.textContent=a.href;mark()})+option('Remove link',()=>{closeBox();before();a.replaceWith(a.textContent);mark()}))}
function paste(e){
 e.preventDefault();remember()
 let c=e.clipboardData,s=c.getData('text/plain')
 if(c.files.length){readPhotos(c.files,srcs=>insert(gallery(srcs)));return}
 if(s.includes('\t')){let rows=s.trimEnd().split(/\r?\n/).map(x=>x.split('\t'));insert(tableHTML(rows));return}
 before();document.execCommand('insertHTML',false,linkify(s));mark()
}
function tableHTML(rows){
 let w=Math.max(...rows.map(r=>r.length))
 return '<div class="gridbox" contenteditable="false"><table class="head"><tbody>'+rows.map(r=>'<tr>'+Array.from({length:w},(_,i)=>'<td contenteditable="true" style="width:150px">'+(esc(r[i])||'<br>')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
}
function addTable(){insert(tableHTML([['','',''],['','',''],['','','']]));let t=block()?.previousElementSibling;if(t?.matches('.gridbox'))caret($('td',t))}
function cell(){let node=range?.startContainer;return (node?.nodeType===1?node:node?.parentElement)?.closest('td')}
function tableTools(){
 if(!cell()){bar.innerHTML='';return}
 if(!bar.innerHTML)bar.innerHTML=[['＋ Row','row'],['＋ Column','column'],['Done','exit'],['Delete table','delete'],['Header','header'],['☑','check'],['Σ Total','sum'],['Wider','wide'],['Narrower','narrow'],['←','left'],['→','right'],['↑','up'],['↓','down'],['− Row','delrow'],['− Column','delcol']].map(([s,k])=>btn(s,()=>tableAction(k))).join('')
}
function tableAction(k){
 let c=cell();if(!c)return
 let tr=c.parentElement,t=tr.closest('table'),box=t.parentElement,i=c.cellIndex,j=tr.rowIndex,rows=[...t.rows],next=c
 before()
 if(k==='exit'||k==='delete'||(k==='delrow'&&rows.length===1)||(k==='delcol'&&tr.cells.length===1)){
 let out=box.nextElementSibling
 if(!out||out.matches('figure,.gridbox')){out=temp('<div><br></div>').firstChild;box.after(out)}
 if(k!=='exit')box.remove();caret(out);mark();return
 }
 if(k==='header')t.classList.toggle('head')
 if(k==='check')c.classList.toggle('check')
 if(k==='column')for(let row of rows){let nc=row.cells[i].cloneNode(false);nc.className='';nc.innerHTML='<br>';row.cells[i].after(nc);if(row===tr)next=nc}
 if(k==='row'||k==='sum'){
 let nr=tr.cloneNode(true);for(let td of nr.cells){td.innerHTML='<br>';td.className=''}
 if(k==='sum'){nr.cells[i].textContent=String(rows.reduce((a,r)=>a+(Number(r.cells[i].textContent.replace(/[$,]/g,''))||0),0));rows.at(-1).after(nr)}else tr.after(nr)
 next=nr.cells[k==='sum'?i:0]
 }
 if(k==='delrow'){tr.remove();next=t.rows[0].cells[i]}
 if(k==='delcol'){for(let row of rows)row.cells[i].remove();next=tr.cells[0]}
 if(k==='wide'||k==='narrow')for(let row of rows)row.cells[i].style.width=Math.max(105,parseInt(row.cells[i].style.width)+(k==='wide'?35:-35))+'px'
 if(k==='left'&&i)for(let row of rows)row.cells[i-1].before(row.cells[i])
 if(k==='right'&&i<tr.cells.length-1)for(let row of rows)row.cells[i+1].after(row.cells[i])
 if(k==='up'&&j)rows[j-1].before(tr)
 if(k==='down'&&rows[j+1])rows[j+1].after(tr)
 caret(next);mark();tableTools()
}
function gallery(srcs){return '<figure contenteditable="false">'+srcs.map(src=>'<img draggable="false" src="'+esc(src)+'">').join('')+'</figure>'}
function pick(fn){closeBox();files.value='';files.onchange=()=>readPhotos(files.files,fn);files.click()}
async function readPhotos(list,fn){
 let srcs=[],target=current
 for(let f of [...list]){
 let img=new Image(),url=URL.createObjectURL(f);img.src=url
 try{await img.decode();let k=Math.min(1,1500/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=img.width*k;c.height=img.height*k;c.getContext('2d').drawImage(img,0,0,c.width,c.height);srcs.push(c.toDataURL('image/jpeg',.83))}
 catch{notice('Could not open photo')}finally{URL.revokeObjectURL(url)}
 }
 if(srcs.length&&current===target)fn(srcs)
}
function addPhotos(){pick(srcs=>insert(gallery(srcs)))}
function photoMenu(img){
 let f=img.parentElement
 function update(fn){closeBox();before();fn();mark()}
 box('Photo','<img id="enlarge" style="width:100%;max-height:42vh;object-fit:contain" src="'+img.src+'"><p>Columns</p>'+[1,2,3,4,'Strip'].map(n=>btn(n,()=>update(()=>{f.classList.toggle('strip',n==='Strip');if(n!=='Strip')f.style.setProperty('--cols',n)}))).join('')+option('Add photos',()=>pick(srcs=>update(()=>f.append(...temp(gallery(srcs)).firstChild.children))))+option('Save to Outfits',()=>{save(make('outfit','',gallery([img.src]),'👗'));closeBox();notice('Saved to Outfits')})+option('Caption',()=>ask('Photo caption',img.alt,s=>update(()=>{img.alt=s;img.title=s;let caption=f.nextElementSibling;if(!caption?.classList.contains('caption')){caption=document.createElement('div');caption.className='caption';f.after(caption)}caption.textContent=all('img',f).map(x=>x.alt).filter(Boolean).join(' · ')})))+option('Move earlier',()=>update(()=>img.previousElementSibling?.before(img)))+option('Move later',()=>update(()=>img.nextElementSibling?.after(img)))+option('Remove photo',()=>update(()=>{img.remove();if(!f.children.length)f.remove()}),'danger'))
 $('#enlarge').onclick=()=>{modal.classList.toggle('zoom')}

}
document.addEventListener('keydown',e=>{
 if(modal.open||!e.metaKey)return
 if(e.key.toLowerCase()==='z'&&doc){e.preventDefault();e.shiftKey?historyMove(redo,undo):historyMove(undo,redo)}
 if(e.key.toLowerCase()==='k'&&doc){e.preventDefault();ask('Paste a URL','',url=>{restore();before();document.execCommand('insertHTML',false,linkify(url));mark()})}
})

function uncheck(e){
 remember();let l=block()
 if(!range?.collapsed||!l?.matches('div.check')||!l.contains(range.startContainer))return false
 let prefix=range.cloneRange();prefix.setStart(l,0)
 if(prefix.toString().length)return false
 e.preventDefault();before();l.classList.remove('check','done');mark();return true
}
function bold(){
 restore();before();document.execCommand('bold');remember();mark()
 $('.bold',foot).classList.toggle('active',document.queryCommandState('bold'))
}
const desktop=matchMedia('(min-width: 740px) and (pointer:fine)')
const side=document.createElement('aside')
document.body.prepend(side)
side.innerHTML='<nav><button data-page="Notes">Notes</button><button data-page="Library">Library</button><button data-page="Archive">Archive</button><button data-page="Trash">Recently Deleted</button><button data-page="Settings">Settings</button></nav><section><div class="row"><strong class="grow">Notes</strong><button class="libraryLink" data-page="Library">Library</button><button data-page="Quick" title="Quick add">＋</button><button data-page="New" title="New note">✎</button></div><input type="search" placeholder="Search"><div id="entries"></div></section>'
function toggleSide(){
 if(!desktop.matches){side.classList.toggle('drawer');sideList();return}
 let off=document.documentElement.classList.toggle('sideOff');localStorage.sideOff=String(off)
}
document.documentElement.classList.toggle('sideOff',localStorage.sideOff==='true')
function sideList(){
 if(!desktop.matches&&!side.classList.contains("drawer"))return
 let q=$('input',side).value.toLowerCase()
 let notes=items().filter(n=>!n.archive&&(!q||(displayTitle(n)+' '+plain(n.html)).toLowerCase().includes(q)))
 $('#entries').innerHTML=[true,false].map(pin=>{
 let rows=notes.filter(n=>!!n.pin===pin)
 if(pin)rows.sort(pinOrder)
 if(!rows.length)return ''
 return '<h4>'+(pin?'Pinned':'Recent')+'</h4>'+rows.map(n=>'<button data-note="'+esc(n.id)+'" class="'+(n===current?'selected':'')+'"><strong>'+esc(n.icon+' '+(displayTitle(n)||'New Note'))+'</strong><small>'+esc(plain(n.html).slice(0,80)||'No additional text')+'</small></button>').join('')
 }).join('')
 for(const el of all('button[data-note]',side))pinDrag(el,get(el.dataset.note))
}
$('input',side).oninput=sideList
side.onclick=e=>{
 let b=e.target.closest('button');if(!b)return
 side.classList.remove('drawer');let {note,page}=b.dataset
 if(note){tab='Notes';edit(get(note))}
 else if(page==='Quick')quick()
 else if(page==='New')newNote()
 else if(page==='Settings')settings()
 else home(page)
}
side.oncontextmenu=e=>{let b=e.target.closest('[data-note]');if(b){e.preventDefault();menu(get(b.dataset.note))}}
if(native)send({ready:true})
else start(Object.keys(localStorage).filter(k=>k.startsWith('jotti.')).map(k=>JSON.parse(localStorage[k])))

function toolIcons(){
 const glyphs={
 'Toggle sidebar':'M4 4h16v16H4Z M10 4v16 M6.5 8h1 M6.5 11h1',
 'Checklist':'M10 6h11M10 12h11M10 18h11M2 6l2 2 4-5M3 12a2 2 0 1 1 4 0a2 2 0 1 1-4 0M3 18a2 2 0 1 1 4 0a2 2 0 1 1-4 0',
 'Toggle heading':'M6 9l6 6 6-6',
 'Bullet list':'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
 'Outdent':'M3 5h18M3 19h18M11 10h10M11 14h10M7 9l-3 3 3 3',
 'Indent':'M3 5h18M3 19h18M11 10h10M11 14h10M4 9l3 3-3 3',
 'Insert table':'M3 4h18v16H3Z M3 9h18M3 14h18M12 4v16',
 'Photos':'M3 4h18v16H3Z M3 16l6-6 5 5 3-3 4 4M15 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
 'Section options':'M3 6h12M3 12h9M3 18h7M15 15l3 3 4-5',
 'Undo':'M9 5l-5 5 5 5M4 10h10q6 0 6 7v2',
 'Redo':'M15 5l5 5-5 5M20 10H10q-6 0-6 7v2',
 'New note':'M18 12v8H4V6h9M10 14l1-4 9-9 3 3-9 9Z'
 }
 for(let b of all('header button,footer button,aside button[title]')){
 let path=glyphs[b.title];if(!path)continue
 b.innerHTML='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>'
 }
}

function emojiPicker(n,anchor){
 const recent=JSON.parse(localStorage.recentIcons||'[]')
 const favourites=['🗽 new york nyc statue of liberty','✈️ travel flight plane trip','🧳 luggage travel suitcase packing','☕ coffee cafe tea','📝 notes pencil','👗 outfit clothes dress','👠 shoes heels','💍 jewellery jewelry ring wedding','🧵 sewing thread','🪩 party disco ball','💄 makeup lipstick','👜 handbag bag','🧴 skincare toiletries lotion','📷 photos camera','🛍️ shopping bags','🏡 home house','🏝️ holiday island beach','🍒 cherry cherries','🎀 bow ribbon','✨ sparkles','🌷 tulip flower','🩷 pink heart','🪡 sewing needle','🙇‍♀️ woman bowing','🇺🇸 united states usa america','🇦🇺 australia','🇰🇷 south korea seoul','🇯🇵 japan','🇮🇹 italy','🇫🇷 france','🇬🇧 uk britain','👩‍💻 work computer']
 const catalog=new Map()
 for(let row of [...favourites,...(typeof emojiNames==="undefined"?[]:emojiNames)]){
  let i=row.indexOf(' '),icon=row.slice(0,i)
  catalog.set(icon,((catalog.get(icon)||'')+' '+row.slice(i+1)).trim())
 }
 function choose(icon){
  if(icon)localStorage.recentIcons=JSON.stringify([icon,...recent.filter(x=>x!==icon)].slice(0,8))
  closeBox();flush();n.icon=icon;save(n)
  if(current===n)$('#emoji').textContent=icon||'☺'
  if(!current)list()
 }
 box('Choose emoji','<input id="emojiSearch" type="search" placeholder="Search or paste an emoji" aria-label="Search emoji"><div id="emojiResults"></div>'+btn('Remove emoji',()=>choose(''),'accent'))
 modal.classList.add('picking')
 if(anchor&&innerWidth>520){
  let r=anchor.getBoundingClientRect()
  modal.style.setProperty('--picker-x',Math.max(8,Math.min(innerWidth-346,r.left-8))+'px')
  modal.style.setProperty('--picker-y',Math.max(8,Math.min(innerHeight-modal.offsetHeight-12,r.bottom+4))+'px')
 }else{modal.style.removeProperty('--picker-x');modal.style.removeProperty('--picker-y')}
 const field=$('#emojiSearch'),results=$('#emojiResults')
 function render(){
  const q=field.value.trim().toLowerCase()
  const groups=[]
  if(!q&&recent.length)groups.push(['Recent',recent])
  const found=[...catalog.keys()].filter(e=>!q||e.includes(q)||q.split(/\s+/).every(w=>catalog.get(e).includes(w)))
  if(q&&/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(q)&&[...new Intl.Segmenter().segment(q)].length===1&&!found.includes(q))found.unshift(q)
  groups.push([q?'Results':'Emoji',found])
  results.innerHTML=groups.map(([name,icons])=>'<small>'+name+'</small><div>'+icons.map(e=>'<button type="button" data-icon="'+esc(e)+'" title="'+esc(catalog.get(e)||e)+'" class="'+(e===n.icon?'active':'')+'">'+esc(e)+'</button>').join('')+'</div>').join('')+(found.length?'':'<p>No matches. Try another word or paste an emoji.</p>')
  results.scrollTop=0
 }
 field.oninput=render
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('[data-icon]',results)?.click()}
 results.onclick=e=>{let b=e.target.closest('[data-icon]');if(b)choose(b.dataset.icon)}
 render();if(matchMedia('(pointer:fine)').matches)field.focus()
}
modal.addEventListener('click',e=>{
 if(e.target!==modal)return
 let r=modal.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeBox()
})
