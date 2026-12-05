import { useEffect, useMemo, useRef, useState } from 'react'
import { Car, Coffee, Fuel, GraduationCap, Hammer, HeartPulse, Pill, Shirt, ShoppingCart, Store, Tv, Utensils } from 'lucide-react'

const ICONES = { ShoppingCart, Fuel, Tv, HeartPulse, Store, Car, Utensils, Shirt, Hammer, GraduationCap, Pill, Coffee }

export function Icone({ nome, ...props }) {
  const C = ICONES[nome] ?? Store
  return <C {...props} />
}

export const ICONES_PATROCINADOR = Object.keys(ICONES)

export const CORES = {
  amber: { fundo: 'bg-ouro-50', texto: 'text-ouro-600', titulo: 'text-ouro-700' },
  rose: { fundo: 'bg-marca-50', texto: 'text-marca-500', titulo: 'text-marca-600' },
  sky: { fundo: 'bg-sky-50', texto: 'text-sky-600', titulo: 'text-sky-700' },
  emerald: { fundo: 'bg-emerald-50', texto: 'text-emerald-600', titulo: 'text-emerald-700' },
  violet: { fundo: 'bg-violet-50', texto: 'text-violet-600', titulo: 'text-violet-700' },
}

export function Avatar({ nome, tamanho = 'w-10 h-10', destaque = false }) {
  const iniciais = (nome || '?')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('')
  return (
    <div
      className={`${tamanho} shrink-0 rounded-full grid place-items-center font-bold text-sm ${
        destaque ? 'bg-marca-600 text-white ring-2 ring-marca-200' : 'bg-slate-200 text-slate-600'
      }`}
    >
      {iniciais}
    </div>
  )
}

export function Card({ className = '', children, ...props }) {
  return (
    <div className={`rounded-3xl border border-slate-200/70 bg-white shadow-sm ${className}`} {...props}>
      {children}
    </div>
  )
}

export function Selo({ cor = 'rose', className = '', children }) {
  const cores = {
    rose: 'bg-marca-50 text-marca-700 border-marca-200',
    amber: 'bg-ouro-50 text-ouro-700 border-ouro-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  }
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${cores[cor]} ${className}`}>
      {children}
    </span>
  )
}

/**
 * Contagem regressiva em milissegundos. Pausa sozinha quando a aba/tela fica oculta
 * (Page Visibility API) — é o "Não saia desta tela" dos anúncios.
 */
export function useContagem(segundos, aoTerminar, { pausarQuandoOculto = false } = {}) {
  const [restante, setRestante] = useState(segundos * 1000)
  const [oculto, setOculto] = useState(false)
  const terminou = useRef(false)
  const callback = useRef(aoTerminar)
  callback.current = aoTerminar

  useEffect(() => {
    if (!pausarQuandoOculto) return
    const onVis = () => setOculto(document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [pausarQuandoOculto])

  useEffect(() => {
    if (oculto) return
    let anterior = performance.now()
    const id = setInterval(() => {
      const agora = performance.now()
      const delta = agora - anterior
      anterior = agora
      setRestante((r) => Math.max(0, r - delta))
    }, 100)
    return () => clearInterval(id)
  }, [oculto])

  useEffect(() => {
    if (restante <= 0 && !terminou.current) {
      terminou.current = true
      callback.current?.()
    }
  }, [restante])

  return { restante, segundos: Math.ceil(restante / 1000), fracao: restante / Math.max(segundos * 1000, 1), oculto }
}

/** Estado vazio ilustrado: ícone grande num círculo suave, título e uma linha de ajuda. */
export function Vazio({ icone: I, titulo, texto, children, className = '' }) {
  return (
    <div className={`flex flex-col items-center rounded-3xl bg-white px-6 py-12 text-center shadow-sm ring-1 ring-slate-200/80 ${className}`}>
      <div className="relative">
        <span className="absolute -left-3 -top-2 h-3 w-3 rounded-full bg-ouro-300" />
        <span className="absolute -right-4 top-6 h-2 w-2 rounded-full bg-sky-300" />
        <span className="absolute -bottom-1 left-2 h-2.5 w-2.5 rounded-full bg-violet-300" />
        <div className="grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-marca-100 to-ouro-100 text-marca-600">
          <I size={36} strokeWidth={1.75} />
        </div>
      </div>
      <p className="mt-5 text-lg font-semibold text-slate-900">{titulo}</p>
      {texto && <p className="mt-1 max-w-sm text-sm text-slate-500">{texto}</p>}
      {children && <div className="mt-5">{children}</div>}
    </div>
  )
}

// Como mostrar o logotipo animado neste aparelho:
// - Chrome/Android: vídeo com fundo transparente (leve);
// - iPhone e outros: imagem animada (WebP);
// - quem pediu menos movimento ou economia de dados: o logotipo parado.
function modoLogoAnimado() {
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData) return 'parado'
    const apple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)
    const video = document.createElement('video')
    if (window.chrome && !apple && video.canPlayType('video/webm; codecs="vp9"')) return 'video'
    return 'webp'
  } catch {
    return 'parado'
  }
}

/**
 * Logotipo do Quiz Premiado.
 * animado: o logotipo em 3D se mexendo (tela de entrada e início); sem animado: o logotipo plano, para as barras.
 * Os dois têm contorno branco e funcionam em fundo claro e escuro.
 */
export function LogoQuiz({ animado = false, className = '' }) {
  const modo = useMemo(() => (animado ? modoLogoAnimado() : null), [animado])
  const [falhou, setFalhou] = useState(false)
  if (!animado) return <img src="/logo-quiz-premiado.png" alt="Quiz Premiado" className={className} />
  const caixa = `aspect-[400/230] ${className}`
  if (modo === 'video' && !falhou)
    return (
      <video
        src="/logo-quiz-premiado.webm"
        poster="/logo-quiz-premiado-3d.png"
        autoPlay
        muted
        loop
        playsInline
        disablePictureInPicture
        aria-label="Quiz Premiado"
        onError={() => setFalhou(true)}
        className={`pointer-events-none object-contain ${caixa}`}
      />
    )
  return <img src={modo === 'webp' ? '/logo-quiz-premiado-animado.webp' : '/logo-quiz-premiado-3d.png'} alt="Quiz Premiado" className={`object-contain ${caixa}`} />
}
