-- =====================================================================
-- Pergunta da Hora — vários vídeos por anunciante e vídeo sem limite de tempo
-- - Cada anunciante pode ter vários vídeos. Na grade, cada inserção escolhe um vídeo ou fica em "aleatório"
--   (o servidor sorteia quando a pergunta entra no ar; o mesmo vídeo para todos os ouvintes).
-- - O vídeo toca inteiro, no tamanho em que foi enviado. A duração de cada vídeo fica guardada no cadastro
--   (lida do arquivo ou do YouTube) e serve para todos os celulares abrirem a pergunta ao mesmo tempo.
-- - "Inserção de 15 s / 30 s" continua valendo só para o espaço na grade: dois de 15 s dividem a posição,
--   um de 30 s ocupa a posição inteira.
-- Precisa do 020. Como usar: Supabase → SQL Editor → New query → cole este arquivo → Run.
-- Pode ser rodado mais de uma vez.
-- =====================================================================

-- Vídeos do anunciante: [{ "id", "nome", "url", "vertical", "segundos" }]
alter table public.patrocinadores add column if not exists videos jsonb not null default '[]'::jsonb;
alter table public.patrocinadores drop constraint if exists patrocinadores_videos_lista;
alter table public.patrocinadores add constraint patrocinadores_videos_lista check (jsonb_typeof(videos) = 'array' and jsonb_array_length(videos) <= 20);
-- a duração do cadastro antigo (limitada a 120 s) passa a valer só para o espaço na grade (15 ou 30)
alter table public.patrocinadores drop constraint if exists patrocinadores_duracao_segundos_check;

-- Anunciante que já tinha um vídeo: vira o "Vídeo 1" da lista
update public.patrocinadores
set videos = jsonb_build_array(jsonb_build_object('id', 'v1', 'nome', 'Vídeo 1', 'url', video_url, 'vertical', coalesce(video_vertical, true), 'segundos', null))
where videos = '[]'::jsonb and coalesce(video_url, '') <> '';

alter table public.grade_insercoes
  add column if not exists video_id text,          -- vídeo escolhido para a inserção (vazio = aleatório)
  add column if not exists video_veiculado text;   -- vídeo que foi ao ar

alter table public.rodadas
  add column if not exists video_pergunta text,
  add column if not exists video_pergunta2 text,
  add column if not exists video_resultado text,
  add column if not exists video_resultado2 text,
  add column if not exists segundos_anuncio_pergunta int;

-- Vídeo do anunciante para esta vez: o escolhido (se ainda existir na lista) ou um sorteado
create or replace function public.escolher_video(p_patrocinador uuid, p_video text default null)
returns text language sql volatile security definer set search_path = public
as $$
  select coalesce(
    (select v ->> 'id' from patrocinadores p, jsonb_array_elements(p.videos) v where p.id = p_patrocinador and v ->> 'id' = p_video),
    (select v ->> 'id' from patrocinadores p, jsonb_array_elements(p.videos) v where p.id = p_patrocinador order by random() limit 1)
  )
$$;

-- Quanto tempo dura o anúncio: o vídeo inteiro (duração guardada no cadastro); sem vídeo ou sem duração, 15 ou 30 s
create or replace function public.segundos_do_anuncio(p_patrocinador uuid, p_video text)
returns int language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select ceil((v ->> 'segundos')::numeric)::int from patrocinadores p, jsonb_array_elements(p.videos) v
     where p.id = p_patrocinador and v ->> 'id' = p_video and (v ->> 'segundos') ~ '^\d+(\.\d+)?$'),
    duracao_anuncio(p_patrocinador))
$$;

-- Ao entrar no ar: anúncios da grade (até 2 em cada momento) e o vídeo de cada um
create or replace function public.escolher_patrocinio_da_rodada()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_dia date;
  v_h text;
  v_pos text;
  v_ids uuid[];
  v_videos text[];
  v_video text;
  g record;
  v_seg int;
begin
  if new.status = 'no_ar' and (old.status is distinct from 'no_ar' or new.no_ar_em is distinct from old.no_ar_em) then
    new.patrocinador_pergunta2 := null;
    new.patrocinador_resultado2 := null;
    new.video_pergunta2 := null;
    new.video_resultado2 := null;
    if new.patrocinador_fixo is not null then
      new.patrocinador_pergunta := new.patrocinador_fixo;
      new.patrocinador_resultado := new.patrocinador_fixo;
      new.video_pergunta := escolher_video(new.patrocinador_fixo);
      new.video_resultado := escolher_video(new.patrocinador_fixo);
    else
      v_dia := coalesce(new.data, hoje_sp());
      v_h := horario_da_grade(new.horario);
      new.patrocinador_pergunta := null;
      new.patrocinador_resultado := null;
      new.video_pergunta := null;
      new.video_resultado := null;
      if v_h is not null then
        -- dia ainda sem programação: programa as vagas antes
        if not exists (select 1 from grade_insercoes where data = v_dia) then
          perform programar_grade(v_dia, v_dia);
        end if;
        foreach v_pos in array array['antes', 'depois'] loop
          v_ids := '{}';
          v_videos := '{}';
          v_seg := 0;
          for g in
            select x.id, x.patrocinador_id, x.video_id from grade_insercoes x join patrocinadores p on p.id = x.patrocinador_id
            where x.data = v_dia and x.horario = v_h and x.posicao = v_pos and patrocinador_circula_em(p, v_dia)
            order by x.parte
          loop
            -- espaço na grade: dois de 15 s ou um de 30 s (se a inserção mudou depois de programada, o que passa fica de fora)
            continue when v_seg + duracao_anuncio(g.patrocinador_id) > 30;
            v_seg := v_seg + duracao_anuncio(g.patrocinador_id);
            v_video := escolher_video(g.patrocinador_id, g.video_id);
            v_ids := v_ids || g.patrocinador_id;
            v_videos := v_videos || v_video;
            update grade_insercoes set veiculada_em = now(), video_veiculado = v_video where id = g.id;
          end loop;
          if v_pos = 'antes' then
            new.patrocinador_pergunta := v_ids[1];
            new.patrocinador_pergunta2 := v_ids[2];
            new.video_pergunta := v_videos[1];
            new.video_pergunta2 := v_videos[2];
          else
            new.patrocinador_resultado := v_ids[1];
            new.patrocinador_resultado2 := v_ids[2];
            new.video_resultado := v_videos[1];
            new.video_resultado2 := v_videos[2];
          end if;
        end loop;
      end if;
    end if;
    -- tempo dos anúncios antes da pergunta (os vídeos inteiros)
    new.segundos_anuncio_pergunta := coalesce(segundos_do_anuncio(new.patrocinador_pergunta, new.video_pergunta), 0)
                                   + coalesce(segundos_do_anuncio(new.patrocinador_pergunta2, new.video_pergunta2), 0);
    perform contar_rodada_patrocinio(new.patrocinador_pergunta, 'anuncio_pergunta');
    perform contar_rodada_patrocinio(new.patrocinador_pergunta2, 'anuncio_pergunta');
    perform contar_rodada_patrocinio(new.patrocinador_resultado, 'anuncio_resultado');
    perform contar_rodada_patrocinio(new.patrocinador_resultado2, 'anuncio_resultado');
  end if;
  return new;
end
$$;

-- Quem entrou a tempo tem prazo para ver os anúncios (do tamanho dos vídeos) e abrir a pergunta
create or replace function public.prazo_entrada()
returns interval language sql stable security definer set search_path = public
as $$
  select make_interval(secs => greatest(50, coalesce((
    select max(segundos_anuncio_pergunta) from rodadas
    where status = 'no_ar' or no_ar_em > now() - interval '30 minutes'), 0) + 25))
$$;

-- Admin: coloca um patrocinador numa parte da posição (ou deixa vaga), com o vídeo escolhido (vazio = aleatório)
drop function if exists public.grade_definir(date, text, text, uuid, smallint);
create or replace function public.grade_definir(p_data date, p_horario text, p_posicao text, p_patrocinador uuid,
                                                p_parte smallint default 1, p_video text default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not eh_admin() then
    raise exception 'acesso_negado';
  end if;
  if horario_passou(p_data, p_horario) then
    raise exception 'horario_passado';
  end if;
  if exists (select 1 from grade_insercoes where data = p_data and horario = p_horario and posicao = p_posicao and parte = p_parte and origem = 'fixo') then
    raise exception 'posicao_fixa';
  end if;
  delete from grade_insercoes where data = p_data and horario = p_horario and posicao = p_posicao and parte = p_parte;
  if p_patrocinador is null then
    return;
  end if;
  if duracao_anuncio(p_patrocinador) = 30 then
    if exists (select 1 from grade_insercoes where data = p_data and horario = p_horario and posicao = p_posicao) then
      raise exception 'sem_espaco_na_posicao';
    end if;
    p_parte := 1;
  end if;
  insert into grade_insercoes (data, horario, posicao, parte, patrocinador_id, origem, video_id)
  values (p_data, p_horario, p_posicao, p_parte, p_patrocinador, 'manual', nullif(p_video, ''));
  perform conferir_posicao(p_data, p_horario, p_posicao);
end
$$;

-- Admin: escolhe o vídeo de uma inserção (vale também para as fixas). Vazio = aleatório.
create or replace function public.grade_escolher_video(p_id uuid, p_video text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v grade_insercoes;
begin
  if not eh_admin() then
    raise exception 'acesso_negado';
  end if;
  select * into v from grade_insercoes where id = p_id;
  if v.id is null then
    raise exception 'insercao_nao_encontrada';
  end if;
  if horario_passou(v.data, v.horario) then
    raise exception 'horario_passado';
  end if;
  update grade_insercoes set video_id = nullif(p_video, ''), atualizado_em = now() where id = p_id;
end
$$;

-- Relatório de inserções, com o vídeo (o que foi ao ar; nas futuras, o escolhido)
drop function if exists public.relatorio_insercoes(date, date, uuid);
create or replace function public.relatorio_insercoes(p_de date, p_ate date, p_patrocinador uuid default null)
returns table (data date, horario text, posicao text, parte smallint, segundos int, origem text, patrocinador_id uuid, nome text,
               situacao text, video text)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not eh_admin() then
    raise exception 'acesso_negado';
  end if;
  return query
  select g.data, g.horario, g.posicao, g.parte, duracao_anuncio(g.patrocinador_id), g.origem, g.patrocinador_id, p.nome,
         case when g.veiculada_em is not null then 'veiculada'
              when ((g.data + g.horario::time) at time zone 'America/Sao_Paulo') + interval '30 minutes' < now() then 'nao_veiculada'
              else 'programada' end,
         (select v ->> 'nome' from jsonb_array_elements(p.videos) v where v ->> 'id' = coalesce(g.video_veiculado, g.video_id))
  from grade_insercoes g join patrocinadores p on p.id = g.patrocinador_id
  where g.data between p_de and p_ate and (p_patrocinador is null or g.patrocinador_id = p_patrocinador)
  order by g.data, g.horario, g.posicao, g.parte;
end
$$;

revoke all on function public.escolher_video(uuid, text), public.segundos_do_anuncio(uuid, text) from anon, authenticated, public;
revoke all on function public.grade_definir(date, text, text, uuid, smallint, text), public.grade_escolher_video(uuid, text),
  public.relatorio_insercoes(date, date, uuid) from anon, public;
grant execute on function public.grade_definir(date, text, text, uuid, smallint, text), public.grade_escolher_video(uuid, text),
  public.relatorio_insercoes(date, date, uuid) to authenticated;

notify pgrst, 'reload schema';

select 'OK: vários vídeos por anunciante, escolha do vídeo na grade e vídeo sem limite de tempo' as resultado;
