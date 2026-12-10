const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {date,ticket,installments,installmentDue,plan}=require('../scripts/capex-cycle.js');

assert.equal(date('31/12/2026'),'2026-12-31');
assert.equal(date('2027-01-01T00:00:00Z'),'2027-01-01');
assert.equal(date('29/02/2027'),'');
assert.equal(date('29/02/2028'),'2028-02-29');
assert.equal(ticket({start_date_time:'2026-12-28',raw_fields:[{label:'Data de vencimento *',value:'02/01/2027'}]}).year,2027);
assert.equal(ticket({pagamento:{previsao_pagamento:'2027-01-10'}}).year,null);
assert.equal(ticket({pagamento:{parcelas:[{vencimento:'2026-12-31'},{vencimento:'2027-01-01'}]}}).year,null);
assert.equal(ticket({pagamento:{parcelas:[{vencimento:'2027-01-01'},{}]}}).year,null);
assert.equal(ticket({pagamento:{parcelas:[{vencimento:'2027-01-01'},{vencimento:'2027-02-01'}]}}).year,2027);
const finance={pagamento_json:{parcelas:[
  {numero:3,vencimento:'2027-03-05',valor:60.01},
  {numero:1,vencimento:'2026-12-20',valor:80.75},
  {numero:2,vencimento:'2027-02-10',valor:60.01}
]}};
assert.equal(ticket(finance).reason,'vencimentos em anos diferentes');
const parts=installments(finance);
assert.deepEqual(parts.map(p=>[p.numero,p.ano,Math.round(p.valor*100)]),[[1,2026,8075],[2,2027,6001],[3,2027,6001]]);
assert.equal(parts.reduce((sum,p)=>sum+Math.round(p.valor*100),0),20077);
for(const patch of [{numero:1},{vencimento:'2027-02-29'},{valor:60.011},{valor:0}]){
  assert.deepEqual(installments({pagamento:{parcelas:[parts[0],{...parts[1],...patch}]}}),[]);
}
assert.equal(installmentDue({alocacaoParcelas:parts[1]}),'2027-02-10');
assert.equal(installmentDue({alocacaoParcelas:{vencimento:'2027-02-29'}}),'');
const row=(id,ano,dados={})=>({id,ano,ticket_raiz_instance_id:id,ticket_raiz_dados:dados,updated_at:'stamp',orcamento:100});
const items=[row(10,2026),row(11,2026,{compraVinculada:{tr:12}}),row(12,2026),row(13,2026),row(14,2024)];
const mirror=new Map([10,11,12,14].map(id=>[String(id),{campos_extraidos:{dataVencimento:'2027-01-01'}}]));
const results=plan(items,mirror);
assert.deepEqual(results.changes.map(r=>[r.id,r.from,r.to,r.value]),[[10,2026,2027,100]]);
assert.deepEqual(results.review.map(r=>r.tr),['11','12','14']);
assert.equal(results.stats.withoutDue,1);
assert.equal(items[0].ano,2026);
const installmentItem=row(25,2027,{alocacaoParcelas:parts[1]});
assert.equal(plan([installmentItem],new Map([['25',finance]])).stats.alreadyCorrect,1);
const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
const start=html.indexOf('function capexCyclePeriod(');
const end=html.indexOf('\n}',start)+2;
const period=vm.runInNewContext(html.slice(start,end)+'\nJSON.stringify(capexCyclePeriod(2027))');
assert.deepEqual(JSON.parse(period),{start:'2027-01-01',end:'2027-12-31',label:'01/01 a 31/12/2027'});
console.log('PASS: calendar periods, confirmed due dates, and conservative remanagement');
