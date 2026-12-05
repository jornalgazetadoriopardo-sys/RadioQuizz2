import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRightLeft, CalendarDays, Clapperboard, ChevronLeft, ChevronRight, Maximize2, Minimize2, Download, FileText, Loader2, Lock, Printer, Search, Sparkles, X } from 'lucide-react'
import { mensagemDeErro, supabase } from '../supabase.js'
import { hojeSP } from '../store.jsx'
import { Card, Vazio } from '../ui.jsx'
import { Carregando } from '../auth.jsx'
import { Botao, Campo, inputCls } from './comum.jsx'
import { fmtDuracao, videosDe } from '../anuncios.jsx'

// Grade de inserções: todos os dias, das 9h às 18h, de meia em meia hora, com 2 posições por horário
// (antes e depois de responder). Cada posição tem 30 s: dois anúncios de 15 s (1ª e 2ª parte) ou um de 30 s.
export const HORARIOS_GRADE = Array.from({ length: 19 }, (_, i) => {
  const m = 9 * 60 + i * 30
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
})
const POSICOES = [
  { id: 'antes', nome: 'Antes de responder', curto: 'antes' },
  { id: 'depois', nome: 'Depois de responder', curto: 'depois' },
]
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const SEMANA_LONGA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
// Uma cor para cada anunciante (sempre a mesma)
const CORES = ['bg-sky-500', 'bg-emerald-500', 'bg-violet-500', 'bg-orange-500', 'bg-pink-500', 'bg-teal-500', 'bg-indigo-500', 'bg-lime-600', 'bg-rose-500', 'bg-amber-500', 'bg-cyan-600', 'bg-fuchsia-500']
const corDe = (id) => CORES[[...String(id)].reduce((t, c) => (t * 31 + c.charCodeAt(0)) >>> 0, 7) % CORES.length]

const fmtData = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const diaDaSemana = (d) => new Date(`${d}T12:00:00Z`).getUTCDay()
const diasDoMes = (mes) => {
  const [a, m] = mes.split('-').map(Number)
  const total = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return Array.from({ length: total }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`)
}
const ultimo = (lista) => lista[lista.length - 1]
const somarMes = (mes, n) => {
  const d = new Date(`${mes}-01T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 7)
}
// Horário da grade já passou? (horário de Brasília, UTC−3)
const passou = (data, horario) => new Date(`${data}T${horario}:00-03:00`) <= new Date()

const SITUACAO = {
  veiculada: { nome: 'Veiculada', cor: 'bg-emerald-100 text-emerald-800' },
  nao_veiculada: { nome: 'Não veiculada', cor: 'bg-red-100 text-red-700' },
  programada: { nome: 'Programada', cor: 'bg-sky-100 text-sky-800' },
}
const ORIGEM = { auto: 'Automática', manual: 'Manual', fixo: 'Fixa' }
// Duração do anúncio do anunciante: 15 ou 30 s (sem duração no cadastro = 15)
const segundosDe = (p) => ((p?.duracao_segundos ?? 15) > 15 ? 30 : 15)
// Vídeos do anunciante (só anunciantes de vídeo têm vídeos para escolher)
const videosDoAnunciante = (p) => (p?.tipo === 'video' ? videosDe(p) : [])
const nomeVideo = (p, id) => videosDoAnunciante(p).find((v) => v.id === id)?.nome ?? 'removido'
const PARTES = [1, 2]

export default function Grade() {
  const [aba, setAba] = useState('grade')
  const [patrocinadores, setPatrocinadores] = useState(null)
  useEffect(() => {
    supabase
      .from('patrocinadores')
      .select('id, nome, ativo, inicio, fim, modalidade, espacos, horarios_fixos, duracao_segundos, tipo, videos, video_url, video_vertical')
      .order('nome')
      .then(({ data }) => setPatrocinadores(data ?? []))
  }, [])
  if (!patrocinadores) return <Carregando />
  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        {[
          { id: 'grade', nome: 'Grade do mês', icone: CalendarDays },
          { id: 'relatorios', nome: 'Relatórios de inserções', icone: FileText },
        ].map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => setAba(a.id)}
            className={`flex items-center gap-2 rounded-2xl px-5 py-3 text-base font-semibold transition ${aba === a.id ? 'bg-marca-700 text-white shadow-md' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}
          >
            <a.icone size={18} /> {a.nome}
          </button>
        ))}
      </div>
      {aba === 'grade' ? <GradeMes patrocinadores={patrocinadores} /> : <Relatorios patrocinadores={patrocinadores} />}
    </div>
  )
}

/* ---------- grade do mês ---------- */

const somarDias = (d, n) => {
  const x = new Date(`${d}T12:00:00Z`)
  x.setUTCDate(x.getUTCDate() + n)
  return x.toISOString().slice(0, 10)
}
// semana de segunda a domingo
const inicioDaSemana = (d) => somarDias(d, -((diaDaSemana(d) + 6) % 7))
const VISOES = [
  { id: 'mes', nome: 'Mês' },
  { id: 'semana', nome: 'Semana' },
  { id: 'dia', nome: 'Dia' },
]

/** Dias mostrados e título de cada visão. */
function periodo(visao, ref) {
  if (visao === 'dia') return { dias: [ref], titulo: `${SEMANA_LONGA[diaDaSemana(ref)]}, ${fmtData(ref)}` }
  if (visao === 'semana') {
    const ini = inicioDaSemana(ref)
    const dias = Array.from({ length: 7 }, (_, i) => somarDias(ini, i))
    return { dias, titulo: `${fmtData(dias[0]).slice(0, 5)} a ${fmtData(dias[6])}` }
  }
  const mes = ref.slice(0, 7)
  const [a, m] = mes.split('-').map(Number)
  return { dias: diasDoMes(mes), titulo: `${MESES[m - 1]} ${a}` }
}

function GradeMes({ patrocinadores }) {
  const [visao, setVisao] = useState(() => {
    try {
      return localStorage.getItem('grade-visao') || 'mes'
    } catch {
      return 'mes'
    }
  })
  const [ref, setRef] = useState(hojeSP)
  const [cheia, setCheia] = useState(false)
  const [itens, setItens] = useState(null)
  const [erro, setErro] = useState('')
  const [editando, setEditando] = useState(null) // { data, horario, posicao, parte, item, outro }
  const [programando, setProgramando] = useState(false)
  const [resultado, setResultado] = useState(null)
  const quadro = useRef(null)
  const { dias, titulo } = periodo(visao, ref)
  const de = dias[0]
  const ate = ultimo(dias)
  const porId = useMemo(() => Object.fromEntries(patrocinadores.map((p) => [p.id, p])), [patrocinadores])

  const mudarVisao = (v) => {
    setVisao(v)
    try {
      localStorage.setItem('grade-visao', v)
    } catch {
      /* sem armazenamento: só não lembra a escolha */
    }
  }
  const andar = (n) => {
    if (visao === 'dia') setRef(somarDias(ref, n))
    else if (visao === 'semana') setRef(somarDias(ref, 7 * n))
    else setRef(`${somarMes(ref.slice(0, 7), n)}-01`)
  }

  const carregar = useCallback(async () => {
    const { data, error } = await supabase
      .from('grade_insercoes')
      .select('id, data, horario, posicao, parte, patrocinador_id, origem, veiculada_em, video_id, video_veiculado')
      .gte('data', de)
      .lte('data', ate)
    if (error) return setErro(mensagemDeErro(error))
    setErro('')
    setItens(data)
  }, [de, ate])
  useEffect(() => {
    setItens(null)
    carregar()
  }, [carregar])

  // abre já mostrando o dia de hoje (e o horário atual) no quadro
  const irParaHoje = useCallback(() => {
    const caixa = quadro.current
    if (!caixa) return
    const col = caixa.querySelector('[data-hoje]')
    if (col) caixa.scrollLeft = Math.max(0, col.offsetLeft - 110)
    const linha = caixa.querySelector(`[data-horario="${HORARIOS_GRADE.find((h) => !passou(hojeSP(), h)) ?? ''}"]`)
    if (linha && visao !== 'mes') caixa.scrollTop = Math.max(0, linha.offsetTop - 60)
  }, [visao])
  useEffect(() => {
    if (itens) irParaHoje()
  }, [itens, irParaHoje, cheia])

  // Esc sai da tela cheia
  useEffect(() => {
    if (!cheia) return
    const tecla = (e) => e.key === 'Escape' && !editando && setCheia(false)
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [cheia, editando])

  const rolar = (dx) => quadro.current?.scrollBy({ left: dx * quadro.current.clientWidth * 0.8, behavior: 'smooth' })

  const celula = useMemo(() => {
    const m = new Map()
    for (const i of itens ?? []) m.set(`${i.data} ${i.horario} ${i.posicao} ${i.parte ?? 1}`, i)
    return m
  }, [itens])

  const programar = async () => {
    setProgramando(true)
    setResultado(null)
    const { data, error } = await supabase.rpc('programar_grade', { p_de: de, p_ate: ate })
    setProgramando(false)
    if (error) return setErro(mensagemDeErro(error))
    setResultado(data)
    carregar()
  }

  const usados = [...new Set((itens ?? []).map((i) => i.patrocinador_id))].map((id) => porId[id]).filter(Boolean)
  // tamanho dos quadradinhos conforme a visão: no mês, compactos; na semana e no dia, com o nome inteiro e o vídeo
  const grande = visao !== 'mes'
  const largura = visao === 'dia' ? 'w-full min-w-[220px]' : visao === 'semana' ? 'w-full min-w-[150px]' : 'w-[76px]'

  const botaoInsercao = (d, h, pos, partes, item, parte, alto) => {
    const p = item && porId[item.patrocinador_id]
    const outro = partes[parte === 1 ? 1 : 0]
    const antigo = passou(d, h)
    const video = item?.video_veiculado || item?.video_id
    return (
      <button
        key={parte}
        type="button"
        title={`${fmtData(d)} ${h} · ${pos.nome}${alto ? '' : ` · ${parte}ª parte`}${p ? ` · ${p.nome} (${segundosDe(p)} s)` : ' · vago'}${item?.origem === 'fixo' ? ' (fixo)' : ''}${video ? ` · vídeo: ${nomeVideo(p, video)}` : ''}`}
        onClick={() => setEditando({ data: d, horario: h, posicao: pos.id, parte: item?.parte ?? parte, item, outro: outro && outro !== item ? outro : null })}
        className={`flex ${largura} items-center gap-1 truncate rounded px-1.5 text-left font-semibold transition ${grande ? 'text-sm' : 'text-[11px]'} ${
          alto ? (grande ? 'h-[60px]' : 'h-[42px]') : grande ? 'h-7' : 'h-5'
        } ${p ? `${corDe(p.id)} text-white hover:brightness-110` : 'border border-dashed border-slate-200 text-slate-300 hover:border-marca-300 hover:text-marca-400'} ${
          antigo ? 'opacity-50' : ''
        } ${p && (!p.ativo || (p.fim && p.fim < d)) ? 'line-through' : ''}`}
      >
        {item?.origem === 'fixo' && <Lock size={grande ? 13 : 10} className="shrink-0" />}
        {item?.video_id && <Clapperboard size={grande ? 13 : 10} className="shrink-0" />}
        <span className="min-w-0 truncate">
          {p ? p.nome : grande ? `${pos.curto} · ${parte}ª parte` : `${pos.curto} ${parte}`}
          {grande && p && video && <span className="block truncate text-xs font-normal opacity-90">{nomeVideo(p, video)}</span>}
        </span>
        {alto && <span className={`ml-auto shrink-0 rounded bg-white/25 px-1 ${grande ? 'text-xs' : 'text-[9px]'}`}>30s</span>}
      </button>
    )
  }
  const posicaoNaCelula = (d, h, pos) => {
    const partes = PARTES.map((n) => celula.get(`${d} ${h} ${pos.id} ${n}`))
    // anúncio de 30 s ocupa a posição inteira: um botão só, da altura das duas partes
    const inteiro = partes.find((it) => it && segundosDe(porId[it.patrocinador_id]) === 30)
    return inteiro ? botaoInsercao(d, h, pos, partes, inteiro, inteiro.parte ?? 1, true) : PARTES.map((n, k) => botaoInsercao(d, h, pos, partes, partes[k], n, false))
  }

  const barra = (
    <Card className="flex flex-wrap items-center gap-3 p-4">
      <div className="flex rounded-2xl bg-slate-100 p-1">
        {VISOES.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => mudarVisao(v.id)}
            className={`rounded-xl px-4 py-2 text-base font-semibold transition ${visao === v.id ? 'bg-white text-marca-800 shadow' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {v.nome}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Botao variante="secundario" className="px-3 py-3" onClick={() => andar(-1)} title="Anterior">
          <ChevronLeft size={20} />
        </Botao>
        <p className="min-w-56 text-center font-display text-xl text-marca-800">{titulo}</p>
        <Botao variante="secundario" className="px-3 py-3" onClick={() => andar(1)} title="Próximo">
          <ChevronRight size={20} />
        </Botao>
        <Botao
          variante="secundario"
          className="px-4 py-3"
          onClick={() => {
            if (ref === hojeSP() || dias.includes(hojeSP())) irParaHoje()
            setRef(hojeSP())
          }}
        >
          Hoje
        </Botao>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Botao variante="secundario" className="px-4 py-3" onClick={() => setCheia(!cheia)} title={cheia ? 'Sair da tela cheia (Esc)' : 'Ver a grade na tela inteira'}>
          {cheia ? <Minimize2 size={18} /> : <Maximize2 size={18} />} {cheia ? 'Sair da tela cheia' : 'Grade em tela cheia'}
        </Botao>
        <Botao onClick={programar} disabled={programando}>
          {programando ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />} Programar vagas {visao === 'dia' ? 'do dia' : visao === 'semana' ? 'da semana' : 'do mês'}
        </Botao>
      </div>
    </Card>
  )

  const tabela = !itens ? (
    <Carregando />
  ) : (
    <Card className={`relative overflow-hidden ${cheia ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
      {/* rolagem lateral também por botões, sempre à vista, e a barra de rolagem fica na borda de baixo do quadro (visível sem descer a página) */}
      {dias.length > 7 && (
        <>
          <button type="button" onClick={() => rolar(-1)} title="Rolar para os dias anteriores" className="absolute left-[92px] top-1/2 z-30 grid h-14 w-10 -translate-y-1/2 place-items-center rounded-r-2xl bg-marca-700/85 text-white shadow-lg hover:bg-marca-700">
            <ChevronLeft size={24} />
          </button>
          <button type="button" onClick={() => rolar(1)} title="Rolar para os próximos dias" className="absolute right-0 top-1/2 z-30 grid h-14 w-10 -translate-y-1/2 place-items-center rounded-l-2xl bg-marca-700/85 text-white shadow-lg hover:bg-marca-700">
            <ChevronRight size={24} />
          </button>
        </>
      )}
      <div ref={quadro} className={`grade-rolagem overflow-auto ${cheia ? 'min-h-0 flex-1' : 'max-h-[calc(100vh-240px)] min-h-[420px]'}`}>
        <table className={`border-separate border-spacing-0 text-xs ${grande ? 'w-full' : ''}`}>
          <thead>
            <tr>
              <th rowSpan={visao === 'dia' ? 2 : 1} className="sticky left-0 top-0 z-20 w-[88px] min-w-[88px] border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left text-sm font-bold text-slate-600">
                Horário
              </th>
              {dias.map((d) => {
                const hoje = d === hojeSP()
                const fds = [0, 6].includes(diaDaSemana(d))
                return (
                  <th
                    key={d}
                    colSpan={visao === 'dia' ? 2 : 1}
                    data-hoje={hoje ? '' : undefined}
                    className={`sticky top-0 z-10 border-b border-slate-200 px-1 py-2 text-center ${hoje ? 'bg-marca-700 text-white' : fds ? 'bg-slate-100 text-slate-600' : 'bg-slate-50 text-slate-600'}`}
                  >
                    {visao === 'mes' ? (
                      <>
                        <span className="block text-base font-bold leading-none">{Number(d.slice(8))}</span>
                        <span className="block text-[10px] uppercase">{SEMANA[diaDaSemana(d)]}</span>
                      </>
                    ) : (
                      <span className="text-base font-bold">
                        {SEMANA_LONGA[diaDaSemana(d)]} {fmtData(d).slice(0, 5)}
                      </span>
                    )}
                  </th>
                )
              })}
            </tr>
            {visao === 'dia' && (
              <tr>
                {POSICOES.map((pos) => (
                  <th key={pos.id} className="sticky top-[41px] z-10 border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-sm font-semibold text-slate-600">
                    {pos.nome}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {HORARIOS_GRADE.map((h) => (
              <tr key={h} data-horario={h}>
                <td className="sticky left-0 z-10 min-w-[88px] border-b border-r border-slate-200 bg-white px-3 py-1 text-sm font-bold text-marca-800">{h.replace(':', 'h')}</td>
                {dias.map((d) =>
                  visao === 'dia' ? (
                    POSICOES.map((pos) => (
                      <td key={`${d}${pos.id}`} className={`border-b border-r border-slate-100 p-1 align-top ${passou(d, h) ? 'bg-slate-50' : ''}`}>
                        <div className="flex flex-col gap-1">{posicaoNaCelula(d, h, pos)}</div>
                      </td>
                    ))
                  ) : (
                    <td key={d} className={`border-b border-r border-slate-100 p-0.5 align-top ${passou(d, h) ? 'bg-slate-50' : ''}`}>
                      {POSICOES.map((pos) => (
                        <div key={pos.id} className={`flex flex-col gap-0.5 ${pos.id === 'antes' ? 'mb-1 border-b border-slate-100 pb-1' : ''}`}>
                          {grande && <span className="px-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{pos.curto}</span>}
                          {posicaoNaCelula(d, h, pos)}
                        </div>
                      ))}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )

  const legenda = usados.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {usados.map((p) => (
        <span key={p.id} className="flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-sm ring-1 ring-slate-200">
          <span className={`h-3 w-3 rounded-full ${corDe(p.id)}`} /> {p.nome}
          {!p.ativo && <span className="text-xs text-slate-400">(pausado — não vai ao ar)</span>}
        </span>
      ))}
    </div>
  )

  const avisos = (
    <>
      {resultado && (
        <Card className="p-4 text-sm">
          <p className="font-semibold text-emerald-700">{resultado.inseridas} inserção(ões) novas programadas.</p>
          {resultado.pendencias?.length > 0 && (
            <div className="mt-2 text-ouro-800">
              <p className="font-semibold">Pendências ({resultado.pendencias.length}):</p>
              <ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5">
                {resultado.pendencias.map((x, i) => (
                  <li key={i}>
                    {x.patrocinador} · {fmtData(x.data)}
                    {x.horario ? ` às ${x.horario}` : ''} · {x.motivo}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}
      {erro && <p className="text-sm font-semibold text-red-600">{erro}</p>}
    </>
  )

  const edicao = editando && <EditarInsercao alvo={editando} patrocinadores={patrocinadores} fechar={() => setEditando(null)} aoSalvar={carregar} />

  // Tela cheia: a grade ocupa a janela inteira (fica na raiz da página, por cima do painel)
  if (cheia)
    return (
      <>
        {createPortal(
          <div className="fixed inset-0 z-40 flex flex-col gap-3 bg-slate-100 p-3 sm:p-4">
            {barra}
            {avisos}
            {tabela}
            {legenda}
          </div>,
          document.body,
        )}
        {edicao}
      </>
    )

  return (
    <div className="space-y-5">
      {barra}
      <p className="text-sm leading-relaxed text-slate-600">
        Cada horário tem duas posições: <b>antes</b> e <b>depois</b> de responder. Cada posição tem 30 segundos: dois anúncios de 15 s, que tocam um depois
        do outro, ou um de 30 s, que ocupa a posição inteira. Clique numa inserção para trocar o anunciante, mover para outro dia ou horário, ou deixar vaga. As{' '}
        <Lock size={13} className="inline" /> fixas seguem o cadastro do anunciante e não mudam por aqui. "Programar vagas" só preenche posições vazias: nada do
        que já está na grade muda sozinho. Para andar pelos dias, use as setas azuis nas laterais do quadro, a barra de rolagem logo abaixo dele ou o botão{' '}
        <b>Grade em tela cheia</b>.
      </p>
      {avisos}
      {tabela}
      {legenda}
      {edicao}
    </div>
  )
}

function EditarInsercao({ alvo, patrocinadores, fechar, aoSalvar }) {
  const { data, horario, posicao, parte, item, outro } = alvo
  const [escolhido, setEscolhido] = useState(item?.patrocinador_id ?? '')
  const [video, setVideo] = useState(item?.video_id ?? '')
  const [destino, setDestino] = useState({ data, horario, posicao, parte })
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const fixo = item?.origem === 'fixo'
  const antigo = passou(data, horario)
  const espaco = posicao === 'antes' ? 'anuncio_pergunta' : 'anuncio_resultado'
  const opcoes = patrocinadores.filter((p) => p.id === item?.patrocinador_id || (p.ativo && (!p.fim || p.fim >= data) && (!p.espacos || p.espacos.includes(espaco))))
  const nome = (id) => patrocinadores.find((p) => p.id === id)?.nome ?? '—'
  const porId = (id) => patrocinadores.find((p) => p.id === id)
  const inteiro = item && segundosDe(porId(item.patrocinador_id)) === 30
  // 30 s só cabe com a outra parte vaga; 15 s não cabe ao lado de outro anúncio de 30 s
  const naoCabe = (p) => (segundosDe(p) === 30 && outro) || p.id === outro?.patrocinador_id

  const executar = async (fn) => {
    setOcupado(true)
    setErro('')
    const { error } = await fn()
    setOcupado(false)
    if (error) return setErro(mensagemDeErro(error))
    aoSalvar()
    fechar()
  }
  const videos = videosDoAnunciante(porId(escolhido))
  const mesmoAnunciante = escolhido === (item?.patrocinador_id ?? '')
  // mesmo anunciante: só troca o vídeo; outro anunciante: troca a inserção
  const salvar = () =>
    executar(() =>
      mesmoAnunciante && item
        ? supabase.rpc('grade_escolher_video', { p_id: item.id, p_video: video || null })
        : supabase.rpc('grade_definir', { p_data: data, p_horario: horario, p_posicao: posicao, p_patrocinador: escolhido || null, p_parte: parte, p_video: video || null }),
    )
  const escolherVideoFixo = () => executar(() => supabase.rpc('grade_escolher_video', { p_id: item.id, p_video: video || null }))
  const seletorVideo = (
    <Campo rotulo="Vídeo desta inserção">
      <select value={video} onChange={(e) => setVideo(e.target.value)} className={inputCls}>
        <option value="">Aleatório (sorteado quando a pergunta entra no ar)</option>
        {videos.map((v) => (
          <option key={v.id} value={v.id}>
            {v.nome}
            {v.segundos ? ` · ${fmtDuracao(v.segundos)}` : ''}
          </option>
        ))}
      </select>
    </Campo>
  )
  const mover = () =>
    executar(() => supabase.rpc('grade_mover', { p_id: item.id, p_data: destino.data, p_horario: destino.horario, p_posicao: destino.posicao, p_parte: inteiro ? 1 : Number(destino.parte) }))

  // na raiz da página: dentro do painel (que tem animação) a janela ficaria presa à área da aba
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4" onClick={fechar}>
      <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wider text-slate-500">{SEMANA_LONGA[diaDaSemana(data)]}</p>
            <h3 className="font-display text-2xl text-marca-800">
              {fmtData(data)} · {horario.replace(':', 'h')}
            </h3>
            <p className="text-base text-slate-600">
              {POSICOES.find((p) => p.id === posicao).nome} · {inteiro ? 'posição inteira (anúncio de 30 s)' : `${parte}ª parte`}
            </p>
          </div>
          <button type="button" onClick={fechar} className="grid h-10 w-10 place-items-center rounded-full hover:bg-slate-100" title="Fechar">
            <X size={20} />
          </button>
        </div>

        {fixo ? (
          <p className="mt-5 flex gap-2 rounded-2xl bg-slate-50 p-4 text-base text-slate-700">
            <Lock size={20} className="mt-0.5 shrink-0" /> <span><b>{nome(item.patrocinador_id)}</b> é fixo neste horário, pelo cadastro do anunciante. Para mudar, altere os horários fixos no cadastro dele.</span>
          </p>
        ) : null}
        {fixo && !antigo && videos.length > 1 && (
          <div className="mt-4 space-y-3">
            {seletorVideo}
            <Botao className="w-full" onClick={escolherVideoFixo} disabled={ocupado || video === (item?.video_id ?? '')}>
              Salvar o vídeo
            </Botao>
          </div>
        )}
        {fixo ? null : antigo ? (
          <p className="mt-5 rounded-2xl bg-slate-50 p-4 text-base text-slate-700">
            Este horário já passou.{' '}
            {item ? (
              <>
                Inserção de <b>{nome(item.patrocinador_id)}</b> ({item.veiculada_em ? 'veiculada' : 'não veiculada'})
                {item.video_veiculado ? <>, vídeo <b>{nomeVideo(porId(item.patrocinador_id), item.video_veiculado)}</b></> : ''}.
              </>
            ) : (
              'Ficou vago.'
            )}
          </p>
        ) : (
          <div className="mt-5 space-y-5">
            <Campo rotulo="Anunciante nesta posição">
              <select
                value={escolhido}
                onChange={(e) => {
                  setEscolhido(e.target.value)
                  setVideo('')
                }}
                className={inputCls}
              >
                <option value="">— Deixar vago (sem anúncio) —</option>
                {opcoes.map((p) => (
                  <option key={p.id} value={p.id} disabled={naoCabe(p)}>
                    {p.nome} · {segundosDe(p)} s{p.modalidade === 'fixo' ? ' (fixo em outros horários)' : ''}
                    {naoCabe(p) ? (p.id === outro?.patrocinador_id ? ' — já está na outra parte' : ' — não cabe: a outra parte está ocupada') : ''}
                  </option>
                ))}
              </select>
            </Campo>
            {outro && (
              <p className="-mt-2 text-sm text-slate-600">
                Na outra parte desta posição: <b>{nome(outro.patrocinador_id)}</b> ({segundosDe(porId(outro.patrocinador_id))} s). Os dois tocam um depois do outro.
                Um anúncio de 30 s só cabe com a outra parte vaga.
              </p>
            )}
            {videos.length > 1 && seletorVideo}
            <Botao className="w-full" onClick={salvar} disabled={ocupado || (mesmoAnunciante && video === (item?.video_id ?? ''))}>
              {ocupado ? <Loader2 size={18} className="animate-spin" /> : null} Salvar nesta posição
            </Botao>

            {item && (
              <div className="rounded-2xl bg-slate-50 p-4">
                <p className="mb-3 flex items-center gap-2 text-base font-semibold text-slate-800">
                  <ArrowRightLeft size={18} /> Mover esta inserção para outro dia ou horário
                </p>
                <div className={`grid gap-3 ${inteiro ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
                  <Campo rotulo="Dia">
                    <input type="date" value={destino.data} onChange={(e) => setDestino({ ...destino, data: e.target.value })} className={inputCls} />
                  </Campo>
                  <Campo rotulo="Horário">
                    <select value={destino.horario} onChange={(e) => setDestino({ ...destino, horario: e.target.value })} className={inputCls}>
                      {HORARIOS_GRADE.map((h) => (
                        <option key={h}>{h}</option>
                      ))}
                    </select>
                  </Campo>
                  <Campo rotulo="Posição">
                    <select value={destino.posicao} onChange={(e) => setDestino({ ...destino, posicao: e.target.value })} className={inputCls}>
                      {POSICOES.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.curto}
                        </option>
                      ))}
                    </select>
                  </Campo>
                  {!inteiro && (
                    <Campo rotulo="Parte">
                      <select value={destino.parte} onChange={(e) => setDestino({ ...destino, parte: Number(e.target.value) })} className={inputCls}>
                        {PARTES.map((n) => (
                          <option key={n} value={n}>
                            {n}ª
                          </option>
                        ))}
                      </select>
                    </Campo>
                  )}
                </div>
                <p className="mt-2 text-sm text-slate-500">
                  Se o destino já tiver outra inserção (não fixa), as duas trocam de lugar. {inteiro ? 'Anúncio de 30 s precisa de uma posição inteira vaga.' : ''}
                </p>
                <Botao variante="escuro" className="mt-3 w-full" onClick={mover} disabled={ocupado || (destino.data === data && destino.horario === horario && destino.posicao === posicao && (inteiro || destino.parte === parte))}>
                  <ArrowRightLeft size={18} /> Mover
                </Botao>
              </div>
            )}
          </div>
        )}
        {erro && <p className="mt-4 text-sm font-semibold text-red-600">{erro}</p>}
      </div>
    </div>,
    document.body,
  )
}

/* ---------- relatórios ---------- */

function Relatorios({ patrocinadores }) {
  const mes = hojeSP().slice(0, 7)
  const [de, setDe] = useState(`${mes}-01`)
  const [ate, setAte] = useState(ultimo(diasDoMes(mes)))
  const [quem, setQuem] = useState('')
  const [linhas, setLinhas] = useState(null)
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(false)

  const buscar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    const { data, error } = await supabase.rpc('relatorio_insercoes', { p_de: de, p_ate: ate, p_patrocinador: quem || null })
    setCarregando(false)
    if (error) return setErro(mensagemDeErro(error))
    setLinhas(data)
  }, [de, ate, quem])
  useEffect(() => {
    buscar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const resumo = useMemo(() => {
    const r = {}
    for (const l of linhas ?? []) {
      const x = (r[l.patrocinador_id] ??= { nome: l.nome, total: 0, antes: 0, depois: 0, veiculada: 0, nao_veiculada: 0, programada: 0 })
      x.total++
      x[l.posicao]++
      x[l.situacao]++
    }
    return Object.values(r).sort((a, b) => a.nome.localeCompare(b.nome))
  }, [linhas])
  const total = resumo.reduce((t, x) => ({ total: t.total + x.total, veiculada: t.veiculada + x.veiculada, nao_veiculada: t.nao_veiculada + x.nao_veiculada, programada: t.programada + x.programada }), {
    total: 0,
    veiculada: 0,
    nao_veiculada: 0,
    programada: 0,
  })
  const nomeQuem = quem ? patrocinadores.find((p) => p.id === quem)?.nome : 'Todos os anunciantes'
  const periodo = `${fmtData(de)} a ${fmtData(ate)}`

  const colunasLista = ['Data', 'Dia', 'Horário', 'Posição', 'Anunciante', 'Vídeo', 'Inserção', 'Tipo', 'Situação']
  const valoresLista = (l) => [
    fmtData(l.data),
    SEMANA_LONGA[diaDaSemana(l.data)],
    l.horario,
    `${l.posicao === 'antes' ? 'Antes de responder' : 'Depois de responder'}${l.segundos === 30 ? '' : ` (${l.parte ?? 1}ª parte)`}`,
    l.nome,
    l.video ?? '',
    l.segundos ? `${l.segundos} s` : '',
    ORIGEM[l.origem],
    SITUACAO[l.situacao].nome,
  ]

  const exportar = () => {
    const csv = [colunasLista, ...(linhas ?? []).map(valoresLista)].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `insercoes-${quem ? nomeQuem.replace(/\W+/g, '-').toLowerCase() : 'todos'}-${de}-a-${ate}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  // Abre uma página limpa com o relatório e chama a impressão (dá para salvar em PDF)
  const imprimir = () => {
    const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
    const tabResumo = `<table><tr><th>Anunciante</th><th>Total</th><th>Antes</th><th>Depois</th><th>Veiculadas</th><th>Não veiculadas</th><th>Programadas</th></tr>${resumo
      .map((x) => `<tr><td>${esc(x.nome)}</td><td>${x.total}</td><td>${x.antes}</td><td>${x.depois}</td><td>${x.veiculada}</td><td>${x.nao_veiculada}</td><td>${x.programada}</td></tr>`)
      .join('')}</table>`
    const tabLista = `<table><tr>${colunasLista.map((c) => `<th>${c}</th>`).join('')}</tr>${(linhas ?? [])
      .map((l) => `<tr>${valoresLista(l).map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`)
      .join('')}</table>`
    const w = window.open('', '_blank')
    if (!w) return setErro('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.')
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório de inserções</title>
      <style>body{font:13px system-ui,sans-serif;color:#0f172a;margin:24px}h1{font-size:20px;color:#2b306a;margin:0}h2{font-size:15px;margin:22px 0 8px}
      p{margin:4px 0;color:#475569}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:left}th{background:#eef0fa}</style></head>
      <body><img src="${location.origin}/logo-difusora.png" style="height:40px"><h1>Relatório de inserções — ${esc(nomeQuem)}</h1><p>Período: ${periodo}</p>
      <p>Total: ${total.total} · Veiculadas: ${total.veiculada} · Não veiculadas: ${total.nao_veiculada} · Programadas: ${total.programada}</p>
      <h2>Resumo por anunciante</h2>${tabResumo}<h2>Inserções</h2>${tabLista}</body></html>`)
    w.document.close()
    w.onload = () => w.print()
  }

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-end gap-3 p-5">
        <Campo rotulo="Anunciante" className="min-w-56 flex-1">
          <select value={quem} onChange={(e) => setQuem(e.target.value)} className={inputCls}>
            <option value="">Todos (programação total)</option>
            {patrocinadores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="De">
          <input type="date" value={de} onChange={(e) => setDe(e.target.value)} className={inputCls} />
        </Campo>
        <Campo rotulo="Até">
          <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className={inputCls} />
        </Campo>
        <Botao onClick={buscar} disabled={carregando || !de || !ate}>
          {carregando ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />} Gerar relatório
        </Botao>
      </Card>
      <p className="text-sm text-slate-600">
        Vale para períodos passados (o que foi veiculado) e futuros (o que está programado). <b>Veiculada</b>: foi ao ar com a pergunta.{' '}
        <b>Não veiculada</b>: o horário passou sem ir ao ar (por exemplo, a pergunta não foi feita ou o anunciante estava pausado). <b>Programada</b>: ainda vai acontecer.
      </p>
      {erro && <p className="text-sm font-semibold text-red-600">{erro}</p>}
      {!linhas && !erro && <Carregando />}
      {linhas && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              { nome: 'Inserções no período', valor: total.total, cor: 'text-marca-800' },
              { nome: 'Veiculadas', valor: total.veiculada, cor: 'text-emerald-700' },
              { nome: 'Não veiculadas', valor: total.nao_veiculada, cor: 'text-red-600' },
              { nome: 'Programadas', valor: total.programada, cor: 'text-sky-700' },
            ].map((c) => (
              <Card key={c.nome} className="p-5">
                <p className="text-sm font-semibold text-slate-500">{c.nome}</p>
                <p className={`mt-1 font-display text-3xl ${c.cor}`}>{c.valor}</p>
              </Card>
            ))}
          </div>
          <div className="flex flex-wrap gap-3">
            <Botao variante="secundario" onClick={exportar} disabled={!linhas.length}>
              <Download size={18} /> Exportar planilha
            </Botao>
            <Botao variante="secundario" onClick={imprimir} disabled={!linhas.length}>
              <Printer size={18} /> Imprimir / salvar PDF
            </Botao>
          </div>
          {linhas.length === 0 ? (
            <Vazio icone={FileText} titulo="Nenhuma inserção no período" texto="Mude o período ou programe as vagas na grade." />
          ) : (
            <>
              {!quem && (
                <Card className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-base">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-sm text-slate-500">
                        <th className="px-5 py-3 font-semibold">Anunciante</th>
                        {['Total', 'Antes', 'Depois', 'Veiculadas', 'Não veiculadas', 'Programadas'].map((c) => (
                          <th key={c} className="px-4 py-3 text-right font-semibold">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {resumo.map((x) => (
                        <tr key={x.nome}>
                          <td className="px-5 py-3 font-semibold">{x.nome}</td>
                          {[x.total, x.antes, x.depois, x.veiculada, x.nao_veiculada, x.programada].map((v, i) => (
                            <td key={i} className="px-4 py-3 text-right tabular-nums">
                              {v}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              )}
              <Card className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-base">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-sm text-slate-500">
                      {colunasLista.map((c) => (
                        <th key={c} className="px-4 py-3 font-semibold">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {linhas.map((l, i) => {
                      const v = valoresLista(l)
                      return (
                        <tr key={i}>
                          {v.slice(0, 8).map((c, j) => (
                            <td key={j} className={`px-4 py-2.5 ${j === 4 ? 'font-semibold' : ''}`}>
                              {c}
                            </td>
                          ))}
                          <td className="px-4 py-2.5">
                            <span className={`rounded-full px-2.5 py-1 text-sm font-semibold ${SITUACAO[l.situacao].cor}`}>{SITUACAO[l.situacao].nome}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  )
}
