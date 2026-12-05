-- =====================================================================
-- Quiz Premiado — a pergunta abre quando o vídeo do anúncio termina
-- Cada ouvinte recebe a pergunta assim que o anúncio dele acaba (o vídeo inteiro, sem tela de espera).
-- O prazo para abrir a pergunta depois do fim da entrada fica mais folgado, para quem entrou no último
-- segundo, com vídeo longo ou internet lenta, não perder a pergunta.
-- Precisa do 021. Como usar: Supabase → SQL Editor → New query → cole este arquivo → Run.
-- Pode ser rodado mais de uma vez.
-- =====================================================================

create or replace function public.prazo_entrada()
returns interval language sql stable security definer set search_path = public
as $$
  select make_interval(secs => greatest(90, coalesce((
    select max(segundos_anuncio_pergunta) from rodadas
    where status = 'no_ar' or no_ar_em > now() - interval '30 minutes'), 0) + 60))
$$;

notify pgrst, 'reload schema';

select 'OK: a pergunta abre quando o vídeo termina' as resultado;
