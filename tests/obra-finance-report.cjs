const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const report=require('../scripts/obra-finance-report.js');
const lib=require('../vendor/pdf-lib/pdf-lib.min.js');
const fixture={nome:'Sá Pereira Recreio',investimento_disponivel:4200000,construtoras:[{seq:1,nome:'WS Soares'}],pag:[
 {ben:'A',v:100.13,st:'PAGO',pagaEm:'2026-10-14',construtora_seq:1,pagn:'Davelino',ref:'Descrição completa e longa. '.repeat(160)},
 {ben:'B',v:50,st:'PENDENTE',venc:'2026-11-30',pagn:'JP'},
 {ben:'EXCLUIR EXTRA',v:80,st:'PAGO',escopoFin:'extra'},
 {ben:'EXCLUIR CANCELADO',v:22,st:'CANCELADO'},
]};
const base={date:'30/11/2026',description:p=>p.ref,fiscal:p=>p.nfNum||'Sem nota',contracted:3700000,color:'#f18b21'};
const data=report.build(fixture,{...base,allocations:o=>o.pag.flatMap(p=>p.pagn==='Davelino'?[{...p,pagn:'R.E.',v:50.07},{...p,pagn:'JP',v:50.06}]:[p])});
assert.deepEqual(data.total,{paid:10013,pending:5000});
assert.equal(data.groups[1][2].pending,0);
assert.equal(data.groups[2][2].pending,5000);
assert.deepEqual(data.rows.map(x=>x.ben),['A','B']);
assert.equal(data.sources.reduce((s,[,v])=>s+v.paid,0),data.total.paid);
const manchester=report.build({pag:[
 {st:'PENDENTE',ref:'PROVIS\u00c3O SEM COBRAN\u00c7A | item 4',nf_tipo:'OR\u00c7AMENTO - COBRAR NF',v:203141.19,pagn:'Hashimoto'},
 {st:'PENDENTE',ref:'PROVIS\u00c3O SEM COBRAN\u00c7A | item 3',nf_tipo:'OR\u00c7AMENTO - COBRAR NF',v:32525.05,pagn:'Hashimoto'},
 {st:'PENDENTE',nfNum:'89879',v:2629.74,venc:'2026-12-21',pagn:'WMJ'},
 {st:'PAGO',v:238255.81,pagn:'Novo Horizonte'},
]},base);
assert.deepEqual(manchester.total,{paid:23825581,pending:262974});
assert.deepEqual(manchester.sources.map(([name])=>name),['Novo Horizonte','WMJ']);
const linkedReport=report.build({investimento_disponivel:1000,construtoras:[{seq:1,nome:'Principal'}],pag:[
 {ben:'Duas referencias',v:10,st:'PAGO',construtora_seq:1,contrato_seq:2,paga_em:'2026-10-10'},
 {ben:'Construtora',v:20,st:'Quitado',construtora_seq:1,paga_em:'2026-11-01'},
 {ben:'Extra (snake case)',v:50,st:'PAGO',escopo_fin:'extra'},
 {ben:'Reprovado',v:40,st:'REPROVADO'},
]},{contracted:1000});
assert.deepEqual(linkedReport.total,{paid:3000,pending:0});
assert.deepEqual(linkedReport.groups[0][2],{paid:2000,pending:0});
assert.deepEqual(linkedReport.groups[1][2],{paid:1000,pending:0});
assert.deepEqual(linkedReport.rows.map(x=>x.ben),['Duas referencias','Construtora']);
const unlinkedReport=report.build({construtoras:[{seq:1,nome:'Principal'}],pag:[{ben:'Sem vinculo',v:25,st:'PAGO'}]},{contracted:1000});
assert.deepEqual(unlinkedReport.groups[0][2],{paid:0,pending:0});
assert.deepEqual(unlinkedReport.groups[1][2],{paid:2500,pending:0});
(async()=>{
 const bytes=await report.pdf(fixture,base,lib);
 assert.ok((await lib.PDFDocument.load(bytes)).getPageCount()>=2);
 const real=path.join(__dirname,'..','real-sample.json');
 if(fs.existsSync(real))for(const o of JSON.parse(fs.readFileSync(real))){
  const contracted=(o.construtoras||[]).reduce((a,c)=>a+Number(c.valor||0),0)||Number(o.contratado||0);
  const logoName={5:'assets/brands/colegio-qi-original.png',7:'LOGO DO SÁ PEREIRA.png',16:'LOGO DO MATRIZ EDUCAÇÃO.png'}[o.id];
  const qiPreview=path.join(__dirname,'..','qa-qi.png');
  const logoPath=o.id===5&&fs.existsSync(qiPreview)?qiPreview:path.resolve(__dirname,'..','..','..','raiz_obras_reale_state',logoName||'');
  const logo=fs.existsSync(logoPath)&&logoName?{url:logoName,bytes:fs.readFileSync(logoPath)}:null;
  const allocations=o=>o.pag.flatMap(p=>p.funding?.length?p.funding.map(f=>({...p,pagn:f.name,v:p.v*f.percent/100})):p);
  const settings={...base,contracted,logo,allocations,color:{5:'#e5001d',7:'#0080b5',16:'#007988'}[o.id]};const book=report.build(o,settings);
  assert.ok(book.groups.some(s=>s[1]===Math.round(contracted*100)));
  assert.ok(book.rows.every(p=>(p.escopoFin||'obra')==='obra'));
  if(o.id===5){assert.equal(book.sources.some(([n])=>/^UP /.test(n)),false);assert.equal(book.rows.find(p=>/^AXA /.test(p.ben)).pagaEm,'2026-11-27');}
  if(o.id===16)assert.equal(book.external,false);
  const pdf=await report.pdf(o,settings,lib);
  const count=(await lib.PDFDocument.load(pdf)).getPageCount();
  fs.writeFileSync(path.join(__dirname,'..',`sample-${o.id}.pdf`),pdf);
  console.log(o.id,o.nome,book.rows.length,book.total,count);
 }
 console.log('Obra finance report verified');
})().catch(e=>{console.error(e);process.exitCode=1;});
