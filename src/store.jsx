import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAuth } from './auth.jsx'
import { supabase } from './supabase.js'
import { agoraServidor, instanteRodada } from './relogio.js'

const DataContext = createContext(null)

// Tabelas carregadas por todos e atualizadas em tempo real quando o admin muda algo.
const CONSULTAS = {
  rodadas: () => supabase.from('rodadas').select('*').order('data', { ascending: true, nullsFirst: true }).order('horario'),
  patrocinadores: () => supabase.from('patrocinadores').select('*').eq('ativo', true).order('criado_em'),
  premios: () => supabase.from('premios').select('*').order('colocacao'),
  configuracoes: () => supabase.from('configuracoes').select('*').eq('id', 1).maybeSingle(),
}

export function DataProvider({ children }) {
  const { sessao } = useAuth()
  const usuarioId = sessao?.user?.id
  const [dados, setDados] = useState({ rodadas: [], patrocinadores: [], premios: [], configuracoes: null })
  const [minhasRespostas, setMinhasRespostas] = useState({})
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(null)

  const recarregar = useCallback(async (tabela) => {
    const { data, error } = await CONSULTAS[tabela]()
    if (error) return setErro(error)
    setDados((d) => ({ ...d, [tabela]: data }))
  }, [])

  const recarregarMinhasRespostas = useCallback(async () => {
    if (!usuarioId) return
    const { data } = await supabase.from('respostas').select('*').eq('usuario_id', usuarioId)
    setMinhasRespostas(Object.fromEntries((data ?? []).map((r) => [r.rodada_id, r])))
  }, [usuarioId])

  useEffect(() => {
    if (!usuarioId) return
    let ativo = true
    setCarregando(true)
    Promise.all([...Object.keys(CONSULTAS).map(recarregar), recarregarMinhasRespostas()]).finally(() => ativo && setCarregando(false))

    // Tempo real: quando o admin solta uma pergunta, todos os celulares recebem na hora.
    const canal = supabase.channel('quiz')
    for (const tabela of Object.keys(CONSULTAS)) {
      canal.on('postgres_changes', { event: '*', schema: 'public', table: tabela }, () => {
        recarregar(tabela)
        // Ao recolocar uma rodada no ar, o admin pode ter apagado respostas antigas.
        if (tabela === 'rodadas') recarregarMinhasRespostas()
      })
    }
    let conectado = false
    canal.subscribe((status) => {
      conectado = status === 'SUBSCRIBED'
    })

    // Rede de segurança: se o tempo real cair, confere as rodadas a cada 5 s até voltar;
    // e sempre atualiza ao voltar para o app (celular em segundo plano).
    const vigia = setInterval(() => !conectado && document.visibilityState === 'visible' && recarregar('rodadas'), 5000)
    const aoVoltar = () => document.visibilityState === 'visible' && recarregar('rodadas')
    document.addEventListener('visibilitychange', aoVoltar)

    return () => {
      ativo = false
      clearInterval(vigia)
      supabase.removeChannel(canal)
      document.removeEventListener('visibilitychange', aoVoltar)
    }
  }, [usuarioId, recarregar, recarregarMinhasRespostas])

  // Na hora em que uma rodada automática deve abrir ou fechar, confere de novo (logo depois do agendador),
  // mesmo que o aviso em tempo real não chegue.
  useEffect(() => {
    if (!usuarioId) return
    const agora = agoraServidor().getTime()
    const proxima = dados.rodadas
      .filter((r) => r.modo === 'automatico' && r.status !== 'encerrada')
      .flatMap((r) => [instanteRodada(r.data, r.horario), instanteRodada(r.data, r.horario_fim)])
      .map((d) => d?.getTime())
      .filter((t) => t && t > agora)
      .sort((a, b) => a - b)[0]
    // Atrasada: no horário e ainda não aberta, ou passou do encerramento e ainda no ar → confere a cada 5 s
    const atrasada = dados.rodadas.some((r) => {
      if (r.modo !== 'automatico') return false
      const ini = instanteRodada(r.data, r.horario)?.getTime()
      const fim = instanteRodada(r.data, r.horario_fim)?.getTime()
      if (!ini || !fim) return false
      return (r.status === 'agendada' && ini + 3000 < agora && fim > agora) || (r.status === 'no_ar' && fim + 3000 < agora && agora - fim < 3600_000)
    })
    const timers = []
    if (atrasada) timers.push(setTimeout(() => recarregar('rodadas'), 5000))
    if (proxima && proxima - agora <= 6 * 3600_000) {
      const espera = proxima - agora
      timers.push(...[1500, 5000].map((folga) => setTimeout(() => recarregar('rodadas'), espera + folga)))
    }
    return () => timers.forEach(clearTimeout)
  }, [usuarioId, dados.rodadas, recarregar])

  // Recalcula "no ar" e "próxima" com o passar do tempo, mesmo sem novidade do servidor
  const [tique, setTique] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTique((n) => n + 1), 10_000)
    return () => clearInterval(t)
  }, [])

  const value = useMemo(() => {
    const { rodadas } = dados
    const agoraMs = agoraServidor().getTime()
    const fimMs = (r) => instanteRodada(r.data, r.horario_fim)?.getTime()
    // Automática que passou do encerramento (com folga) não conta mais como no ar, mesmo se o servidor
    // ainda não a fechou; a reaberta à mão pelo admin depois do horário continua valendo.
    const vencida = (r) =>
      r.modo === 'automatico' && fimMs(r) && fimMs(r) + 20_000 < agoraMs && !(r.no_ar_em && new Date(r.no_ar_em).getTime() >= fimMs(r))
    const rodadaNoAr = rodadas.find((r) => r.status === 'no_ar' && !vencida(r)) ?? null
    // Próxima = primeira agendada que ainda não terminou (rodada sem data conta como de hoje).
    // A que já está no horário, mas o servidor ainda não abriu, continua sendo a próxima.
    const hoje = hojeSP()
    const agora = `${hoje} ${horaSP()}`
    const quando = (r) => `${r.data ?? hoje} ${r.horario}`
    const aindaVem = (r) => (r.data && r.horario_fim ? fimMs(r) > agoraMs : quando(r) > agora)
    const proximaRodada = rodadas.filter((r) => r.status === 'agendada' && r.id !== rodadaNoAr?.id && aindaVem(r)).sort((a, b) => quando(a).localeCompare(quando(b)))[0] ?? null
    return {
      ...dados,
      modoApresentacao: dados.configuracoes?.modo_apresentacao ?? false,
      minhasRespostas,
      rodadaNoAr,
      proximaRodada,
      carregando,
      erro,
      recarregar,
      recarregarMinhasRespostas,
    }
  }, [dados, minhasRespostas, carregando, erro, recarregar, recarregarMinhasRespostas, tique]) // eslint-disable-line react-hooks/exhaustive-deps

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

export const useDados = () => useContext(DataContext)

/** Ranking da semana, calculado no servidor. Atualiza a cada 20 s e quando `gatilho` muda. */
export function useRanking(limite = 10, gatilho) {
  const [ranking, setRanking] = useState(null)
  const carregar = useCallback(async () => {
    const { data } = await supabase.rpc('ranking_semana', { p_limite: limite })
    if (data) setRanking(data.map((l) => ({ ...l, pontos: Number(l.pontos), posicao: Number(l.posicao) })))
  }, [limite])

  useEffect(() => {
    carregar()
    const id = setInterval(carregar, 20000)
    return () => clearInterval(id)
  }, [carregar, gatilho])

  return { ranking, eu: ranking?.find((l) => l.eu) ?? null, recarregar: carregar }
}

// Data e hora de Brasília pelo relógio do servidor (o celular pode estar em outro fuso ou com a hora errada).
export const hojeSP = () => agoraServidor().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
export const horaSP = () => agoraServidor().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false })
// '2026-10-21' → '21/10'
export const diaMes = (data) => (data ? `${data.slice(8, 10)}/${data.slice(5, 7)}` : '')
/** "10:30:00" → "10:30"; "10:30:45" fica com os segundos. */
export const fmtHorario = (h) => (h && h.length > 5 && h.endsWith(':00') ? h.slice(0, 5) : h ?? '')
/** Nome da rodada para o ouvinte: "Pergunta das 9h30". */
export const nomeRodada = (r) => (r?.horario ? `Pergunta das ${horaFalada(r.horario)}` : r?.titulo || '')
/** "10:00" → "10 horas", "10:30" → "10h30", "10:30:15" → "10h30min15s" */
export const horaFalada = (h) => {
  const [hh, mm, ss = '00'] = (h ?? '').split(':')
  if (!hh) return ''
  const n = Number(hh)
  if (mm === '00' && ss === '00') return `${n} ${n === 1 ? 'hora' : 'horas'}`
  return ss === '00' ? `${n}h${mm}` : `${n}h${mm}min${ss}s`
}
/** Quando é a próxima rodada: "às 10h30", "amanhã, às 10h30" ou "no dia 28/10, às 10h30". */
export const quandoFalado = (r) => {
  const hoje = hojeSP()
  const amanha = new Date(`${hoje}T12:00:00Z`)
  amanha.setUTCDate(amanha.getUTCDate() + 1)
  const dia = !r.data || r.data === hoje ? '' : r.data === amanha.toISOString().slice(0, 10) ? 'amanhã, ' : `no dia ${diaMes(r.data)}, `
  return `${dia}às ${horaFalada(r.horario)}`
}
/** "10:30" → "10:30:00" (o banco guarda sempre com segundos). */
export const comSegundos = (h) => (h && h.length === 5 ? `${h}:00` : h)
/** Segundos entre dois horários do mesmo dia ("10:30:00" → "10:30:45" = 45). */
export const segundosEntre = (ini, fim) => {
  const s = (h) => (h ? h.split(':').reduce((t, v, i) => t + Number(v) * [3600, 60, 1][i], 0) : NaN)
  return s(fim) - s(ini)
}
/** Soma segundos a um horário ("10:30:00" + 45 → "10:30:45"), sem passar de 23:59:59. */
export const somarSegundos = (h, n) => {
  const total = Math.min(86399, Math.max(0, segundosEntre('00:00:00', comSegundos(h)) + n))
  return [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60].map((v) => String(v).padStart(2, '0')).join(':')
}

// Pontos no formato brasileiro: 53,75
export const fmt = (n) => Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
