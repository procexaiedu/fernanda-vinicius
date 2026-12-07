'use client'

import { useState } from 'react'
import { Eye, ChevronLeft, ChevronRight, TrendingUp } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import { formatarDinheiro } from '@/lib/dinheiro'
import { monthLabel } from '@/lib/metas/compute'
import { comissoesDasVendedoras, type ResultadoComissoes, type ComissaoDaVendedora } from '@/lib/metas/comissoesVendedoras'
import styles from './ComissoesVendedoras.module.css'

const fmtPct = (n: number) => `${String(n).replace('.', ',')}%`

/** "ALBA" → "Alba", "ana paula" → "Ana Paula": o nome vem em caixa alta do cadastro. */
function nomeBonito(n: string): string {
  return n.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase())
}

/** Olho do cartão "Meta da loja": lista as vendedoras e mostra a comissão de cada uma no mês. */
export default function ComissoesVendedoras() {
  const [aberto, setAberto] = useState(false)
  const [dados, setDados] = useState<ResultadoComissoes | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [escolhida, setEscolhida] = useState<ComissaoDaVendedora | null>(null)

  async function abrir() {
    setAberto(true); setEscolhida(null); setCarregando(true)
    setDados(await comissoesDasVendedoras())   // sempre na hora: venda nova muda o número
    setCarregando(false)
  }

  const ok = dados?.success ? dados : null
  const pctMeta = ok && ok.meta > 0 ? Math.min(100, (ok.realizado / ok.meta) * 100) : 0

  return (
    <>
      <button type="button" className={styles.olho} onClick={abrir} title="Ver a comissão das vendedoras" aria-label="Ver a comissão das vendedoras">
        <Eye size={16} />
      </button>

      <Modal isOpen={aberto} onClose={() => setAberto(false)} size="sm" hideHeader>
        <div className={styles.caixa}>
          <header className={styles.cab}>
            {escolhida ? (
              <>
                <button type="button" className={styles.voltar} onClick={() => setEscolhida(null)} aria-label="Voltar para a lista">
                  <ChevronLeft size={18} />
                </button>
                <span className={styles.avatar}>{escolhida.nome.trim().charAt(0).toUpperCase()}</span>
                <div>
                  <h2 className={styles.titulo}>{nomeBonito(escolhida.nome)}</h2>
                  <p className={styles.sub}>Comissão de {ok ? monthLabel(ok.mes) : 'do mês'}</p>
                </div>
              </>
            ) : (
              <div>
                <h2 className={styles.titulo}>Comissão das vendedoras</h2>
                <p className={styles.sub}>{ok ? monthLabel(ok.mes) : 'Mês atual'} · toque no nome para ver</p>
              </div>
            )}
            <button type="button" className={styles.fechar} onClick={() => setAberto(false)} aria-label="Fechar">×</button>
          </header>

          {carregando && <p className={styles.msg}>Calculando…</p>}
          {!carregando && dados && !dados.success && <p className={styles.msg}>{dados.error}</p>}

          {!carregando && ok && !escolhida && (
            ok.vendedoras.length === 0
              ? <p className={styles.msg}>Nenhuma vendedora com venda neste mês.</p>
              : <ul className={styles.lista}>
                  {ok.vendedoras.map(v => (
                    <li key={v.nome}>
                      <button type="button" className={styles.linha} onClick={() => setEscolhida(v)}>
                        <span className={styles.avatarP}>{v.nome.trim().charAt(0).toUpperCase()}</span>
                        <span className={styles.linhaNome}>
                          {nomeBonito(v.nome)}
                          <small>{v.vendas} {v.vendas === 1 ? 'venda' : 'vendas'}</small>
                        </span>
                        <span className={styles.linhaValor}>{formatarDinheiro(v.comissaoHoje)}</span>
                        <ChevronRight size={16} className={styles.seta} />
                      </button>
                    </li>
                  ))}
                </ul>
          )}

          {!carregando && ok && escolhida && (
            <div className={styles.detalhe}>
              <div className={styles.hero}>
                <span className={styles.heroRotulo}>Comissão até hoje · {fmtPct(ok.pctHoje)}</span>
                <strong className={styles.heroValor}>{formatarDinheiro(escolhida.comissaoHoje)}</strong>
                {!ok.bateu && (
                  <span className={styles.heroExtra}>
                    <TrendingUp size={14} /> Se a loja bater a meta ({fmtPct(ok.pctBateu)}): <b>{formatarDinheiro(escolhida.comissaoSeBater)}</b>
                  </span>
                )}
              </div>

              <div className={styles.grade}>
                <div className={styles.cartao}>
                  <span>Vendas no mês</span>
                  <strong>{escolhida.vendas}</strong>
                </div>
                <div className={styles.cartao}>
                  <span>Total vendido</span>
                  <strong>{formatarDinheiro(escolhida.base)}</strong>
                </div>
              </div>

              <div className={styles.meta}>
                <div className={styles.metaTopo}>
                  <span>Meta da loja</span>
                  <span>{formatarDinheiro(ok.realizado)} de {formatarDinheiro(ok.meta)}</span>
                </div>
                <div className={styles.trilho}><div className={`${styles.barra} ${ok.bateu ? styles.barraOk : ''}`} style={{ width: `${pctMeta}%` }} /></div>
                <span className={styles.metaFalta}>
                  {ok.bateu ? 'Meta batida! Comissão na faixa maior.' : `Faltam ${formatarDinheiro(ok.falta)} para a loja bater a meta.`}
                </span>
              </div>

              <p className={styles.nota}>
                Total vendido = valor líquido das vendas, sem conserto; na troca conta só a diferença. O valor final sai no fechamento do mês.
              </p>
            </div>
          )}
        </div>
      </Modal>
    </>
  )
}
