(function(root){
  'use strict';
  const dashboard=typeof module==='object'&&module.exports?require('./dashboard-data.js'):root.DashboardData;
  const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const cents=x=>Math.round((Number(x)||0)*100);
  const fmt=x=>money.format(x/100);
  const work=p=>(p.escopoFin||p.escopo_fin||'obra')==='obra'&&!/cancel|exclu|rejeitad|reprovad/i.test(p.st||'')&&!dashboard.isPaymentProvision(p);
  const paid=p=>/^(pago|quitado)$/i.test(String(p.st||'').trim());
  const paidDate=p=>p.pagaEm||p.paga_em;
  const supplierLink=p=>[p.contratoSeq,p.contrato_seq].find(v=>v!=null&&String(v).trim()!==''&&String(v)!=='0');
  const summary=rows=>rows.reduce((a,p)=>{a[paid(p)?'paid':'pending']+=cents(p.v);return a;},{paid:0,pending:0});
  const date=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')?d.split('-').reverse().join('/'):'-';
  const supplier=s=>String(s||'A definir').replace(/^\d+\s+-\s+/,'').replace(/\s+-\s+\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\s*$/,'').trim();
  function shortName(s){
    const name=supplier(s).replace(/\s+\*{2,}.*$/,'');
    const aliases=[[/^WMJ\b/i,'WMJ'],[/^NOV[OA] HORIZONTE\b/i,'Novo Horizonte'],[/^HASHIMOTO\b/i,'Hashimoto'],[/^DAVELINO\b/i,'Davelino'],[/^R\.\s*E\./i,'R.E.'],[/^JP TERRAZI\b/i,'JP'],[/^UP IMPORTA/i,'UP'],[/^ALDEIAS\b/i,'Aldeias'],[/^WS SOARES\b/i,'WS Soares'],[/^QUALIOBRA\b/i,'Qualiobra'],[/^MGM\b/i,'MGM'],[/^AWL\b/i,'AWL'],[/^MANCHESTER\b/i,'Manchester'],[/^SPINS\b/i,'Spins'],[/^AXA SEGUROS/i,'AXA Seguros']];
    return aliases.find(([re])=>re.test(name))?.[1]||name.replace(/\s+(?:LTDA\.?|S\.?A\.?)$/i,'');
  }
  function build(o,opts={}){
    const rows=(o.pag||[]).filter(work).sort((a,b)=>Number(paid(b))-Number(paid(a))||((paid(a)?paidDate(a):a.venc)||'9999').localeCompare((paid(b)?paidDate(b):b.venc)||'9999'));
    const contracted=cents(opts.contracted), investment=cents(o.investimento_disponivel);
    const total=summary(rows), external=investment>0&&investment!==contracted;
    const contractors=(o.construtoras||[]).filter(c=>c.nome);
    const contractName=contractors.map(c=>shortName(c.nome)).join(' / ')||(o.constr&&o.constr!=='—'?shortName(o.constr):'');
    const associated=new Set((o.construtoras||[]).filter(c=>c.seq!=null&&String(c.seq)!=='0').map(c=>String(c.seq)));
    // An explicit supplier contract wins if both links exist on the same payment.
    const linked=rows.filter(p=>supplierLink(p)!=null?
      opts.contractLinks?.has(String(supplierLink(p))):associated.has(String(p.construtora_seq)));
    const contractScope=linked.length>0||associated.size>0||external?linked:rows.filter(p=>supplierLink(p)==null);
    const groups=[];
    if(external)groups.push(['Investimento total',investment,total]);
    if(contracted>0)groups.push([contractors.length>1?'Contratos + aditivos':`Contrato${contractName?' | '+contractName:''}`,contracted,summary(contractScope)]);
    if(contractScope!==rows&&contractScope.length!==rows.length&&contracted>0){
      const subtotal=summary(rows.filter(p=>!contractScope.includes(p)));
      if(subtotal.paid||subtotal.pending)groups.push(['Sem vínculo com o contrato principal (dentro da obra)',null,subtotal]);
    }
    if(!groups.length||(!external&&contractScope.length!==rows.length))groups.push(['Total dentro da obra',null,total]);
    const sources=new Map();
    const allocated=opts.allocations?opts.allocations({...o,pag:rows}):rows;
    for(const r of allocated.filter(work)){
      const name=r.pagn&&r.pagn!=='—'?r.pagn:'Sem fonte informada';
      const s=sources.get(name)||{paid:0,pending:0};
      s[paid(r)?'paid':'pending']+=cents(r.v);sources.set(name,s);
    }
    return {rows,total,groups,external,sources:external||sources.size>1?[...sources].sort((a,b)=>b[1].paid+b[1].pending-a[1].paid-a[1].pending):[]};
  }
  async function pdf(o,opts,lib){
    const {PDFDocument,StandardFonts,rgb}=lib;
    const doc=await PDFDocument.create(), regular=await doc.embedFont(StandardFonts.Helvetica), bold=await doc.embedFont(StandardFonts.HelveticaBold);
    const ink=rgb(.10,.17,.19), muted=rgb(.30,.36,.38), border=rgb(.80,.84,.85), shade=rgb(.95,.97,.97), white=rgb(1,1,1);
    const hex=/^#[a-f\d]{6}$/i.test(opts.color||'')?opts.color:'#17636b';
    const tint=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255);
    const accent=rgb(...tint), head=tint.reduce((a,b)=>a+b,0)>1.52?ink:accent;
    let logo,page,y,detailed=false;
    const W=842,H=595,M=26;
    if(opts.logo){try{logo=/\.jpe?g(?:\?|$)/i.test(opts.logo.url)?await doc.embedJpg(opts.logo.bytes):await doc.embedPng(opts.logo.bytes);}catch{}}
    function clean(value,font){return Array.from(String(value??'').normalize('NFC')).map(c=>{if(c==='\n')return c;if(/\s/.test(c))return ' ';try{font.encodeText(c);return c;}catch{return '';}}).join('');}
    function lines(value,width,size,font){
      const wrap=[];
      for(const p of clean(value,font).split('\n')){
        let line='';
        for(let word of p.trim().split(/ +/)){
          const s=line?line+' '+word:word;
          if(font.widthOfTextAtSize(s,size)<=width){line=s;continue;}
          if(line)wrap.push(line);line='';
          for(const c of word){if(font.widthOfTextAtSize(line+c,size)>width){wrap.push(line);line='';}line+=c;}
        }
        wrap.push(line);
      }
      return wrap;
    }
    function title(v,x,py,size,font=bold,color=ink){page.drawText(clean(v,font),{x,y:py,size,font,color});}
    function right(v,x,py,size,font=bold,color=ink){title(v,x-font.widthOfTextAtSize(clean(v,font),size),py,size,font,color);}
    function center(v,py,size,font=bold,color=ink){title(v,(W-font.widthOfTextAtSize(clean(v,font),size))/2,py,size,font,color);}
    function next(){
      page=doc.addPage([W,H]);
      page.drawRectangle({x:0,y:H-4,width:W,height:4,color:accent});
      page.drawLine({start:{x:M,y:26},end:{x:W-M,y:26},thickness:.45,color:border});
      title(String(doc.getPageCount()),W-M-14,14,8,regular,muted);
      const nameLines=lines(o.nome,475,7,regular);
      title(nameLines[0],M,14,7,regular,muted);
      if(detailed){
        if(logo){const s=Math.min(155/logo.width,44/logo.height);page.drawImage(logo,{x:M,y:H-58,width:logo.width*s,height:logo.height*s});}
        right('Detalhamento dos pagamentos',W-M,H-31,17);
        right('Posição em '+opts.date+' | Valores em reais',W-M,H-46,9,regular,muted);
        y=H-68;return;
      }
      if(opts.cover){
        if(logo){const s=Math.min(255/logo.width,64/logo.height);page.drawImage(logo,{x:(W-logo.width*s)/2,y:H-91,width:logo.width*s,height:logo.height*s});}
        const names=lines(opts.title||o.nome,W-2*M,22,bold);
        names.forEach((n,i)=>center(n,H-115-i*24,22));
        const sub=H-134-(names.length-1)*24;
        center('Consolidado financeiro | '+opts.date,sub,10,regular,muted);y=sub-20;return;
      }
      const x=logo?145:M;
      if(logo){const s=Math.min(110/logo.width,45/logo.height);page.drawImage(logo,{x:M,y:H-61,width:logo.width*s,height:logo.height*s});}
      const name=lines(o.nome,W-x-M,20,bold);
      name.forEach((n,i)=>title(n,x,H-32-i*22,20));
      const bar=H-57-(name.length-1)*22;
      title('Consolidado financeiro | '+opts.date,x,bar+5,10,regular,muted);
      page.drawRectangle({x:M,y:bar-6,width:W-2*M,height:2,color:accent});
      y=bar-15;
    }
    function table(headers,widths,items,numeric=[]){
      const size=9,lead=11;
      function draw(content,h,header,alternate){
        let x=M;
        content.forEach((ls,i)=>{
          const w=widths[i];page.drawRectangle({x,y:y-h,width:w,height:h,color:header?head:alternate?shade:white,borderColor:border,borderWidth:.45});
          ls.forEach((line,j)=>{const f=header||numeric.includes(i)?bold:regular;const lx=!header&&numeric.includes(i)?x+w-6-f.widthOfTextAtSize(line,size):x+6;title(line,lx,y-12-j*lead,size,f,header?white:ink);});x+=w;
        });y-=h;
      }
      const heads=headers.map((s,i)=>lines(s,widths[i]-12,size,bold));
      const hh=Math.max(...heads.map(x=>x.length))*lead+7;
      if(y<hh+50)next();draw(heads,hh,true);
      for(const [j,row] of items.entries()){
        const ls=row.map((s,i)=>lines(s,widths[i]-12,size,numeric.includes(i)?bold:regular));
        let offset=0,max=Math.max(...ls.map(x=>x.length));
        if(y-max*lead-7<29&&max*lead+7<=420){next();draw(heads,hh,true);}
        while(offset<max){
          if(y<49){next();draw(heads,hh,true);}
          const cap=Math.max(1,Math.floor((y-36)/lead)),take=Math.min(max-offset,cap);
          draw(ls.map(x=>x.slice(offset,offset+take)),take*lead+7,false,j%2===1);offset+=take;
        }
      }
      y-=13;
    }
    const data=build(o,opts);
    opts={...opts,cover:data.external};
    next();
    if(data.external){
      const boxes=data.groups.filter(([,b])=>b!=null), w=(W-2*M-14*(boxes.length-1))/boxes.length;
      boxes.forEach(([n,b,s],i)=>{
        const x=M+i*(w+14);
        page.drawRectangle({x,y:y-162,width:w,height:162,color:shade});
        page.drawRectangle({x,y:y-3,width:w,height:3,color:accent});
        lines(n.replace('Contrato | ','Contrato: ').toUpperCase(),w-24,10,bold).forEach((label,j)=>title(label,x+12,y-17-j*11,10,bold,head));
        title(fmt(b),x+12,y-47,23);
        [['Já pago',s.paid],['Lançado e ainda a pagar',s.pending],['Saldo após o já pago',b-s.paid],['Saldo após pagos e pendentes',b-s.paid-s.pending]].forEach(([label,value],j)=>{
          const k=y-70-j*23;
          title(label,x+12,k,9,regular,muted);right(fmt(value),x+w-12,k,11,bold,j===3?head:ink);
          page.drawLine({start:{x:x+12,y:k-6},end:{x:x+w-12,y:k-6},thickness:.4,color:border});
        });
      });
      y-=177;
      const other=data.groups.filter(([,b])=>b==null);
      if(other.length)table(['Dentro da obra','Pago','Falta pagar'],[558,116,116],other.map(([n,,s])=>[n,fmt(s.paid),fmt(s.pending)]),[1,2]);
    }else{
      table(['Escopo','Valor de referência','Pago','Falta pagar','Saldo após pagos','Saldo após pendências'],[277,107,100,100,104,102],data.groups.map(([n,b,s])=>[n,b==null?'-':fmt(b),fmt(s.paid),fmt(s.pending),b==null?'-':fmt(b-s.paid),b==null?'-':fmt(b-s.paid-s.pending)]),[1,2,3,4,5]);
    }
    if(data.sources.length){
      title(data.external?'Investidores':'Fontes dos pagamentos',M,y,12);y-=8;
      table(['Investidor / fonte','Pago / aportado','Falta pagar','Total lançado'],[448,114,114,114],[...data.sources.map(([n,s])=>[shortName(n),fmt(s.paid),fmt(s.pending),fmt(s.paid+s.pending)]),['TOTAL',fmt(data.total.paid),fmt(data.total.pending),fmt(data.total.paid+data.total.pending)]],[1,2,3]);
    }
    function source(p){
      const actual=p.pagn&&p.pagn!=='—'?shortName(p.pagn):'';
      const allocations=opts.allocations?opts.allocations({...o,pag:[p]}):[p];
      const names=[...new Set(allocations.filter(r=>r.pagn&&r.pagn!=='—').map(r=>shortName(r.pagn)))];
      const display=names.join(' / ')||actual||'-';
      return actual&&names.length&&!names.includes(actual)?display+'\nPagante: '+actual:display;
    }
    detailed=true;if(data.external)next();
    const payments=data.rows.map(p=>{const status=paid(p)?(date(paidDate(p))==='-'?'Pago | data não informada':`Pago em\n${date(paidDate(p))}`):`Vencimento\n${date(p.venc)}`;
      return [shortName(p.ben),opts.description(p)||'-',opts.fiscal(p),...(data.external||data.sources.length?[source(p)]:[]),status,fmt(cents(p.v))];});
    const showSource=data.external||data.sources.length;
    table(['Fornecedor','Descrição do pagamento','Documento fiscal',...(showSource?['Investidor / fonte']:[]),'Situação / data','Valor'],showSource?[111,281,113,104,88,93]:[130,348,119,100,93],payments.length?payments:[['-','Nenhum pagamento registrado dentro da obra.','-',...(showSource?['-']:[]),'-','-']],[showSource?5:4]);
    doc.setTitle(o.nome+' | Consolidado financeiro');
    return doc.save();
  }
  const api={build,pdf};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.ObraFinanceReport=api;
})(typeof window==='undefined'?globalThis:window);
