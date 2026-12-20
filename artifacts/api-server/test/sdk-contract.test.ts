import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Readable, Writable } from 'node:stream'
import { createLocalPublicationPlatform, createPublicationFetchHandler, runPublicationMcpStdio } from '@publication-mcp-studio/platform'
import { createPublicationClient } from '../../../packages/publication-client/src/index.js'

for (const host of ['reference','portable']) test(host + ' SDK compatibility', async t => {
  const root = await mkdtemp(join(tmpdir(), 'publication-sdk-'))
  t.after(() => rm(root, {recursive:true,force:true}))
  let origin = 'http://localhost'
  const platform = createLocalPublicationPlatform({rootDir:root,seedDemoContent:false})
  let token = 'temporary'
  const handler = createPublicationFetchHandler({platform, staticTokens:[token], basePath:'/api/publications',requireReview:true})
  let transport = (async (url, init) => handler(new Request(url,init))) as typeof fetch
  if (host === 'reference') {
    const login = {email:'reader@example.invalid',password:'temporary-local-password'}
    const env = {PUBLICATION_PLATFORM_ADAPTER:'local',PUBLICATION_LOCAL_ROOT_DIR:root,PUBLICATION_LOCAL_SEED_DEMO_CONTENT:'false',
      PUBLICATION_ADMIN_EMAIL:login.email,PUBLICATION_ADMIN_PASSWORD:login.password,PUBLICATION_API_SECRET:'test-only-secret',
      PUBLICATION_ADMIN_ORIGIN:'',PUBLICATION_REQUIRE_REVIEW:'true',LOG_LEVEL:'silent'}
    const previous = {...process.env}
    Object.assign(process.env,env)
    t.after(() => { for (const k of Object.keys(env)) if(previous[k]===undefined) delete process.env[k]; else process.env[k]=previous[k] })
    const {default: app} = await import('../src/app.js')
    const server = app.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(() => { server.close();server.closeAllConnections() })
    origin = 'http://127.0.0.1:' + (server.address() as {port:number}).port
    token = (await createPublicationClient({origin}).adminLogin(login)).token.token
    transport = fetch
  }
  const client = createPublicationClient({origin,token,fetch:transport})
  await t.test('saved fields, repeated tag filters, summaries and explicit clears agree', async () => {
    const input = {title:'Science',slug:'science',body:'Body',category:'science',tags:['latex','math']}
    const draft = (await client.createArticle(input)).article
    const other = (await client.createArticle({title:'Second',slug:'second',body:'Body',metadata:{publicationLabel:'science',tags:['latex','math']}})).article
    for (const a of [draft,other]) {
      assert.equal(a.category,'science')
      assert.deepEqual(a.tags,['latex','math'])
    }
    const query = {status:'draft' as const,tag:'latex',tags:['math','latex'],category:'science'}
    assert.equal((await client.listArticles(query)).total,2)
    assert.equal((await client.listArticles({...query,tags:['other','math']})).total,0)
    const summary = (await client.getArticle(other.id,false)).article
    assert.equal(summary.document,undefined)
    assert.equal(summary.contentMarkdown,undefined)
    await client.updateArticle(other.id,{category:null,tags:[]})
    assert.equal((await client.listArticles(query)).total,1)
    assert.deepEqual((await client.getArticle(other.id)).article.tags,[])
    assert.equal((await client.getArticle(other.id)).article.category,null)
  })
  await t.test('blank revisions and stale reviews never replace reviewed work', async () => {
    const input = {title:'Reviewed',slug:'reviewed',body:' '}
    await assert.rejects(client.createArticle({...input,status:'published'}),{code:'review_required'})
    const {article:{id}}=await client.createArticle(input)
    assert.equal((await client.preparePublication(id)).ready,false)
    await assert.rejects(client.updateArticle(id,{status:'published'}),{code:'review_required'})
    await client.updateArticle(id,{body:'First'})
    const first=await client.preparePublication(id)
    await client.updateArticle(id,{body:'Second'})
    await assert.rejects(client.publishArticle(id),{code:'review_required'})
    await assert.rejects(client.publishArticle(id,{expectedDigest:first.digest}),{code:'draft_changed'})
    const check=await client.preparePublication(id)
    const sent=await client.callTool<any>('publish_article',{identifier:id,expectedDigest:check.digest})
    assert.equal(sent.result.structuredContent.article.status,'published')
    const rev=(await client.createRevision(id)).article
    await client.updateArticle(rev.id,{contentMarkdown:'---\ntitle: "Only a title"\n---\n\n '})
    const empty=await client.preparePublication(rev.id)
    assert.equal(empty.ready,false)
    assert.equal(empty.issue?.code,'empty_publication')
    await assert.rejects(client.publishRevision(rev.id,empty.digest),{code:'empty_publication'})
    assert.match((await client.getArticle(id)).article.contentMarkdown!,/Second/)
  })
  await t.test('managed media prevents broken renames and missing files block publication',async()=>{
    const {article:{id}}=await client.createArticle({slug:'file',title:'File',body:'Data'})
    const {asset}=await client.uploadMedia({identifier:id,fileName:'data.csv',data:new TextEncoder().encode('a,b\n1,2\n')})
    await assert.rejects(client.updateArticle(id,{slug:'broken'}),{code:'media_slug_fixed'})
    await client.attachMedia(id,{url:asset.publicUrl})
    const review=await client.preparePublication(id)
    assert.equal(review.ready,true)
    await platform.mediaStore.deleteMedia(asset.path)
    assert.equal((await client.preparePublication(id)).ready,false)
    await assert.rejects(client.publishArticle(id,{expectedDigest:review.digest}),{code:'media_unavailable'})
  })
  await t.test('50 tied rows stay compact over stdio and paginate exactly once',async()=>{
    const createdAt='2026-12-01T01:00:00.000Z'
    const expected=new Set<string>()
    for(let i=0;i<50;i++) {
      const id=crypto.randomUUID()
      expected.add(id)
      await platform.publicationStore.createArticle({id,title:'Entry',slug:'entry-'+i,contentMarkdown:'X'.repeat(45000),category:'batch',tags:[],status:'published',metadata:{},createdAt,updatedAt:createdAt})
    }
    let cursor: string|undefined
    for(let i=0;i<5;i++){
      const result=await client.listArticles({category:'batch',limit:10,cursor})
      assert.equal(result.articles.length,10)
      for(const a of result.articles) assert.ok(expected.delete(a.id))
      cursor=result.nextCursor
    }
    assert.equal(expected.size,0)
    const payload={jsonrpc:'2.0',id:12,method:'tools/call',params:{name:'list_articles',arguments:{category:'batch',limit:50,includeContent:false}}}
    let raw=''
    await runPublicationMcpStdio({url:origin+'/api/publications/mcp',getAuthorization:async()=>'Bearer '+token,fetch:transport,
      input:Readable.from([JSON.stringify(payload)+'\n']),output:new Writable({write(data,_,done){raw+=String(data);done()}})})
    assert.equal(JSON.parse(raw).result.structuredContent.articles.length,50)
    assert.ok(raw.length<50000)
    assert.doesNotMatch(raw,/XXXXXX/)
  })
})
