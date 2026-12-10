-- Register a multi-year financial TR in one transaction. The purchase's
-- existing CAPEX item becomes one installment, rather than a second charge.
begin;

create or replace function public.capex_registrar_por_vencimento(
  p_fila_id bigint, p_compra_tr bigint, p_unidade text, p_pedido text,
  p_total numeric, p_setor text, p_unidades jsonb, p_solicitante jsonb, p_valor_compra_confirmado numeric
) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp
as $$
declare
  z public.capex_zeev_solicitacoes%rowtype;
  parent public.capex_itens%rowtype;
  person public.user_profiles%rowtype;
  unit_brand text;
  raw_parts jsonb;
  part jsonb;
  parcel_id integer;
  parcel_value numeric;
  parcel_due date;
  parcel_year integer;
  numbers integer[] := '{}';
  years integer[] := '{}';
  ids integer[] := '{}';
  link_ids integer[];
  parent_parts jsonb;
  normalized jsonb := '[]'::jsonb;
  allocation jsonb;
  payment jsonb;
  item_data jsonb;
  linked_purchase jsonb;
  parent_data jsonb;
  parent_used boolean := false;
  financial_override boolean := false;
  total numeric := 0;
  linked_at timestamptz := now();
  actor text := coalesce(auth.jwt()->>'email','');
begin
  select * into person from public.user_profiles where id = auth.uid();
  if not coalesce(person.aprovado,false) or not coalesce(
    person.role = 'admin'
    or (person.access_config is null and person.role = 'editor')
    or person.access_config->>'registros' = 'edit'
    or person.access_config->>'capex' = 'edit', false) then
    raise exception 'Sem permissao para registrar estas parcelas no CAPEX.';
  end if;

  select * into z from public.capex_zeev_solicitacoes where id = p_fila_id for update;
  if not found or z.status <> 'pendente' or z.capex_item_id is not null then
    raise exception 'Este Ticket Raiz ja foi tratado ou nao esta mais disponivel.';
  end if;
  if concat_ws(' ', z.flow_name, z.request_name) !~* 'financeir' then
    raise exception 'Apenas solicitacoes financeiras podem ser registradas por vencimento.';
  end if;
  if nullif(btrim(p_pedido),'') is null then raise exception 'Preencha a descricao do pedido.'; end if;
  select marca into unit_brand from public.unidades where nome = p_unidade limit 1;
  if not found then raise exception 'Selecione uma unidade valida.'; end if;

  raw_parts := z.pagamento_json->'parcelas';
  if jsonb_typeof(raw_parts) is distinct from 'array' then raise exception 'Parcelas nao localizadas no Ticket Raiz.'; end if;
  if jsonb_array_length(raw_parts) not between 2 and 60 then raise exception 'Confira a quantidade de parcelas do Ticket Raiz.'; end if;
  for part in select value from jsonb_array_elements(raw_parts) loop
    if not coalesce(part->>'numero' ~ '^[1-9][0-9]{0,3}$',false)
       or not coalesce(part->>'valor' ~ '^[0-9]+(\.[0-9]{1,2})?$',false)
       or not coalesce(coalesce(part->>'vencimento',part->>'data_vencimento') ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$',false) then
      raise exception 'Uma parcela esta sem numero, valor em centavos ou vencimento valido.';
    end if;
    parcel_id := (part->>'numero')::integer;
    parcel_value := (part->>'valor')::numeric;
    parcel_due := coalesce(part->>'vencimento',part->>'data_vencimento')::date;
    parcel_year := extract(year from parcel_due)::integer;
    if parcel_id = any(numbers) or parcel_value <= 0 then raise exception 'Numero repetido ou valor invalido na parcela.'; end if;
    numbers := array_append(numbers, parcel_id);
    if not parcel_year = any(years) then years := array_append(years, parcel_year); end if;
    total := total + parcel_value;
    normalized := normalized || jsonb_build_array(jsonb_build_object('numero',parcel_id,'valor',parcel_value,'vencimento',parcel_due,'ano',parcel_year));
  end loop;
  if cardinality(years) < 2 or total <> coalesce(p_total,0) or total <> coalesce(nullif(z.valor_final,0),z.valor,0) then
    raise exception 'Os vencimentos ou a soma das parcelas divergem do Ticket Raiz.';
  end if;

  if exists (select 1 from public.capex_itens where ticket_raiz_instance_id = z.zeev_instance_id
      or referencia = z.zeev_instance_id::text or referencia like z.zeev_instance_id::text || ' / %') then
    raise exception 'Ja existe um registro para este TR financeiro. Revise antes de registrar novamente.';
  end if;
  if exists (select 1 from public.pagamentos where ticket_raiz = z.zeev_instance_id::text) then
    raise exception 'O TR financeiro ja esta registrado como pagamento de obra.';
  end if;

  if p_compra_tr is not null then
    select array_agg(id) into link_ids from public.capex_itens
    where unidade = p_unidade and (ticket_raiz_instance_id = p_compra_tr or referencia = p_compra_tr::text);
    if coalesce(cardinality(link_ids),0) <> 1 or p_compra_tr = z.zeev_instance_id then
      raise exception 'Nao foi possivel identificar uma unica compra vinculada nesta unidade.';
    end if;
    select * into strict parent from public.capex_itens where id = link_ids[1] for update;
    parent_data := coalesce(parent.ticket_raiz_dados,'{}'::jsonb);
    parent_parts := coalesce(parent_data->'financeirosVinculados',parent_data->'financeiros_vinculados',parent_data->'trsFinanceiros','[]'::jsonb);
    if parent.situacao = 'Cancelado' or parent_data ? 'alocacaoParcelas' or parent_data ? 'rateio'
       or parent_parts <> '[]'::jsonb or not coalesce(parent.ano = any(years),false)
       or (coalesce(parent_data->'validacaoManual','{}'::jsonb) ?| array['orcamento','valor','valorTotal']
           and coalesce(parent_data->'validacaoManual'->>'origem','') not in ('consolidacao_automatica_compra_financeiro','auditoria_duplicidades_capex_2026')) then
      raise exception 'A compra tem valor, ciclo ou vinculos que precisam de revisao antes de distribuir as parcelas.';
    end if;
    if coalesce(parent.orcamento,0) > total then
      raise exception 'O financeiro e inferior a compra. Verifique se o saldo sera faturado em outro TR.';
    end if;
    financial_override := coalesce(parent.orcamento,0) not in (0,total);
    if financial_override and p_valor_compra_confirmado is distinct from parent.orcamento then
      raise exception using errcode='P2026', message='O financeiro difere do valor da compra.',
        detail=jsonb_build_object('compra',parent.orcamento,'financeiro',total)::text;
    end if;
    linked_purchase := jsonb_build_object('tr',p_compra_tr,'capex_item_id',parent.id,'descricao',parent.pedido,'encontrado',true);
  end if;

  for part in select value from jsonb_array_elements(normalized) order by (value->>'numero')::integer loop
    parcel_id := (part->>'numero')::integer;
    parcel_value := (part->>'valor')::numeric;
    parcel_year := (part->>'ano')::integer;
    allocation := part || jsonb_build_object('trFinanceiro',z.zeev_instance_id,'trCompra',p_compra_tr,'totalTR',total,'quantidade',cardinality(numbers));
    payment := jsonb_build_object('valor_total',parcel_value,'vencimento',part->>'vencimento','parcelas',jsonb_build_array(part));
    item_data := jsonb_build_object(
      'alocacaoParcelas',allocation,'pagamento',payment,'compraVinculada',linked_purchase,'solicitante',p_solicitante,
      'validacaoManual',jsonb_build_object('origem','alocacao_por_vencimento','orcamento',parcel_value,'situacao','Em Andamento','atualizadoEm',linked_at,'atualizadoPor',actor));
    if p_compra_tr is not null and not parent_used and parent.ano = parcel_year then
      update public.capex_itens set orcamento = parcel_value, situacao = 'Em Andamento', realizado = false,
        ticket_raiz_dados = parent_data || (item_data - 'compraVinculada' - 'solicitante') || jsonb_build_object(
          'financeirosVinculados',jsonb_build_array(jsonb_build_object('tr',z.zeev_instance_id,'valor',parcel_value,'status','Em Andamento','pedido',p_pedido,'origem','capex_por_vencimento')),
          'valorTotalFinanceiros',parcel_value,
          'consolidacaoFinanceira',jsonb_build_object('trCompra',p_compra_tr,'valorCompraOriginal',parent.orcamento,'situacaoCompraOriginal',parent.situacao,'regraValor','parcela_por_vencimento','valorFinal',parcel_value,
            'valorFinanceiroTotal',total,'prioridadeFinanceiroConfirmada',financial_override,'confirmadoPor',case when financial_override then actor end,'confirmadoEm',case when financial_override then linked_at end)),
        updated_at = linked_at
      where id = parent.id returning id into strict parcel_id;
      parent_used := true;
    else
      insert into public.capex_itens (
        ano, fonte, unidade, unidades_json, marca, pedido, referencia, setor, categoria_capex,
        situacao, orcamento, realizado, ticket_raiz_url, ticket_raiz_instance_id, origem, ticket_raiz_dados, aprovado, docs_json
      ) values (
        parcel_year, '', p_unidade, coalesce(p_unidades,'[]'::jsonb), unit_brand,
        p_pedido || ' - Parcela ' || parcel_id || '/' || cardinality(numbers), z.zeev_instance_id || ' / ' || parcel_id,
        p_setor, z.categoria_capex, 'Em Andamento', parcel_value, false, z.ticket_link, z.zeev_instance_id,
        'ZEEV', item_data, true, coalesce(to_jsonb(z)->'docs_json','[]'::jsonb)
      ) returning id into strict parcel_id;
    end if;
    ids := array_append(ids, parcel_id);
  end loop;

  update public.capex_zeev_solicitacoes set status='aprovado', capex_item_id=coalesce(parent.id,ids[1]),
    aprovado_por=actor, aprovado_em=linked_at where id=p_fila_id and status='pendente' and capex_item_id is null
    returning id into strict p_fila_id;
  return jsonb_build_object('ids',ids,'tr',z.zeev_instance_id,'total',total);
end;
$$;

revoke all on function public.capex_registrar_por_vencimento(bigint,bigint,text,text,numeric,text,jsonb,jsonb,numeric) from public;
grant execute on function public.capex_registrar_por_vencimento(bigint,bigint,text,text,numeric,text,jsonb,jsonb,numeric) to authenticated;

-- The existing synchronizer refreshes payment data from the whole TR. Keep
-- each registered installment's original schedule and canonical queue anchor.
create or replace function public.capex_preservar_parcela_registrada() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.ticket_raiz_dados ? 'alocacaoParcelas' then
    new.ano := old.ano;
    new.orcamento := old.orcamento;
    new.ticket_raiz_dados := coalesce(new.ticket_raiz_dados,old.ticket_raiz_dados) || jsonb_build_object(
      'alocacaoParcelas',old.ticket_raiz_dados->'alocacaoParcelas',
      'pagamento',old.ticket_raiz_dados->'pagamento');
  end if;
  return new;
end;
$$;

drop trigger if exists capex_preservar_parcela_registrada on public.capex_itens;
create trigger capex_preservar_parcela_registrada before update on public.capex_itens
for each row when (old.ticket_raiz_dados ? 'alocacaoParcelas') execute function public.capex_preservar_parcela_registrada();

create or replace function public.capex_preservar_vinculo_parcelado() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.capex_itens where id=old.capex_item_id
      and ticket_raiz_dados->'alocacaoParcelas'->>'trFinanceiro'=old.zeev_instance_id::text) then
    new.capex_item_id := old.capex_item_id;
  end if;
  return new;
end;
$$;

drop trigger if exists capex_preservar_vinculo_parcelado on public.capex_zeev_solicitacoes;
create trigger capex_preservar_vinculo_parcelado before update of capex_item_id on public.capex_zeev_solicitacoes
for each row when (old.status='aprovado' and new.status='aprovado' and new.capex_item_id is distinct from old.capex_item_id)
execute function public.capex_preservar_vinculo_parcelado();

commit;
