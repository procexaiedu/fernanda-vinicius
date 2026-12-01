'use client'

import { useState, useEffect } from 'react'
import { ArrowLeftRight, AlertTriangle, X, Trash2, Receipt, FileText, RefreshCw, Download, MessageCircle, Printer } from 'lucide-react'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import { emitirNotaDaVenda, sincronizarNota, cancelarNotaDaVenda } from '@/app/(sistema)/vendas/fiscal'
import { buscarDetalheVenda, deletarVenda, type VendaDetail } from '@/app/(sistema)/vendas/actions'
import styles from '@/app/(sistema)/vendas/VendasClient.module.css'
import { formatarDinheiro } from '@/lib/dinheiro'
import { linkDaNotaNoWhatsApp } from '@/lib/fiscal/enviarDanfe'
import { mascararCpf, validarCpf } from '@/lib/cpf'
import { EMISSAO_NOTA_ATIVA, MSG_EMISSAO_EM_BREVE } from '@/lib/fiscal/emissaoAtiva'

/* Dinheiro: um formatador só para o sistema — ver src/lib/dinheiro.ts */
const fmt = formatarDinheiro

function fmtDate(s: string) {
  const date = s.slice(0, 10)
  const [y, m, d] = date.split('-')
  return `${d}/${m}/${y}`
}

const METHOD_LABELS: Record<string, string> = {
  cash: 'Dinheiro', pix: 'PIX', debit: 'Débito', credit: 'Crédito', store_credit: 'Crédito da cliente',
}

interface Props {
  saleId: string
  onClose: () => void
  onDeleted?: () => void
  canDelete?: boolean
  /**
   * Abre já na confirmação de exclusão.
   *
   * É o que o lixinho da LISTA usa. Assim o caminho encurta sem pular etapa: a
   * confirmação continua sendo esta, que já mostra o que vai ser revertido —
   * peças que voltam ao estoque, valor, cliente.
   */
  abrirNaExclusao?: boolean
}

export default function VendaDetalheModal({ saleId, onClose, onDeleted, canDelete = true, abrirNaExclusao = false }: Props) {
  const [venda, setVenda]           = useState<VendaDetail | null>(null)
  const [loading, setLoading]       = useState(true)
  const [confirmDel, setConfirmDel] = useState(abrirNaExclusao)
  const [deleting, setDeleting]     = useState(false)
  const [deleteErr, setDeleteErr]   = useState('')

  useEffect(() => {
    buscarDetalheVenda(saleId).then(r => {
      setVenda(r.data)
      setLoading(false)
    })
  }, [saleId])

  async function handleDelete() {
    setDeleting(true)
    setDeleteErr('')
    const res = await deletarVenda(saleId)
    setDeleting(false)
    if (!res.success) { setDeleteErr(res.error ?? 'Erro ao deletar.'); return }
    onDeleted?.()
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <div className={styles.modalTitle}>
            <Receipt size={16} />
            Detalhe da Venda
          </div>
          <div className={styles.modalHeaderActions}>
            {canDelete && !confirmDel && (
              <button className={styles.deleteBtn} onClick={() => setConfirmDel(true)} title="Excluir venda">
                <Trash2 size={14} />
              </button>
            )}
            {canDelete && confirmDel && (
              <div className={styles.deleteConfirm}>
                <AlertTriangle size={13} style={{ color: 'var(--warning)' }} />
                <span>Reverter estoque e excluir?</span>
                <button className={styles.deleteBtnConfirm} onClick={handleDelete} disabled={deleting}>
                  {deleting ? '...' : 'Sim'}
                </button>
                <button className={styles.deleteBtnCancel} onClick={() => setConfirmDel(false)}>Não</button>
              </div>
            )}
            {deleteErr && <span className={styles.deleteError}>{deleteErr}</span>}
            <button className={styles.closeBtn} onClick={onClose}><X size={16} /></button>
          </div>
        </div>

        <div className={styles.modalBody}>
          {loading ? (
            <div className={styles.loadingState}>Carregando...</div>
          ) : !venda ? (
            <div className={styles.loadingState}>Venda não encontrada.</div>
          ) : (
            <>
              <div className={styles.detailHeader}>
                <div className={styles.detailMeta}>
                  <span className={styles.detailDate}>{fmtDate(venda.sale_date)}</span>
                  <span className={styles.detailSep}>·</span>
                  <span>{venda.store_name}</span>
                  {venda.customer_name && (
                    <>
                      <span className={styles.detailSep}>·</span>
                      <span><span className="nome-cliente">{venda.customer_name}</span></span>
                    </>
                  )}
                  {venda.seller_name && (
                    <>
                      <span className={styles.detailSep}>·</span>
                      <span className={styles.sellerTag}>Vendedora: {venda.seller_name}</span>
                    </>
                  )}
                </div>
                <Badge variant={venda.status === 'completed' ? 'success' : 'muted'}>
                  {venda.status === 'completed' ? 'Concluída' : venda.status}
                </Badge>
              </div>

              <div className={styles.detailSection}>
                <div className={styles.detailSectionTitle}>Itens</div>
                <table className={styles.detailTable}>
                  <thead>
                    <tr>
                      <th>Produto</th>
                      <th>Código</th>
                      {venda.ve_custo && <th>Categoria</th>}
                      <th style={{ textAlign: 'right' }}>Qtd</th>
                      <th style={{ textAlign: 'right' }}>Preço unit.</th>
                      <th style={{ textAlign: 'right' }}>Subtotal</th>
                      {venda.ve_custo && <th style={{ textAlign: 'right' }}>Custo</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {venda.items.map((item, i) => (
                      <tr key={i}>
                        <td>{item.product_name}</td>
                        <td className={styles.codeCell}>{item.product_code}</td>
                        {venda.ve_custo && <td>{item.category ?? '—'}</td>}
                        <td style={{ textAlign: 'right' }}>{item.quantity}</td>
                        <td style={{ textAlign: 'right' }}>{fmt(item.unit_price)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(item.subtotal)}</td>
                        {venda.ve_custo && <td style={{ textAlign: 'right' }}>{fmt(Math.round(item.unit_cost * item.quantity * 100) / 100)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className={styles.detailSummary}>
                <div className={styles.summaryLine}>
                  <span>Subtotal</span>
                  <span>{fmt(venda.subtotal)}</span>
                </div>
                {venda.discount_amount > 0 && (
                  <div className={`${styles.summaryLine} ${styles.summaryDiscount}`}>
                    <span>
                      Desconto
                      {venda.discount_type && ` (${venda.discount_type.split(',').map(d =>
                        d === 'pix' ? 'PIX' : d === 'birthday' ? 'Aniversário' : 'Manual'
                      ).join(' + ')})`}
                    </span>
                    <span>− {fmt(venda.discount_amount)}</span>
                  </div>
                )}
                <div className={`${styles.summaryLine} ${styles.summaryTotal}`}>
                  <span>Total</span>
                  <strong>{fmt(venda.total)}</strong>
                </div>
                {venda.ve_custo && (() => {
                  /* Só admin. Custo dos itens, não o total_cost gravado, para bater com a coluna acima. */
                  const custo = Math.round(venda.items.reduce((s, i) => s + i.unit_cost * i.quantity, 0) * 100) / 100
                  const margem = Math.round((venda.total - custo) * 100) / 100
                  const pct = venda.total > 0 ? Math.round((margem / venda.total) * 100) : 0
                  return (
                    <>
                      <div className={styles.summaryLine}><span>Custo</span><span>{fmt(custo)}</span></div>
                      <div className={styles.summaryLine}><span>Margem</span><span>{fmt(margem)} ({pct}%)</span></div>
                    </>
                  )
                })()}
              </div>

              {/*
                A NOTA FISCAL.
                Fica aqui, no detalhe, e não no fechamento da venda: emitir é
                ato separado, que pode falhar sem derrubar a venda, e que
                alguém precisa poder repetir depois. Ver src/app/(sistema)/
                vendas/fiscal.ts.
              */}
              <BlocoFiscal
                saleId={venda.id}
                nfce={venda.nfce}
                cpf={venda.destinatario_cpf}
                cliente={venda.customer_name}
                telefone={venda.customer_phone}
                loja={venda.store_name}
                /* Emitir é de quem vende (a nota tem 5 minutos de janela e quem
                   está no balcão é a operadora — ver verificarUsuario em
                   fiscal.ts); cancelar segue só do admin. Era `podeEmitir={canDelete}`:
                   a operadora via "sem nota" e não tinha como emitir depois. */
                podeEmitir
                /* Cancelar a nota também é de quem está no balcão: são só 30 minutos
                   e a gerência nem sempre está na loja (Felipe, 19/11/2026). */
                podeCancelar
                lojaEmite={venda.emiteNota}
                onMudou={() => buscarDetalheVenda(saleId).then(r => r.data && setVenda(r.data))}
              />

              {venda.payments.length > 0 && (
                <div className={styles.detailSection}>
                  <div className={styles.detailSectionTitle}>Pagamentos</div>
                  <div className={styles.paymentsList}>
                    {venda.payments.map((p, i) => (
                      <div key={i} className={styles.paymentItem}>
                        <span>{METHOD_LABELS[p.payment_method] ?? p.payment_method}</span>
                        {p.installments > 1 && (
                          <span className={styles.installmentBadge}>{p.installments}x de {fmt(p.amount / p.installments)}</span>
                        )}
                        <span className={styles.paymentAmount}>{fmt(p.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {venda.exchange && (
                <div className={styles.detailSection}>
                  <div className={styles.exchangeHeader}>
                    <ArrowLeftRight size={13} />
                    <div className={styles.detailSectionTitle} style={{ marginBottom: 0 }}>Troca</div>
                  </div>

                  {venda.exchange.returned_items.length > 0 && (
                    <>
                      <div className={styles.exchangeSubtitle}>Devolvidos pelo cliente</div>
                      {venda.exchange.returned_items.map((item, i) => (
                        <div key={i} className={styles.exchangeItemRow}>
                          <span>{item.product_name}</span>
                          <span className={styles.codeCell}>{item.product_code}</span>
                          <span>{item.quantity}x</span>
                          <span className={styles.paymentAmount}>{fmt(item.unit_price)}</span>
                        </div>
                      ))}
                    </>
                  )}

                  {venda.exchange.given_items.length > 0 && (
                    <>
                      <div className={styles.exchangeSubtitle} style={{ marginTop: 8 }}>Recebidos pelo cliente</div>
                      {venda.exchange.given_items.map((item, i) => (
                        <div key={i} className={styles.exchangeItemRow}>
                          <span>{item.product_name}</span>
                          <span className={styles.codeCell}>{item.product_code}</span>
                          <span>{item.quantity}x</span>
                          <span className={styles.paymentAmount}>{fmt(item.unit_price)}</span>
                        </div>
                      ))}
                    </>
                  )}

                  <div className={styles.exchangeDiff}>
                    {venda.exchange.sobra_destino === 'guardado'
                      ? `Crédito guardado: ${fmt(venda.exchange.sobra_valor)}`
                      : venda.exchange.sobra_destino === 'devolvido'
                        ? `Sobra devolvida em ${venda.exchange.sobra_metodo === 'pix' ? 'Pix' : 'dinheiro'}: ${fmt(venda.exchange.sobra_valor)}`
                        : venda.exchange.sobra_destino === 'dispensado'
                          ? `Sobra não guardada (a cliente abriu mão): ${fmt(venda.exchange.sobra_valor)}`
                          : venda.exchange.price_difference > 0
                            ? `Cliente pagou diferença: ${fmt(venda.exchange.price_difference)}`
                            : venda.exchange.price_difference < 0
                              ? `Crédito sobrando: ${fmt(Math.abs(venda.exchange.price_difference))}`
                              : 'Troca sem diferença de valor'}
                  </div>
                </div>
              )}

              {venda.notes && (
                <div className={styles.detailNotes}>{venda.notes}</div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Bloco fiscal ─────────────────────────────────────────────────────────────

const ROTULO_STATUS: Record<string, string> = {
  autorizada: 'Nota autorizada',
  pendente:   'Emissão em andamento',
  rejeitada:  'Nota rejeitada',
  cancelada:  'Nota cancelada',
  erro:       'Não foi possível emitir',
}

/**
 * A nota da venda: estado, emitir, reconsultar, cancelar.
 *
 * O que dita o desenho é que **emitir é uma ação que falha**. O SEFAZ recusa,
 * a rede cai, um campo está errado. Então o bloco tem de mostrar o MOTIVO com
 * a mesma clareza que mostra o sucesso — quem está no balcão precisa saber o
 * que fazer, não que "deu erro".
 */
function BlocoFiscal({ saleId, nfce, cpf, cliente, telefone, loja, podeEmitir, podeCancelar, lojaEmite, onMudou }: {
  saleId: string
  nfce: VendaDetail['nfce']
  cpf: string | null
  cliente: string | null
  telefone: string | null
  loja: string | null
  podeEmitir: boolean
  /** Só admin: desfazer documento autorizado. O servidor barra de qualquer forma. */
  podeCancelar: boolean
  /** A loja tem emitente ligado. Sem isto o botão de emitir só renderia um erro. */
  lojaEmite: boolean
  onMudou: () => void
}) {
  /*
   * O link é montado NA RENDERIZAÇÃO, não no clique.
   *
   * Abrir o WhatsApp depois de um `await` é o que o navegador barra como
   * pop-up — foi a armadilha que apareceu no comprovante do SM Imports. Com o
   * link pronto em mãos, o clique é síncrono e passa.
   *
   * `null` quando a cliente não tem telefone ou a nota não saiu: aí o botão
   * simplesmente não existe, em vez de abrir o WhatsApp em branco.
   */
  const linkWhats = linkDaNotaNoWhatsApp({
    telefone,
    danfeUrl: nfce.danfe_url,
    nomeDaCliente: cliente,
    loja,
  })
  const [ocupado, setOcupado] = useState<'emitir' | 'sincronizar' | 'cancelar' | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [recusas, setRecusas] = useState<{ campo: string; motivo: string }[]>([])
  /* O que ficou fora da nota sem impedir a emissão (o conserto). */
  const [avisos, setAvisos] = useState<string[]>([])
  const [pedindoJustificativa, setPedindoJustificativa] = useState(false)
  const [justificativa, setJustificativa] = useState('')
  /* Passo "CPF na nota?" antes de emitir, igual ao painel do PDV (01/12/2026). */
  const [pedindoCpf, setPedindoCpf] = useState(false)
  const [cpfNota, setCpfNota] = useState(cpf ? mascararCpf(cpf) : '')

  async function rodar(qual: 'emitir' | 'sincronizar' | 'cancelar', cpfNaNota?: string | null) {
    if (qual === 'emitir' && cpfNaNota) {
      if (!validarCpf(cpfNaNota)) { setErro('CPF inválido. Confira os números ou emita sem CPF.'); return }
      cpfNaNota = cpfNaNota.replace(/\D/g, '')
    }
    setOcupado(qual); setErro(null); setRecusas([]); setAvisos([])
    if (qual === 'emitir') setPedindoCpf(false)
    const r = qual === 'emitir'      ? await emitirNotaDaVenda(saleId, cpfNaNota ?? null)
            : qual === 'sincronizar' ? await sincronizarNota(saleId)
            :                          await cancelarNotaDaVenda(saleId, justificativa)
    setOcupado(null)
    setAvisos(r.avisos ?? [])
    if (!r.success) {
      setErro(r.error ?? 'Falhou.')
      setRecusas(r.recusas ?? [])
    } else {
      setPedindoJustificativa(false); setJustificativa('')
    }
    onMudou()
  }

  const status = nfce.status
  const autorizada = status === 'autorizada'

  return (
    <div className={styles.detailSection}>
      <div className={styles.detailSectionTitle}>Nota fiscal</div>

      {!status && (
        <div className={styles.fiscalVazio}>
          {/* Dizer POR QUE não há botão vale mais que esconder tudo em
              silêncio: sem esta linha, a tela some com o assunto e parece
              defeito. */}
          {lojaEmite
            ? <>Esta venda não tem nota.</>
            : <>Esta loja ainda não emite nota fiscal.</>}
          {cpf && <> A cliente pediu no CPF <strong>{cpf}</strong>.</>}
        </div>
      )}

      {status && (
        <div className={styles.fiscalLinha}>
          <span className={`${styles.fiscalSelo} ${styles[`fiscal_${status}`] ?? ''}`}>
            {ROTULO_STATUS[status] ?? status}
          </span>
          {nfce.numero && <span className={styles.fiscalNumero}>nº {nfce.numero}/série {nfce.serie}</span>}
        </div>
      )}

      {/* A chave é o que a contadora pede. Quebrada em blocos de 4 para dar
          para ler e conferir sem perder a conta. */}
      {nfce.chave && (
        <div className={styles.fiscalChave}>{nfce.chave.replace(/(\d{4})(?=\d)/g, '$1 ')}</div>
      )}

      {nfce.motivo_rejeicao && !autorizada && (
        <div className={styles.fiscalMotivo}>{nfce.motivo_rejeicao}</div>
      )}

      {avisos.map((a, i) => <div key={i} className={styles.fiscalMotivo}>{a}</div>)}
      {erro && <div className={styles.fiscalErro}>{erro}</div>}
      {recusas.length > 0 && (
        <ul className={styles.fiscalRecusas}>
          {recusas.map((r, i) => <li key={i}><strong>{r.campo}</strong>: {r.motivo}</li>)}
        </ul>
      )}

      {podeEmitir && (
        <div className={styles.fiscalAcoes}>
          {/* Chave geral desligada (src/lib/fiscal/emissaoAtiva.ts): emitir e
              consultar ficam apagados com "Em breve"; o servidor também recusa. */}
          {!EMISSAO_NOTA_ATIVA && !autorizada && status !== 'cancelada' && lojaEmite && (
            <>
              <Button size="sm" variant="outline" disabled>
                <FileText size={13} /> Em breve
              </Button>
              <span className={styles.fiscalVazio}>{MSG_EMISSAO_EM_BREVE}</span>
            </>
          )}

          {EMISSAO_NOTA_ATIVA && !autorizada && status !== 'cancelada' && lojaEmite && (
            <Button size="sm" variant="outline" onClick={() => { setErro(null); setPedindoCpf(true) }} loading={ocupado === 'emitir'}>
              <FileText size={13} /> {status ? 'Tentar de novo' : 'Emitir nota fiscal'}
            </Button>
          )}

          {/* Só faz sentido reconsultar quando a emissão ficou no meio do
              caminho — é o caso "a rede caiu e não sei se a nota saiu". */}
          {EMISSAO_NOTA_ATIVA && status === 'pendente' && (
            <Button size="sm" variant="ghost" onClick={() => rodar('sincronizar')} loading={ocupado === 'sincronizar'}>
              <RefreshCw size={13} /> Consultar na Receita
            </Button>
          )}

          {/* Cupom 80mm para a térmica do balcão. O PDF da Focus segue ao lado. */}
          {autorizada && (
            <a className={styles.fiscalDanfe} href={`/cupom/${saleId}`} target="_blank" rel="noopener noreferrer">
              <Printer size={13} /> Imprimir cupom
            </a>
          )}

          {nfce.danfe_url && (
            <a className={styles.fiscalDanfe} href={nfce.danfe_url} target="_blank" rel="noopener noreferrer">
              <Download size={13} /> Baixar DANFE
            </a>
          )}

          {/* Abre a conversa com o texto pronto — quem envia é a vendedora. */}
          {linkWhats && (
            <a className={styles.fiscalWhats} href={linkWhats} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={13} /> Mandar no WhatsApp
            </a>
          )}

          {autorizada && podeCancelar && !pedindoJustificativa && (
            <Button size="sm" variant="ghost" onClick={() => setPedindoJustificativa(true)}>
              Cancelar nota
            </Button>
          )}
        </div>
      )}

      {pedindoCpf && (
        <div className={styles.fiscalCancelar} data-novidade="cpf-na-nota">
          <input
            className={styles.fiscalJustificativa}
            value={cpfNota}
            onChange={e => setCpfNota(mascararCpf(e.target.value))}
            onKeyDown={e => { if (e.key === 'Enter' && cpfNota) rodar('emitir', cpfNota) }}
            placeholder="CPF na nota? 000.000.000-00"
            inputMode="numeric"
            autoFocus
          />
          <Button size="sm" onClick={() => rodar('emitir', cpfNota)} disabled={!cpfNota} loading={ocupado === 'emitir'}>
            Emitir com CPF
          </Button>
          <Button size="sm" variant="outline" onClick={() => rodar('emitir', null)} loading={ocupado === 'emitir'}>
            Emitir sem CPF
          </Button>
        </div>
      )}

      {pedindoJustificativa && (
        <div className={styles.fiscalCancelar}>
          {/* 15 caracteres é exigência do SEFAZ, não nossa. O contador vai ler
              esta justificativa, então ela precisa dizer algo de verdade. */}
          <input
            className={styles.fiscalJustificativa}
            value={justificativa}
            onChange={e => setJustificativa(e.target.value)}
            placeholder="Motivo do cancelamento (mínimo 15 letras)"
            maxLength={255}
          />
          <div className={styles.fiscalCancelarAcoes}>
            <Button size="sm" variant="ghost" onClick={() => setPedindoJustificativa(false)}>Voltar</Button>
            <Button
              size="sm" variant="danger"
              disabled={justificativa.trim().length < 15}
              loading={ocupado === 'cancelar'}
              onClick={() => rodar('cancelar')}
            >
              Cancelar a nota
            </Button>
          </div>
          <span className={styles.fiscalAviso}>
            Cancelar a nota não desfaz a venda. O SEFAZ aceita cancelamento por 30 minutos.
          </span>
        </div>
      )}
    </div>
  )
}
