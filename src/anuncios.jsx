import { useEffect, useRef, useState } from 'react'
import { AtSign, Globe, ImageIcon, MapPin, MessageCircle, Phone, Volume2, Zap } from 'lucide-react'
import { CORES, Icone } from './ui.jsx'
import { hojeSP } from './store.jsx'
import { agoraServidor } from './relogio.js'
import { contarExibicao } from './exibicoes.js'

// Peças de anúncio dos patrocinadores. Tudo é desenhado pelo próprio app (sem API externa):
//   simples    → logo/ícone + frase
//   video      → vídeo do YouTube (inclusive "Não listado")
//   automatico → um dos layouts abaixo, montado com os dados cadastrados

export const LAYOUTS = [
  { id: 'oferta', nome: 'Oferta em destaque', descricao: 'Foto grande do produto com o preço em evidência.' },
  { id: 'loja', nome: 'Cartão da loja', descricao: 'Logo grande e todos os contatos, ideal para serviços.' },
  { id: 'relampago', nome: 'Promoção relâmpago', descricao: 'Cores fortes e preço gigante, para ofertas curtas.' },
  { id: 'vitrine', nome: 'Vitrine', descricao: 'Até 3 fotos lado a lado, para vários produtos.' },
]

/* ---------- YouTube ---------- */

/** Aceita youtu.be/ID, youtube.com/watch?v=ID, /shorts/ID, /embed/ID e /live/ID. */
export function youtubeId(url) {
  if (!url) return null
  const m = String(url).match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/)
  return m ? m[1] : null
}
export const ehShorts = (url) => /youtube\.com\/shorts\//.test(url ?? '')
/** Vídeo enviado como arquivo (MP4) para o próprio app, e não link do YouTube. */
export const ehArquivoVideo = (url) => /^https?:\/\//.test(url ?? '') && !youtubeId(url)

// Vídeo vertical (Shorts/9:16): o mais alto possível, deixando espaço para a contagem no topo da tela
const ALTURA_VERTICAL = { height: 'min(calc(100dvh - 270px), 640px)', minHeight: '280px' }

/* ---------- vídeo em arquivo (MP4) ---------- */

// Os celulares só deixam um vídeo tocar com som se ele tiver sido "tocado" logo depois de um toque da pessoa.
// Os vídeos de anúncio já carregados se registram aqui, e os botões "Vou participar" e
// "Confira sua resposta" chamam liberarVideos() no próprio toque: cada vídeo dá um play/pause
// instantâneo (sem volume) e fica liberado para começar com som depois, quando o relógio zerar.
const liberadores = new Set()
export function liberarVideos() {
  for (const liberar of liberadores) liberar()
}

function VideoArquivo({ url, vertical, comSom = false, tocar = true, aoTerminar, aoDuracao, alturaVertical }) {
  const video = useRef(null)
  const [semSom, setSemSom] = useState(!comSom)
  const fim = useRef(aoTerminar)
  fim.current = aoTerminar

  useEffect(() => {
    const v = video.current
    if (!comSom || !v) return
    const liberar = () => {
      if (v.dataset.liberado) return
      v.muted = false
      const p = v.play()
      v.pause()
      p?.catch(() => {})
      v.dataset.liberado = '1'
    }
    liberadores.add(liberar)
    return () => liberadores.delete(liberar)
  }, [comSom])

  useEffect(() => {
    const v = video.current
    if (!v) return
    if (!tocar) {
      if (!v.paused) v.pause()
      return
    }
    if (!comSom) {
      v.muted = true
      v.play().catch(() => {})
      return
    }
    v.currentTime = 0
    v.muted = false
    v.play().catch(() => {
      // o celular bloqueou o som: toca sem som e mostra o botão
      v.muted = true
      setSemSom(true)
      v.play().catch(() => {})
    })
  }, [tocar, comSom])

  const ligarSom = () => {
    const v = video.current
    v.muted = false
    v.play().catch(() => {})
    setSemSom(false)
  }

  return (
    <div className="relative">
      <div className={`overflow-hidden rounded-2xl bg-black ${vertical ? 'mx-auto aspect-[9/16] max-w-full' : 'aspect-video'}`} style={vertical ? (alturaVertical ? { height: alturaVertical } : ALTURA_VERTICAL) : undefined}>
        <video
          ref={video}
          src={url}
          preload="auto"
          playsInline
          muted={!comSom}
          loop={!aoTerminar}
          onEnded={() => fim.current?.()}
          onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && aoDuracao?.(e.currentTarget.duration)}
          className="h-full w-full object-contain"
        />
      </div>
      {semSom && tocar && (
        <button
          onClick={ligarSom}
          className="mx-auto mt-3 flex min-h-[56px] items-center gap-2 rounded-full bg-marca-800 px-7 text-xl font-bold text-white shadow-lg active:scale-[.98]"
        >
          <Volume2 size={24} /> Ouvir com som
        </button>
      )}
    </div>
  )
}

/**
 * Vídeo do patrocinador.
 * comSom: o vídeo é carregado parado (enquanto o ouvinte vê o relógio ou a pergunta) e só começa, já com som,
 *   quando `tocar` vira true — depois do toque em "Vou participar" / "Confira sua resposta", que é o que o
 *   navegador exige para liberar o som. Se o celular bloquear mesmo assim (alguns iPhones), toca sem som e
 *   aparece o botão "Ouvir com som".
 * Sem comSom (prévia do painel): começa sozinho sem som, com o botão.
 * aoTerminar: chamado quando o vídeo acaba (sem ele, o vídeo fica repetindo).
 */
function VideoYouTube({ url, vertical, comSom = false, tocar = true, aoTerminar, aoDuracao, alturaVertical }) {
  const id = youtubeId(url)
  const quadro = useRef(null)
  const [pronto, setPronto] = useState(false)
  const [mostrarBotao, setMostrarBotao] = useState(!comSom)
  const player = useRef({ estado: -1, mudo: !comSom, mandouTocar: false, liberando: false, liberado: false })
  const tocarAgora = useRef(tocar)
  tocarAgora.current = tocar
  const fim = useRef(aoTerminar)
  fim.current = aoTerminar
  const duracao = useRef(aoDuracao)
  duracao.current = aoDuracao

  const enviar = (func, args = []) => quadro.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*')

  // Conversa com o player do YouTube: pede os avisos até ele responder e acompanha o estado
  useEffect(() => {
    const aoReceber = (e) => {
      if (!quadro.current || e.source !== quadro.current.contentWindow) return
      let d
      try {
        d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data
      } catch {
        return
      }
      if (!d?.event) return
      if (!player.current.pronto && player.current.querLiberar) setTimeout(player.current.querLiberar, 0)
      player.current.pronto = true
      setPronto(true)
      const info = d.info
      const estado = d.event === 'onStateChange' ? info : info?.playerState
      if (typeof estado === 'number') player.current.estado = estado
      if (typeof info?.muted === 'boolean') player.current.mudo = info.muted
      if (estado === 0) fim.current?.()
      // o player informa a duração do vídeo (usada no cadastro)
      if (typeof info?.duration === 'number' && info.duration > 0) duracao.current?.(info.duration)
      // destravando o som no toque: assim que começou, pausa e volta ao início (se ainda não é a hora dele)
      if (player.current.liberando && estado === 1) terminarLiberacao()
      if (player.current.mandouTocar && player.current.estado === 1) setMostrarBotao(player.current.mudo)
    }
    window.addEventListener('message', aoReceber)
    const chamar = setInterval(() => {
      if (player.current.pronto) return clearInterval(chamar)
      quadro.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'anuncio', channel: 'widget' }), '*')
    }, 400)
    return () => {
      window.removeEventListener('message', aoReceber)
      clearInterval(chamar)
    }
  }, [])

  function terminarLiberacao() {
    if (!player.current.liberando) return
    player.current.liberando = false
    player.current.liberado = true
    if (!tocarAgora.current) {
      enviar('pauseVideo')
      enviar('seekTo', [0, true])
    }
    enviar('setVolume', [100])
  }

  // Registra o destravamento do som, chamado no toque em "Vou participar" / "Confira sua resposta"
  useEffect(() => {
    if (!comSom) return
    const liberar = () => {
      if (player.current.liberado || tocarAgora.current) return
      // tocou antes de o player terminar de carregar: destrava assim que ele ficar pronto
      if (!player.current.pronto) return (player.current.querLiberar = liberar)
      player.current.liberando = true
      enviar('setVolume', [0])
      enviar('unMute')
      enviar('playVideo')
      setTimeout(terminarLiberacao, 1500)
    }
    liberadores.add(liberar)
    return () => liberadores.delete(liberar)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comSom])

  // Hora de tocar: com o player pronto, começa com som. Se em 2,5 s não estiver tocando, o celular
  // bloqueou o som → toca sem som e mostra o botão.
  useEffect(() => {
    if (!comSom || !tocar || !pronto) return
    player.current.mandouTocar = true
    enviar('unMute')
    enviar('setVolume', [100])
    enviar('playVideo')
    const t = setTimeout(() => {
      if (player.current.estado !== 1) {
        enviar('mute')
        enviar('playVideo')
        setMostrarBotao(true)
      } else if (player.current.mudo) setMostrarBotao(true)
    }, 2500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comSom, tocar, pronto])

  // Saiu da tela: para o vídeo
  useEffect(() => {
    if (comSom && !tocar && player.current.mandouTocar) enviar('pauseVideo')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tocar])

  if (!id) return <Aviso texto="Link do YouTube inválido" />

  const ligarSom = () => {
    player.current.mandouTocar = true
    enviar('unMute')
    enviar('setVolume', [100])
    enviar('playVideo')
    setMostrarBotao(false)
  }
  const params = new URLSearchParams({
    autoplay: comSom ? '0' : '1', mute: comSom ? '0' : '1', playsinline: '1', controls: '0', rel: '0', modestbranding: '1',
    enablejsapi: '1', origin: window.location.origin, ...(aoTerminar ? {} : { loop: '1', playlist: id }),
  })

  return (
    <div className="relative">
      <div className={`overflow-hidden rounded-2xl bg-black ${vertical ? 'mx-auto aspect-[9/16] max-w-full' : 'aspect-video'}`} style={vertical ? (alturaVertical ? { height: alturaVertical } : ALTURA_VERTICAL) : undefined}>
        <iframe
          ref={quadro}
          src={`https://www.youtube-nocookie.com/embed/${id}?${params}`}
          title="Vídeo do patrocinador"
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          className="h-full w-full"
        />
      </div>
      {mostrarBotao && tocar && (
        <button
          onClick={ligarSom}
          className="mx-auto mt-3 flex min-h-[56px] items-center gap-2 rounded-full bg-marca-800 px-7 text-xl font-bold text-white shadow-lg active:scale-[.98]"
        >
          <Volume2 size={24} /> Ouvir com som
        </button>
      )}
    </div>
  )
}

/* ---------- ajudas de cor ---------- */

function luminancia(hex) {
  const n = parseInt((hex || '#000000').slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** Texto legível sobre uma cor de fundo (branco ou quase preto). */
const sobre = (hex) => (luminancia(hex) > 0.45 ? '#0f172a' : '#ffffff')

function Aviso({ texto }) {
  return <div className="grid aspect-video place-items-center rounded-2xl bg-slate-100 text-base text-slate-500">{texto}</div>
}

function Foto({ src, className = '', cor }) {
  if (src) return <img src={src} alt="" className={`h-full w-full object-cover ${className}`} />
  return (
    <div className={`grid h-full w-full place-items-center ${className}`} style={{ background: `${cor}22`, color: cor }}>
      <ImageIcon size={40} strokeWidth={1.5} />
    </div>
  )
}

function Logo({ p, tamanho = 'h-12 w-12', className = '' }) {
  if (p.logo_url) return <img src={p.logo_url} alt={p.nome} className={`${tamanho} rounded-xl bg-white object-contain p-1 ${className}`} />
  return (
    <div className={`${tamanho} grid place-items-center rounded-xl bg-white text-xl font-black ${className}`} style={{ color: p.cor_primaria }}>
      {(p.nome || '?').slice(0, 1).toUpperCase()}
    </div>
  )
}

function Precos({ p, grande = false, cor }) {
  if (!p.preco && !p.preco_antigo) return null
  return (
    <div className={grande ? 'flex flex-col items-start gap-1' : 'flex flex-wrap items-end gap-2'}>
      {p.preco_antigo && <span className={`${grande ? 'text-lg' : 'text-base'} whitespace-nowrap line-through opacity-70`}>{grande ? `De ${p.preco_antigo}` : p.preco_antigo}</span>}
      {p.preco && (
        <span className={`${grande ? 'text-5xl' : 'text-3xl'} whitespace-nowrap font-black leading-none tracking-tight`} style={cor ? { color: cor } : undefined}>
          {p.preco}
        </span>
      )}
    </div>
  )
}

function Contatos({ p, claro = false, grande = false }) {
  const itens = [
    p.whatsapp && { icone: MessageCircle, texto: p.whatsapp },
    p.telefone && { icone: Phone, texto: p.telefone },
    p.endereco && { icone: MapPin, texto: p.endereco },
    p.instagram && { icone: AtSign, texto: p.instagram.replace(/^@?/, '@') },
    p.site && { icone: Globe, texto: p.site.replace(/^https?:\/\//, '') },
  ].filter(Boolean)
  if (!itens.length) return null
  return (
    <ul className={`space-y-1.5 ${grande ? 'text-lg' : 'text-[15px]'} ${claro ? 'text-white' : 'text-slate-800'}`}>
      {itens.map(({ icone: I, texto }) => (
        <li key={texto} className="flex items-start gap-2 leading-snug">
          <I size={grande ? 20 : 17} className="mt-0.5 shrink-0 opacity-80" />
          <span className="break-words">{texto}</span>
        </li>
      ))}
    </ul>
  )
}

/* ---------- layouts automáticos ---------- */

function LayoutOferta({ p }) {
  const c1 = p.cor_primaria, c2 = p.cor_secundaria
  return (
    <div className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="flex items-center gap-3 px-4 py-3" style={{ background: c1, color: sobre(c1) }}>
        <Logo p={p} tamanho="h-11 w-11" />
        <p className="text-lg font-extrabold leading-tight">{p.nome}</p>
      </div>
      <div className="relative aspect-[4/3]">
        <Foto src={p.imagens?.[0]} cor={c1} />
        {p.preco && (
          <div className="absolute bottom-3 right-3 rounded-2xl px-4 py-2 shadow-lg" style={{ background: c2, color: sobre(c2) }}>
            <span className="text-3xl font-black leading-none">{p.preco}</span>
          </div>
        )}
      </div>
      <div className="space-y-2 p-5">
        {p.promo_titulo && <p className="text-2xl font-extrabold leading-snug text-slate-900">{p.promo_titulo}</p>}
        {p.promo_descricao && <p className="text-base leading-relaxed text-slate-700">{p.promo_descricao}</p>}
        {p.preco_antigo && (
          <p className="text-base text-slate-500">
            De <span className="line-through">{p.preco_antigo}</span> por <b className="text-slate-900">{p.preco}</b>
          </p>
        )}
        {p.validade && <p className="text-sm font-semibold" style={{ color: c1 }}>{p.validade}</p>}
        <div className="border-t border-slate-100 pt-3">
          <Contatos p={p} />
        </div>
      </div>
    </div>
  )
}

function LayoutLoja({ p }) {
  const c1 = p.cor_primaria, c2 = p.cor_secundaria
  const tinta = sobre(c1)
  return (
    <div className="overflow-hidden rounded-3xl p-6 text-center shadow-sm" style={{ background: `linear-gradient(160deg, ${c1}, ${c1}dd 60%, ${c2})`, color: tinta }}>
      <Logo p={p} tamanho="h-24 w-24" className="mx-auto shadow-lg" />
      <p className="mt-4 text-2xl font-black leading-tight">{p.nome}</p>
      {p.promo_titulo && <p className="mt-2 text-lg font-semibold leading-snug opacity-95">{p.promo_titulo}</p>}
      {p.promo_descricao && <p className="mt-1 text-base leading-relaxed opacity-90">{p.promo_descricao}</p>}
      {p.imagens?.[0] && (
        <div className="mt-4 aspect-[16/9] overflow-hidden rounded-2xl">
          <Foto src={p.imagens[0]} cor={c2} />
        </div>
      )}
      <div className="mt-5 rounded-2xl bg-white/95 p-4 text-left">
        <Contatos p={p} grande />
        {!p.whatsapp && !p.telefone && !p.endereco && !p.instagram && !p.site && <p className="text-center text-base text-slate-500">Cadastre telefone, endereço…</p>}
      </div>
    </div>
  )
}

function LayoutRelampago({ p }) {
  const c1 = p.cor_primaria, c2 = p.cor_secundaria
  return (
    <div className="relative overflow-hidden rounded-3xl p-6 shadow-sm" style={{ background: c2, color: sobre(c2) }}>
      <div className="absolute -right-16 -top-10 h-48 w-72 rotate-12" style={{ background: c1, opacity: 0.9 }} />
      <div className="relative">
        <p className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-black uppercase tracking-widest" style={{ background: c1, color: sobre(c1) }}>
          <Zap size={16} fill="currentColor" /> Oferta relâmpago
        </p>
        {p.promo_titulo && <p className="mt-4 text-3xl font-black uppercase leading-none">{p.promo_titulo}</p>}
        <div className="mt-4">
          <Precos p={p} grande />
        </div>
        {p.promo_descricao && <p className="mt-3 text-base font-medium leading-relaxed">{p.promo_descricao}</p>}
        {p.imagens?.[0] && (
          <div className="mt-4 aspect-[4/3] overflow-hidden rounded-2xl ring-4 ring-white/70">
            <Foto src={p.imagens[0]} cor={c1} />
          </div>
        )}
        {p.validade && <p className="mt-4 rounded-xl bg-black/80 px-4 py-2 text-center text-base font-bold text-white">{p.validade}</p>}
        <div className="mt-5 flex items-center gap-3">
          <Logo p={p} tamanho="h-12 w-12" className="shadow" />
          <div className="min-w-0">
            <p className="text-lg font-extrabold leading-tight">{p.nome}</p>
            <p className="truncate text-sm font-semibold opacity-80">{p.whatsapp || p.telefone || p.endereco}</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function LayoutVitrine({ p }) {
  const c1 = p.cor_primaria
  const [a, b, c] = [0, 1, 2].map((i) => p.imagens?.[i])
  return (
    <div className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="flex items-center gap-3 px-4 py-3" style={{ background: c1, color: sobre(c1) }}>
        <Logo p={p} tamanho="h-11 w-11" />
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold leading-tight">{p.nome}</p>
          {p.validade && <p className="truncate text-sm opacity-90">{p.validade}</p>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1.5 p-1.5">
        <div className="col-span-2 aspect-[16/9] overflow-hidden rounded-2xl">
          <Foto src={a} cor={c1} />
        </div>
        <div className="aspect-square overflow-hidden rounded-2xl">
          <Foto src={b} cor={c1} />
        </div>
        <div className="aspect-square overflow-hidden rounded-2xl">
          <Foto src={c} cor={c1} />
        </div>
      </div>
      <div className="space-y-2 px-5 pb-5 pt-3">
        {p.promo_titulo && <p className="text-2xl font-extrabold leading-snug text-slate-900">{p.promo_titulo}</p>}
        {p.promo_descricao && <p className="text-base leading-relaxed text-slate-700">{p.promo_descricao}</p>}
        <div className="text-slate-900">
          <Precos p={p} cor={c1} />
        </div>
        <div className="border-t border-slate-100 pt-3">
          <Contatos p={p} />
        </div>
      </div>
    </div>
  )
}

const LAYOUT_COMPONENTE = { oferta: LayoutOferta, loja: LayoutLoja, relampago: LayoutRelampago, vitrine: LayoutVitrine }

/* ---------- anúncio simples (logo + frase) ---------- */

function AnuncioSimples({ p }) {
  const cor = CORES[p.cor] ?? CORES.amber
  return (
    <div className="rounded-3xl bg-white p-6 text-center ring-2 ring-slate-200">
      {p.logo_url ? (
        <img src={p.logo_url} alt={p.nome} className="mx-auto h-24 max-w-[75%] object-contain" />
      ) : (
        <div className={`mx-auto grid h-16 w-16 place-items-center rounded-2xl ${cor.fundo} ${cor.texto}`}>
          <Icone nome={p.icone} size={34} />
        </div>
      )}
      <p className={`mt-4 text-xl font-extrabold uppercase ${cor.titulo}`}>{p.nome}</p>
      {p.slogan && <p className="mt-3 text-2xl font-extrabold leading-snug text-slate-900">{p.slogan}</p>}
      {p.descricao && <p className="mt-3 text-lg leading-relaxed text-slate-700">{p.descricao}</p>}
    </div>
  )
}

/** Até 3 banners verticais (9:16) do anunciante, passando sozinhos a cada 5 s, na altura da tela. */
function AnuncioBanners({ p, alturaVertical }) {
  const banners = p.banners?.length ? p.banners : p.banner_url ? [p.banner_url] : []
  const [i, setI] = useState(0)
  useEffect(() => {
    if (banners.length < 2) return
    const t = setInterval(() => setI((n) => (n + 1) % banners.length), 5000)
    return () => clearInterval(t)
  }, [banners.length])
  if (!banners.length) return <Aviso texto={p.nome || 'Banner do anunciante'} />
  return (
    <div className="relative mx-auto aspect-[9/16] max-w-full overflow-hidden rounded-2xl bg-slate-200 shadow-md" style={alturaVertical ? { height: alturaVertical } : ALTURA_VERTICAL}>
      <img key={i} src={banners[i % banners.length]} alt={p.nome} className="h-full w-full object-cover animate-fade-up" />
      {banners.length > 1 && (
        <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1.5">
          {banners.map((_, n) => (
            <span key={n} className={`h-2 rounded-full ${n === i % banners.length ? 'w-5 bg-white' : 'w-2 bg-white/60'}`} />
          ))}
        </div>
      )}
    </div>
  )
}

/* ---------- vários vídeos por anunciante ---------- */

/** Vídeos do anunciante: a lista do cadastro (ou o vídeo único dos cadastros antigos). */
export function videosDe(p) {
  if (p?.videos?.length) return p.videos
  return p?.video_url ? [{ id: 'v1', nome: 'Vídeo 1', url: p.video_url, vertical: p.video_vertical ?? true, segundos: null }] : []
}

/** O anunciante com um dos vídeos dele no lugar do vídeo principal (o escolhido; sem escolha, o primeiro). */
export function comVideo(p, videoId) {
  if (!p || p.tipo !== 'video') return p
  const lista = videosDe(p)
  const v = lista.find((x) => x.id === videoId) ?? lista[0]
  return v ? { ...p, video_url: v.url, video_vertical: v.vertical, videoEscolhido: v } : p
}

/** "1:05", "42 s" */
export const fmtDuracao = (s) => (!s ? '' : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${Math.round(s)} s`)

/** A peça do anúncio, conforme o tipo cadastrado. */
export function PecaAnuncio({ p, comSom = false, tocar = true, aoTerminarVideo, aoDuracao, alturaVertical }) {
  if (!p) return <Aviso texto="Espaço publicitário disponível" />
  if (p.tipo === 'video' && ehArquivoVideo(p.video_url))
    return <VideoArquivo key={p.video_url} url={p.video_url} vertical={p.video_vertical} comSom={comSom} tocar={tocar} aoTerminar={aoTerminarVideo} aoDuracao={aoDuracao} alturaVertical={alturaVertical} />
  if (p.tipo === 'video')
    return <VideoYouTube key={p.video_url} url={p.video_url} vertical={p.video_vertical} comSom={comSom} tocar={tocar} aoTerminar={aoTerminarVideo} aoDuracao={aoDuracao} alturaVertical={alturaVertical} />
  if (p.tipo === 'banners') return <AnuncioBanners p={p} alturaVertical={alturaVertical} />
  if (p.tipo === 'automatico') {
    const L = LAYOUT_COMPONENTE[p.layout] ?? LayoutOferta
    return <L p={p} />
  }
  return <AnuncioSimples p={p} />
}

/* ---------- espaços e rodízio ---------- */

export const ESPACOS = [
  { id: 'anuncio_pergunta', nome: 'Antes de responder', texto: 'Vídeo ou banners depois de "Vou participar".' },
  { id: 'anuncio_resultado', nome: 'Depois de responder', texto: 'Vídeo ou banners depois de "Confira sua resposta".' },
  { id: 'banner_inicio', nome: 'Banner home', texto: 'O banner da tela inicial do app.' },
  { id: 'banner_espera', nome: 'Banner das telas de espera', texto: 'A faixa embaixo das telas de espera e do resultado.' },
]

/** Patrocinadores que podem aparecer hoje neste espaço (marcados no espaço e dentro do período). */
export function patrocinadoresDoEspaco(lista, espaco) {
  const hoje = hojeSP()
  // nas outras posições só entra quem tem banner horizontal (ou os anúncios antigos, montados pelo app)
  const temBanner = (p) => p.banners_horizontais?.length || p.banner_url || p.tipo === 'simples' || p.tipo === 'automatico'
  return lista.filter(
    (p) =>
      p.ativo !== false &&
      (!p.espacos || p.espacos.includes(espaco)) &&
      (!p.inicio || p.inicio <= hoje) &&
      (!p.fim || p.fim >= hoje) &&
      (!espaco.startsWith('banner') || temBanner(p)),
  )
}

/** Ordem do rodízio dos banners, intercalada e proporcional às vezes por dia: 3, 2 e 1 → A B A C B A. */
export function sequenciaPonderada(lista) {
  const ordenada = [...lista].sort((a, b) => String(a.id).localeCompare(String(b.id)))
  const peso = (p) => p.vezes_dia || 1
  const total = ordenada.reduce((t, p) => t + peso(p), 0)
  const credito = new Map(ordenada.map((p) => [p.id, 0]))
  const seq = []
  for (let n = 0; n < total; n++) {
    let melhor = null
    for (const p of ordenada) {
      credito.set(p.id, credito.get(p.id) + peso(p))
      if (!melhor || credito.get(p.id) > credito.get(melhor.id)) melhor = p
    }
    credito.set(melhor.id, credito.get(melhor.id) - total)
    seq.push(melhor)
  }
  return seq
}

/* ---------- banner rotativo ---------- */

/** Endereço para onde o banner leva ao tocar: site, Instagram ou WhatsApp do patrocinador. */
function linkDoPatrocinador(p) {
  if (p.site) return /^https?:\/\//.test(p.site) ? p.site : `https://${p.site}`
  if (p.instagram) return `https://instagram.com/${p.instagram.replace(/^@/, '')}`
  const zap = (p.whatsapp ?? '').replace(/\D/g, '')
  if (zap.length >= 10) return `https://wa.me/${zap.length <= 11 ? '55' + zap : zap}`
  return null
}

function SlideBanner({ p, volta = 0 }) {
  const artes = p.banners_horizontais?.length ? p.banners_horizontais : p.banner_url ? [p.banner_url] : []
  if (artes.length) return <img src={artes[volta % artes.length]} alt={p.nome} className="h-full w-full object-cover" />
  const cor = p.cor_primaria || '#363c80'
  const texto = sobre(cor)
  const destaque = p.promo_titulo || p.slogan || p.descricao || (p.tipo === 'video' ? 'Assista ao nosso vídeo no quiz!' : '')
  const yt = p.tipo === 'video' ? youtubeId(p.video_url) : null
  const foto = p.imagens?.[0] || (yt ? `https://i.ytimg.com/vi/${yt}/mqdefault.jpg` : null)
  return (
    <div className="flex h-full items-center gap-3 px-4" style={{ background: cor, color: texto }}>
      {p.tipo === 'automatico' || p.logo_url ? (
        <Logo p={p} tamanho="h-16 w-16" className="shrink-0 shadow-sm" />
      ) : (
        <div className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-white text-marca-700 shadow-sm">
          <Icone nome={p.icone} size={32} />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold uppercase tracking-wide opacity-80">{p.nome}</p>
        <p className="mt-0.5 line-clamp-2 text-lg font-extrabold leading-snug">{destaque}</p>
        {p.preco && <p className="mt-0.5 text-xl font-black">{p.preco}</p>}
      </div>
      {foto && <img src={foto} alt="" className="h-20 w-24 shrink-0 rounded-xl object-cover shadow-sm" />}
    </div>
  )
}

/** Prévia do banner no painel (como aparece no app). */
export function PreviaBanner({ p, className = 'aspect-video w-full' }) {
  return (
    <div className={`overflow-hidden rounded-2xl shadow-sm ring-1 ring-slate-200 ${className}`}>
      <SlideBanner p={p} />
    </div>
  )
}

const TROCA_BANNER_MS = 6000

/**
 * Banner que passa pelos patrocinadores do espaço no rodízio com peso. A troca segue o relógio do servidor,
 * então todos os ouvintes veem o mesmo patrocinador ao mesmo tempo. Tocar abre o site/Instagram/WhatsApp.
 */
export function BannerPatrocinadores({ patrocinadores, espaco = 'banner_inicio', className = '', style, mostrarSelo = true }) {
  const seq = sequenciaPonderada(patrocinadoresDoEspaco(patrocinadores, espaco))
  const [vez, setVez] = useState(() => Math.floor(agoraServidor() / TROCA_BANNER_MS))
  useEffect(() => {
    const t = setInterval(() => setVez(Math.floor(agoraServidor() / TROCA_BANNER_MS)), 500)
    return () => clearInterval(t)
  }, [])
  // desloca a ordem dos banners de espera para não coincidir com o da tela inicial
  const total = seq.length
  const indice = total ? (vez + (espaco === 'banner_espera' ? Math.ceil(total / 2) : 0)) % total : 0
  const atual = seq[indice]
  useEffect(() => {
    if (atual && document.visibilityState === 'visible') contarExibicao(atual.id, espaco)
  }, [atual?.id, vez, espaco])
  if (!atual) return null
  const link = linkDoPatrocinador(atual)
  const Caixa = link ? 'a' : 'div'
  const unicos = [...new Map(seq.map((p) => [p.id, p])).values()]
  return (
    <div className={`relative overflow-hidden ${className}`} style={style}>
      <Caixa {...(link ? { href: link, target: '_blank', rel: 'noreferrer' } : {})} className="block h-full">
        <div key={`${atual.id}-${vez}`} className="h-full animate-fade-up">
          <SlideBanner p={atual} volta={total ? Math.floor(vez / total) : 0} />
        </div>
      </Caixa>
      {mostrarSelo && <span className="absolute right-2 top-2 rounded-full bg-black/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">Patrocínio</span>}
      {unicos.length > 1 && (
        <div className="pointer-events-none absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1.5">
          {unicos.map((p) => (
            <span key={p.id} className={`h-2 rounded-full transition-all ${p.id === atual.id ? 'w-5 bg-white' : 'w-2 bg-white/50'}`} />
          ))}
        </div>
      )}
    </div>
  )
}
