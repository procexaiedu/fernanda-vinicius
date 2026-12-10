-- Volta parcial: tira 13x–18x e devolve o limite de 12x. As taxas, prazos e
-- parcelas anteriores de Brasília (grade Laranjinha 15/10, 31 dias, 5x/6x) se
-- regravam pela tela de Configurações se for preciso.
begin;
delete from fv.card_fees where installments > 12;
alter table fv.card_fees drop constraint if exists card_fees_installments_check;
alter table fv.card_fees add constraint card_fees_installments_check check (installments between 1 and 12);
commit;
