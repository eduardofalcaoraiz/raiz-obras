'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {links,normalizeTicket}=require('./real-estate-discovery.cjs');

test('ignores zero placeholders from Zeev link fields, tasks and descriptions',()=>{
 const ticket={
  id:250123,masterInstanceId:'00000000',starterInstanceId:240001,
  instanceTasks:[{subprocessId:'0000'},{subprocessId:'240002'}],
  formFields:[
   {name:'ticketRaiz',value:'000000 240002 240003 250123'},
   {name:'descricao',value:'Referente ao TR 00000 e ao TR 240004.'}
  ]
 };
 assert.deepEqual(links(ticket),['240001','240002','240003','240004']);
});

test('reads due dates with a Zeev time suffix without shifting the business day',()=>{
 const ticket=(primary,fallback)=>normalizeTicket({id:250123,active:true,formFields:[
  {name:'dataDeVencimento',value:primary},{name:'vencimento',value:fallback}
 ]});
 assert.equal(ticket('07/12/2026 00:00:00').vencimento,'2026-12-07');
 assert.equal(ticket('2026-12-07T23:59:00-03:00').vencimento,'2026-12-07');
 assert.equal(ticket('31/02/2026','04/03/2026').vencimento,'2026-03-04');
 assert.equal(ticket('2026-02-29').vencimento,null);
 assert.equal(ticket('29/02/2028').vencimento,'2028-02-29');
 assert.equal(ticket('07/12/2026 00:00:00').status,'Em andamento');
});
