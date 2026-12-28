-- Proteção dos documentos assinados (req. 146): os arquivos que já receberam assinatura e as
-- versões em PDF registradas (pasta assinados/) não podem ser apagados do armazenamento,
-- nem pelo editor do documento em tramitação. O registro das versões e das assinaturas já é
-- imutável (sem insert/update/delete direto); aqui fecha-se o arquivo em si.

drop policy "protocolo: editor remove de documento em tramitação" on storage.objects;
create policy "protocolo: editor remove de documento em tramitação" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'protocolo'
    and coalesce((storage.foldername(name))[3], '') <> 'assinados'
    and not exists (
      select 1 from public.anexos a join public.pdf_versoes v on v.anexo_id = a.id
      where a.caminho = storage.objects.name
    )
    and exists (
      select 1 from public.documentos d
      where d.orgao_id::text = (storage.foldername(name))[1]
        and d.id::text = (storage.foldername(name))[2]
        and d.publicado_em is null and d.arquivado_em is null
        and public.pode_editar(d.orgao_id)
        and public.pode_ver_documento(d.id)
    )
  );
