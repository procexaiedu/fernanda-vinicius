'use server'

import { lojaDoEscopo, requireProfile } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * XML das NFC-e do mês, para a gestora mandar à contadora (26/11/2026).
 *
 * O XML autorizado já fica em `sales.nfce_xml` (ver lib/fiscal/gravarNota.ts).
 * Aqui só junta os do mês: o .zip é montado no navegador com o mesmo zip do
 * xlsx, sem dependência nova.
 *
 * - Só admin, e só a loja do escopo (lojas isoladas). Admin sem loja fixa recebe
 *   as duas, cada uma na sua pasta: são CNPJs diferentes, contadora separa.
 * - O mês é o da EMISSÃO (`nfce_emitida_em`) em horário de Brasília, que é o que
 *   a apuração usa, não a data da venda.
 * - Cancelada entra (a contadora precisa dela) com "-cancelada" no nome.
 * - Paginado: `.limit` não vence o PGRST_DB_MAX_ROWS, e o lote voltaria curto sem erro.
 */

export interface ArquivoXml { nome: string; conteudo: string }

export type ResultadoXmlDoMes =
  | { success: true; arquivos: ArquivoXml[]; total: number }
  | { success: false; error: string }

const PAGINA = 200

export async function xmlDoMes(ano: number, mes: number): Promise<ResultadoXmlDoMes> {
  const profile = await requireProfile()
  if (profile.role !== 'admin') return { success: false, error: 'Só a gerência pode baixar os XML.' }
  if (!Number.isInteger(ano) || !Number.isInteger(mes) || mes < 1 || mes > 12 || ano < 2026 || ano > 2100) {
    return { success: false, error: 'Mês inválido.' }
  }

  const mm = String(mes).padStart(2, '0')
  const prox = mes === 12 ? `${ano + 1}-01` : `${ano}-${String(mes + 1).padStart(2, '0')}`
  const de = `${ano}-${mm}-01T00:00:00-03:00`
  const ate = `${prox}-01T00:00:00-03:00`

  const admin = createAdminClient()
  const loja = lojaDoEscopo(profile)

  type Linha = { id: string; nfce_chave: string | null; nfce_numero: number | null; nfce_status: string | null; nfce_xml: string | null; stores: { name: string } | { name: string }[] | null }
  const linhas: Linha[] = []
  try {
    for (let pagina = 0; ; pagina++) {
      let q = admin.from('sales')
        .select('id, nfce_chave, nfce_numero, nfce_status, nfce_xml, stores(name)')
        .not('nfce_xml', 'is', null)
        .gte('nfce_emitida_em', de)
        .lt('nfce_emitida_em', ate)
        .order('nfce_emitida_em', { ascending: true })
        .order('id', { ascending: true })
        .range(pagina * PAGINA, pagina * PAGINA + PAGINA - 1)
      if (loja) q = q.eq('store_id', loja)
      const { data, error } = await q
      if (error) throw error
      if (!data) throw new Error('resposta vazia')
      linhas.push(...(data as unknown as Linha[]))
      if (data.length < PAGINA) break
    }
  } catch (e) {
    console.error('[vendas] xmlDoMes:', e)
    return { success: false, error: 'Não consegui buscar as notas. Tente de novo.' }
  }

  if (linhas.length === 0) {
    return { success: false, error: `Nenhuma nota emitida em ${mm}/${ano}${loja ? ' nesta loja' : ''}.` }
  }

  const arquivos = linhas.map(l => {
    const st = Array.isArray(l.stores) ? l.stores[0] : l.stores
    const pasta = loja ? '' : `${(st?.name ?? 'Loja').replace(/[\\/:*?"<>|]/g, ' ')}/`
    const base = l.nfce_chave || `nfce-${l.nfce_numero ?? l.id}`
    const cancelada = l.nfce_status === 'cancelada' || l.nfce_status === 'cancelado'
    return { nome: `${pasta}${base}${cancelada ? '-cancelada' : ''}.xml`, conteudo: l.nfce_xml! }
  })
  return { success: true, arquivos, total: arquivos.length }
}
