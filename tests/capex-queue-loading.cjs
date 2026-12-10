const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

const html = readFileSync(require.resolve('../index.html'),'utf8');
const block = (from,to) => html.slice(html.indexOf(from),html.indexOf(to));
const queueCode = [
  block('async function selectAllRows(', 'const CAPEX_ZEEV_LIST_COLUMNS='),
  block('function capexZeevMergeQueue(', 'async function ensureCapexZeevDetail('),
  block('let capexZeevQueueComplete=', 'function scheduleCapexZeevWarmLoad('),
  'globalThis.queueComplete=()=>capexZeevQueueComplete;',
].join('\n');

function fixture(rows,{failAfterFirst=false}={}){
  const paints=[],queries=[];
  let releaseTail;
  const tail = new Promise(resolve=>{releaseTail=resolve;});
  const ctx = vm.createContext({
    currentUser:{id:'case-user'},capexZeevSolicitacoes:[],capexZeevHiddenCache:new WeakMap(),
    capexZeevLoading:null,capexZeevLoaded:false,capexZeevLoadError:null,capexZeevSyncState:null,capexZeevLastSyncStamp:'',
    CAPEX_ZEEV_QUEUE_COLUMNS:'id,status',document:{getElementById:()=>null},AbortSignal,
    console:{warn:()=>{}},isRegistrosViewActive:()=>true,updateNavBadge:()=>{},
    capexZeevSyncStamp:()=>'',capexZeevRecordQueueNotifications:()=>{},
    refreshCapexZeevSyncState:()=>new Promise(()=>{}),CapexReviews:{refreshCount:async()=>{}},
    renderRegistrosPendentes:()=>paints.push(ctx.capexZeevSolicitacoes.length),
    db:{from(){
      let size=0,first=false,before=Infinity,allowed;
      return {
        select(){return this;},eq(){first=true;allowed=['pendente'];return this;},
        in(_key,list){allowed=list;return this;},order(){return this;},
        limit(n){size=n;return this;},lt(_key,id){before=id;return this;},
        abortSignal(){return this;},
        then(resolve,reject){
          queries.push({size,first,before});
          const data=rows.filter(row=>allowed.includes(row.status)&&row.id<before).sort((a,b)=>b.id-a.id).slice(0,size);
          const result=first?Promise.resolve({data}):tail.then(()=>failAfterFirst?{error:new Error('timeout')}:{data});
          return result.then(resolve,reject);
        },
      };
    }},
  });
  vm.runInContext(queueCode,ctx);
  return {ctx,paints,queries,releaseTail};
}

const records = () => Array.from({length:305},(_,i)=>({id:i+1,status:i<5?'ignorado':'pendente'}));
const tick = () => new Promise(resolve=>setImmediate(resolve));

test('first results appear while both the status and the rest of the queue are still loading',async()=>{
  const {ctx,paints,queries,releaseTail}=fixture(records());
  const loading=ctx.refreshCapexZeevQueue();
  assert.equal(ctx.refreshCapexZeevQueue(),loading);
  await tick();
  assert.deepEqual(paints,[72]);
  assert.equal(ctx.queueComplete(),false);
  assert.ok(ctx.capexZeevSolicitacoes.every(row=>row.status==='pendente'));
  const edited=ctx.capexZeevSolicitacoes.find(row=>row.id===305);
  ctx.capexZeevApplyQueueChange(edited,{status:'aprovado'});
  releaseTail();
  const result=await loading;
  assert.deepEqual(paints,[72,305]);
  assert.equal(ctx.queueComplete(),true);
  assert.equal(queries[2].before,6);
  assert.equal(result.find(row=>row.id===305).status,'aprovado');
  assert.equal(new Set(result.map(row=>row.id)).size,305);
});

test('a failed later page keeps the visible tickets and exposes an error instead of an endless wait',async()=>{
  const {ctx,releaseTail}=fixture(records(),{failAfterFirst:true});
  const loading=ctx.refreshCapexZeevQueue();
  await tick();
  releaseTail();
  assert.equal((await loading).length,72);
  assert.equal(ctx.capexZeevLoadError,'timeout');
  assert.equal(ctx.capexZeevLoading,null);
  assert.equal(ctx.queueComplete(),false);
});

test('a late page is discarded after the session changes',async()=>{
  const {ctx,releaseTail}=fixture(records());
  const loading=ctx.refreshCapexZeevQueue();
  await tick();
  ctx.currentUser={id:'other-user'};
  ctx.capexZeevSolicitacoes=[];
  releaseTail();
  assert.equal((await loading).length,0);
  assert.equal(ctx.capexZeevSolicitacoes.length,0);
});
