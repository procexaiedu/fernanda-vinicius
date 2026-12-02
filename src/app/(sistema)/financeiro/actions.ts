'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { ehAdminGlobal, exigirAdmin, lojaDoEscopo } from '@/lib/auth'
import { buscarPrevistas } from '@/lib/financeiro/previstas'

/**
 * A loja que ESTA requisição pode ver — decidida pelo perfil, não pelo cliente.
 *
 * Todas as leituras do financeiro rodavam com a service key e o `storeId` que
 * veio do navegador. Um admin de loja abria /financeiro e via o resultado, as
 * despesas e as comissões da outra loja: o servidor nunca perguntou de quem era
 * a sessão. O seletor sumir da tela não conserta isso — a action é chamável
 * direto.
 *
 * Quem tem `store_id` fica nela e o filtro da tela é ignorado; quem não tem
 * (admin global) escolhe.
 */
async function escopoDeLoja(filtroDaTela?: string | null): Promise<string | null> {
  // Financeiro é do admin. A vendedora chamava `buscarPnl` pelo console e
  // recebia o lucro da loja; sem perfil, `null` virava "todas" (07/10/2026).
  const profile = await exigirAdmin()
  return lojaDoEscopo(profile, filtroDaTela)
}

export interface ActionResult {
  success: boolean
  error?: string
}

async function verifyAdmin(): Promise<{ userId: string | null; error: string | null }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { userId: null, error: 'Não autenticado.' }
  const { data: profile } = await supabase.from('users').select('role').eq('id', user.id).single()
  if (profile?.role !== 'admin') return { userId: null, error: 'Acesso negado.' }
  return { userId: user.id, error: null }
}

/*
 * Escrita também fica na loja da sessão (08/10/2026). Antes estas ações olhavam
 * só o papel: a admin de Brasília marcava como paga, editava ou apagava conta
 * de Campinas pelo id, e lançava despesa em Campinas mandando outro `store_id`
 * pelo navegador. `loja: null` = admin global sem loja escolhida (sem corte).
 */
async function lojaParaEscrever(): Promise<{ loja: string | null } | { erro: string }> {
  try {
    return { loja: await escopoDeLoja() }
  } catch {
    return { erro: 'Acesso negado.' }
  }
}

async function foraDaLoja(
  admin: ReturnType<typeof createAdminClient>,
  tabela: 'transactions' | 'recurring_expenses',
  id: string,
  loja: string | null,
): Promise<string | null> {
  if (!loja) return null
  const { data, error } = await admin.from(tabela).select('store_id').eq('id', id).maybeSingle()
  if (error) return `Não foi possível conferir o lançamento: ${error.message}`
  if (!data || data.store_id !== loja) return 'Lançamento não encontrado.'
  return null
}

// ─── Tipos ────────────────────────────────────────────────────────────────────

export interface TransactionFilters {
  type?: 'income' | 'expense' | ''
  /** 'vencendo': pendente já vencida ou que vence até o fim do mês atual (pedido da Eleandra, 02/12/2026). */
  status?: 'completed' | 'pending' | 'vencendo' | ''
  storeId?: string
  category?: string
  dateFrom?: string
  dateTo?: string
  userId?: string
}

export interface TransactionRow {
  id: string
  type: 'income' | 'expense'
  amount: number
  category: string
  description: string
  reference_type: string
  reference_id: string | null
  payment_method: string | null
  transaction_date: string
  due_date: string | null
  status: 'completed' | 'pending'
  paid_at: string | null
  cost_type: string | null
  store_id: string | null
  store_name: string | null
  user_id: string | null
  user_name: string | null
  recurring_expense_id: string | null
  notes: string | null
}

export interface PnlData {
  receitaBruta: number
  cmv: number
  lucroBruto: number
  despesasOp: number
  lucroLiquido: number
  aPagar: number
  breakdown: Array<{ category: string; amount: number; pct: number }>
  pendingBreakdown: Array<{ category: string; description: string; amount: number; due_date: string | null; reference_type: string }>
}

export interface RecurrenteRow {
  id: string
  store_id: string | null
  store_name: string | null
  description: string
  amount: number
  category: string
  cost_type: string
  recurrence: string
  day_of_month: number | null
  is_active: boolean
}

export interface DespesaManualData {
  description: string
  amount: number
  category: string
  store_id: string | null
  /** Vencimento (AAAA-MM-DD). Obrigatório; paga sem vencimento = vence no dia pago. */
  due_date: string | null
  status: 'completed' | 'pending'
  cost_type: 'fixed' | 'variable'
  payment_method?: string
  /** Dia em que foi paga (AAAA-MM-DD), só quando status = completed. Vazio = hoje. */
  paid_at?: string | null
  notes?: string | null
}

export interface RecurrenteData {
  description: string
  amount: number
  category: string
  store_id: string | null
  cost_type: 'fixed' | 'variable'
  recurrence: 'monthly' | 'weekly' | 'annual'
  day_of_month: number
  is_active: boolean
}

// ─── Ledger ───────────────────────────────────────────────────────────────────

export async function buscarTransacoes(filters: TransactionFilters): Promise<{ data: TransactionRow[]; error?: string }> {
  const admin = createAdminClient()
  const loja  = await escopoDeLoja(filters.storeId)

  let q = admin
    .from('transactions')
    .select('id, type, amount, category, description, reference_type, reference_id, payment_method, transaction_date, due_date, status, paid_at, cost_type, store_id, user_id, seller_person_id, recurring_expense_id, notes, stores(name), users(full_name), pessoa:sellers!seller_person_id(full_name)')
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false })

  if (filters.type)     q = q.eq('type', filters.type)
  /* "Vencidas e do mês": ignora o período. Conta vencida de meses atrás é
   * justamente o que ela precisa ver; o limite é o último dia do mês atual. */
  const vencendo = filters.status === 'vencendo'
  if (vencendo) {
    const [a, m] = hojeSP().split('-').map(Number)
    const fimDoMes = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
    q = q.eq('status', 'pending').not('due_date', 'is', null).lte('due_date', fimDoMes)
  } else if (filters.status) q = q.eq('status', filters.status)
  if (loja)             q = q.eq('store_id', loja)
  if (filters.category) q = q.eq('category', filters.category)
  // Período casa com o lançamento OU com o vencimento: uma conta lançada em
  // outubro que vence em novembro precisa aparecer quando se filtra novembro.
  if (!vencendo && (filters.dateFrom || filters.dateTo)) {
    const faixa = (col: string) => [
      filters.dateFrom ? `${col}.gte.${filters.dateFrom}` : null,
      filters.dateTo   ? `${col}.lte.${filters.dateTo}`   : null,
    ].filter(Boolean).join(',')
    q = q.or(`and(${faixa('transaction_date')}),and(${faixa('due_date')})`)
  }
  if (filters.userId)   q = q.eq('user_id', filters.userId)

  const { data, error } = await q

  if (error) return { data: [], error: error.message }

  const rows: TransactionRow[] = (data ?? []).map((t: any) => ({
    id: t.id,
    type: t.type,
    amount: t.amount,
    category: t.category,
    description: t.description,
    reference_type: t.reference_type,
    reference_id: t.reference_id,
    payment_method: t.payment_method,
    transaction_date: t.transaction_date,
    due_date: t.due_date,
    status: t.status,
    paid_at: t.paid_at,
    cost_type: t.cost_type,
    store_id: t.store_id,
    store_name: t.stores?.name ?? null,
    user_id: t.user_id,
    user_name: t.pessoa?.full_name ?? t.users?.full_name ?? null,
    recurring_expense_id: t.recurring_expense_id,
    notes: t.notes ?? null,
  }))

  /* Meses futuros: as recorrentes aparecem como previstas, sem gravar nada.
   * Só despesa pendente da loja: com outro filtro, elas não fariam parte. */
  const cabemPrevistas = filters.dateTo && filters.type !== 'income'
    && filters.status !== 'completed' && !vencendo && !filters.userId
  if (cabemPrevistas) {
    try {
      const previstas = await buscarPrevistas(admin, loja, filters.dateFrom ?? null, filters.dateTo!)
      const nomesLoja = new Map<string, string>()
      if (previstas.length) {
        const { data: lojas } = await admin.from('stores').select('id, name')
        for (const l of lojas ?? []) nomesLoja.set(l.id, l.name)
      }
      for (const p of previstas) {
        if (filters.category && p.recorrente.category !== filters.category) continue
        rows.push({
          id: `previsto:${p.recorrente.id}:${p.lancamento}`,
          type: 'expense',
          amount: p.recorrente.amount,
          category: p.recorrente.category,
          description: p.recorrente.description,
          reference_type: 'previsto',
          reference_id: null,
          payment_method: null,
          transaction_date: p.lancamento,
          due_date: p.vencimento,
          status: 'pending',
          paid_at: null,
          cost_type: p.recorrente.cost_type,
          store_id: p.recorrente.store_id,
          store_name: p.recorrente.store_id ? nomesLoja.get(p.recorrente.store_id) ?? null : null,
          user_id: null,
          user_name: null,
          recurring_expense_id: p.recorrente.id,
          notes: null,
        })
      }
      rows.sort((a, b) => b.transaction_date.localeCompare(a.transaction_date))
    } catch (e) {
      return { data: rows, error: `Não consegui calcular as recorrentes previstas: ${(e as Error).message}` }
    }
  }

  return { data: rows }
}

// Todas as pendências (contas a pagar) — ignora filtros de período/loja de propósito.
// Usado pelo atalho global no Financeiro para nada de pendente ficar escondido por filtro.
export async function buscarPendencias(): Promise<{ data: TransactionRow[]; error?: string }> {
  const admin = createAdminClient()
  const loja  = await escopoDeLoja()

  let pendQ = admin
    .from('transactions')
    .select('id, type, amount, category, description, reference_type, reference_id, payment_method, transaction_date, due_date, status, paid_at, cost_type, store_id, user_id, seller_person_id, recurring_expense_id, notes, stores(name), users(full_name), pessoa:sellers!seller_person_id(full_name)')
    .eq('type', 'expense')
    .eq('status', 'pending')
    .order('due_date', { ascending: true, nullsFirst: false })

  if (loja) pendQ = pendQ.eq('store_id', loja)

  const { data, error } = await pendQ

  if (error) return { data: [], error: error.message }

  const rows: TransactionRow[] = (data ?? []).map((t: any) => ({
    id: t.id,
    type: t.type,
    amount: t.amount,
    category: t.category,
    description: t.description,
    reference_type: t.reference_type,
    reference_id: t.reference_id,
    payment_method: t.payment_method,
    transaction_date: t.transaction_date,
    due_date: t.due_date,
    status: t.status,
    paid_at: t.paid_at,
    cost_type: t.cost_type,
    store_id: t.store_id,
    store_name: t.stores?.name ?? null,
    user_id: t.user_id,
    user_name: t.pessoa?.full_name ?? t.users?.full_name ?? null,
    recurring_expense_id: t.recurring_expense_id,
    notes: t.notes ?? null,
  }))

  return { data: rows }
}

/*
 * "Pago em" chega como dia (AAAA-MM-DD). Grava ao meio-dia de Brasília: meia-noite
 * UTC mostraria o dia anterior na tela. Sem dia = agora.
 */
function pagoEm(dia?: string | null): string {
  return dia && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? `${dia}T12:00:00-03:00` : new Date().toISOString()
}

const DIA = /^\d{4}-\d{2}-\d{2}$/

function hojeSP(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
}

/*
 * Vencimento é obrigatório (chamado #3): ele não some mais ao marcar "pago".
 * Paga sem vencimento informado = venceu no dia em que foi paga.
 */
function vencimentoDe(data: DespesaManualData): { dia: string } | { erro: string } {
  if (data.due_date && DIA.test(data.due_date)) return { dia: data.due_date }
  if (data.status === 'completed') return { dia: data.paid_at && DIA.test(data.paid_at) ? data.paid_at : hojeSP() }
  return { erro: 'Informe o vencimento.' }
}

export async function marcarComoPago(transactionId: string, dia?: string | null): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()

  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const foraW = await foraDaLoja(admin, 'transactions', transactionId, escopoW.loja)
  if (foraW) return { success: false, error: foraW }
  const nowIso = pagoEm(dia)

  // Buscar a transação antes: se ela espelha um pagamento de compra, precisamos
  // sincronizar o purchase_payment correspondente (a tela de Compras lê o status de lá).
  const { data: tx } = await admin
    .from('transactions')
    .select('reference_type, reference_id, payment_method, amount, due_date')
    .eq('id', transactionId)
    .single()

  // Mantém o vencimento; só preenche se a conta não tinha (aí venceu no dia pago).
  const { error } = await admin.from('transactions').update({
    status: 'completed',
    paid_at: nowIso,
    ...(tx && !tx.due_date ? { due_date: dia && DIA.test(dia) ? dia : hojeSP() } : {}),
  }).eq('id', transactionId)

  if (error) return { success: false, error: error.message }

  // Sincroniza o purchase_payment equivalente (match por compra + método + valor + vencimento)
  if (tx?.reference_type === 'purchase' && tx.reference_id) {
    let q = admin
      .from('purchase_payments')
      .update({ status: 'completed', paid_at: nowIso })
      .eq('purchase_id', tx.reference_id)
      .eq('status', 'pending')
      .eq('amount', tx.amount)
    if (tx.payment_method) q = q.eq('payment_method', tx.payment_method)
    if (tx.due_date) q = q.eq('due_date', tx.due_date)
    await q
  }

  revalidatePath('/financeiro')
  revalidatePath('/compras')
  return { success: true }
}

export async function criarDespesaManual(data: DespesaManualData): Promise<ActionResult> {
  const { userId, error: authErr } = await verifyAdmin()
  if (authErr || !userId) return { success: false, error: authErr ?? 'Erro de auth.' }

  const admin = createAdminClient()
  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const paidAt = data.status === 'completed' ? pagoEm(data.paid_at) : null
  const venc = vencimentoDe(data)
  if ('erro' in venc) return { success: false, error: venc.erro }

  // Lançamento é automático: o dia em que a despesa entrou no sistema.
  const { error } = await admin.from('transactions').insert({
    store_id: escopoW.loja ?? data.store_id,
    type: 'expense',
    amount: data.amount,
    category: data.category,
    description: data.description,
    reference_type: 'manual',
    payment_method: data.payment_method || null,
    transaction_date: hojeSP(),
    due_date: venc.dia,
    status: data.status,
    paid_at: paidAt,
    cost_type: data.cost_type,
    notes: data.notes?.trim() || null,
    user_id: userId,
  })

  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  return { success: true }
}

export async function editarDespesaManual(id: string, data: DespesaManualData): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()

  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const foraW = await foraDaLoja(admin, 'transactions', id, escopoW.loja)
  if (foraW) return { success: false, error: foraW }

  // Só edita se for manual
  const { data: tx } = await admin.from('transactions').select('reference_type, status, paid_at').eq('id', id).single()
  if (tx?.reference_type !== 'manual') return { success: false, error: 'Só é possível editar despesas manuais.' }

  /*
   * Editar uma despesa paga gravava "pago agora" por cima da data real. Se o dia
   * de pagamento não mudou, mantém o paid_at que já estava.
   */
  const diaAntigo = tx.paid_at
    ? new Date(tx.paid_at).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    : null
  const paidAt = data.status !== 'completed'
    ? null
    : tx.status === 'completed' && tx.paid_at && (!data.paid_at || data.paid_at === diaAntigo)
      ? tx.paid_at
      : pagoEm(data.paid_at)
  const venc = vencimentoDe(data)
  if ('erro' in venc) return { success: false, error: venc.erro }

  // transaction_date (lançamento) não é editável: fica o que já estava.
  const { error } = await admin.from('transactions').update({
    store_id: escopoW.loja ?? data.store_id,
    amount: data.amount,
    category: data.category,
    description: data.description,
    payment_method: data.payment_method || null,
    due_date: venc.dia,
    status: data.status,
    paid_at: paidAt,
    cost_type: data.cost_type,
    notes: data.notes?.trim() || null,
  }).eq('id', id)

  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  return { success: true }
}

export async function deletarDespesaManual(id: string): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()

  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const foraW = await foraDaLoja(admin, 'transactions', id, escopoW.loja)
  if (foraW) return { success: false, error: foraW }
  const { data: tx } = await admin.from('transactions').select('reference_type').eq('id', id).single()
  if (tx?.reference_type !== 'manual') return { success: false, error: 'Só é possível deletar despesas manuais.' }

  const { error } = await admin.from('transactions').delete().eq('id', id)
  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  return { success: true }
}

// ─── Detalhe de Comissão ──────────────────────────────────────────────────────

export interface ComissaoSale {
  id: string
  sale_date: string
  client_name: string | null
  total: number
  total_cost: number
  profit: number
  store_name: string | null
}

export interface ComissaoDetail {
  transaction_id: string
  description: string
  seller_name: string
  month: string        // "YYYY-MM"
  commission_amount: number
  total_vendas: number
  total_custo: number
  lucro: number
  sales: ComissaoSale[]
}

export async function buscarDetalheComissao(transactionId: string): Promise<{ data: ComissaoDetail | null; error?: string }> {
  // Custo e lucro das vendas do mês: só admin, e só comissão da loja dele.
  const loja = await escopoDeLoja()
  const admin = createAdminClient()

  const { data: tx, error: txErr } = await admin
    .from('transactions')
    .select('id, description, amount, transaction_date, user_id, seller_person_id, store_id, pessoa:sellers!seller_person_id(full_name), users(full_name)')
    .eq('id', transactionId)
    .eq('reference_type', 'seller_commission')
    .single()

  if (txErr || !tx) return { data: null, error: 'Comissão não encontrada.' }
  /* Sem loja na comissão também não passa: a lista da loja não a mostra, e o
     detalhe abria as vendas da rede inteira (08/10/2026). */
  if (loja && (tx as any).store_id !== loja) {
    return { data: null, error: 'Comissão de outra loja.' }
  }

  const month = (tx.transaction_date as string).slice(0, 7) // "YYYY-MM"
  const dateFrom = `${month}-01`
  const lastDay  = new Date(parseInt(month.slice(0, 4)), parseInt(month.slice(5, 7)), 0).getDate()
  const dateTo   = `${month}-${String(lastDay).padStart(2, '0')}`

  /* Era `client_id, clients(name)`: a tabela é `customers`. O PostgREST
     recusava a consulta e, sem checar o erro, o detalhe da comissão abria
     sempre sem nenhuma venda. */
  /* Só as vendas da loja da sessão: a mesma vendedora (a Fernanda) vende nas
     duas, e o detalhe somava Campinas na comissão de Brasília. */
  let salesQuery = admin
    .from('sales')
    .select('id, sale_date, total, total_cost, customer_id, store_id, customers(name), stores(name), status')
    /* seller_id, não user_id: user_id é quem DIGITOU a venda (a admin lança
       em nome da vendedora). A comissão é de quem vendeu. */
    .eq((tx as any).seller_person_id ? 'seller_person_id' : 'seller_id', (tx as any).seller_person_id ?? (tx as any).user_id)
    .gte('sale_date', dateFrom)
    .lte('sale_date', dateTo)
    .eq('status', 'completed')
  if (loja) salesQuery = salesQuery.eq('store_id', loja)
  const { data: salesRaw, error: salesErr } = await salesQuery.order('sale_date', { ascending: true })

  if (salesErr) {
    console.error('[comissão] falha ao ler as vendas do mês:', salesErr.message)
    return { data: null, error: 'Não foi possível carregar as vendas desta comissão. Tente de novo.' }
  }

  const sales: ComissaoSale[] = (salesRaw ?? []).map((s: any) => ({
    id: s.id,
    sale_date: s.sale_date,
    client_name: s.customers?.name ?? null,
    total: s.total,
    total_cost: s.total_cost ?? 0,
    profit: (s.total ?? 0) - (s.total_cost ?? 0),
    store_name: s.stores?.name ?? null,
  }))

  const total_vendas = sales.reduce((sum, s) => sum + s.total, 0)
  const total_custo  = sales.reduce((sum, s) => sum + s.total_cost, 0)

  return {
    data: {
      transaction_id: tx.id,
      description: (tx as any).description,
      seller_name: (tx as any).pessoa?.full_name ?? (tx as any).users?.full_name ?? 'Vendedora',
      month,
      commission_amount: (tx as any).amount,
      total_vendas,
      total_custo,
      lucro: total_vendas - total_custo,
      sales,
    }
  }
}

export async function deletarComissao(transactionId: string): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()

  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const foraW = await foraDaLoja(admin, 'transactions', transactionId, escopoW.loja)
  if (foraW) return { success: false, error: foraW }
  const { data: tx } = await admin
    .from('transactions')
    .select('reference_type')
    .eq('id', transactionId)
    .single()

  if (tx?.reference_type !== 'seller_commission') {
    return { success: false, error: 'Só é possível deletar transações de comissão por aqui.' }
  }

  const { error } = await admin.from('transactions').delete().eq('id', transactionId)
  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  return { success: true }
}

// ─── P&L ─────────────────────────────────────────────────────────────────────

export async function buscarPnl(storeIdDaTela: string | null, month: number, year: number): Promise<{ data: PnlData | null; error?: string }> {
  const admin = createAdminClient()
  // O parâmetro é sugestão da tela; quem manda é o perfil.
  const storeId = await escopoDeLoja(storeIdDaTela)

  const dateFrom = `${year}-${String(month).padStart(2, '0')}-01`
  const lastDay  = new Date(year, month, 0).getDate()
  const dateTo   = `${year}-${String(month).padStart(2, '0')}-${lastDay}`

  let txQ = admin
    .from('transactions')
    .select('type, amount, status, category')
    .gte('transaction_date', dateFrom)
    .lte('transaction_date', dateTo)
    .eq('status', 'completed')

  if (storeId) txQ = txQ.eq('store_id', storeId)

  let pendQ = admin
    .from('transactions')
    .select('amount, category, description, due_date, reference_type')
    .eq('type', 'expense')
    .eq('status', 'pending')
    .gte('due_date', dateFrom)
    .lte('due_date', dateTo)
    .order('due_date', { ascending: true })

  if (storeId) pendQ = pendQ.eq('store_id', storeId)

  let salesQ = admin
    .from('sales')
    .select('total_cost')
    .gte('sale_date', dateFrom)
    .lte('sale_date', dateTo)

  if (storeId) salesQ = salesQ.eq('store_id', storeId)

  // Crédito de CMV: custo dos itens devolvidos em trocas no período
  let exchQ = admin
    .from('exchange_items')
    .select('quantity, unit_cost, exchanges!inner(exchange_date, store_id)')
    .eq('direction', 'returned')
    .gte('exchanges.exchange_date', dateFrom)
    .lte('exchanges.exchange_date', dateTo)

  if (storeId) exchQ = exchQ.eq('exchanges.store_id', storeId)

  const [txRes, pendRes, salesRes, exchRes] = await Promise.all([txQ, pendQ, salesQ, exchQ])

  if (txRes.error) return { data: null, error: txRes.error.message }

  const txRows = txRes.data ?? []
  const receitaBruta = txRows.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0)
  const despesasOp   = txRows.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0)
  const cmvBruto     = (salesRes.data ?? []).reduce((s: number, r: any) => s + (r.total_cost ?? 0), 0)
  const cmvCredito   = (exchRes.data ?? []).reduce((s: number, r: any) => s + Number(r.unit_cost ?? 0) * Number(r.quantity), 0)
  const cmv          = cmvBruto - cmvCredito
  const lucroBruto   = receitaBruta - cmv
  const lucroLiquido = lucroBruto - despesasOp
  const pendRows = (pendRes.data ?? []) as Array<{ amount: number; category: string; description: string; due_date: string | null; reference_type: string }>
  const aPagar   = pendRows.reduce((s, t) => s + t.amount, 0)
  const pendingBreakdown = pendRows.map(p => ({
    category:       p.category,
    description:    p.description,
    amount:         p.amount,
    due_date:       p.due_date,
    reference_type: p.reference_type,
  }))

  // Breakdown de despesas por categoria
  const catMap = new Map<string, number>()
  txRows.filter(t => t.type === 'expense').forEach(t => {
    catMap.set(t.category, (catMap.get(t.category) ?? 0) + t.amount)
  })
  const breakdown = Array.from(catMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([category, amount]) => ({
      category,
      amount,
      pct: despesasOp > 0 ? (amount / despesasOp) * 100 : 0,
    }))

  return {
    data: { receitaBruta, cmv, lucroBruto, despesasOp, lucroLiquido, aPagar, breakdown, pendingBreakdown }
  }
}

// ─── Recorrentes ─────────────────────────────────────────────────────────────

/*
 * Recorrente mensal ativa já vira a conta do mês na hora (12/10/2026). Antes só
 * nascia no dia 1º ou no "Gerar agora", e quem cadastrava no meio do mês não via
 * a pendência. A função não duplica com o cron (trava por recorrente + mês).
 */
async function lancarDoMes(admin: ReturnType<typeof createAdminClient>, id: string): Promise<string | null> {
  const { error } = await admin.rpc('gerar_ocorrencia_recorrente' as any, { p_id: id })
  return error ? `Recorrente salva, mas a conta do mês não foi lançada: ${error.message}` : null
}

export async function buscarRecorrentes(): Promise<{ data: RecurrenteRow[] }> {
  const admin = createAdminClient()
  const loja  = await escopoDeLoja()

  let q = admin
    .from('recurring_expenses')
    .select('id, store_id, description, amount, category, cost_type, recurrence, day_of_month, is_active, stores(name)')
    .order('description')

  /*
   * Estrito, igual às transações: só a loja dele. Despesa com `store_id` NULL
   * é da REDE (hoje 282 das 282 despesas lançadas são assim) — é o custo do
   * negócio inteiro, não da loja, e um admin de loja não tem por que vê-lo.
   *
   * Efeito colateral conhecido: o resultado de uma loja mostra receita sem
   * esses custos, então superestima a margem. É o preço de "vê os dados
   * daquela loja apenas"; quem precisa do número fechado é o admin global,
   * que vê tudo.
   */
  if (loja) q = q.eq('store_id', loja)

  const { data } = await q

  const rows: RecurrenteRow[] = (data ?? []).map((r: any) => ({
    id: r.id,
    store_id: r.store_id,
    store_name: r.stores?.name ?? null,
    description: r.description,
    amount: r.amount,
    category: r.category,
    cost_type: r.cost_type,
    recurrence: r.recurrence,
    day_of_month: r.day_of_month,
    is_active: r.is_active,
  }))

  return { data: rows }
}

export async function criarRecorrente(data: RecurrenteData): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()
  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const { data: criada, error } = await admin.from('recurring_expenses').insert({
    store_id: escopoW.loja ?? data.store_id,
    description: data.description,
    amount: data.amount,
    category: data.category,
    cost_type: data.cost_type,
    recurrence: data.recurrence,
    day_of_month: data.day_of_month,
    is_active: data.is_active,
  }).select('id').single()

  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  if (data.is_active) {
    const erroMes = await lancarDoMes(admin, criada.id)
    if (erroMes) return { success: false, error: erroMes }
  }
  return { success: true }
}

export async function editarRecorrente(id: string, data: RecurrenteData): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()

  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const foraW = await foraDaLoja(admin, 'recurring_expenses', id, escopoW.loja)
  if (foraW) return { success: false, error: foraW }
  const { error } = await admin.from('recurring_expenses').update({
    store_id: escopoW.loja ?? data.store_id,
    description: data.description,
    amount: data.amount,
    category: data.category,
    cost_type: data.cost_type,
    recurrence: data.recurrence,
    day_of_month: data.day_of_month,
    is_active: data.is_active,
  }).eq('id', id)

  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')

  /*
   * Editar não cria cobrança: atualiza nome e valor da conta do mês, que é o
   * mesmo desconto. Conta paga é fato consumado e fica como está. Vale o mês do
   * lançamento ou do vencimento, porque há conta lançada em outubro que vence
   * em novembro.
   */
  const hoje = hojeSP()
  const inicioMes = `${hoje.slice(0, 7)}-01`
  const [ano, mes] = hoje.split('-').map(Number)
  const inicioProximo = mes === 12 ? `${ano + 1}-01-01` : `${ano}-${String(mes + 1).padStart(2, '0')}-01`
  const { error: contaErr } = await admin.from('transactions').update({
    description: data.description,
    amount: data.amount,
    category: data.category,
    cost_type: data.cost_type,
  })
    .eq('recurring_expense_id', id)
    .eq('status', 'pending')
    .or(`and(transaction_date.gte.${inicioMes},transaction_date.lt.${inicioProximo}),and(due_date.gte.${inicioMes},due_date.lt.${inicioProximo})`)
  if (contaErr) return { success: false, error: `Recorrente salva, mas a conta do mês não foi atualizada: ${contaErr.message}` }
  return { success: true }
}

export async function toggleRecorrente(id: string, isActive: boolean): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()

  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const foraW = await foraDaLoja(admin, 'recurring_expenses', id, escopoW.loja)
  if (foraW) return { success: false, error: foraW }
  const { error } = await admin.from('recurring_expenses').update({ is_active: isActive }).eq('id', id)
  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  if (isActive) {
    const erroMes = await lancarDoMes(admin, id)
    if (erroMes) return { success: false, error: erroMes }
  }
  return { success: true }
}

export async function deletarRecorrente(id: string): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  const admin = createAdminClient()

  const escopoW = await lojaParaEscrever()
  if ('erro' in escopoW) return { success: false, error: escopoW.erro }
  const foraW = await foraDaLoja(admin, 'recurring_expenses', id, escopoW.loja)
  if (foraW) return { success: false, error: foraW }
  // Deslinkar transações antes de deletar
  await admin.from('transactions').update({ recurring_expense_id: null }).eq('recurring_expense_id', id)
  const { error } = await admin.from('recurring_expenses').delete().eq('id', id)
  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  return { success: true }
}

export async function gerarRecorrentesManual(): Promise<ActionResult> {
  const { error: authErr } = await verifyAdmin()
  if (authErr) return { success: false, error: authErr }

  /*
   * Só a loja da sessão (08/10/2026). Era generate_monthly_recurring_expenses(),
   * que lança as recorrentes de TODAS as lojas: a admin de Brasília apertava o
   * botão e criava as contas de Campinas. As da rede (store_id NULL) só entram
   * para o admin global, o único que as enxerga.
   */
  let perfil: Awaited<ReturnType<typeof exigirAdmin>>
  try {
    perfil = await exigirAdmin()
  } catch {
    return { success: false, error: 'Acesso negado.' }
  }
  const loja = lojaDoEscopo(perfil)
  if (!loja) return { success: false, error: 'Escolha a loja antes de gerar as recorrentes.' }

  const admin = createAdminClient()
  const { error } = await admin.rpc('gerar_recorrentes_da_loja' as any, {
    p_store_id: loja,
    p_incluir_rede: ehAdminGlobal(perfil),
  })
  if (error) return { success: false, error: error.message }
  revalidatePath('/financeiro')
  return { success: true }
}
