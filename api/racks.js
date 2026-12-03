// RAV Rack Builder · datos compartidos (Vercel + Upstash Redis)
// GET  /api/racks[?since=rev] -> {rev, changed, racks, meta}
// PUT  /api/racks  {upserts:[rack], deletes:[id], meta}  -> {rev}
const BASE = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const P = process.env.RB_PREFIX || 'rb';
const K = {racks: P + ':racks', meta: P + ':meta', rev: P + ':rev'};

async function redis(cmds){
  const r = await fetch(BASE.replace(/\/$/, '') + '/pipeline', {
    method: 'POST', headers: {Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json'}, body: JSON.stringify(cmds)
  });
  if(!r.ok) throw new Error('Redis HTTP ' + r.status);
  const out = await r.json();
  return out.map(x=>{ if(x.error) throw new Error(x.error); return x.result; });
}
const parse = s=>{ try{ return JSON.parse(s); }catch(e){ return null; } };

module.exports = async (req, res)=>{
  res.setHeader('Cache-Control', 'no-store');
  if(!BASE || !TOKEN){ res.status(503).json({error: 'Falta conectar la base de datos (Upstash Redis) al proyecto en Vercel.'}); return; }
  try{
    if(req.method === 'GET'){
      const since = req.query && req.query.since != null ? parseInt(req.query.since, 10) : null;
      const [rv] = await redis([['GET', K.rev]]); const rev = parseInt(rv || '0', 10);
      if(since != null && !isNaN(since) && since === rev){ res.status(200).json({rev, changed: false}); return; }
      const [h, m] = await redis([['HGETALL', K.racks], ['GET', K.meta]]);
      const racks = []; if(Array.isArray(h)) for(let i = 0; i < h.length; i += 2){ const v = parse(h[i + 1]); if(v) racks.push(v); }
      else if(h && typeof h === 'object') Object.values(h).forEach(v=>{ const p = parse(v); if(p) racks.push(p); });
      res.status(200).json({rev, changed: true, racks, meta: m ? parse(m) : null}); return;
    }
    if(req.method === 'PUT' || req.method === 'POST'){
      let b = req.body; if(typeof b === 'string') b = parse(b); b = b || {};
      const cmds = [];
      (Array.isArray(b.upserts) ? b.upserts : []).forEach(r=>{ if(r && r.id) cmds.push(['HSET', K.racks, String(r.id), JSON.stringify(r)]); });
      const del = (Array.isArray(b.deletes) ? b.deletes : []).map(String); if(del.length) cmds.push(['HDEL', K.racks, ...del]);
      if(b.meta) cmds.push(['SET', K.meta, JSON.stringify(b.meta)]);
      cmds.push(['INCR', K.rev]);
      const out = await redis(cmds);
      res.status(200).json({rev: out[out.length - 1]}); return;
    }
    res.setHeader('Allow', 'GET, PUT, POST'); res.status(405).json({error: 'Método no permitido'});
  }catch(e){ res.status(500).json({error: String(e && e.message || e)}); }
};
