'use server'

import { lojaDoEscopo, requireProfile } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { emLotes } from '@/lib/supabase/em-lotes'

/**
 * Peças de cada venda para a planilha de Vendas (chamado #35, 17/11/2026).
 *
 * Aba "Vendas": UMA linha por venda, os códigos vendidos juntos numa coluna
 * ("AN123, BR045 (2x)").
 * Aba "Produtos" (26/11/2026, pedido da Eleandra): UMA linha por peça vendida,
 * com categoria, coleção (mês/ano de compra) e a data em que a peça entrou NA
 * LOJA, para ver se estão vendendo coleção nova ou peça parada.
 *
 * As vendas (datas, cliente, valores) a tela já tem, filtradas como a pessoa
 * vê; aqui só vem o que a lista não carrega: códigos, quantidade de peças e
 * custo. Só admin: o código carrega o custo (decisão de 05/10/2026) e o custo
 * é do admin. A loja é conferida aqui, não confiada à lista de ids do client.
 */

export interface PecasDaVenda {
  codigos: string
  pecas: number
  custo: number
}

export interface ItemVendido {
  saleId: string
  codigo: string
  descricao: string
  categoria: string
  colecao: string
  /** AAAA-MM-DD: último recebimento por transferência antes da venda; senão, o cadastro. */
  entrada: string | null
  quantidade: number
  precoUnit: number
  valorBruto: number
  custoUnit: number
  custo: number
  conserto: boolean
}

export type ResultadoPecas =
  | { success: true; porVenda: Record<string, PecasDaVenda>; itens: ItemVendido[] }
  | { success: false; error: string }

const MAX_VENDAS = 6400

interface ProdutoItem {
  code: string | null; name: string | null; category: string | null
  purchase_month: number | null; purchase_year: number | null
  created_at: string | null; is_service: boolean | null
}

export async function pecasParaExportar(saleIds: string[]): Promise<ResultadoPecas> {
  const profile = await requireProfile()
  if (profile.role !== 'admin') return { success: false, error: 'Só a gerência pode exportar as vendas.' }
  if (!Array.isArray(saleIds) || saleIds.length === 0) return { success: false, error: 'Nenhuma venda no filtro atual.' }
  if (saleIds.length > MAX_VENDAS) return { success: false, error: 'Vendas demais de uma vez. Diminua o período.' }

  const admin = createAdminClient()
  const loja = lojaDoEscopo(profile)

  try {
    /* Só vendas da loja da sessão: um id de outra loja mandado pelo navegador é ignorado. */
    const vendas = await emLotes(saleIds, lote => {
      let q = admin.from('sales').select('id, created_at').in('id', lote)
      if (loja) q = q.eq('store_id', loja)
      return q
    }, 'as vendas')
    const permitidas = vendas.map(v => (v as { id: string }).id)
    const criadaEm = new Map(vendas.map(v => [(v as { id: string }).id, String((v as { created_at: string }).created_at)]))

    const itens = await emLotes(permitidas, lote =>
      admin.from('sale_items')
        .select('sale_id, product_id, quantity, unit_price, unit_cost, subtotal, created_at, products(code, name, category, purchase_month, purchase_year, created_at, is_service)')
        .in('sale_id', lote)
        .order('created_at', { ascending: true }),
      'os itens das vendas',
    ) as unknown as {
      sale_id: string; product_id: string | null; quantity: number
      unit_price: number | string | null; unit_cost: number | string | null; subtotal: number | string | null
      products: ProdutoItem | ProdutoItem[] | null
    }[]

    /* Chegada na loja: a transferência cria a peça no destino com o created_at
     * da origem, então a data real de entrada é o movimento de recebimento. */
    const produtoIds = [...new Set(itens.map(i => i.product_id).filter((x): x is string => !!x))]
    const recebimentos = produtoIds.length === 0 ? [] : await emLotes(produtoIds, lote =>
      admin.from('stock_movements')
        .select('product_id, created_at')
        .in('product_id', lote)
        .eq('reason', 'transferencia_recebimento')
        .gt('delta', 0),
      'as entradas no estoque',
    ) as unknown as { product_id: string; created_at: string }[]
    const recebidoEm = new Map<string, string[]>()
    for (const r of recebimentos) {
      const l = recebidoEm.get(r.product_id) ?? []
      l.push(r.created_at)
      recebidoEm.set(r.product_id, l)
    }
    const listaItens: ItemVendido[] = []

    const acumulado = new Map<string, { ordem: string[]; qtd: Map<string, number>; pecas: number; custo: number }>()
    for (const id of permitidas) acumulado.set(id, { ordem: [], qtd: new Map(), pecas: 0, custo: 0 })

    for (const i of itens) {
      const a = acumulado.get(i.sale_id)
      if (!a) continue
      const p = Array.isArray(i.products) ? i.products[0] : i.products
      const qtd = Number(i.quantity) || 0
      a.custo += Math.round((Number(i.unit_cost) || 0) * qtd * 100) / 100
      /* Conserto não é peça: entra no valor da venda, mas não na lista de códigos. */
      const codigo = p?.is_service ? 'Conserto' : (p?.code?.trim() || 'Sem código')
      if (!p?.is_service) a.pecas += qtd
      if (!a.qtd.has(codigo)) a.ordem.push(codigo)

      const vendaEm = criadaEm.get(i.sale_id) ?? ''
      const chegadas = (i.product_id ? recebidoEm.get(i.product_id) : undefined)?.filter(d => d <= vendaEm).sort()
      const entrada = chegadas?.length ? chegadas[chegadas.length - 1] : (p?.created_at ?? null)
      const custoUnit = Number(i.unit_cost) || 0
      listaItens.push({
        saleId: i.sale_id,
        codigo,
        descricao: p?.name?.trim() || '',
        categoria: p?.category?.trim() || '',
        colecao: p?.purchase_month && p?.purchase_year ? `${String(p.purchase_month).padStart(2, '0')}/${p.purchase_year}` : '',
        entrada: p?.is_service ? null : (entrada ? entrada.slice(0, 10) : null),
        quantidade: qtd,
        precoUnit: Number(i.unit_price) || 0,
        valorBruto: Number(i.subtotal) || Math.round((Number(i.unit_price) || 0) * qtd * 100) / 100,
        custoUnit,
        custo: Math.round(custoUnit * qtd * 100) / 100,
        conserto: !!p?.is_service,
      })
      a.qtd.set(codigo, (a.qtd.get(codigo) ?? 0) + qtd)
    }

    const porVenda: Record<string, PecasDaVenda> = {}
    for (const [id, a] of acumulado) {
      porVenda[id] = {
        codigos: a.ordem.map(c => (a.qtd.get(c)! > 1 ? `${c} (${a.qtd.get(c)}x)` : c)).join(', '),
        pecas: a.pecas,
        custo: Math.round(a.custo * 100) / 100,
      }
    }
    return { success: true, porVenda, itens: listaItens }
  } catch (e) {
    console.error('[vendas] exportar:', e)
    return { success: false, error: 'Não consegui montar a planilha. Tente de novo.' }
  }
}
