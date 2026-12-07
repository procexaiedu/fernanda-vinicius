'use server'

import { requireProfile } from '@/lib/auth'
import { lojaDoEscopo } from '@/lib/escopo'
import { diretorioVendedoras } from '@/lib/vendedoras-server'
import { apurarLoja, mesAtualSP } from './lojaServer'

/*
 * "Olho" no cartão da Meta da loja (07/12/2026, pedido da Helena): cada
 * vendedora vê quanto vai receber de comissão no mês. Combinado com o Felipe:
 * todas veem a de todas (o PDV tem um login só por loja), sem PIN.
 *
 * Mesma apuração da tela de Metas e da planilha (`apurarLoja`), para o número
 * que ela vê ser o que a gerência paga. A loja é a da SESSÃO, nunca do
 * navegador: Campinas e Brasília não se enxergam.
 */

export interface ComissaoDaVendedora {
  nome: string
  vendas: number
  base: number
  /** Com a faixa de hoje (a loja ainda pode bater a meta até o fim do mês). */
  comissaoHoje: number
  /** Se a loja bater a meta: a % maior. Igual a `comissaoHoje` quando já bateu. */
  comissaoSeBater: number
}

export type ResultadoComissoes =
  | {
      success: true
      mes: string
      pctHoje: number
      pctBateu: number
      bateu: boolean
      falta: number
      meta: number
      realizado: number
      vendedoras: ComissaoDaVendedora[]
    }
  | { success: false; error: string }

const arred = (n: number) => Math.round(n * 100) / 100

export async function comissoesDasVendedoras(): Promise<ResultadoComissoes> {
  const perfil = await requireProfile()
  const loja = lojaDoEscopo(perfil)
  if (!loja) return { success: false, error: 'Escolha a loja no topo da tela para ver as comissões.' }

  try {
    const mes = mesAtualSP()
    const [ap, diretorio] = await Promise.all([apurarLoja(loja, mes), diretorioVendedoras()])
    const p = ap.progresso
    const porId = new Map(ap.porVendedora.map(c => [c.sellerId, c]))

    /* Todas as vendedoras ativas da loja (quem ainda não vendeu vê R$ 0) e
     * quem vendeu no mês mesmo desativada ou pelo cadastro antigo. */
    const ids = new Set<string>([
      ...diretorio.filter(d => String(d.id).startsWith('pessoa:') && d.is_active && d.store_id === loja).map(d => String(d.id)),
      ...porId.keys(),
    ])
    const nomes = new Map(diretorio.map(d => [String(d.id), String(d.full_name ?? '').replace(/ \(legado\)$/, '')]))

    const vendedoras: ComissaoDaVendedora[] = [...ids].map(id => {
      const c = porId.get(id)
      const base = c?.base ?? 0
      return {
        nome: nomes.get(id) || 'Vendedora',
        vendas: c?.vendas ?? 0,
        base,
        comissaoHoje: arred(base * p.pctComissao / 100),
        comissaoSeBater: arred(base * p.pctBateu / 100),
      }
    }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))

    return { success: true, mes, pctHoje: p.pctComissao, pctBateu: p.pctBateu, bateu: p.bateu, falta: p.falta, meta: p.meta, realizado: p.realizado, vendedoras }
  } catch (e) {
    console.error('[comissões das vendedoras]', e)
    return { success: false, error: 'Não consegui calcular as comissões agora. Tente de novo em instantes.' }
  }
}
