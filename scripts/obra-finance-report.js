(function(root){
  'use strict';
  const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
  const cents=x=>Math.round((Number(x)||0)*100);
  const fmt=x=>money.format(x/100);
  const work=p=>(p.escopoFin||'obra')==='obra'&&!/cancel|exclu/i.test(p.st||'');
  const paid=p=>p.st==='PAGO';
  const summary=rows=>rows.reduce((a,p)=>{a[paid(p)?'paid':'pending']+=cents(p.v);return a;},{paid:0,pending:0});
  const date=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')?d.split('-').reverse().join('/'):'-';
  const supplier=s=>String(s||'A definir').replace(/^\d+\s+-\s+/,'').replace(/\s+-\s+\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\s*$/,'').trim();
  function build(o,opts={}){
    const rows=(o.pag||[]).filter(work).sort((a,b)=>Number(paid(b))-Number(paid(a))||((paid(a)?a.pagaEm:a.venc)||'9999').localeCompare((paid(b)?b.pagaEm:b.venc)||'9999'));
    const contracted=cents(opts.contracted), investment=cents(o.investimento_disponivel);
    const total=summary(rows), external=investment>0&&investment!==contracted;
    const contractors=(o.construtoras||[]).filter(c=>c.nome);
    const contractName=contractors.map(c=>c.nome).join(' / ')||(o.constr&&o.constr!=='—'?o.constr:'');
    const associated=new Set(contractors.filter(c=>c.seq!=null).map(c=>String(c.seq)));
    const linked=rows.filter(p=>associated.has(String(p.construtora_seq))||opts.contractLinks?.has(String(p.contratoSeq)));
    const contractScope=linked.length>0||external?linked:rows;
    const groups=[];
    if(external)groups.push(['Investimento total',investment,total]);
    if(contracted>0)groups.push([`Contrato${contractName?' | '+contractName:''}`,contracted,summary(contractScope)]);
    if(contractScope!==rows&&contractScope.length!==rows.length&&contracted>0){
      const subtotal=summary(rows.filter(p=>!contractScope.includes(p)));
      if(subtotal.paid||subtotal.pending)groups.push(['Fora do contrato principal (dentro da obra)',null,subtotal]);
    }
    if(!groups.length||(!external&&contractScope.length!==rows.length))groups.push(['Total dentro da obra',null,total]);
    const sources=new Map();
    const allocated=opts.allocations?opts.allocations({...o,pag:rows}):rows;
    for(const r of allocated.filter(work)){
      const name=r.pagn&&r.pagn!=='—'?r.pagn:'Sem fonte informada';
      const s=sources.get(name)||{paid:0,pending:0};
      s[paid(r)?'paid':'pending']+=cents(r.v);sources.set(name,s);
    }
    return {rows,total,groups,sources:external||sources.size>1?[...sources].sort((a,b)=>b[1].paid+b[1].pending-a[1].paid-a[1].pending):[]};
  }
  async function pdf(o,opts,lib){
    const {PDFDocument,StandardFonts,rgb}=lib;
    const doc=await PDFDocument.create(), regular=await doc.embedFont(StandardFonts.Helvetica), bold=await doc.embedFont(StandardFonts.HelveticaBold);
    const ink=rgb(.10,.17,.19), muted=rgb(.30,.36,.38), border=rgb(.80,.84,.85), shade=rgb(.95,.97,.97), white=rgb(1,1,1);
    const hex=/^#[a-f\d]{6}$/i.test(opts.color||'')?opts.color:'#17636b';
    const tint=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255);
    const accent=rgb(...tint), head=tint.reduce((a,b)=>a+b,0)>1.52?ink:accent;
    let logo,page,y;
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
    function next(){
      page=doc.addPage([W,H]);
      const x=logo?145:M;
      if(logo){const s=Math.min(110/logo.width,45/logo.height);page.drawImage(logo,{x:M,y:H-61,width:logo.width*s,height:logo.height*s});}
      const name=lines(o.nome,W-x-M,20,bold);
      name.forEach((n,i)=>title(n,x,H-32-i*22,20));
      const bar=H-57-(name.length-1)*22;
      title('Consolidado financeiro | '+opts.date,x,bar+5,10,regular,muted);
      page.drawRectangle({x:M,y:bar-6,width:W-2*M,height:2,color:accent});
      title(String(doc.getPageCount()),W-M-14,14,8,regular,muted);
      y=bar-15;
    }
    function table(headers,widths,items){
      const size=9,lead=11;
      function draw(content,h,header,alternate){
        let x=M;
        content.forEach((ls,i)=>{
          const w=widths[i];page.drawRectangle({x,y:y-h,width:w,height:h,color:header?head:alternate?shade:white,borderColor:border,borderWidth:.45});
          ls.forEach((line,j)=>{const f=header||i===content.length-1?bold:regular;const lx=!header&&i===content.length-1?x+w-6-f.widthOfTextAtSize(line,size):x+6;title(line,lx,y-12-j*lead,size,f,header?white:ink);});x+=w;
        });y-=h;
      }
      const heads=headers.map((s,i)=>lines(s,widths[i]-12,size,bold));
      const hh=Math.max(...heads.map(x=>x.length))*lead+7;
      if(y<hh+50)next();draw(heads,hh,true);
      for(const [j,row] of items.entries()){
        const ls=row.map((s,i)=>lines(s,widths[i]-12,size,i===row.length-1?bold:regular));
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
    next();
    table(['Escopo','Valor de referência','Pago','Falta pagar','Saldo após pagos','Saldo após pendências'],[277,107,100,100,104,102],data.groups.map(([n,b,s])=>[n,b==null?'-':fmt(b),fmt(s.paid),fmt(s.pending),b==null?'-':fmt(b-s.paid),b==null?'-':fmt(b-s.paid-s.pending)]));
    if(data.sources.length)table(['Investidor / fonte','Pago / aportado','Falta pagar','Total lançado'],[448,114,114,114],[...data.sources.map(([n,s])=>[n,fmt(s.paid),fmt(s.pending),fmt(s.paid+s.pending)]),['TOTAL',fmt(data.total.paid),fmt(data.total.pending),fmt(data.total.paid+data.total.pending)]]);
    const payments=data.rows.map(p=>[supplier(p.ben),opts.description(p)||'-',opts.fiscal(p),paid(p)?(date(p.pagaEm)==='-'?'Pago | data não informada':`Pago em ${date(p.pagaEm)}`):`Pendente | ${date(p.venc)}`,p.pagn&&p.pagn!=='—'?p.pagn:'-',fmt(cents(p.v))]);
    table(['Fornecedor','Descrição do pagamento','Documento fiscal','Situação / data','Pagante no sistema','Valor'],[125,267,91,97,117,93],payments.length?payments:[['-','Nenhum pagamento registrado dentro da obra.','-','-','-','-']]);
    doc.setTitle(o.nome+' | Consolidado financeiro');
    return doc.save();
  }
  const api={build,pdf};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.ObraFinanceReport=api;
})(typeof window==='undefined'?globalThis:window);
