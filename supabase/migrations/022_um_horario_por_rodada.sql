-- =====================================================================
-- Pergunta da Hora — uma pergunta por horário
-- Não deixa agendar duas perguntas no mesmo dia e no mesmo horário da grade (9h, 9h30, 10h…),
-- nem com horários que se cruzam. Vale para o cadastro novo e para a mudança de dia/horário.
-- Perguntas que já estão duplicadas continuam como estão (aparecem no fim deste arquivo); para
-- corrigir, mude o horário de uma delas no painel.
-- Precisa do 019. Como usar: Supabase → SQL Editor → New query → cole este arquivo → Run.
-- Pode ser rodado mais de uma vez.
-- =====================================================================

-- Outra pergunta já ocupa este dia e horário? (mesmo horário da grade ou horários que se cruzam)
create or replace function public.rodada_em_conflito(p_id uuid, p_data date, p_horario text, p_fim text)
returns uuid language sql stable security definer set search_path = public
as $$
  select r.id from rodadas r
  where p_data is not null and r.data = p_data and r.id <> coalesce(p_id, '00000000-0000-0000-0000-000000000000'::uuid)
    and (
      (horario_da_grade(r.horario) is not null and horario_da_grade(r.horario) = horario_da_grade(p_horario))
      or (r.horario::time < coalesce(p_fim::time, p_horario::time + interval '1 second')
          and p_horario::time < coalesce(r.horario_fim::time, r.horario::time + interval '1 second'))
    )
  order by r.horario
  limit 1
$$;

create or replace function public.conferir_horario_rodada()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_outra rodadas;
begin
  -- só confere quando muda o dia ou o horário (mudar a situação da pergunta não passa por aqui)
  if tg_op = 'UPDATE' and new.data is not distinct from old.data and new.horario is not distinct from old.horario
     and new.horario_fim is not distinct from old.horario_fim then
    return new;
  end if;
  select * into v_outra from rodadas where id = rodada_em_conflito(new.id, new.data, new.horario, new.horario_fim);
  if v_outra.id is not null then
    raise exception 'horario_ocupado: já existe a % neste dia (às %)', v_outra.titulo, left(v_outra.horario, 5);
  end if;
  return new;
end
$$;

drop trigger if exists conferir_horario on public.rodadas;
create trigger conferir_horario
before insert or update on public.rodadas
for each row execute function public.conferir_horario_rodada();

revoke all on function public.rodada_em_conflito(uuid, date, text, text), public.conferir_horario_rodada() from anon, authenticated, public;

notify pgrst, 'reload schema';

-- Perguntas que já estavam no mesmo horário (para corrigir no painel)
select r.data, left(r.horario, 5) as horario, r.titulo, 'mesmo horário de outra pergunta' as aviso
from rodadas r
where rodada_em_conflito(r.id, r.data, r.horario, r.horario_fim) is not null
order by r.data, r.horario;

select 'OK: uma pergunta por horário' as resultado;
