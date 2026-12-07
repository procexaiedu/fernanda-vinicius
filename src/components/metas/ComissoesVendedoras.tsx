'use client'

import { useState } from 'react'
import { Eye, ChevronLeft } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import { formatarDinheiro } from '@/lib/dinheiro'
import { monthLabel } from '@/lib/metas/compute'
import { comissoesDasVendedoras, type ResultadoComissoes, type ComissaoDaVendedora } from '@/lib/metas/comissoesVendedoras'
import styles from './MetaLojaCard.module.css'

const fmtPct = (n: number) => `${String(n).replace('.', ',')}%`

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

  return (
    <>
      <button type="button" className={styles.olho} onClick={abrir} title="Ver a comissão das vendedoras" aria-label="Ver a comissão das vendedoras">
        <Eye size={16} />
      </button>

      <Modal isOpen={aberto} onClose={() => setAberto(false)} size="sm"
        title={escolhida ? escolhida.nome : `Comissão · ${ok ? monthLabel(ok.mes) : 'do mês'}`}>
        {carregando && <p className={styles.comMsg}>Calculando…</p>}
        {!carregando && dados && !dados.success && <p className={styles.comMsg}>{dados.error}</p>}

        {!carregando && ok && !escolhida && (
          ok.vendedoras.length === 0
            ? <p className={styles.comMsg}>Nenhuma vendedora com venda neste mês.</p>
            : <ul className={styles.comLista}>
                {ok.vendedoras.map(v => (
                  <li key={v.nome}>
                    <button type="button" className={styles.comNome} onClick={() => setEscolhida(v)}>{v.nome}</button>
                  </li>
                ))}
              </ul>
        )}

        {!carregando && ok && escolhida && (
          <div className={styles.comDetalhe}>
            <div><span>Vendas no mês</span><strong>{escolhida.vendas}</strong></div>
            <div><span>Total vendido (base da comissão)</span><strong>{formatarDinheiro(escolhida.base)}</strong></div>
            <div className={styles.comDestaque}>
              <span>Comissão até hoje ({fmtPct(ok.pctHoje)})</span>
              <strong>{formatarDinheiro(escolhida.comissaoHoje)}</strong>
            </div>
            {!ok.bateu && (
              <div>
                <span>Se a loja bater a meta ({fmtPct(ok.pctBateu)})</span>
                <strong>{formatarDinheiro(escolhida.comissaoSeBater)}</strong>
              </div>
            )}
            <p className={styles.comNota}>
              {ok.bateu
                ? 'A loja já bateu a meta do mês.'
                : `Faltam ${formatarDinheiro(ok.falta)} para a loja bater a meta.`}
              {' '}A base é o valor líquido das vendas, sem conserto; na troca conta só a diferença. O valor final sai no fechamento do mês.
            </p>
            <button type="button" className={styles.comVoltar} onClick={() => setEscolhida(null)}>
              <ChevronLeft size={14} /> Outras vendedoras
            </button>
          </div>
        )}
      </Modal>
    </>
  )
}
