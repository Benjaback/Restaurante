-- ════════════════════════════════════════════════════════════════════════════
-- Storage para las imágenes de platos (reemplaza /api/upload-imagen/ y media/)
-- ════════════════════════════════════════════════════════════════════════════

-- Bucket público de lectura, solo imágenes, máximo 5 MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('platos', 'platos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy platos_imagenes_subir on storage.objects
  for insert to authenticated
  with check (bucket_id = 'platos' and public.tiene_rol(array['Gerente', 'Cocinero']));

create policy platos_imagenes_editar on storage.objects
  for update to authenticated
  using (bucket_id = 'platos' and public.tiene_rol(array['Gerente', 'Cocinero']));

create policy platos_imagenes_borrar on storage.objects
  for delete to authenticated
  using (bucket_id = 'platos' and public.tiene_rol(array['Gerente', 'Cocinero']));


-- ════════════════════════════════════════════════════════════════════════════
-- Roles base que usa el panel (AdminLayout.jsx). Si importás los datos de
-- MySQL, el script de exportación los reemplaza con los tuyos.
-- ════════════════════════════════════════════════════════════════════════════
insert into public.roles (nombre, descripcion) values
  ('Gerente',  'Acceso completo al panel'),
  ('Cajero',   'Caja, pedidos y reservas'),
  ('Mesero',   'Pedidos y mesas'),
  ('Cocinero', 'Menú, productos y elaboración')
on conflict (nombre) do nothing;
