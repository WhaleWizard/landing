import type { Env } from '../../_lib/types';
import { hasValidAdminSession } from '../../_lib/admin-session';
import { boundedMultipart } from '../../_lib/bounded-multipart';
import { buildSafeName, validateUpload, validateMagicBytes } from './upload';

const headers = { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer' };
const fail = (status:number,error:string) => Response.json({success:false,error},{status,headers});
const requireSession = async (request: Request,env: Env) => {
  try { return await hasValidAdminSession(request,env) ? null : fail(401,'Войдите в админку заново.'); }
  catch { return fail(503,'Служба авторизации временно недоступна.'); }
};
const BUCKET_UNAVAILABLE = 'Закрытое хранилище договоров не настроено. Файл не отправлен в публичную медиатеку.';
const TYPES = new Set(['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/jpeg','image/png','image/webp','image/gif','image/avif']);

export const onRequestPost: PagesFunction<Env> = async ({request,env}) => {
  const denied=await requireSession(request,env); if(denied) return denied;
  if (!env.PRIVATE_DOCUMENTS || env.PRIVATE_DOCUMENTS === env.BUCKET) return fail(503,BUCKET_UNAVAILABLE);
  const form = await boundedMultipart(request,16*1024*1024);
  if (typeof form === 'number') return fail(form,'Неверный формат или размер договора.');
  const file=form.get('file');
  if (!file || typeof file==='string' || !TYPES.has(file.type)) return fail(400,'Поддерживаются PDF, DOCX и изображения JPG/PNG/WebP/GIF/AVIF.');
  const {ext,safeName}=buildSafeName(file.name);
  const invalid=validateUpload(file,ext) || await validateMagicBytes(file,file.type);
  if(invalid) return fail(400,invalid);
  const id=crypto.randomUUID();
  try {
    await env.PRIVATE_DOCUMENTS.put('contracts/'+id,file.stream(),{httpMetadata:{contentType:file.type,contentDisposition:'attachment; filename="'+safeName+'"',cacheControl:'private, no-store'}});
    return Response.json({success:true,url:'/api/admin/contract-document?id='+id},{headers});
  } catch {return fail(503,'Закрытое хранилище временно недоступно.');}
};

export const onRequestGet: PagesFunction<Env> = async ({request,env}) => {
  const denied=await requireSession(request,env); if(denied) return denied;
  if (!env.PRIVATE_DOCUMENTS || env.PRIVATE_DOCUMENTS === env.BUCKET) return fail(503,BUCKET_UNAVAILABLE);
  const id = new URL(request.url).searchParams.get('id') || '';
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return fail(404,'Документ не найден.');
  try {
    const object = await env.PRIVATE_DOCUMENTS.get('contracts/'+id);
    if(!object) return fail(404,'Документ не найден.');
    return new Response(object.body,{headers:{...headers,'Content-Type':object.httpMetadata?.contentType || 'application/octet-stream','Content-Disposition':object.httpMetadata?.contentDisposition || 'attachment','Content-Security-Policy':"default-src 'none'; sandbox"}});
  } catch { return fail(503,'Закрытое хранилище временно недоступно.'); }
};
