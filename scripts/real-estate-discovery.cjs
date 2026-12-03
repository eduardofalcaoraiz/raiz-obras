'use strict';
const crypto=require('node:crypto');
const OWNER_EMAIL='eduardo.falcao@raizeducacao.com.br';
const fields=['informacoes','informacoesReferentesASolicitacao','descricaoDaNotaFiscal','informacoesNecessariasParaAElaboracaoDoDocumento','descrevaComOMaiorNumeroDeDetalhesASuaNecessidade','descricao','nomeCompleto','e-MailDoSolicitante','emailDoSolicitante','fornecedor','nomeDoFornecedor','cgc','cnpjDoFornecedor','cnpj','centroDeCusto','codigoDoCentroDeCusto','unidadeFilial','unidadeFilial2','valorTotalDoPagamento','valorTotal','valor','dataDeVencimento','vencimento','aluguel','iptu','condominio','incendio','agua','luz','gas','numeroDaSolicitacao','numeroDoTicket','ticketDeOrigem','solicitacaoOrigem','numeroDaSolicitacaoDeCompra','ticketRaiz','anexarNotaFiscal','anexarBoleto','anexarComprovante','contrato','competencia','mesDeCompetencia'];
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const digits=v=>String(v||'').replace(/\D/g,'');
function amount(v){if(v==null||String(v).trim()==='')return null;if(typeof v==='number')return Number.isFinite(v)?Math.round(v*100)/100:null;const s=String(v).replace(/R\$|\s/g,'');if(!/^-?[\d.,]+$/.test(s))return null;const n=Number(s.includes(',')?s.replace(/\./g,'').replace(',','.'): /^-?\d{1,3}(?:\.\d{3})+$/.test(s)?s.replace(/\./g,''):s);return Number.isFinite(n)?Math.round(n*100)/100:null;}
function date(v){
 const s=String(v||'').trim();
 const br=s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/);
 const iso=br?`${br[3]}-${br[2]}-${br[1]}`:s.match(/^(\d{4}-\d{2}-\d{2})(?=$|[ T]\d{1,2}:\d{2})/)?.[1];
 if(!iso)return null;
 const day=new Date(iso+'T12:00:00Z');
 return Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===iso?iso:null;
}
function get(t,...names){for(const name of names){const f=(t.formFields||[]).find(f=>f.name===name&&String(f.value??'').trim());if(f)return String(f.value).trim();}return '';}
function requester(t){const start=(t.instanceTasks||[]).find(x=>x.task?.type==='eventstart')?.executor;return {name:get(t,'nomeCompleto')||t.requester?.name||start?.name||'',email:(get(t,'e-MailDoSolicitante','emailDoSolicitante')||t.requester?.email||start?.email||'').toLowerCase()};}
const isTicketId=id=>/^\d{4,8}$/.test(String(id))&&Number(id)>0;
function links(t){
 const ids=new Set();
 const add=id=>{if(isTicketId(id))ids.add(String(id));};
 for(const id of [t.masterInstanceId,t.starterInstanceId,...(t.instanceTasks||[]).map(x=>x.subprocessId)])add(id);
 for(const f of t.formFields||[])if(/(?:ticket|solicitacao|instance|processo).*(?:origem|pai|vinculad|compra)|numero(?:DoTicket|DaSolicitacao)|^ticketRaiz$/i.test(f.name))for(const m of String(f.value||'').matchAll(/\b\d{4,8}\b/g))add(m[0]);
 const description=get(t,...fields.slice(0,6));
 for(const m of description.matchAll(/(?:\bTR\b|ticket(?:\s+raiz)?|solicita[cç][aã]o)\s*(?:n[ºo°.]?\s*)?[#:\-]?\s*(\d{4,8})\b/gi))add(m[1]);
 ids.delete(String(t.id));
 return [...ids];
}
function normalizeTicket(t){const descricao=get(t,...fields.slice(0,6));const n=norm(descricao);let competencia=get(t,'competencia','mesDeCompetencia');let m=competencia.match(/^(20\d{2})-(\d{2})$/)||n.match(/competencia\s+(20\d{2})\s+(\d{2})/);if(m)competencia=m[1]+'-'+m[2];else{m=n.match(/competencia\s+(\d{1,2})\s+(20\d{2})/);competencia=m?m[2]+'-'+m[1].padStart(2,'0'):'';}
 if(!competencia){const months=['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];m=n.match(/(?:competencia|referente|aluguel)[\s\S]{0,30}?\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+(20\d{2})\b/);if(m)competencia=m[2]+'-'+String(months.indexOf(m[1])+1).padStart(2,'0');}
 const componentes=[];for(const [key,tipo]of Object.entries({aluguel:'Aluguel',iptu:'IPTU',condominio:'Condominio',incendio:'Taxa de incendio',agua:'Agua',luz:'Energia',gas:'Gas'})){const valor=amount(get(t,key));if(valor!==null&&valor!==0)componentes.push({tipo,valor,fonte:'Campo '+key+' do TR'});}
 const anexos=[];for(const f of t.formFields||[])for(const m of String(f.value||'').matchAll(/https:\/\/[^\s<>"|]+/g)){try{const u=new URL(m[0]);if(u.hostname.endsWith('.zeev.it')&&u.pathname.includes('/document/'))anexos.push({nome:decodeURIComponent(u.pathname.split('/').pop()),url:u.href,campo:f.name});}catch{}}
 const fornecedor=get(t,'fornecedor','nomeDoFornecedor');const cnpj=get(t,'cgc','cnpjDoFornecedor','cnpj')||fornecedor.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/)?.[0]||'';
 return {ticket_raiz:String(t.id),imovel_ids:[],sublocacao_ids:[],descricao,fornecedor,cnpj_fornecedor:cnpj,centro_custo:get(t,'centroDeCusto','codigoDoCentroDeCusto'),valor_total:amount(get(t,'valorTotalDoPagamento','valorTotal','valor')),vencimento:date(get(t,'dataDeVencimento'))??date(get(t,'vencimento')),competencia,status:t.cancelUserId?'Cancelado':t.active?'Em andamento':t.flowResult?'Finalizado: '+t.flowResult:'Finalizado no Zeev',etapa:[...new Set((t.instanceTasks||[]).filter(x=>x.active).map(x=>x.task?.name).filter(Boolean))].join('; '),financeiro:/financeir/i.test(t.flow?.name||t.requestName||''),ticket_url:'https://raizeducacao.zeev.it/2.0/request/instance/'+t.id,anexos,componentes,vinculo_revisar:false,observacoes:'Situacao do fluxo nao comprova pagamento. Vinculo aprovado na fila de Real Estate.'};
}
const terms=[['Aluguel',/\b(?:alugue(?:l|is)|locacao|locacoes)\b/],['IPTU',/\biptu\b/],['Condominio',/\bcondomini(?:o|al|ais)\b/],['Refis / parcelamento IPTU',/\brefis\b|parcelamento.{0,30}iptu/],['Taxa de incendio',/taxa.{0,15}incendio|\bfun(?:es)?bom\b/],['Agua / esgoto',/\b(?:agua|esgoto|cedae|cesama|igu[aá]|aguas do rio)\b/],['Energia',/\b(?:energia|light|cemig|enel|equatorial|eletricidade)\b/],['Gas',/\b(?:gas|ceg|naturgy)\b/],['Seguro patrimonial',/seguro.{0,20}(?:patrimonial|imovel|incendio)/],['Sublocacao / uso de marca',/\b(?:sublocacao|sublocacoes|cantina)\b|uso de marca/]];
function classify(t,reference,related=[]){if(Number(t.flow?.id)===276)return null;const snapshot=normalizeTicket(t),person=requester(t),relatedIds=[...new Set([...links(t),...related.map(x=>String(x.id))])];const text=norm(snapshot.descricao+' '+snapshot.fornecedor+' '+snapshot.componentes.map(x=>x.tipo).join(' '));const types=terms.filter(([,re])=>re.test(text)).map(([type])=>type);const own=person.email===OWNER_EMAIL;const ownerLink=related.some(x=>requester(x).email===OWNER_EMAIL);const ids=new Set([String(t.id),...relatedIds]);const previous=reference.tickets.filter(r=>ids.has(String(r.ticket_raiz)));const history=reference.history.filter(r=>ids.has(String(r.ticket_raiz)));if(!types.length&&!own&&!ownerLink&&!previous.length&&!history.length)return null;
 const reasons=[];if(types.length)reasons.push('Termos: '+types.join(', '));if(own)reasons.push('Solicitante: '+OWNER_EMAIL);if(ownerLink)reasons.push('Vinculado a ticket aberto por Eduardo');if(previous.length)reasons.push('TR ou vinculo encontrado no historico de Real Estate');if(history.length)reasons.push('TR ou vinculo encontrado em planilha importada');
 const suggestions=[];const supplier=norm(snapshot.fornecedor.replace(/^\d+\s*-\s*/, '').replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g,''));const cc=norm(snapshot.centro_custo);
 for(const [kind,rows]of [['imovel',reference.properties],['sublocacao',reference.subleases]])for(const r of rows){const why=[];let score=0;const key=kind==='imovel'?'imovel_id':'sublocacao_id';const hist=reference.history.filter(x=>x[key]===r.id);if(previous.some(x=>(x[kind==='imovel'?'imovel_ids':'sublocacao_ids']||[]).includes(r.id))||history.some(x=>x[key]===r.id)){score+=100;why.push('Vinculo historico do TR');}
 const address=norm(r.endereco||'');if(address.length>15&&text.includes(address)){score+=80;why.push('Endereco identificado');}
 const counterpart=norm(r.locador||r.sublocatario);if(supplier.length>8&&counterpart&&(counterpart.includes(supplier)||supplier.includes(counterpart))){score+=35;why.push('Fornecedor coincide com cadastro');}
 if(cc&&norm(r.centro_custo)===cc){score+=25;why.push('Centro de custo coincide');}
 const cn=digits(snapshot.cnpj_fornecedor);const past=reference.tickets.filter(x=>(x[kind==='imovel'?'imovel_ids':'sublocacao_ids']||[]).includes(r.id));if(cn.length===14&&past.some(x=>digits(x.cnpj_fornecedor)===cn)){score+=35;why.push('CNPJ em tickets anteriores deste cadastro');}
 const h=hist.find(x=>{const p=norm(x.contraparte);return p.length>8&&supplier.length>8&&(p.includes(supplier)||supplier.includes(p));});if(h){score+=20;why.push('Contraparte em planilha: '+(h.fonte_nome||h.tipo));}
 if(score>=25)suggestions.push({id:r.id,kind,name:r.nome||[r.sublocatario,r.unidade].filter(Boolean).join(' - '),score,reasons:why,sources:[...new Set(hist.map(x=>x.fonte_url).filter(Boolean))].slice(0,5)});
 }
 suggestions.sort((a,b)=>b.score-a.score);const warnings=[];if(/\b(?:container|andaime|equipamento|gerador|betoneira|pontalete)\b/.test(text))warnings.push('Possivel locacao de equipamento/obra: confirmar se pertence a Real Estate');if(/compra|instalacao|material|reparo|manutencao/.test(text)&&types.some(x=>/Agua|Energia|Gas/.test(x)))warnings.push('Pode ser compra ou servico, nao conta de consumo');if(!suggestions.length)warnings.push('Imovel nao identificado');if(suggestions.length>1&&suggestions[0].score===suggestions[1].score)warnings.push('Mais de um cadastro com a mesma evidencia');if(!types.length)warnings.push('Solicitante/vinculo identificado sem termo de Real Estate');if(snapshot.valor_total===null)warnings.push('Valor ausente no Zeev');
 return {ticket_raiz:String(t.id),snapshot,requester:person,linked_tickets:relatedIds,types,reasons,suggestions:suggestions.slice(0,8),warnings,source_fingerprint:crypto.createHash('sha256').update(JSON.stringify({...snapshot,anexos:snapshot.anexos.map(x=>({nome:x.nome,campo:x.campo}))})).digest('hex')};
}
module.exports={fields,norm,amount,get,requester,isTicketId,links,normalizeTicket,classify};
