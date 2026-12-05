-- =====================================================================
-- Pergunta da Hora — agendador à prova de falhas
-- Problema: o agendador fazia tudo de uma vez (fechar a pergunta anterior, escolher os anúncios e abrir a
-- próxima). Se uma parte desse erro, nada era gravado: a pergunta anterior ficava "no ar" (o ouvinte via
-- "você já respondeu"), a seguinte era pulada e o aviso no celular não saía.
-- Correção:
-- - cada passo é independente: fechar, pular e abrir não dependem um do outro;
-- - se a escolha dos anúncios der erro, a pergunta entra no ar mesmo assim, sem anúncio;
-- - os erros ficam guardados e aparecem no Painel Admin → Ao vivo → "Diagnóstico do agendamento",
--   junto com os últimos avisos enviados;
-- - o histórico do agendador (que roda a cada segundo) é limpo de hora em hora, para o banco não pesar.
-- Precisa do 021. Como usar: Supabase → SQL Editor → New query → cole este arquivo → Run.
-- Pode ser rodado mais de uma vez.
-- =====================================================================

-- Erros do agendador (só o admin vê)
create table if not exists public.agendamento_erros (
  id bigint generated always as identity primary key,
  em timestamptz not null default now(),
  rodada_id uuid references public.rodadas (id) on delete cascade,
  etapa text not null,
  mensagem text
);
alter table public.agendamento_erros enable row level security;
drop policy if exists "admin vê os erros do agendador" on public.agendamento_erros;
create policy "admin vê os erros do agendador" on public.agendamento_erros for select to authenticated using (public.eh_admin());
grant select on public.agendamento_erros to authenticated;

create or replace function public.registrar_erro_agendamento(p_rodada uuid, p_etapa text, p_mensagem text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  -- o agendador roda a cada segundo: o mesmo erro é guardado no máximo uma vez por minuto
  if not exists (select 1 from agendamento_erros where rodada_id is not distinct from p_rodada and etapa = p_etapa
                 and mensagem is not distinct from p_mensagem and em > now() - interval '1 minute') then
    insert into agendamento_erros (rodada_id, etapa, mensagem) values (p_rodada, p_etapa, left(p_mensagem, 500));
    delete from agendamento_erros where em < now() - interval '7 days';
  end if;
exception when others then
  raise warning 'agendador: % (%)', p_mensagem, sqlerrm;
end
$$;

-- Agendador: fecha, pula e abre, cada passo por conta própria
create or replace function public.processar_agendamento()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_agora timestamptz := now();
  v_abrir uuid;
  r record;
begin
  -- 1. Fecha as automáticas que passaram do horário de encerramento.
  --    (se o admin reabriu à mão depois do horário, quem fecha é ele)
  for r in
    select x.id from rodadas x
    where x.modo = 'automatico' and x.status = 'no_ar' and fim_da_rodada(x) <= v_agora
      and (x.no_ar_em is null or x.no_ar_em < fim_da_rodada(x))
  loop
    begin
      update rodadas set status = 'encerrada' where id = r.id;
    exception when others then
      perform registrar_erro_agendamento(r.id, 'fechar', sqlerrm);
    end;
  end loop;

  -- 2. Agendadas cuja janela já passou inteira (ex.: servidor parado) viram encerradas, sem abrir.
  for r in
    select x.id from rodadas x
    where x.modo = 'automatico' and x.status = 'agendada' and fim_da_rodada(x) <= v_agora
  loop
    begin
      update rodadas set status = 'encerrada' where id = r.id;
      perform registrar_erro_agendamento(r.id, 'pulada', 'o horário dela passou sem o agendador abrir');
    exception when others then
      perform registrar_erro_agendamento(r.id, 'pular', sqlerrm);
    end;
  end loop;

  -- 3. Abre a automática cuja janela começou (se houver mais de uma, a de início mais recente).
  select x.id into v_abrir from rodadas x
  where x.modo = 'automatico' and x.status = 'agendada'
    and inicio_da_rodada(x) <= v_agora and fim_da_rodada(x) > v_agora
  order by x.data desc, x.horario desc
  limit 1;

  if v_abrir is not null then
    begin
      update rodadas set status = 'encerrada' where status = 'no_ar' and id <> v_abrir;
      update rodadas set status = 'no_ar', no_ar_em = v_agora where id = v_abrir;
    exception when others then
      perform registrar_erro_agendamento(v_abrir, 'abrir', sqlerrm);
      -- a pergunta entra no ar mesmo assim, sem anúncio
      begin
        perform set_config('quiz.sem_patrocinio', 'on', true);
        update rodadas set status = 'encerrada' where status = 'no_ar' and id <> v_abrir;
        update rodadas set status = 'no_ar', no_ar_em = v_agora,
          patrocinador_pergunta = null, patrocinador_pergunta2 = null, patrocinador_resultado = null, patrocinador_resultado2 = null,
          video_pergunta = null, video_pergunta2 = null, video_resultado = null, video_resultado2 = null, segundos_anuncio_pergunta = 0
        where id = v_abrir;
        perform set_config('quiz.sem_patrocinio', 'off', true);
      exception when others then
        perform registrar_erro_agendamento(v_abrir, 'abrir sem anúncio', sqlerrm);
      end;
    end;
  end if;
end
$$;

revoke all on function public.processar_agendamento(), public.registrar_erro_agendamento(uuid, text, text) from anon, authenticated, public;

-- Escolha dos anúncios ao entrar no ar (a mesma do 021; respeita o "abrir sem anúncio" do agendador
-- e não conta tempo de anúncio quando não há anunciante)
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
  -- o agendador pede para abrir sem anúncios quando a escolha deu erro (a pergunta não pode deixar de entrar no ar)
  if current_setting('quiz.sem_patrocinio', true) = 'on' then
    return new;
  end if;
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
    new.segundos_anuncio_pergunta := case when new.patrocinador_pergunta is null then 0
                                          else coalesce(segundos_do_anuncio(new.patrocinador_pergunta, new.video_pergunta), 0) end
                                   + case when new.patrocinador_pergunta2 is null then 0
                                          else coalesce(segundos_do_anuncio(new.patrocinador_pergunta2, new.video_pergunta2), 0) end;
    perform contar_rodada_patrocinio(new.patrocinador_pergunta, 'anuncio_pergunta');
    perform contar_rodada_patrocinio(new.patrocinador_pergunta2, 'anuncio_pergunta');
    perform contar_rodada_patrocinio(new.patrocinador_resultado, 'anuncio_resultado');
    perform contar_rodada_patrocinio(new.patrocinador_resultado2, 'anuncio_resultado');
  end if;
  return new;
end
$$;


-- Diagnóstico (Painel Admin → Ao vivo): também mostra os erros do agendador e os últimos avisos
create or replace function public.diagnostico_agendamento()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_job json;
  v_execucoes json := '[]'::json;
  v_erros_cron int := 0;
  v_falhas json;
  v_avisos json;
  v_respostas json := '[]'::json;
begin
  if not eh_admin() then
    raise exception 'acesso_negado';
  end if;

  begin
    select json_build_object('nome', jobname, 'frequencia', schedule, 'ativo', active) into v_job
    from cron.job where jobname = 'quiz-agendamento';

    select coalesce(json_agg(x order by x.inicio desc), '[]'::json) into v_execucoes
    from (
      select d.start_time as inicio, d.status, left(d.return_message, 300) as mensagem
      from cron.job_run_details d
      where d.jobid = (select jobid from cron.job where jobname = 'quiz-agendamento')
        and d.start_time > now() - interval '1 day'
      order by d.start_time desc
      limit 5
    ) x;

    select count(*) into v_erros_cron from cron.job_run_details d
    where d.jobid = (select jobid from cron.job where jobname = 'quiz-agendamento')
      and d.status = 'failed' and d.start_time > now() - interval '1 hour';
  exception when others then
    null; -- sem pg_cron
  end;

  select coalesce(json_agg(x order by x.em desc), '[]'::json) into v_falhas
  from (
    select e.em, e.etapa, e.mensagem, r.titulo, r.data, r.horario
    from agendamento_erros e left join rodadas r on r.id = e.rodada_id
    where e.em > now() - interval '1 day'
    order by e.em desc
    limit 8
  ) x;

  select coalesce(json_agg(x order by x.criado_em desc), '[]'::json) into v_avisos
  from (
    select p.criado_em, p.motivo, p.titulo, p.enviados, p.falhas, p.concluido_em
    from push_envios p
    where p.criado_em > now() - interval '1 day'
    order by p.criado_em desc
    limit 5
  ) x;

  -- respostas da função de envio (pg_net), para ver se o aviso chega a ela
  begin
    execute $q$
      select coalesce(json_agg(x order by x.created desc), '[]'::json)
      from (select created, status_code, left(coalesce(error_msg, content::text), 200) as mensagem
            from net._http_response where created > now() - interval '1 day' order by created desc limit 5) x
    $q$ into v_respostas;
  exception when others then
    v_respostas := '[]'::json;
  end;

  return json_build_object(
    'agora_servidor', now(),
    'pg_cron', exists (select 1 from pg_extension where extname = 'pg_cron'),
    'job', v_job,
    'ultimas_execucoes', coalesce(v_execucoes, '[]'::json),
    'erros_recentes', v_erros_cron,
    'falhas_agendador', v_falhas,
    'avisos', v_avisos,
    'respostas_envio', v_respostas,
    'aviso_automatico', coalesce((select aviso_automatico from configuracoes where id = 1), true),
    'rodadas', (
      select coalesce(json_agg(json_build_object(
        'titulo', r.titulo, 'status', r.status, 'data', r.data, 'horario', r.horario, 'horario_fim', r.horario_fim,
        'abre_em', inicio_da_rodada(r), 'fecha_em', fim_da_rodada(r), 'no_ar_em', r.no_ar_em
      ) order by r.data, r.horario), '[]'::json)
      from rodadas r
      where r.modo = 'automatico' and (r.data is null or r.data >= (now() at time zone 'America/Sao_Paulo')::date - 1)
    )
  );
end
$$;

revoke all on function public.diagnostico_agendamento() from anon, public;
grant execute on function public.diagnostico_agendamento() to authenticated;

-- Limpeza do histórico do agendador (ele roda a cada segundo: são 86 mil linhas por dia)
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'quiz-limpeza') then
    perform cron.unschedule('quiz-limpeza');
  end if;
  perform cron.schedule('quiz-limpeza', '7 * * * *', $q$delete from cron.job_run_details where end_time < now() - interval '1 day'$q$);
exception when others then
  raise notice 'limpeza do histórico não agendada: %', sqlerrm;
end
$$;

-- Conserta agora o que ficou preso: fecha a pergunta que passou do horário e abre a que está no horário
select public.processar_agendamento();

notify pgrst, 'reload schema';

-- Situação agora
select
  coalesce((select 'Agendador ' || case when active then 'ATIVO' else 'PARADO' end || ', a cada ' || schedule
            from cron.job where jobname = 'quiz-agendamento'), 'ATENÇÃO: agendador não existe — rode o 009_segundos.sql') as agendador,
  (select string_agg(titulo || ' (' || left(horario, 5) || ')', ', ') from rodadas where status = 'no_ar') as no_ar_agora,
  (select count(*) from agendamento_erros where em > now() - interval '1 day') as erros_nas_ultimas_24h,
  'OK: agendador à prova de falhas' as resultado;
