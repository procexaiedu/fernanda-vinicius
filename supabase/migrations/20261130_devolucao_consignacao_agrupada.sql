-- ============================================================================
-- Devolução de consignação que separa sozinha as peças de cada consignação
-- ============================================================================
--
-- Pedido da Fernanda em 30/11 (chamado #40): ela tem duas consignações
-- Campinas → Brasília abertas (06/10 e 25/11), misturou as peças e quer
-- devolver tudo de uma vez.
--
-- A devolução aponta para UMA consignação (`consignacao_id`) e
-- `enviar_transferencia` não confere se a peça bipada é dela. Bipar a pilha
-- misturada numa devolução só passaria, mas no acerto a outra consignação
-- cobraria como "ficou" o que voltou.
--
-- Esta função recebe a pilha inteira, descobre de qual consignação aberta
-- (mesmas lojas, conferida, sem acerto) cada peça veio e chama
-- `enviar_transferencia` uma vez por consignação, tudo numa transação só:
-- se um grupo falha, nada é gravado.
--
-- Peça que veio em várias consignações abertas: vai para a escolhida na tela,
-- senão para a mais antiga. Peça que não veio de nenhuma: erro com o nome,
-- nada gravado — ela foi em transferência comum e volta como transferência.
--
-- Idempotência: cada grupo recebe um id derivado do id da tela + consignação,
-- então reenviar o mesmo romaneio devolve os já gravados.
-- ============================================================================

CREATE OR REPLACE FUNCTION fv.enviar_devolucao_agrupada(
  p_from_store_id     uuid,
  p_to_store_id       uuid,
  p_itens             jsonb,
  p_user_id           uuid,
  p_notes             text    DEFAULT NULL,
  p_auto_receber      boolean DEFAULT false,
  p_client_request_id uuid    DEFAULT NULL,
  p_consignacao_id    uuid    DEFAULT NULL
) RETURNS json
LANGUAGE plpgsql
AS $$
DECLARE
  v_sem_origem text;
  v_grupo      record;
  v_r          json;
  v_ids        uuid[] := '{}';
  v_pecas      integer := 0;
  v_itens      integer := 0;
  v_custo      numeric := 0;
  v_venda      numeric := 0;
  v_auto       boolean := false;
  v_qtd_grupos integer := 0;
BEGIN
  IF p_itens IS NULL OR jsonb_array_length(p_itens) = 0 THEN
    RETURN json_build_object('success', false, 'error', 'Bipe ao menos uma peça.');
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _devolucao_itens (
    product_id uuid, quantity integer, consignacao_id uuid
  ) ON COMMIT DROP;
  TRUNCATE _devolucao_itens;

  INSERT INTO _devolucao_itens (product_id, quantity, consignacao_id)
  SELECT x.pid, x.qtd,
         (SELECT t.id
            FROM fv.transfers t
            JOIN fv.transfer_items ti ON ti.transfer_id = t.id
           WHERE t.kind = 'consignacao'
             AND t.from_store_id = p_to_store_id
             AND t.to_store_id   = p_from_store_id
             AND t.status IN ('recebida', 'divergente')
             AND t.acerto_at IS NULL
             AND coalesce(ti.dest_product_id, ti.product_id) = x.pid
           ORDER BY (t.id = p_consignacao_id) DESC NULLS LAST, t.sent_at
           LIMIT 1)
    FROM (
      SELECT (e->>'product_id')::uuid AS pid, sum(coalesce((e->>'quantity')::integer, 0)) AS qtd
        FROM jsonb_array_elements(p_itens) e
       GROUP BY 1
    ) x;

  SELECT string_agg(coalesce(p.name, d.product_id::text) || coalesce(' (' || p.barcode_number || ')', ''), ', ')
    INTO v_sem_origem
    FROM _devolucao_itens d
    LEFT JOIN fv.products p ON p.id = d.product_id
   WHERE d.consignacao_id IS NULL;

  IF v_sem_origem IS NOT NULL THEN
    RETURN json_build_object('success', false, 'error',
      'Estas peças não vieram de nenhuma consignação aberta: ' || v_sem_origem
      || '. Tire da devolução e mande como Transferência.');
  END IF;

  FOR v_grupo IN
    SELECT d.consignacao_id,
           jsonb_agg(jsonb_build_object('product_id', d.product_id, 'quantity', d.quantity)) AS itens
      FROM _devolucao_itens d
     GROUP BY d.consignacao_id
     ORDER BY d.consignacao_id
  LOOP
    v_r := fv.enviar_transferencia(
      p_from_store_id, p_to_store_id, v_grupo.itens, p_user_id, p_notes, p_auto_receber,
      CASE WHEN p_client_request_id IS NULL THEN NULL
           ELSE md5(p_client_request_id::text || ':' || v_grupo.consignacao_id::text)::uuid END,
      'devolucao_consignacao', v_grupo.consignacao_id);

    IF NOT coalesce((v_r->>'success')::boolean, false) THEN
      -- Desfaz os grupos que já entraram: devolução pela metade é pior que nenhuma.
      RAISE EXCEPTION '%', coalesce(v_r->>'error', 'Erro ao enviar a devolução.');
    END IF;

    v_ids        := v_ids || (v_r->>'transfer_id')::uuid;
    v_pecas      := v_pecas + coalesce((v_r->>'pecas')::integer, 0);
    v_itens      := v_itens + coalesce((v_r->>'itens')::integer, 0);
    v_custo      := v_custo + coalesce((v_r->>'custo_total')::numeric, 0);
    v_venda      := v_venda + coalesce((v_r->>'venda_total')::numeric, 0);
    v_auto       := v_auto OR coalesce((v_r->>'auto_recebida')::boolean, false);
    v_qtd_grupos := v_qtd_grupos + 1;
  END LOOP;

  RETURN json_build_object(
    'success',       true,
    'transfer_id',   v_ids[1],
    'transfer_ids',  to_json(v_ids),
    'consignacoes',  v_qtd_grupos,
    'pecas',         v_pecas,
    'itens',         v_itens,
    'custo_total',   v_custo,
    'venda_total',   v_venda,
    'auto_recebida', v_auto
  );
END;
$$;

COMMENT ON FUNCTION fv.enviar_devolucao_agrupada IS
  'Devolução de consignação entre lojas: separa as peças pela consignação aberta de onde vieram e grava uma devolução por consignação, numa transação. Desde 30/11/2026 (chamado #40).';

REVOKE ALL ON FUNCTION fv.enviar_devolucao_agrupada FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION fv.enviar_devolucao_agrupada TO service_role;
