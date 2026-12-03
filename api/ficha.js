// Busca la ficha técnica de un equipo con Claude + búsqueda web.
// Necesita la variable de entorno ANTHROPIC_API_KEY en Vercel.
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

const PROMPT = q => `Buscá en internet la ficha técnica oficial del equipo "${q}" (audio, video, luces o red para shows en vivo).
Priorizá la web del fabricante y sus PDF (manual, datasheet, spec sheet).
Respondé SOLO con un objeto JSON, sin texto antes ni después, con esta forma:
{
  "brand": "marca tal como la escribe el fabricante",
  "model": "modelo exacto",
  "mount": "rack" o "loose" (loose = no va atornillado a un rack de 19"),
  "u": unidades de rack (número; 0 si es loose),
  "width_mm": ancho en mm,
  "height_mm": alto en mm,
  "depth_mm": profundidad del cuerpo detrás del panel frontal en mm (sin manijas ni conectores),
  "weight_kg": peso en kg,
  "power_w": consumo típico en watts (si solo hay máximo, usá ese),
  "category": una de "audio", "network", "power", "ups", "usb", "midi", "amp", "video", "outboard",
  "rear": [ {"type": tipo, "count": cantidad, "label": "rótulo corto como en el panel"} ] con los conectores del panel trasero,
  "source_url": "url de donde sacaste las medidas",
  "notes": "una línea en español si algún dato es aproximado o no figura"
}
Tipos válidos para "type": xlrF (XLR hembra), xlrM (XLR macho), combo, trs (plug 6,3), ethercon, rj45, usbA, usbB, usbC, din (MIDI), bnc, iec (alimentación), pcon (powerCON in), pconO (powerCON out), toslink, hdmi, rca, db25, tb (Thunderbolt), sfp, speakon.
Si un dato no aparece en ninguna fuente, estimalo y aclaralo en "notes". No inventes el modelo: si no existe, poné "model": "" y explicalo en notes.`;

function pickJSON(text){
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if(a < 0 || b <= a) return null;
  try{ return JSON.parse(text.slice(a, b + 1)); }catch(e){ return null; }
}

module.exports = async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  if(req.method !== 'POST' && req.method !== 'GET'){ res.status(405).json({error:'Método no permitido'}); return; }
  const key = process.env.ANTHROPIC_API_KEY;
  if(!key){ res.status(503).json({error:'Falta cargar ANTHROPIC_API_KEY en Vercel (Settings → Environment Variables) y volver a hacer deploy.'}); return; }
  let q = '';
  if(req.method === 'GET') q = String((req.query && req.query.q) || '');
  else { let body = req.body; if(typeof body === 'string'){ try{ body = JSON.parse(body); }catch(e){ body = {}; } } q = String((body && body.q) || ''); }
  q = q.trim().slice(0, 120);
  if(q.length < 2){ res.status(400).json({error:'Escribí marca y modelo.'}); return; }
  try{
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method:'POST',
      headers:{'content-type':'application/json', 'x-api-key':key, 'anthropic-version':'2023-06-01'},
      body: JSON.stringify({
        model: MODEL, max_tokens: 2000,
        tools: [{type:'web_search_20250305', name:'web_search', max_uses:5}],
        messages: [{role:'user', content: PROMPT(q)}]
      })
    });
    const d = await r.json();
    if(!r.ok){ res.status(502).json({error:'La IA respondió con error: ' + ((d.error && d.error.message) || r.status)}); return; }
    const text = (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    const f = pickJSON(text);
    if(!f){ res.status(502).json({error:'La IA no devolvió una ficha legible. Probá con marca y modelo más exactos.'}); return; }
    if(!f.model){ res.status(404).json({error: f.notes || 'No encontré ese modelo.'}); return; }
    res.status(200).json({ficha: f});
  }catch(e){
    res.status(500).json({error:'No se pudo consultar la IA: ' + (e && e.message || e)});
  }
};
