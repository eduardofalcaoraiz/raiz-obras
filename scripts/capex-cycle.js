(function(root){
  'use strict';
  const dueKey=key=>['vencimento','datavencimento','datadevencimento','datadevencimentoextraida'].includes(String(key||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z]/g,''));
  function date(value){
    const text=String(value||'').trim();
    const iso=text.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/);
    const br=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$| )/);
    const parts=iso?[iso[1],iso[2],iso[3]]:br?[br[3],br[2].padStart(2,'0'),br[1].padStart(2,'0')]:null;
    if(!parts||+parts[0]<2000||+parts[0]>2099)return '';
    const out=parts.join('-'),parsed=new Date(out+'T00:00:00Z');
    return Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===out?out:'';
  }
  function ticket(...sources){
    const dates=new Set(),years=new Set();
    const add=value=>{const d=date(value);if(d){dates.add(d);years.add(+d.slice(0,4));}};
    for(const src of sources.filter(Boolean)){
      const p=src.pagamento||src.pagamento_json||{},fields=src.campos||src.campos_extraidos||{};
      for(const obj of [src,p,fields])for(const [key,value] of Object.entries(obj))if(dueKey(key))add(value);
      for(const field of (src.rawFields||src.raw_fields||[])){
        if([field?.name,field?.label,field?.title,field?.caption].some(dueKey))add(field.value);
      }
      const installments=Array.isArray(p.parcelas)?p.parcelas:[];
      for(const part of installments)add(part?.vencimento||part?.data_vencimento);
      if(installments.length>1&&installments.some(part=>!date(part?.vencimento||part?.data_vencimento)))return {year:null,due:'',reason:'parcelas incompletas'};
    }
    if(years.size>1)return {year:null,due:'',reason:'vencimentos em anos diferentes'};
    return {year:[...years][0]||null,due:dates.size===1?[...dates][0]:'',reason:years.size?'':'sem vencimento confirmado'};
  }
  function installments(source){
    const raw=source?.pagamento_json?.parcelas||source?.pagamento?.parcelas;
    if(!Array.isArray(raw)||raw.length<2||raw.length>60)return [];
    const seen=new Set(),parts=[];
    for(const part of raw){
      const numero=Number(part?.numero),valor=Number(part?.valor),vencimento=date(part?.vencimento||part?.data_vencimento);
      const cents=Math.round(valor*100);
      if(!Number.isSafeInteger(numero)||numero<1||seen.has(numero)||!vencimento||!Number.isSafeInteger(cents)||cents<1||Math.abs(valor*100-cents)>0.00001)return [];
      seen.add(numero);
      parts.push({numero,valor:cents/100,vencimento,ano:+vencimento.slice(0,4)});
    }
    return parts.sort((a,b)=>a.numero-b.numero);
  }
  function installmentDue(data){
    return date(data?.alocacaoParcelas?.vencimento);
  }
  function plan(items,mirror){
    const linked=new Set(),counts=new Map(),trOf=i=>String(i.ticket_raiz_instance_id||i.referencia||'').trim();
    for(const i of items){
      const n=trOf(i),d=i.ticket_raiz_dados||{};
      if(!/^\d+$/.test(n))continue;
      counts.set(n,(counts.get(n)||0)+1);
      const parent=d.compraVinculada||d.compra_vinculada;
      const financial=d.financeirosVinculados||d.financeiros_vinculados||d.trsFinanceiros||[];
      const children=Array.isArray(financial)?financial:[financial];
      if(parent||children.length||d.consolidacaoFinanceira){linked.add(n);}
      if(parent)linked.add(String(parent.tr||parent.zeev_id||parent));
      for(const child of children)if(child)linked.add(String(child.tr||child.zeev_id||child));
    }
    const changes=[],review=[],stats={withoutDue:0,alreadyCorrect:0,withoutTicket:0};
    for(const i of items){
      const tr=trOf(i),d=i.ticket_raiz_dados||{};
      if(!/^\d+$/.test(tr)){stats.withoutTicket++;continue;}
      const allocationDue=installmentDue(d);
      const t=allocationDue?{year:+allocationDue.slice(0,4)}:ticket(d,mirror.get(tr));
      if(!t.year){
        if(t.reason==='sem vencimento confirmado')stats.withoutDue++;
        else review.push({tr,reason:t.reason});
        continue;
      }
      if(t.year===+i.ano){stats.alreadyCorrect++;continue;}
      const reason=linked.has(tr)?'v\u00ednculo compra/financeiro':counts.get(tr)>1||d.rateio?'rateio ou mais de um registro':+i.ano===2024||t.year===2024?'ciclo com finaliza\u00e7\u00e3o autom\u00e1tica':!i.updated_at?'sem controle de vers\u00e3o':'';
      if(reason)review.push({tr,from:+i.ano,to:t.year,reason});
      else changes.push({id:i.id,tr,from:+i.ano,to:t.year,updated:i.updated_at,value:+i.orcamento||0});
    }
    return {changes,review,stats};
  }
  const api={date,ticket,installments,installmentDue,plan};
  root.CapexCycle=api;
  if(typeof module!=='undefined')module.exports=api;
})(typeof window==='undefined'?globalThis:window);
