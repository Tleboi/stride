// Vercel serverless function (Node 18+)
// POST -> { lat, lng, accuracy, consent: true } => { deliverable, zone, distanceKm }

// Approximate delivery boundary; adjust the radius to match the actual Winneba service area.
const WINNEBA = { name: 'Winneba', lat: 5.3517, lng: -0.6230, radiusKm: 8 };
const RETENTION_SECONDS = 90 * 24 * 60 * 60;

const km = (a, b, c, d) => {
  const r = Math.PI / 180, dLat = (c - a) * r, dLng = (d - b) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

const round3 = (n) => Math.round(n * 1000) / 1000;

async function save(rec) {
  const url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('Location storage is not configured');

  const key = 'loc:' + rec.at + ':' + Math.random().toString(36).slice(2, 8);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(['SET', key, JSON.stringify(rec), 'EX', RETENTION_SECONDS]),
  });
  if (!response.ok) throw new Error('Location storage request failed');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const { lat, lng, accuracy } = b;
  if (b.consent !== true || typeof lat !== 'number' || !Number.isFinite(lat) ||
      typeof lng !== 'number' || !Number.isFinite(lng) ||
      Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: 'A valid, consented location is required' });
  }

  const distance = km(lat, lng, WINNEBA.lat, WINNEBA.lng);
  const deliverable = distance <= WINNEBA.radiusKm;

  try {
    await save({
      at: Date.now(),
      lat: round3(lat),
      lng: round3(lng),
      accuracy_m: typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0
        ? Math.round(accuracy)
        : null,
      zone: WINNEBA.name,
      deliverable,
    });
  } catch (error) {
    console.error('Could not save consented delivery-area location:', error.message);
    return res.status(503).json({ error: 'Location could not be saved' });
  }

  return res.status(200).json({
    deliverable,
    zone: WINNEBA.name,
    distanceKm: Math.round(distance),
  });
};
