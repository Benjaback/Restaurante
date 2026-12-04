-- ════════════════════════════════════════════════════════════════════════════
-- Auth: perfil automático + funciones para saber quién es el usuario actual.
-- Reemplaza token_required / rol_required de Django.
-- ════════════════════════════════════════════════════════════════════════════

-- Crea el perfil cuando alguien se registra en Supabase Auth
create or replace function public.crear_perfil_usuario()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.perfiles (id, username, email)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'username', ''), split_part(new.email, '@', 1)),
    new.email
  );
  return new;
end;
$$;

create trigger al_crear_usuario
  after insert on auth.users
  for each row execute function public.crear_perfil_usuario();

-- Mantiene el email del perfil igual al de Auth
create or replace function public.sincronizar_email_perfil()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.perfiles set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger al_cambiar_email_usuario
  after update of email on auth.users
  for each row execute function public.sincronizar_email_perfil();

-- ─── Helpers de permisos ────────────────────────────────────────────────────
-- security definer: leen empleados/roles sin pasar por RLS (evita recursión).

create or replace function public.es_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select is_superuser from public.perfiles where id = auth.uid()), false);
$$;

-- Empleado activo vinculado al usuario actual (null si no es empleado)
create or replace function public.mi_empleado_id()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select e.id from public.empleados e where e.user_id = auth.uid() and e.activo;
$$;

create or replace function public.mi_rol()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select r.nombre
  from public.empleados e
  join public.roles r on r.id = e.rol_id
  where e.user_id = auth.uid() and e.activo;
$$;

-- Empleado activo o superusuario
create or replace function public.es_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.es_admin() or public.mi_rol() is not null;
$$;

create or replace function public.tiene_rol(roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.es_admin() or coalesce(public.mi_rol() = any (roles), false);
$$;
