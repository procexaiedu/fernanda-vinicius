-- ─────────────────────────────────────────────────────────────────────────────
-- Brasília: taxas do Mercado Pago com antecipação (cai no mesmo dia) e até 18x
-- 10/12/2026 — chamado #44 (Eleandra)
--
-- POR QUÊ: Brasília passou a receber tudo antecipado no Mercado Pago (proposta
-- de 31/10/2026, "dinheiro disponível na hora"). A taxa é a mesma para todas as
-- bandeiras, uma por número de parcelas, até 18x. Pix vai direto na conta, sem
-- taxa (Pix já não passa por card_fees: nada a fazer).
--
-- SÓ BRASÍLIA. Campinas continua com a grade da Laranjinha.
-- A coluna acquirer continua 'Laranjinha' (é a chave que o gatilho e a tela
-- usam: MAQUINA em src/lib/taxasCartao.ts); o que muda é o valor.
-- Vendas já gravadas mantêm taxa/data congeladas (regra de 15/10).
--
-- Volta: 20261210_taxas_mercadopago_brasilia.down.sql
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- 1. Parcelas até 18x
alter table fv.card_fees drop constraint if exists card_fees_installments_check;
alter table fv.card_fees add constraint card_fees_installments_check
  check (installments between 1 and 18);

-- 2. Grade do Mercado Pago, igual para toda bandeira de Brasília
create temp table _mp (card_type text, installments smallint, fee_pct numeric) on commit drop;
insert into _mp values
  ('debit', 1, 0.99),
  ('credit', 1, 3.05), ('credit', 2, 4.15), ('credit', 3, 4.95), ('credit', 4, 5.75),
  ('credit', 5, 6.55), ('credit', 6, 7.35), ('credit', 7, 7.75), ('credit', 8, 8.55),
  ('credit', 9, 9.35), ('credit', 10, 10.15), ('credit', 11, 10.95), ('credit', 12, 11.75),
  ('credit', 13, 13.22), ('credit', 14, 13.97), ('credit', 15, 14.72), ('credit', 16, 15.47),
  ('credit', 17, 16.22), ('credit', 18, 16.97);

create temp table _bandeiras (brand text) on commit drop;
insert into _bandeiras values
  ('visa'), ('mastercard'), ('elo'), ('amex'), ('hipercard'), ('nao_informada'),
  ('credz'), ('jcb'), ('banescard'), ('cup'), ('sorocred'), ('sicredi'), ('diners'), ('cabal');

delete from fv.card_fees f using fv.stores s
 where f.store_id = s.id and s.name = 'Brasília' and f.acquirer = 'Laranjinha';

insert into fv.card_fees (store_id, acquirer, card_type, brand, installments, fee_pct)
select s.id, 'Laranjinha', m.card_type, b.brand, m.installments, m.fee_pct
  from fv.stores s cross join _bandeiras b cross join _mp m
 where s.name = 'Brasília';

-- 3. Antecipação: tudo cai no dia da venda
insert into fv.card_prazos (store_id, acquirer, card_type, brand, prazo_dias, intervalo_dias, dia_util)
select s.id, 'Laranjinha', t.card_type, b.brand, 0, 0, false
  from fv.stores s cross join _bandeiras b cross join (values ('debit'), ('credit')) t(card_type)
 where s.name = 'Brasília'
on conflict (store_id, acquirer, card_type, brand)
  do update set prazo_dias = 0, intervalo_dias = 0, dia_util = false, updated_at = now();

-- 4. PDV de Brasília parcela até 18x
update fv.settings st set value = '18'
  from fv.stores s
 where st.store_id = s.id and s.name = 'Brasília'
   and st.key in ('max_installments_default', 'max_installments_above_3k');

insert into fv.settings (store_id, key, value)
select s.id, k.key, '18'
  from fv.stores s cross join (values ('max_installments_default'), ('max_installments_above_3k')) k(key)
 where s.name = 'Brasília'
   and not exists (select 1 from fv.settings x where x.store_id = s.id and x.key = k.key);

-- Trava: Brasília tem de existir e ter 14 bandeiras × 19 células.
do $$
declare n int;
begin
  select count(*) into n from fv.card_fees f join fv.stores s on s.id = f.store_id where s.name = 'Brasília';
  if n <> 14 * 19 then raise exception 'Brasília: esperava 266 taxas, ficou %', n; end if;
end $$;

commit;
notify pgrst, 'reload schema';
