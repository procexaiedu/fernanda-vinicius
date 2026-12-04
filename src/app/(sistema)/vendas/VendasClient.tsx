'use client'

import { usePersistedState } from '@/hooks/usePersistedState'

import { useState, useMemo, useEffect, useRef } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  ChevronUp, ChevronDown, ArrowLeftRight, Eye, FileCode, Pencil, Plus, Monitor, Trash2, Wrench, Download,
} from 'lucide-react'
import { montarXlsxAbas, baixarXlsx, dataXlsx, zip, type ColunaXlsx } from '@/lib/exportar/xlsx'
import { xmlDoMes } from './xmlDoMes'
import { nomeArquivo } from '@/lib/exportar/csv'
import { pecasParaExportar, type PecasDaVenda, type ItemVendido, type ComissaoDoMes } from './exportar'
import btn from '@/components/ui/Button.module.css'
import Badge from '@/components/ui/Badge'
import SeletorPeriodo from '@/components/ui/SeletorPeriodo'
import VendaDetalheModal from '@/components/venda/VendaDetalheModal'
import PainelNota from '@/components/venda/PainelNota'
import { normalize } from '@/lib/normalize'
import type { SaleRow, ClosingOption } from './page'
import styles from './VendasClient.module.css'
import { formatarDinheiro } from '@/lib/dinheiro'
import PageHeader from '@/components/ui/PageHeader'
import { posicionarDropdown, type PosicaoDropdown } from '@/lib/dropdown'

// ─── Helpers ──────────────────────────────────────────────────────────────────

/* Dinheiro: um formatador só para o sistema — ver src/lib/dinheiro.ts */
const fmt = formatarDinheiro

function fmtDate(s: string) {
  const [y, m, d] = s.slice(0, 10).split('-')
  return `${d}/${m}/${y}`
}

/**
 * Selo da nota na lista. Sem nota é estado normal (a nota é opcional, por
 * botão), por isso cinza, não vermelho.
 */
const SELO_NOTA: Record<string, { rotulo: string; variant: 'success' | 'warning' | 'danger' | 'muted' }> = {
  autorizada: { rotulo: 'Com nota',       variant: 'success' },
  pendente:   { rotulo: 'Nota pendente',  variant: 'warning' },
  rejeitada:  { rotulo: 'Nota rejeitada', variant: 'danger' },
  erro:       { rotulo: 'Nota com erro',  variant: 'danger' },
  cancelada:  { rotulo: 'Nota cancelada', variant: 'muted' },
}

function todayStr() {
  const t = new Date()
  const mm = String(t.getMonth() + 1).padStart(2, '0')
  const dd = String(t.getDate()).padStart(2, '0')
  return `${t.getFullYear()}-${mm}-${dd}`
}

/** Hora (HH:MM) no fuso de Brasília, a partir de um timestamp ISO. */
function horaBR(iso: string) {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso))
  } catch { return '' }
}

// ─── FilterSelect ─────────────────────────────────────────────────────────────

function FilterSelect({ value, onChange, placeholder, options, searchable, minWidth }: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  options: Array<{ value: string; label: string }>
  /** Mostra um campo de busca no topo (para listas longas, ex: fechamentos). */
  searchable?: boolean
  minWidth?: number
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [pos, setPos] = useState<PosicaoDropdown | null>(null)

  function toggle() {
    if (open) { setOpen(false); setPos(null); return }
    if (!ref.current) return
    const r = ref.current.getBoundingClientRect()
    setPos(posicionarDropdown(r, { altura: 280 }))
    setOpen(true)
    setQuery('')
    if (searchable) setTimeout(() => searchRef.current?.focus(), 30)
  }

  function select(v: string) { onChange(v); setOpen(false); setPos(null); setQuery('') }

  // Busca multi-termo em AND: "rosi 22" exige "rosi" E "22" no label (sem acento).
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  const visible = terms.length === 0
    ? options
    : options.filter(o => {
        const label = normalize(o.label)
        return terms.every(t => label.includes(t))
      })

  useEffect(() => {
    if (!open) return
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) { setOpen(false); setPos(null) }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const selected = options.find(o => o.value === value)

  return (
    <div ref={ref} className={styles.filterWrap}>
      <button type="button" className={`${styles.filterBtn} ${open ? styles.filterBtnOpen : ''}`} onClick={toggle}>
        <span className={value ? styles.filterBtnActive : ''}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={11} style={{ flexShrink: 0, opacity: 0.5, transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 0.15s' }} />
      </button>
      {pos && (
        <div
          className={styles.filterDropdown}
          style={{
            position: 'fixed', left: pos.left, width: Math.max(pos.width, minWidth ?? 160), zIndex: 9999,
            ...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }),
            maxHeight: pos.maxHeight, display: 'flex', flexDirection: 'column',
          }}
        >
          {searchable && (
            <div className={styles.filterSearchWrap}>
              <input
                ref={searchRef}
                className={styles.filterSearch}
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Buscar por data ou vendedora…"
              />
            </div>
          )}
          <div className={styles.filterList}>
            <div
              className={`${styles.filterOption} ${value === '' ? styles.filterOptionActive : ''}`}
              onMouseDown={() => select('')}
            >
              {placeholder}
            </div>
            {visible.map(o => (
              <div
                key={o.value}
                className={`${styles.filterOption} ${value === o.value ? styles.filterOptionActive : ''}`}
                onMouseDown={() => select(o.value)}
              >
                {o.label}
              </div>
            ))}
            {visible.length === 0 && (
              <div className={styles.filterEmpty}>Nada encontrado para “{query}”</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Componente principal ─────────────────────────────────────────────────────

type SortKey = 'date' | 'customer' | 'total' | 'items'
type SortDir = 'asc' | 'desc'

interface Props {
  sales: SaleRow[]
  stores: Array<{ id: string; name: string }>
  sellers: Array<{ id: string; full_name: string }>
  closings: ClosingOption[]
  userRole: string
  /** Vê mais de uma loja. Só o admin global — admin de loja está preso à dele. */
  /**
   * A lista veio cortada: há vendas mais antigas que as `limite` carregadas.
   * `proximo` = o limite do "Carregar mais" (null = já no teto).
   */
  corte: { limite: number; proximo: number | null } | null
}

export default function VendasClient({ sales: initial, stores, sellers, closings, userRole, corte }: Props) {
  const today = todayStr()

  const [sales, setSales]             = useState(initial)
  const [search, setSearch]           = useState('')
  const [filterStatus, setFilterStatus] = usePersistedState('fv-filtros-vendas-status', '')
  const [filterSeller, setFilterSeller] = usePersistedState('fv-filtros-vendas-seller', '')
  const [dateFrom, setDateFrom]       = useState(today)
  const [dateTo, setDateTo]           = useState(today)
  const [sortKey, setSortKey]         = usePersistedState<SortKey>('fv-filtros-vendas-sortkey', 'date')
  const [sortDir, setSortDir]         = usePersistedState<SortDir>('fv-filtros-vendas-sortdir', 'desc')
  const [detalheId, setDetalheId]     = useState<string | null>(null)
  const [abrirExclusao, setAbrirExclusao] = useState(false)
  // Filtro por fechamento de caixa (transitório — não persiste entre acessos)
  const [filterClosing, setFilterClosing] = useState('')
  /* Com nota = autorizada. Sem nota = todo o resto (nunca emitida, erro,
   * cancelada, pendente): é a lista do "falta emitir". */
  const [filterNota, setFilterNota] = useState('')

  /*
   * Venda lançada por /vendas/nova chega com `?nota=<id>`: abre o mesmo
   * painel do PDV, com a escolha da nota. O parâmetro sai da URL logo em
   * seguida, para um F5 não reabrir o painel de uma venda antiga.
   */
  const router = useRouter()
  const searchParams = useSearchParams()
  const [vendaNova, setVendaNova] = useState<string | null>(() => searchParams.get('nota'))
  /* `history.replaceState`, não `router.replace`: a navegação do router
   * deixava sem resposta a server action do painel (`vendaEmiteNota`), e o
   * botão de emitir nunca aparecia. Testado em 07/10. */
  useEffect(() => {
    if (searchParams.get('nota')) window.history.replaceState(null, '', '/vendas')
  }, [searchParams])

  useEffect(() => { setSales(initial) }, [initial])

  const closing = closings.find(c => c.id === filterClosing) ?? null

  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    let list = sales.filter(s => {
      if (closing) {
        // Janela exata do fechamento: mesma loja, até o momento do fechamento e
        // depois do fechamento anterior (ou, se for o 1º do dia, o dia todo).
        if (s.store_id !== closing.store_id) return false
        if (s.created_at > closing.created_at) return false
        if (closing.period_start) {
          if (s.created_at <= closing.period_start) return false
        } else if (s.sale_date.slice(0, 10) !== closing.closing_date) {
          return false
        }
      } else {
        // sale_date vem como "2026-07-23T00:00:00+00:00" e os filtros como "2026-07-23".
        // Comparar as strings inteiras excluía a venda do próprio dia final — comparar só a data.
        const saleDay = s.sale_date.slice(0, 10)
        if (dateFrom && saleDay < dateFrom) return false
        if (dateTo   && saleDay > dateTo)   return false
      }
      /* Filtro guardado de antes da escolha de loja não vale mais quando o
         seletor não aparece: só esconderia tudo, sem jeito de desfazer. */
      if (filterSeller && s.seller_id !== filterSeller) return false
      if (filterStatus === 'exchange'  && !s.has_exchange)       return false
      if (filterStatus === 'completed' && s.status !== 'completed') return false
      /* "Falta pagar" é o filtro de cobrança: quem levou a peça e ainda deve. */
      if (filterStatus === 'devendo'   && s.falta_pagar <= 0.009)   return false
      if (filterNota === 'com' && s.nfce_status !== 'autorizada') return false
      if (filterNota === 'sem' && s.nfce_status === 'autorizada') return false
      if (q && !(s.customer_name ?? '').toLowerCase().includes(q) && !s.payment_summary?.toLowerCase().includes(q)) return false
      return true
    })

    list = [...list].sort((a, b) => {
      let cmp = 0
      if (sortKey === 'date')     cmp = a.sale_date.localeCompare(b.sale_date)
      if (sortKey === 'customer') cmp = (a.customer_name ?? '').localeCompare(b.customer_name ?? '')
      if (sortKey === 'total')    cmp = a.total - b.total
      if (sortKey === 'items')    cmp = a.items_count - b.items_count
      return sortDir === 'asc' ? cmp : -cmp
    })

    return list
  }, [sales, search, dateFrom, dateTo, filterSeller, filterStatus, filterNota, sortKey, sortDir, closing])

  /*
   * O período começa antes da venda mais antiga que veio do servidor? Então a
   * lista (e os totais) podem estar faltando venda. Só nesse caso o aviso
   * aparece; em "hoje" ou "7 dias" o corte não atinge nada e seria ruído.
   */
  const vendaMaisAntiga = sales.reduce<string | null>(
    (min, s) => (min === null || s.sale_date.slice(0, 10) < min ? s.sale_date.slice(0, 10) : min), null)
  const periodoPassaDoCorte = !!corte && !closing && (!dateFrom || (vendaMaisAntiga !== null && dateFrom < vendaMaisAntiga))

  /*
   * Excel (chamado #35): aba "Vendas" com uma linha por venda e aba "Produtos"
   * com uma linha por peça (26/11). Aba Vendas: exatamente o que a lista mostra
   * (mesmo filtro e ordem), com os códigos vendidos numa coluna. Os códigos e o
   * custo vêm do servidor, que confere a loja e o papel (só admin).
   */
  const [exportando, setExportando] = useState(false)
  const [erroExportar, setErroExportar] = useState<string | null>(null)
  async function exportarExcel() {
    setExportando(true); setErroExportar(null)
    const r = await pecasParaExportar(filtered.map(s => s.id))
    setExportando(false)
    if (!r.success) { setErroExportar(r.error); return }
    type Linha = SaleRow & { p: PecasDaVenda | undefined }
    const linhas: Linha[] = filtered.map(s => ({ ...s, p: r.porVenda[s.id] }))
    const centavos = (n: number) => Math.round(n * 100) / 100
    const colunas: ColunaXlsx<Linha>[] = [
      { titulo: 'Data',             valor: s => dataXlsx(s.sale_date), largura: 12 },
      { titulo: 'Hora',             valor: s => horaBR(s.created_at), largura: 8 },
      { titulo: 'Vendedora',        valor: s => s.seller_name ?? '', largura: 16 },
      { titulo: 'Cliente',          valor: s => s.customer_name ?? '', largura: 24 },
      { titulo: 'Códigos vendidos', valor: s => s.p?.codigos ?? '', largura: 40 },
      { titulo: 'Peças',            valor: s => s.p?.pecas ?? s.items_count, largura: 8 },
      { titulo: 'Valor bruto',      valor: s => s.subtotal, formato: 'dinheiro', largura: 14 },
      { titulo: 'Desconto',         valor: s => s.discount_amount, formato: 'dinheiro', largura: 12 },
      { titulo: 'Valor líquido',    valor: s => s.total, formato: 'dinheiro', largura: 14 },
      { titulo: 'Pagamento',        valor: s => s.payment_summary ?? '', largura: 24 },
      { titulo: 'Custo',            valor: s => s.p?.custo ?? null, formato: 'dinheiro', largura: 12 },
      { titulo: 'Margem',           valor: s => (s.p ? centavos(s.total - s.p.custo) : null), formato: 'dinheiro', largura: 12 },
      /* Comissão (03/12/2026): base = líquido sem conserto, troca pela diferença;
       * % = faixa da meta da loja no mês da venda (igual a Configurações → Metas). */
      { titulo: 'Base comissão',    valor: s => s.p?.baseComissao ?? null, formato: 'dinheiro', largura: 14 },
      { titulo: '% comissão',       valor: s => (s.p?.pctComissao != null ? `${String(s.p.pctComissao).replace('.', ',')}%` : ''), largura: 11 },
      { titulo: 'Comissão',         valor: s => (s.p?.pctComissao != null ? s.p.comissao : null), formato: 'dinheiro', largura: 12 },
    ]
    /* Aba "Produtos": uma linha por peça, na ordem da lista de vendas. */
    const vendaPorId = new Map(filtered.map(s => [s.id, s]))
    const ordemVenda = new Map(filtered.map((s, i) => [s.id, i]))
    type LinhaItem = ItemVendido & { v: SaleRow }
    const itens: LinhaItem[] = r.itens
      .filter(i => vendaPorId.has(i.saleId))
      .map(i => ({ ...i, v: vendaPorId.get(i.saleId)! }))
      .sort((a, b) => ordemVenda.get(a.saleId)! - ordemVenda.get(b.saleId)!)
    const colunasItens: ColunaXlsx<LinhaItem>[] = [
      { titulo: 'Data venda',        valor: i => dataXlsx(i.v.sale_date), largura: 12 },
      { titulo: 'Vendedora',         valor: i => i.v.seller_name ?? '', largura: 16 },
      { titulo: 'Código',            valor: i => i.codigo, largura: 14 },
      { titulo: 'Descrição',         valor: i => i.descricao, largura: 32 },
      { titulo: 'Categoria',         valor: i => i.categoria, largura: 16 },
      { titulo: 'Coleção (compra)',  valor: i => i.colecao, largura: 14 },
      { titulo: 'Entrada na loja',   valor: i => dataXlsx(i.entrada), largura: 14 },
      { titulo: 'Qtd',               valor: i => i.quantidade, largura: 6 },
      { titulo: 'Preço unit.',       valor: i => i.precoUnit, formato: 'dinheiro', largura: 12 },
      { titulo: 'Valor bruto',       valor: i => i.valorBruto, formato: 'dinheiro', largura: 13 },
      { titulo: 'Custo unit.',       valor: i => i.custoUnit, formato: 'dinheiro', largura: 12 },
      { titulo: 'Custo',             valor: i => i.custo, formato: 'dinheiro', largura: 12 },
      { titulo: 'Margem',            valor: i => centavos(i.valorBruto - i.custo), formato: 'dinheiro', largura: 12 },
      { titulo: 'Cliente',           valor: i => i.v.customer_name ?? '', largura: 24 },
    ]
    /* Aba "Comissão": mês inteiro de cada mês do filtro, como na tela de Metas. */
    const colunasComissao: ColunaXlsx<ComissaoDoMes>[] = [
      { titulo: 'Mês',                valor: c => `${c.mes.slice(5, 7)}/${c.mes.slice(0, 4)}`, largura: 9 },
      { titulo: 'Vendedora',          valor: c => c.vendedora, largura: 26 },
      { titulo: 'Vendas',             valor: c => c.vendas, largura: 8 },
      { titulo: 'Base (líquido)',     valor: c => c.base, formato: 'dinheiro', largura: 14 },
      { titulo: '% comissão',         valor: c => `${String(c.pct).replace('.', ',')}%`, largura: 11 },
      { titulo: 'Comissão',           valor: c => c.comissao, formato: 'dinheiro', largura: 12 },
      { titulo: 'Meta da loja',       valor: c => c.meta, formato: 'dinheiro', largura: 13 },
      { titulo: 'Realizado da loja',  valor: c => c.realizadoLoja, formato: 'dinheiro', largura: 15 },
      { titulo: 'Bateu a meta?',      valor: c => (c.bateu ? 'Sim' : 'Não'), largura: 12 },
    ]
    baixarXlsx(
      montarXlsxAbas([
        { nome: 'Vendas', linhas, colunas },
        { nome: 'Produtos', linhas: itens, colunas: colunasItens },
        { nome: 'Comissão', linhas: r.comissoes, colunas: colunasComissao },
      ]),
      nomeArquivo('vendas', new Date()).replace(/\.csv$/, '.xlsx'),
    )
  }

  /*
   * XML das notas do mês para a contadora (26/11/2026). Padrão: o mês passado
   * até o dia 10 (fechamento), depois o mês corrente.
   */
  const [mesXml, setMesXml] = useState(() => {
    const d = new Date()
    if (d.getDate() <= 10) d.setMonth(d.getMonth() - 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const [baixandoXml, setBaixandoXml] = useState(false)
  const [msgXml, setMsgXml] = useState<string | null>(null)
  async function baixarXmlDoMes() {
    const [ano, mes] = mesXml.split('-').map(Number)
    if (!ano || !mes) return
    setBaixandoXml(true); setMsgXml(null)
    const r = await xmlDoMes(ano, mes)
    setBaixandoXml(false)
    if (!r.success) { setMsgXml(r.error); return }
    const bytes = zip(r.arquivos)
    const blob = new Blob([bytes as BlobPart], { type: 'application/zip' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `xml-nfce-${mesXml}.zip`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setMsgXml(`${r.total} nota${r.total === 1 ? '' : 's'} no arquivo.`)
  }

  // Stats refletem o período e filtros ativos
  const totalRevenue = filtered.reduce((s, v) => s + v.total, 0)
  const avgTicket    = filtered.length ? totalRevenue / filtered.length : 0
  const nExchanges   = filtered.filter(s => s.has_exchange).length

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortKey(key); setSortDir('desc') }
  }

  function SortIcon({ col }: { col: SortKey }) {
    if (sortKey !== col) return <ChevronDown size={11} style={{ opacity: 0.3 }} />
    return sortDir === 'asc'
      ? <ChevronUp size={11} style={{ color: 'var(--accent)' }} />
      : <ChevronDown size={11} style={{ color: 'var(--accent)' }} />
  }

  return (
    <>
      <PageHeader
        title="Vendas"
        subtitle="Histórico de vendas, trocas e fechamentos de caixa."
        actions={<>
          {/* Navega no mesmo lugar: o PDV passou a viver dentro do layout, com
              sidebar e trilha, em vez de ser uma superfície separada em outra aba.
              O estilo saiu do inline e passou a usar as classes do Button — era a
              única "casca de botão" desenhada à mão do cabeçalho, e por isso a
              altura dela não batia com a do Nova Venda ao lado. */}
          <Link
            href="/pdv"
            className={`${btn.btn} ${btn.outline} ${btn.sm}`}
            title="Abrir o PDV (registro rápido + caixa do dia)"
          >
            <span className={btn.label}>
              <Monitor size={14} />
              Abrir PDV
            </span>
          </Link>
          <Link href="/vendas/nova" className={`${btn.btn} ${btn.primary} ${btn.sm}`}>
            <span className={btn.label}>
              <Plus size={14} />
              Nova Venda
            </span>
          </Link>
        </>}
      />

      {/* Stats — refletem o período selecionado */}
      <div className={styles.statsRow}>
        <div className={styles.stat}>
          <span className={styles.statLabel}>Vendas</span>
          <span className={styles.statValue}>{filtered.length}</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statLabel}>Receita total</span>
          <span className={styles.statValue}>{fmt(totalRevenue)}</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statLabel}>Ticket médio</span>
          <span className={styles.statValue}>{fmt(avgTicket)}</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statLabel}>Trocas</span>
          <span className={styles.statValue}>{nExchanges}</span>
        </div>
      </div>

      {/* Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          {/* Período — um controle só. Os dois DatePicker separados obrigavam
              abrir dois calendários e cada tela remendava por conta própria a
              inversão de início/fim; o seletor já garante de ≤ até. */}
          <SeletorPeriodo
            value={{ de: dateFrom, ate: dateTo }}
            onChange={p => { setDateFrom(p.de); setDateTo(p.ate) }}
            placeholder="Todo o período"
          />

          <input
            className={styles.search}
            placeholder="Buscar por cliente ou pagamento..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {userRole === 'admin' && (
            <FilterSelect
              value={filterSeller}
              onChange={setFilterSeller}
              placeholder="Todas as vendedoras"
              options={sellers.map(u => ({ value: u.id, label: u.full_name }))}
            />
          )}
          {closings.length > 0 && (
            <FilterSelect
              value={filterClosing}
              onChange={setFilterClosing}
              placeholder="Fechamento de caixa"
              searchable
              minWidth={340}
              options={closings.map(c => ({
                value: c.id,
                label: `${fmtDate(c.closing_date)} ${horaBR(c.created_at)} · ${c.store_name} · ${c.user_name} · ${fmt(c.total_sales)}`,
              }))}
            />
          )}
          <FilterSelect
            value={filterStatus}
            onChange={setFilterStatus}
            placeholder="Todos os status"
            options={[
              { value: 'completed', label: 'Concluídas' },
              { value: 'devendo', label: 'Falta pagar' },
              { value: 'exchange', label: 'Com troca' },
            ]}
          />
          <span data-novidade="filtro-nota">
            <FilterSelect
              value={filterNota}
              onChange={setFilterNota}
              placeholder="Com e sem nota"
              options={[
                { value: 'com', label: 'Com nota fiscal' },
                { value: 'sem', label: 'Sem nota fiscal' },
              ]}
            />
          </span>
        </div>
        {userRole === 'admin' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {erroExportar && <span role="status" style={{ fontSize: 11, color: 'var(--danger)' }}>{erroExportar}</span>}
            <button
              type="button"
              className={`${btn.btn} ${btn.ghost} ${btn.sm}`}
              onClick={exportarExcel}
              disabled={exportando || filtered.length === 0}
              title="Baixar as vendas filtradas em Excel"
            >
              <span className={btn.label}>
                <Download size={14} />
                {exportando ? 'Exportando...' : 'Exportar'}
              </span>
            </button>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title="Baixar os XML das notas fiscais do mês, para a contadora">
              <input
                type="month"
                value={mesXml}
                onChange={e => setMesXml(e.target.value)}
                aria-label="Mês dos XML"
                style={{ fontSize: 12, padding: '3px 6px', background: 'transparent', color: 'inherit', border: '1px solid var(--border)', borderRadius: 6 }}
              />
              <button
                type="button"
                className={`${btn.btn} ${btn.ghost} ${btn.sm}`}
                onClick={baixarXmlDoMes}
                disabled={baixandoXml || !mesXml}
              >
                <span className={btn.label}>
                  <FileCode size={14} />
                  {baixandoXml ? 'Baixando...' : 'XML do mês'}
                </span>
              </button>
            </span>
            {msgXml && <span role="status" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{msgXml}</span>}
          </div>
        )}
      </div>

      {/* Aviso do fechamento selecionado — a faixa de datas fica ignorada */}
      {closing && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
          background: 'var(--accent-subtle)', border: '1px solid var(--accent)',
          borderRadius: 10, padding: '12px 16px', marginBottom: 16, fontSize: 13,
        }}>
          <strong style={{ color: 'var(--accent)' }}>
            Fechamento de {fmtDate(closing.closing_date)} às {horaBR(closing.created_at)}
          </strong>
          <span style={{ color: 'var(--text-muted)' }}>
            {closing.store_name} · fechado por {closing.user_name} ·{' '}
            {closing.sales_count} {closing.sales_count === 1 ? 'venda' : 'vendas'} ·{' '}
            apurado {fmt(closing.total_sales)}
            {closing.counted_cash != null && ` · dinheiro contado ${fmt(closing.counted_cash)}`}
            {closing.cash_difference != null && closing.cash_difference !== 0 && (
              ` · diferença ${closing.cash_difference > 0 ? '+' : ''}${fmt(closing.cash_difference)}`
            )}
          </span>
          <button
            onClick={() => setFilterClosing('')}
            style={{
              marginLeft: 'auto', background: 'none', border: '1px solid var(--border)',
              color: 'var(--text-muted)', borderRadius: 8, padding: '5px 12px',
              fontSize: 12, cursor: 'pointer',
            }}
          >
            Limpar fechamento
          </button>
        </div>
      )}

      {/* Aviso de lista cortada — antes o corte em 200 era silencioso */}
      {periodoPassaDoCorte && corte && (
        <div className={styles.avisoCorte} role="status">
          <span>
            Mostrando as <strong>{corte.limite.toLocaleString('pt-BR')}</strong> vendas mais recentes
            {vendaMaisAntiga && <> (desde {fmtDate(vendaMaisAntiga)})</>}. Vendas anteriores a isso
            não aparecem na lista nem nos totais acima.
          </span>
          {corte.proximo ? (
            <Link href={`/vendas?limite=${corte.proximo}`} scroll={false} className={`${btn.btn} ${btn.outline} ${btn.sm}`}>
              <span className={btn.label}>Carregar mais</span>
            </Link>
          ) : (
            <span className={styles.avisoCorteTeto}>Encurte o período para ver vendas mais antigas.</span>
          )}
        </div>
      )}

      {/* Tabela */}
      <div className={styles.tableWrapper}>
        {filtered.length === 0 ? (
          <div className={styles.empty}>
            <span>Nenhuma venda encontrada.</span>
            <span className={styles.emptyHint}>
              {sales.length === 0 ? 'Clique em "+ Nova Venda" para registrar a primeira.' : 'Tente ajustar os filtros ou o período.'}
            </span>
          </div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.thSortable} onClick={() => toggleSort('date')}>
                  Data <SortIcon col="date" />
                </th>
                <th className={styles.thSortable} onClick={() => toggleSort('customer')}>
                  Cliente <SortIcon col="customer" />
                </th>
                {userRole === 'admin' && <th className="col-secondary">Vendedora</th>}
                <th className={`${styles.thSortable} col-tertiary`} onClick={() => toggleSort('items')}>
                  Itens <SortIcon col="items" />
                </th>
                <th className="col-tertiary">Subtotal</th>
                <th className="col-tertiary">Desconto</th>
                <th className={styles.thSortable} onClick={() => toggleSort('total')}>
                  Total <SortIcon col="total" />
                </th>
                <th className="col-secondary">Pagamento</th>
                <th>Status</th>
                <th data-novidade="coluna-nota">Nota</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(s => (
                <tr
                  key={s.id}
                  className={styles.row}
                  onClick={() => setDetalheId(s.id)}
                  title="Clique para ver detalhes"
                >
                  <td className={`${styles.dateCell} col-date`}>{fmtDate(s.sale_date)}</td>
                  <td className="nome-cliente">{s.customer_name ?? <span className={styles.muted}>—</span>}</td>
                  {userRole === 'admin' && (
                    <td className={`${styles.muted} col-secondary`}>{s.seller_name ?? <span className={styles.muted}>—</span>}</td>
                  )}
                  <td className={`${styles.muted} col-tertiary`}>{s.items_count}</td>
                  <td className={`${styles.muted} col-tertiary`}>{fmt(s.subtotal)}</td>
                  <td className={`${styles.muted} col-tertiary`}>
                    {s.discount_amount > 0 ? (
                      <span className={styles.discountBadge}>
                        {s.discount_pct > 0 ? `${s.discount_pct}%` : ''} − {fmt(s.discount_amount)}
                      </span>
                    ) : '—'}
                  </td>
                  <td className={styles.totalCell}>{fmt(s.total)}</td>
                  <td className={`${styles.muted} col-secondary`} style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.payment_summary ?? '—'}
                  </td>
                  <td>
                    <div className={styles.statusCell}>
                    {/*
                      O selo de troca mora AQUI, junto do status, e não na
                      própria coluna: aquela era `col-tertiary` e sumia nas
                      larguras de notebook. Foi por isso que, no treinamento de
                      02/09, a dona abriu a venda da Madalena e não conseguiu
                      ver que era troca — o dado estava certo, a coluna é que
                      não estava na tela.
                    */}
                    {s.has_exchange && (
                      <span className={styles.exchangeBadge}><ArrowLeftRight size={11} /> Troca</span>
                    )}
                    {/* Chamado #27: conserto identificado na lista, sem abrir a venda. */}
                    {s.tipo_lancamento !== 'venda' && (
                      <span className={styles.consertoBadge}>
                        <Wrench size={11} /> {s.tipo_lancamento === 'conserto' ? 'Conserto' : 'Venda + conserto'}
                      </span>
                    )}
                    {/*
                      Saldo em aberto ganha a coluna de status.
                      Sem isto, a venda da Bea Baroudi — R$645 com R$300 pagos —
                      aparecia como "OK" e os R$345 não existiam para quem fosse
                      cobrar. Mostrar "concluída" numa venda que ainda deve é
                      pior do que não mostrar nada.
                    */}
                    {s.falta_pagar > 0.009 ? (
                      <div className={styles.devendo}>
                        <Badge variant="warning">Falta {fmt(s.falta_pagar)}</Badge>
                        {s.previsao_pagamento && (
                          <span className={`${styles.devendoData} ${s.previsao_pagamento < today ? styles.devendoAtrasado : ''}`}>
                            {s.previsao_pagamento < today ? 'venceu ' : 'até '}
                            {fmtDate(s.previsao_pagamento)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <Badge variant={s.status === 'completed' ? 'success' : 'muted'}>
                        {s.status === 'completed' ? 'OK' : s.status}
                      </Badge>
                    )}
                    </div>
                  </td>
                  <td>
                    {(() => {
                      const selo = s.nfce_status ? SELO_NOTA[s.nfce_status] : null
                      return <Badge variant={selo?.variant ?? 'muted'}>{selo?.rotulo ?? (s.nfce_status ? `Nota: ${s.nfce_status}` : 'Sem nota')}</Badge>
                    })()}
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button className="icon-btn" onClick={() => setDetalheId(s.id)} title="Ver a venda completa">
                        <Eye size={13} />
                      </button>
                      <Link className="icon-btn" href={`/vendas/${s.id}/editar`} title="Editar venda">
                        <Pencil size={13} />
                      </Link>
                      {/*
                        Excluir direto da lista. Antes só existia dentro do
                        detalhe da venda, e no treinamento de 02/09 a dona
                        precisou caçar: "isso aqui não tá fácil".

                        Só admin: a lista é visível para a operadora (vendas do
                        dia) e desfazer venda mexe em estoque, comissão e
                        financeiro. A confirmação continua sendo a do detalhe,
                        que já diz o que vai ser revertido — o botão aqui só
                        encurta o caminho até ela, não pula etapa.
                      */}
                      {userRole === 'admin' && (
                        <button
                          className={`icon-btn ${styles.btnExcluir}`}
                          onClick={() => { setDetalheId(s.id); setAbrirExclusao(true) }}
                          title="Desfazer venda"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {detalheId && (
        <VendaDetalheModal
          saleId={detalheId}
          abrirNaExclusao={abrirExclusao}
          canDelete={userRole === 'admin'}
          /* refresh: a nota pode ter sido emitida no detalhe, e o selo da
           * lista tem de acompanhar. */
          onClose={() => { setDetalheId(null); setAbrirExclusao(false); router.refresh() }}
          onDeleted={() => {
            setSales(prev => prev.filter(s => s.id !== detalheId))
            setDetalheId(null)
            setAbrirExclusao(false)
          }}
        />
      )}

      {vendaNova && (
        <PainelNota
          key={vendaNova}
          saleId={vendaNova}
          onFechar={() => { setVendaNova(null); router.refresh() }}
        />
      )}
    </>
  )
}
