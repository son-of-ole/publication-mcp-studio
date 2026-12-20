export const reviewHtml = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Private publication review</title>
<link rel="stylesheet" href="./review.css"><script type="module" src="./review.js"></script></head>
<body>
<header><strong>Publication review</strong><span>Private draft</span></header>
<main>
<p id="loading" role="status">Opening the review…</p>
<noscript>JavaScript is required to open this private link.</noscript>
<div id="workspace" hidden>
<section>
<div class="tools" aria-label="Reading mode" role="group">
<button type="button" data-tab="preview" aria-pressed="true">Preview</button>
<button type="button" data-tab="diff" aria-pressed="false">Changes</button>
<button type="button" data-tab="source" aria-pressed="false">Markdown</button>
<button type="button" id="jump">Feedback ↓</button>
</div>
<article id="preview"><h1 id="title"></h1><p id="authors"></p><p id="abstract"></p><div id="prose"></div></article>
<section hidden id="diff"><h2>Changes</h2><p id="compared"></p><div id="patch"></div></section>
<pre id="source" hidden></pre>
</section>
<aside tabindex="-1">
<p id="state"></p><p id="expiry"></p>
<h2>Feedback</h2>
<div id="comments" aria-live="polite"></div>
<form id="feedback">
<label>Your name<input name="name" required maxlength="90" autocomplete="name"></label>
<label>Comment<textarea name="message" maxlength="2000" rows="4" placeholder="What should change?"></textarea></label>
<details><summary>Suggest an edit</summary>
<label>Original text<textarea name="selection" maxlength="1500" rows="2"></textarea></label>
<label>Suggested wording<textarea name="suggestion" maxlength="3000" rows="3"></textarea></label>
</details>
<button value="comment">Add comment</button>
<div id="decisions" hidden>
<p>Your decision applies to this draft. Publication is a separate step.</p>
<button value="approved" class="primary">Approve draft</button>
<button value="changes_requested">Request changes</button>
<button value="rejected" class="reject">Reject</button>
</div>
</form>
<p role="status" id="status"></p>
</aside></div>
</main></body></html>`

export const reviewCss = `
:root{font:16px/1.5 system-ui,sans-serif;color:#162628;background:#fcfcf9;--green:#116457;--border:#d1dcd7}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:auto;max-width:1220px;padding:0 clamp(16px,4vw,54px);overflow-wrap:anywhere}
header,.tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
header{justify-content:space-between;padding:22px 0;border-bottom:1px solid #425854}
header strong,h1,h2,h3{font-family:Georgia,serif;line-height:1.15;letter-spacing:-.025em}
header strong{font-size:clamp(1.3rem,5vw,1.65rem)}
#jump{display:none}
header span,#state{font-size:.74rem;text-transform:uppercase;letter-spacing:.08em;font-weight:700;color:var(--green)}
main{padding:28px 0 70px}
#workspace{display:grid;grid-template-columns:minmax(0,1fr) 345px;gap:6%}
.tools{margin-bottom:32px}
h1{font-size:clamp(2.1rem,4vw,3.6rem);font-weight:500;margin:20px 0 10px}
h2{font-size:1.6rem}
#authors,#expiry,#compared,aside p{font-size:.88rem;color:#506361}
#abstract{font:italic 1.2rem/1.6 Georgia,serif}
article{font:1.17rem/1.7 Georgia,serif}
a,summary{color:var(--green);text-underline-offset:.16em;cursor:pointer}
img{max-width:100%;height:auto}
pre,code{white-space:pre-wrap;font: .9rem/1.7 ui-monospace,monospace}
pre,blockquote{padding:14px;background:#f0f3ef;margin:14px 0}
table{display:block;overflow-x:auto;font-size:.93rem;border-collapse:collapse}
th,td{border:1px solid var(--border);padding:7px}
button{border:1px solid #b8ccc5;border-radius:8px;background:white;color:var(--green);padding:10px 13px;font:600 .875rem system-ui;cursor:pointer}
button:disabled{opacity:.6;cursor:wait}
button:hover,button[aria-pressed=true]{background:#e5f1ed}
.primary{background:var(--green);color:white;border-color:var(--green);display:block;width:100%;margin:10px 0}
.primary:hover{background:#0a453d}
.reject{color:#9a2c1f}
aside{padding:22px;border:1px solid var(--border);border-radius:14px;align-self:start;background:white}
aside h2{margin:20px 0 12px}
aside p{margin:9px 0}
aside details{margin:12px 0}
aside label{font-size:.85rem;font-weight:600;display:block;margin:12px 0}
input,textarea{border:1px solid #a9bbb3;border-radius:6px;padding:9px;font:1rem/1.4 system-ui;width:100%;display:block;margin-top:6px}
textarea{resize:vertical}
#comments>div{border-top:1px solid var(--border);padding:10px 0;font-size:.88rem}
#comments p{white-space:pre-wrap}
#decisions{margin-top:16px;border-top:1px solid var(--border);padding-top:8px}
#patch pre{margin:0;border-left:4px solid transparent}
#patch .added,ins{background:#dcf5e9;border-color:#218870;text-decoration:none}
#patch .removed,del{background:#ffe3da;border-color:#bc4e30}
del,ins{display:block;padding:6px;margin:4px 0}
#status{font-weight:600;color:var(--green)}
:focus-visible{outline:3px solid #166d60;outline-offset:3px}
@media(max-width:825px){#jump{display:inline-block;border:0;padding-inline:4px;background:none;text-decoration:underline}#workspace{display:block}aside{margin-top:24px}.tools{margin-bottom:20px}article{font-size:1.1rem}}
`

export const reviewJs = `
const byId=id=>document.getElementById(id)
const put=(id,value)=>{byId(id).textContent=value}
const show=(id,visible)=>{byId(id).hidden=!visible}
const [id,key]=location.hash.slice(1).split('.')
const form=byId('feedback')
const buttons=Array.from(document.querySelectorAll('[data-tab]'))
let digest
byId('jump').onclick=()=>document.querySelector('aside').focus()
const tabs=['preview','source','diff']
for(const button of buttons)button.onclick=()=>{
  for(const tab of tabs)show(tab,tab===button.dataset.tab)
  for(const other of buttons)other.setAttribute('aria-pressed',String(other===button))
}
async function call(path,body={}){
  if(!id||!key)throw new Error('Open the full private link, including the part after #.')
  const response=await fetch('./review/'+path,{method:'POST',credentials:'omit',cache:'no-store',
    headers:{'Content-Type':'application/json',Authorization:'Review '+key},body:JSON.stringify({identifier:decodeURIComponent(id),...body})})
  if(!response.ok)throw new Error((await response.json().catch(()=>null))?.error || 'Review unavailable. Reload to try again.')
  return path==='file'?response.blob():response.json()
}
function append(parent,tag,text){
  const node=document.createElement(tag)
  node.textContent=text
  parent.append(node)
  return node
}
function status(review){
  digest=review.digest
  const labels={pending:'Awaiting review',approved:'Approved',changes_requested:'Changes requested',rejected:'Rejected'}
  put('state',labels[review.status]||'Closed')
  put('expiry','Requested by '+review.requestedBy+'. Link expires '+new Date(review.expiresAt).toLocaleString()+'.')
  show('feedback',review.status==='pending')
  show('decisions',review.canDecide)
  const box=byId('comments')
  box.replaceChildren()
  if(!review.comments.length)append(box,'p','No comments yet.')
  for(const item of review.comments){
    const row=append(box,'div','')
    append(row,'strong',item.author)
    append(row,'p',new Date(item.at).toLocaleString())
    append(row,'p',item.message)
    if(item.selection)append(row,'del',item.selection)
    if(item.suggestion)append(row,'ins',item.suggestion)
  }
}
form.onsubmit=async event=>{
  event.preventDefault()
  const data=Object.fromEntries(new FormData(form))
  const action=event.submitter?.value||'comment'
  if(action!=='comment')data.decision=action
  if(action==='comment'&&!data.message.trim()){put('status','Enter a comment first.');return}
  for(const b of form.querySelectorAll('button'))b.disabled=true
  put('status','Saving…')
  try{
    const saved=await call('feedback',{...data,expectedDigest:digest})
    status(saved.review)
    for(const area of form.querySelectorAll('textarea'))area.value=''
    put('status',(action==='comment'?'Comment saved.':'Decision saved.')+(saved.notification==='failed'?' The email could not be sent.':''))
  }catch(error){put('status',error.message)}
  finally{for(const b of form.querySelectorAll('button'))b.disabled=false}
}
const files=new Map()
async function loadAsset(element){
  const url=element.dataset.file
  try{
    if(!files.has(url))files.set(url,call('file',{url}).then(blob=>URL.createObjectURL(blob)))
    const local=await files.get(url)
    if(element.tagName==='IMG')element.src=local
    else {element.href=local;element.download=url.split('/').pop()}
  }catch{element.replaceWith(document.createTextNode('Attachment unavailable'))}
}
window.addEventListener('pagehide',()=>{for(const file of files.values())file.then(url=>URL.revokeObjectURL(url)).catch(()=>{})})
try{
 const result=await call('details')
 put('title',result.title)
 put('authors',result.authors.join(', '))
 put('abstract',result.abstract)
 put('source',result.markdown)
 put('compared',result.comparison)
 if(!result.changes.length)put('patch','No text changes.')
 for(const change of result.changes) {
   const block=append(byId('patch'),'pre',(change.added?'+ ':change.removed?'− ':'  ')+change.value)
   block.className=change.added?'added':change.removed?'removed':'same'
 }
 byId('prose').innerHTML=result.html
 for(const element of byId('prose').querySelectorAll('[data-file]'))void loadAsset(element)
 status(result.review)
 show('loading',false)
 show('workspace',true)
}catch(error){put('loading',error.message)}
`
