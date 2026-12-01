// RAV Rack Builder · datos compartidos
// GET  /api/racks            → todos los racks + nombre del proyecto
// GET  /api/racks?since=N    → {changed:false} si nadie cambió nada desde la revisión N
// PUT  /api/racks            → {upserts:[rack], deletes:[id], meta:{name, order}}
// Usa la base Redis (Upstash) que Vercel conecta al proyecto: KV_REST_API_URL / KV_REST_API_TOKEN
// (o UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).
const BASE = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const P = process.env.RB_PREFIX || 'rb';

async function redis(cmds){
  const r = await fetch(BASE.replace(/\/$/, '') + '/pipeline', {method:'POST', headers:{Authorization:'Bearer ' + TOKEN, 'Content-Type':'application/json'}, body:JSON.stringify(cmds)});
  if(!r.ok) throw new Error('redis ' + r.status);
  const j = await r.json();
  return j.map(x=>{ if(x && x.error) throw new Error(x.error); return x ? x.result : null; });
}

module.exports = async (req, res)=>{
  res.setHeader('Cache-Control', 'no-store');
  if(!BASE || !TOKEN){ res.status(503).json({error:'Falta conectar la base de datos (Upstash Redis) al proyecto en Vercel.'}); return; }
  try{
    if(req.method === 'GET'){
      const since = req.query ? req.query.since : undefined;
      const [rev0] = await redis([['GET', P + ':rev']]); const rev = +rev0 || 0;
      if(since !== undefined && +since === rev){ res.status(200).json({rev, changed:false}); return; }
      const [h, meta] = await redis([['HGETALL', P + ':racks'], ['GET', P + ':meta']]);
      const racks = [];
      for(let i = 0; i < (h || []).length; i += 2){ try{ racks.push(JSON.parse(h[i + 1])); }catch(e){} }
      res.status(200).json({rev, changed:true, racks, meta: meta ? JSON.parse(meta) : null}); return;
    }
    if(req.method === 'PUT' || req.method === 'POST'){
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const cmds = [];
      (b.upserts || []).forEach(r=>{ if(r && r.id) cmds.push(['HSET', P + ':racks', String(r.id), JSON.stringify(r)]); });
      (b.deletes || []).forEach(id=> cmds.push(['HDEL', P + ':racks', String(id)]));
      if(b.meta) cmds.push(['SET', P + ':meta', JSON.stringify(b.meta)]);
      cmds.push(['INCR', P + ':rev']);
      const out = await redis(cmds);
      res.status(200).json({rev: out[out.length - 1]}); return;
    }
    res.status(405).json({error:'Método no permitido'});
  }catch(e){ res.status(500).json({error:String(e && e.message || e)}); }
};
