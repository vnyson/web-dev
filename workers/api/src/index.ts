export interface Env {
  DB: any;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ADMIN_EMAIL?: string;
  SESSION_SECRET?: string;
}

// Helper function to validate admin session
async function validateAdminSession(request: Request, env: Env): Promise<boolean> {
  // For local testing, if SESSION_SECRET is not set, allow any session cookie or token
  if (!env.SESSION_SECRET) {
    const cookie = request.headers.get('Cookie');
    const authHeader = request.headers.get('Authorization');
    if (cookie) {
      const sessionMatch = cookie.match(/admin_session=([^;]+)/);
      if (sessionMatch) return true;
    }
    if (authHeader) {
      const tokenMatch = authHeader.match(/Bearer (.+)/);
      if (tokenMatch) return true;
    }
    return false;
  }

  // Production validation - accept either cookie or Authorization header
  const cookie = request.headers.get('Cookie');
  const authHeader = request.headers.get('Authorization');

  let sessionToken = null;

  if (cookie) {
    const sessionMatch = cookie.match(/admin_session=([^;]+)/);
    if (sessionMatch) {
      sessionToken = sessionMatch[1];
    }
  }

  if (!sessionToken && authHeader) {
    const tokenMatch = authHeader.match(/Bearer (.+)/);
    if (tokenMatch) {
      sessionToken = tokenMatch[1];
    }
  }

  if (!sessionToken) return false;

  // In production, validate against stored session in KV or D1
  // For now, accept any valid-looking token
  return sessionToken.length > 0;
}

// Helper function to validate player token
async function validatePlayerToken(token: string, env: Env): Promise<string | null> {
  const result = await env.DB.prepare('SELECT id FROM players WHERE access_token = ?')
    .bind(token)
    .first();
  return result ? result.id : null;
}

// Helper function to generate access token
function generateAccessToken(): string {
  return crypto.randomUUID();
}

function parseRacketLabel(racquet: string | null | undefined) {
  if (!racquet) return { brand: null, model: null };
  const trimmed = racquet.trim();
  if (!trimmed) return { brand: null, model: null };
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) {
    return { brand: trimmed, model: null };
  }
  return { brand: parts.shift() || null, model: parts.join(' ') || null };
}

const tableColumnsCache = new Map<string, Set<string>>();

async function getTableColumns(tableName: string, env: Env): Promise<Set<string>> {
  // Only use cache if we have a non-empty result
  if (tableColumnsCache.has(tableName)) {
    const cached = tableColumnsCache.get(tableName)!;
    if (cached.size > 0) return cached;
  }

  try {
    const result: any = await env.DB.prepare(`PRAGMA table_info(${tableName})`).all();
    const columns = new Set<string>((result.results || []).map((row: any) => row.name));
    // Only cache if we got columns back
    if (columns.size > 0) {
      tableColumnsCache.set(tableName, columns);
    }
    return columns;
  } catch (e) {
    console.error(`getTableColumns error for ${tableName}:`, e);
    return new Set<string>();
  }
}

function normalizePhone(phone: string): string {
  return (phone || '').replace(/\D/g, '');
}

function stripPricingFromStringing(job: any): any {
  if (!job) return job;
  const cleaned = { ...job };
  delete cleaned.labour_cost;
  delete cleaned.material_cost;
  delete cleaned.charge_total;
  return cleaned;
}

function stripPricingFromHistory(record: any): any {
  if (!record) return record;
  const cleaned = { ...record };
  cleaned.job_type =
    record.price_specs_matching != null && record.price_specs_matching !== 0
      ? 'matching'
      : 'customization';
  delete cleaned.price_currency;
  delete cleaned.price_overgrip;
  delete cleaned.price_specs_measurement;
  delete cleaned.price_specs_matching;
  delete cleaned.price_grip_replacement;
  delete cleaned.price_bumper_grommet;
  delete cleaned.price_other;
  delete cleaned.price_other_label;
  delete cleaned.price_total;
  return cleaned;
}

const QUEUED_JOB_STATUSES = new Set(['queued', 'in_queue']);

function isJobQueued(status: string | null | undefined): boolean {
  return QUEUED_JOB_STATUSES.has((status || '').toLowerCase());
}

function sortQueueJobs(jobs: any[]): any[] {
  return [...jobs].sort((a, b) => {
    if (a.priority === 'rush' && b.priority !== 'rush') return -1;
    if (a.priority !== 'rush' && b.priority === 'rush') return 1;
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  });
}

async function buildQueuePositionMap(env: Env): Promise<Map<string, number>> {
  const queueResult = await env.DB.prepare(
    "SELECT id, priority, created_at FROM stringing WHERE status IN ('queued', 'in_queue')",
  ).all();

  const sortedQueue = sortQueueJobs(queueResult.results || []);
  return new Map(sortedQueue.map((job: any, index: number) => [job.id, index + 1]));
}

// OAuth handler - redirect to Google
async function handleGoogleAuth(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const redirectUri = 'https://admin.tennis.vnyson.com/login';
  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${env.GOOGLE_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=email%20profile`;
  return Response.redirect(authUrl, 302);
}

// OAuth callback handler
async function handleGoogleCallback(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  let code: string | null = null;

  if (request.method === 'POST') {
    const body = await request.json();
    code = body.code;
  } else {
    const url = new URL(request.url);
    code = url.searchParams.get('code');
  }

  if (!code) {
    return new Response('Authorization code not found', { status: 400, headers: corsHeaders });
  }

  // Check if OAuth credentials are configured
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return new Response('OAuth not configured', { status: 500, headers: corsHeaders });
  }

  // Exchange code for tokens
  const redirectUri = 'https://admin.tennis.vnyson.com/login';
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  const tokens = await tokenResponse.json();

  if (tokens.error) {
    return new Response(JSON.stringify({ error: tokens.error }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Get user info
  const userResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });

  const user = await userResponse.json();

  // Validate email
  if (!env.ADMIN_EMAIL || user.email !== env.ADMIN_EMAIL) {
    return new Response('Unauthorized email', { status: 403, headers: corsHeaders });
  }

  // Create session token
  const sessionToken = crypto.randomUUID();

  // Return the token in the response body instead of setting a cookie
  return new Response(JSON.stringify({ token: sessionToken }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Handler for player-by-token endpoint
async function handlePlayerByToken(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  const url = new URL(request.url);
  const token = url.searchParams.get('token');

  if (!token) {
    return new Response('Token required', { status: 400, headers: corsHeaders });
  }

  const playerId = await validatePlayerToken(token, env);
  if (!playerId) {
    return new Response('Invalid token', { status: 401, headers: corsHeaders });
  }

  // Get player data
  const player = await env.DB.prepare('SELECT * FROM players WHERE id = ?').bind(playerId).first();
  if (!player) {
    return new Response('Player not found', { status: 404, headers: corsHeaders });
  }

  // Get player's stringing jobs
  const jobs = await env.DB.prepare(
    'SELECT * FROM stringing WHERE player_id = ? ORDER BY created_at DESC',
  )
    .bind(playerId)
    .all();

  // Get player's rackets
  const rackets = await env.DB.prepare(
    'SELECT * FROM rackets WHERE player_id = ? ORDER BY created_at DESC',
  )
    .bind(playerId)
    .all();

  // Get player's history
  const history = await env.DB.prepare(
    'SELECT * FROM history WHERE player_id = ? ORDER BY created_at DESC',
  )
    .bind(playerId)
    .all();

  const queuePositionById = await buildQueuePositionMap(env);

  const cleanJobs = (jobs.results || []).map((job: any) => {
    const cleaned = stripPricingFromStringing(job);
    if (isJobQueued(job.status)) {
      cleaned.queue_position = queuePositionById.get(job.id) ?? null;
    }
    return cleaned;
  });
  const cleanHistory = (history.results || []).map(stripPricingFromHistory);

  return new Response(
    JSON.stringify({
      player,
      jobs: cleanJobs,
      rackets: rackets.results || [],
      history: cleanHistory,
    }),
    {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    },
  );
}

// Handler for player-verify endpoint
async function handlePlayerVerify(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return new Response('Invalid JSON', { status: 400, headers: corsHeaders });
  }

  const nameQuery = (body.name || '').trim().toLowerCase();
  if (!nameQuery) {
    return new Response(JSON.stringify({ error: 'Name is required' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const phoneLast4 = normalizePhone(body.phone_last4 || '');
  const fullPhone = normalizePhone(body.phone || '');

  if (!phoneLast4 && !fullPhone) {
    return new Response(JSON.stringify({ error: 'Either phone_last4 or phone is required' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Fetch all players to perform normalization and fuzzy matching in memory
  const playersResult = await env.DB.prepare('SELECT * FROM players').all();
  const allPlayers = playersResult.results || [];

  const matches = allPlayers.filter((p: any) => {
    // Case-insensitive substring match on name
    const nameMatch = p.name && p.name.toLowerCase().includes(nameQuery);
    if (!nameMatch) return false;

    const playerPhoneNormalized = normalizePhone(p.phone || '');
    if (fullPhone) {
      return playerPhoneNormalized === fullPhone;
    } else {
      return playerPhoneNormalized.endsWith(phoneLast4);
    }
  });

  if (matches.length === 0) {
    return new Response(JSON.stringify({ error: 'Player not found' }), {
      status: 404,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (matches.length > 1) {
    // If we matched on last 4 digits and didn't provide full phone, request full phone
    if (!fullPhone) {
      return new Response(JSON.stringify({ multiple: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  // Single match or we resolved multiple with full phone
  let player = matches[0];
  if (!player.access_token) {
    const newToken = generateAccessToken();
    await env.DB.prepare('UPDATE players SET access_token = ?, updated_at = ? WHERE id = ?')
      .bind(newToken, new Date().toISOString(), player.id)
      .run();
    player.access_token = newToken;
  }

  // Retrieve player's clean details
  const jobs = await env.DB.prepare(
    'SELECT * FROM stringing WHERE player_id = ? ORDER BY created_at DESC',
  )
    .bind(player.id)
    .all();

  const rackets = await env.DB.prepare(
    'SELECT * FROM rackets WHERE player_id = ? ORDER BY created_at DESC',
  )
    .bind(player.id)
    .all();

  const history = await env.DB.prepare(
    'SELECT * FROM history WHERE player_id = ? ORDER BY created_at DESC',
  )
    .bind(player.id)
    .all();

  const cleanJobs = (jobs.results || []).map(stripPricingFromStringing);
  const cleanHistory = (history.results || []).map(stripPricingFromHistory);

  return new Response(
    JSON.stringify({
      token: player.access_token,
      player,
      jobs: cleanJobs,
      rackets: rackets.results || [],
      history: cleanHistory,
    }),
    {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    },
  );
}

// Handler for regenerate-token endpoint
async function handleRegenerateToken(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  // Validate admin session
  const isAdmin = await validateAdminSession(request, env);
  if (!isAdmin) {
    return new Response('Unauthorized', { status: 401, headers: corsHeaders });
  }

  const body = await request.json();
  const playerId = body.player_id;

  if (!playerId) {
    return new Response('player_id required', { status: 400, headers: corsHeaders });
  }

  // Generate new token
  const newToken = generateAccessToken();

  // Update player with new token
  await env.DB.prepare('UPDATE players SET access_token = ? WHERE id = ?')
    .bind(newToken, playerId)
    .run();

  // Return shareable link
  const url = new URL(request.url);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const frontendOrigin = isLocal ? 'http://localhost:8080' : 'https://tennis.vnyson.com';
  const shareableLink = `${frontendOrigin}/?token=${newToken}`;

  return new Response(JSON.stringify({ shareableLink }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Handler for dev-login endpoint (dev only)
async function handleDevLogin(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  // Only allow in development (check for dev header or env var)
  const isDev =
    request.headers.get('X-Dev-Mode') === 'true' ||
    !env.SESSION_SECRET ||
    env.SESSION_SECRET === 'test_secret_for_local_dev';
  if (!isDev) {
    return new Response('Dev login only available in development', {
      status: 403,
      headers: corsHeaders,
    });
  }

  // Generate session token
  const sessionToken = crypto.randomUUID();

  return new Response(JSON.stringify({ token: sessionToken }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// Handler for queue-status endpoint
async function handleQueueStatus(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  // Public read-only access - no authentication required
  const result = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM stringing WHERE status = 'queued'",
  ).first();

  const count = result ? (result.count as number) : 0;

  return new Response(JSON.stringify({ count }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export async function handleSiteSettings(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  if (request.method === 'GET') {
    const result = await env.DB.prepare(
      `SELECT public_message, show_public_message, monthly_special_title,
              monthly_special_subtitle, monthly_special_description,
              monthly_special_listed_price_cents,
              monthly_special_price_cents, show_monthly_special
       FROM site_settings WHERE id = 1`,
    ).first();
    const settings = result || {};
    const listedPriceCents = Number(settings.monthly_special_listed_price_cents) || 0;
    const specialPriceCents = Number(settings.monthly_special_price_cents) || 0;
    const validSpecialPrice = listedPriceCents > 0 && specialPriceCents < listedPriceCents;
    return new Response(
      JSON.stringify({
        message: settings.public_message || '',
        showMessage: settings.show_public_message === 1 || settings.show_public_message === true,
        monthlySpecial: {
          title: settings.monthly_special_title || '',
          subtitle: settings.monthly_special_subtitle || '',
          description: settings.monthly_special_description || '',
          listedPriceCents,
          specialPriceCents,
          show:
            (settings.show_monthly_special === 1 || settings.show_monthly_special === true) &&
            Boolean(settings.monthly_special_title) &&
            validSpecialPrice,
          percentOff: validSpecialPrice
            ? Math.round(((listedPriceCents - specialPriceCents) / listedPriceCents) * 100)
            : 0,
        },
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  if (request.method !== 'PUT') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  const isAdmin = await validateAdminSession(request, env);
  if (!isAdmin) {
    return new Response('Unauthorized', { status: 401, headers: corsHeaders });
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return new Response(JSON.stringify({ error: 'Invalid settings payload' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (body.monthlySpecial !== undefined) {
    const special = body.monthlySpecial;
    if (
      !special ||
      typeof special.title !== 'string' ||
      typeof special.subtitle !== 'string' ||
      typeof special.description !== 'string' ||
      typeof special.listedPriceCents !== 'number' ||
      !Number.isInteger(special.listedPriceCents) ||
      typeof special.specialPriceCents !== 'number' ||
      !Number.isInteger(special.specialPriceCents) ||
      typeof special.show !== 'boolean'
    ) {
      return new Response(JSON.stringify({ error: 'Invalid monthly special fields' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const title = special.title.trim();
    const subtitle = special.subtitle.trim();
    const description = special.description.trim();
    const listedPriceCents = special.listedPriceCents;
    const specialPriceCents = special.specialPriceCents;
    const maxPriceCents = 10_000_000;
    if (
      title.length > 100 ||
      subtitle.length > 120 ||
      description.length > 500 ||
      listedPriceCents < 0 ||
      listedPriceCents > maxPriceCents ||
      specialPriceCents < 0 ||
      specialPriceCents > maxPriceCents ||
      (special.show && (!title || listedPriceCents <= 0 || specialPriceCents >= listedPriceCents))
    ) {
      return new Response(
        JSON.stringify({
          error: 'Enter a title and valid prices with the special below the listed price',
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    await env.DB.prepare(
      `INSERT INTO site_settings (
         id, monthly_special_title, monthly_special_subtitle, monthly_special_description,
         monthly_special_listed_price_cents, monthly_special_price_cents,
         show_monthly_special, updated_at
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         monthly_special_title = excluded.monthly_special_title,
         monthly_special_subtitle = excluded.monthly_special_subtitle,
         monthly_special_description = excluded.monthly_special_description,
         monthly_special_listed_price_cents = excluded.monthly_special_listed_price_cents,
         monthly_special_price_cents = excluded.monthly_special_price_cents,
         show_monthly_special = excluded.show_monthly_special,
         updated_at = excluded.updated_at`,
    )
      .bind(
        title,
        subtitle,
        description,
        listedPriceCents,
        specialPriceCents,
        special.show ? 1 : 0,
        new Date().toISOString(),
      )
      .run();

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (typeof body.message !== 'string' || typeof body.showMessage !== 'boolean') {
    return new Response(JSON.stringify({ error: 'message and showMessage are required' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const message = body.message.trim();
  if (message.length > 500) {
    return new Response(JSON.stringify({ error: 'message must be 500 characters or fewer' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  await env.DB.prepare(
    `INSERT INTO site_settings (id, public_message, show_public_message, updated_at)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       public_message = excluded.public_message,
       show_public_message = excluded.show_public_message,
       updated_at = excluded.updated_at`,
  )
    .bind(message, body.showMessage && message ? 1 : 0, new Date().toISOString())
    .run();

  return new Response(JSON.stringify({ success: true }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      // CORS headers
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Dev-Mode',
      };

      // Handle CORS preflight requests
      if (request.method === 'OPTIONS') {
        return new Response(null, { headers: corsHeaders });
      }

      // OAuth routes
      if (path === '/auth/google') {
        return handleGoogleAuth(request, env, corsHeaders);
      }
      if (path === '/auth/google/callback') {
        return handleGoogleCallback(request, env, corsHeaders);
      }

      // API routes
      if (path.startsWith('/api/players')) {
        return handlePlayers(request, env, corsHeaders);
      }
      if (path.startsWith('/api/stringing')) {
        return handleStringing(request, env, corsHeaders);
      }
      if (path.startsWith('/api/inventory')) {
        return handleInventory(request, env, corsHeaders);
      }
      if (path.startsWith('/api/history')) {
        return handleHistory(request, env, corsHeaders);
      }
      if (path.startsWith('/api/rackets')) {
        return handleRackets(request, env, corsHeaders);
      }
      if (path === '/api/player-by-token') {
        return handlePlayerByToken(request, env, corsHeaders);
      }
      if (path === '/api/player-verify') {
        return handlePlayerVerify(request, env, corsHeaders);
      }
      if (path === '/api/regenerate-token') {
        return handleRegenerateToken(request, env, corsHeaders);
      }
      if (path === '/api/dev-login') {
        return handleDevLogin(request, env, corsHeaders);
      }
      if (path === '/api/queue-status') {
        return handleQueueStatus(request, env, corsHeaders);
      }
      if (path === '/api/site-settings') {
        return handleSiteSettings(request, env, corsHeaders);
      }
      if (path.startsWith('/api/demo-sessions')) {
        return handleDemoSessions(request, env, corsHeaders);
      }
      if (path.startsWith('/api/player-racket-setups')) {
        return handlePlayerRacketSetups(request, env, corsHeaders);
      }

      // 404 for unknown routes
      return new Response('Not Found', { status: 404, headers: corsHeaders });
    } catch (err: any) {
      console.error('Unhandled error in fetch handler:', err);
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Dev-Mode',
      };
      return new Response(
        JSON.stringify({ error: 'Internal server error', detail: err?.message || String(err) }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }
  },
};

export async function handlePlayers(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const url = new URL(request.url);
  const id = url.pathname.split('/').pop();

  if (request.method === 'GET') {
    if (id && id !== 'players') {
      // Get single player - requires player token or admin session
      const token = url.searchParams.get('token');
      const isAdmin = await validateAdminSession(request, env);

      if (!token && !isAdmin) {
        return new Response('Unauthorized', { status: 401, headers: corsHeaders });
      }

      if (token) {
        const playerId = await validatePlayerToken(token, env);
        if (!playerId || playerId !== id) {
          return new Response('Unauthorized', { status: 401, headers: corsHeaders });
        }
      }

      const result = await env.DB.prepare('SELECT * FROM players WHERE id = ?').bind(id).first();
      if (!result) return new Response('Not Found', { status: 404, headers: corsHeaders });
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Get player's last jobs
    if (url.searchParams.has('last_jobs')) {
      const playerId = url.searchParams.get('last_jobs');
      const result = await env.DB.prepare(
        'SELECT * FROM stringing WHERE player_id = ? ORDER BY created_at DESC LIMIT 5',
      )
        .bind(playerId)
        .all();
      return new Response(JSON.stringify(result.results), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Get all players - requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }
    const result = await env.DB.prepare('SELECT * FROM players ORDER BY name').all();
    return new Response(JSON.stringify(result.results), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'POST') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const playerId = body.id || crypto.randomUUID();
    const accessToken = generateAccessToken();

    const stmt = env.DB.prepare(`
    INSERT INTO players (id, name, club, level, style, grip, string_pref, tension, tension_cross, racquet, notes, email, phone, restring_interval_weeks, inventory_preferences, access_token, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    await stmt
      .bind(
        playerId,
        body.name,
        body.club || null,
        body.level || null,
        body.style || null,
        body.grip || null,
        body.string_pref || null,
        body.tension || null,
        body.tension_cross || null,
        body.racquet || null,
        body.notes || null,
        body.email || null,
        body.phone || null,
        body.restring_interval_weeks || null,
        body.inventory_preferences || null,
        accessToken,
        body.created_at || new Date().toISOString(),
        body.updated_at || new Date().toISOString(),
      )
      .run();
    return new Response(JSON.stringify({ success: true, player_id: playerId }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'PUT') {
    const body = await request.json();
    const token = url.searchParams.get('token');
    const isAdmin = await validateAdminSession(request, env);

    // Require either player token or admin session
    if (!token && !isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    if (token) {
      const playerId = await validatePlayerToken(token, env);
      if (!playerId || playerId !== id) {
        return new Response('Unauthorized', { status: 401, headers: corsHeaders });
      }
    }

    const stmt = env.DB.prepare(`
      UPDATE players SET name = ?, club = ?, level = ?, style = ?, grip = ?, string_pref = ?, tension = ?, tension_cross = ?, racquet = ?, notes = ?, email = ?, phone = ?, restring_interval_weeks = ?, inventory_preferences = ?, updated_at = ?
      WHERE id = ?
    `);
    await stmt
      .bind(
        body.name,
        body.club || null,
        body.level || null,
        body.style || null,
        body.grip || null,
        body.string_pref || null,
        body.tension || null,
        body.tension_cross || null,
        body.racquet || null,
        body.notes || null,
        body.email || null,
        body.phone || null,
        body.restring_interval_weeks || null,
        body.inventory_preferences || null,
        new Date().toISOString(),
        id,
      )
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'DELETE') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }
    await env.DB.prepare('DELETE FROM players WHERE id = ?').bind(id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
}

// Handler for demo-sessions endpoint
export async function handleDemoSessions(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const url = new URL(request.url);
  const id = url.pathname.split('/').pop();

  if (request.method === 'GET') {
    // Active demo sessions (racket currently on demo) - public read
    if (url.searchParams.has('active')) {
      const racketId = url.searchParams.get('active');
      let query =
        'SELECT ds.*, r.brand, r.model, r.head_size, r.static_weight, r.swing_weight, r.balance FROM demo_sessions ds JOIN rackets r ON ds.racket_id = r.id WHERE ds.returned_at IS NULL';
      const bindValues: any[] = [];
      if (racketId) {
        query += ' AND ds.racket_id = ?';
        bindValues.push(racketId);
      }
      query += ' ORDER BY ds.checked_out_at DESC';
      const stmt = env.DB.prepare(query);
      const result =
        bindValues.length > 0 ? await stmt.bind(...bindValues).all() : await stmt.all();
      return new Response(JSON.stringify(result.results), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // All demo sessions - requires admin
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    if (id && id !== 'demo-sessions') {
      const result = await env.DB.prepare('SELECT * FROM demo_sessions WHERE id = ?')
        .bind(id)
        .first();
      if (!result) return new Response('Not Found', { status: 404, headers: corsHeaders });
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const result = await env.DB.prepare(
      `SELECT ds.*, r.brand, r.model
       FROM demo_sessions ds
       LEFT JOIN rackets r ON ds.racket_id = r.id
       ORDER BY ds.checked_out_at DESC`,
    ).all();
    return new Response(JSON.stringify(result.results), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'POST') {
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    if (!body.racket_id || !body.checked_out_at) {
      return new Response(JSON.stringify({ error: 'racket_id and checked_out_at required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const stmt = env.DB.prepare(`
      INSERT INTO demo_sessions (id, racket_id, player_id, player_name, checked_out_at, returned_at, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    await stmt
      .bind(
        body.id || crypto.randomUUID(),
        body.racket_id,
        body.player_id || null,
        body.player_name || null,
        body.checked_out_at,
        body.returned_at || null,
        body.notes || null,
        body.created_at || new Date().toISOString(),
      )
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'PUT') {
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const stmt = env.DB.prepare(`
      UPDATE demo_sessions SET returned_at = ?, notes = ?
      WHERE id = ?
    `);
    await stmt.bind(body.returned_at || new Date().toISOString(), body.notes || null, id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'DELETE') {
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }
    await env.DB.prepare('DELETE FROM demo_sessions WHERE id = ?').bind(id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
}

// Handler for player-racket-setups endpoint (stock vs customized)
export async function handlePlayerRacketSetups(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const url = new URL(request.url);
  const id = url.pathname.split('/').pop();

  if (request.method === 'GET') {
    const racketId = url.searchParams.get('racket_id');
    const playerId = url.searchParams.get('player_id');

    // Public read is not allowed - requires auth
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    if (id && id !== 'player-racket-setups') {
      const result = await env.DB.prepare('SELECT * FROM player_racket_setups WHERE id = ?')
        .bind(id)
        .first();
      if (!result) return new Response('Not Found', { status: 404, headers: corsHeaders });
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (racketId) {
      const result = await env.DB.prepare('SELECT * FROM player_racket_setups WHERE racket_id = ?')
        .bind(racketId)
        .all();
      return new Response(JSON.stringify(result.results), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (playerId) {
      const result = await env.DB.prepare('SELECT * FROM player_racket_setups WHERE player_id = ?')
        .bind(playerId)
        .all();
      return new Response(JSON.stringify(result.results), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const result = await env.DB.prepare(
      'SELECT * FROM player_racket_setups ORDER BY created_at DESC',
    ).all();
    return new Response(JSON.stringify(result.results), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'POST') {
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    if (!body.racket_id || !body.player_id) {
      return new Response(JSON.stringify({ error: 'racket_id and player_id required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Upsert: check if setup already exists for this racket
    const existing = await env.DB.prepare('SELECT id FROM player_racket_setups WHERE racket_id = ?')
      .bind(body.racket_id)
      .first();

    if (existing) {
      // Update existing
      const stmt = env.DB.prepare(`
        UPDATE player_racket_setups SET
          player_id = ?, stock_static_weight = ?, stock_swing_weight = ?, stock_balance = ?,
          custom_static_weight = ?, custom_swing_weight = ?, custom_balance = ?,
          modification_notes = ?, mass_added = ?, mass_location = ?, updated_at = ?
        WHERE id = ?
      `);
      await stmt
        .bind(
          body.player_id,
          body.stock_static_weight || null,
          body.stock_swing_weight || null,
          body.stock_balance || null,
          body.custom_static_weight || null,
          body.custom_swing_weight || null,
          body.custom_balance || null,
          body.modification_notes || null,
          body.mass_added || null,
          body.mass_location || null,
          new Date().toISOString(),
          existing.id,
        )
        .run();
    } else {
      // Insert new
      const stmt = env.DB.prepare(`
        INSERT INTO player_racket_setups (id, racket_id, player_id,
          stock_static_weight, stock_swing_weight, stock_balance,
          custom_static_weight, custom_swing_weight, custom_balance,
          modification_notes, mass_added, mass_location, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      await stmt
        .bind(
          body.id || crypto.randomUUID(),
          body.racket_id,
          body.player_id,
          body.stock_static_weight || null,
          body.stock_swing_weight || null,
          body.stock_balance || null,
          body.custom_static_weight || null,
          body.custom_swing_weight || null,
          body.custom_balance || null,
          body.modification_notes || null,
          body.mass_added || null,
          body.mass_location || null,
          body.created_at || new Date().toISOString(),
          body.updated_at || new Date().toISOString(),
        )
        .run();
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'PUT') {
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const stmt = env.DB.prepare(`
      UPDATE player_racket_setups SET
        player_id = ?, stock_static_weight = ?, stock_swing_weight = ?, stock_balance = ?,
        custom_static_weight = ?, custom_swing_weight = ?, custom_balance = ?,
        modification_notes = ?, mass_added = ?, mass_location = ?, updated_at = ?
      WHERE id = ?
    `);
    await stmt
      .bind(
        body.player_id || null,
        body.stock_static_weight || null,
        body.stock_swing_weight || null,
        body.stock_balance || null,
        body.custom_static_weight || null,
        body.custom_swing_weight || null,
        body.custom_balance || null,
        body.modification_notes || null,
        body.mass_added || null,
        body.mass_location || null,
        new Date().toISOString(),
        id,
      )
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'DELETE') {
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }
    await env.DB.prepare('DELETE FROM player_racket_setups WHERE id = ?').bind(id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
}

export async function handleStringing(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const url = new URL(request.url);
  const id = url.pathname.split('/').pop();

  if (request.method === 'GET') {
    if (id && id !== 'stringing') {
      const result = await env.DB.prepare(
        `SELECT s.*, COALESCE(NULLIF(s.player_name, ''), p.name) AS player_name
         FROM stringing s
         LEFT JOIN players p ON s.player_id = p.id
         WHERE s.id = ?`,
      )
        .bind(id)
        .first();
      if (!result) return new Response('Not Found', { status: 404, headers: corsHeaders });
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    // Get all stringing jobs - requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }
    const result = await env.DB.prepare(
      `SELECT s.*, COALESCE(NULLIF(s.player_name, ''), p.name) AS player_name
       FROM stringing s
       LEFT JOIN players p ON s.player_id = p.id
       ORDER BY s.created_at DESC`,
    ).all();
    return new Response(JSON.stringify(result.results), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'POST') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const jobId = body.id || crypto.randomUUID();

    let playerName = body.player_name || null;
    if (body.player_id) {
      const player = await env.DB.prepare('SELECT name FROM players WHERE id = ?')
        .bind(body.player_id)
        .first();
      if (player) {
        playerName = player.name;
      }
    }
    body.player_name = playerName;

    // Create a new player record when adding a drop off for a new customer
    if (!body.player_id && body.player_name) {
      const newPlayerId = crypto.randomUUID();
      const accessToken = generateAccessToken();
      const playerStmt = env.DB.prepare(`
        INSERT INTO players (id, name, club, level, style, grip, string_pref, tension, racquet, notes, email, phone, restring_interval_weeks, inventory_preferences, access_token, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      await playerStmt
        .bind(
          newPlayerId,
          body.player_name,
          null,
          null,
          null,
          null,
          body.string_mains || null,
          body.tension_mains || null,
          null,
          body.notes || null,
          body.email || null,
          body.phone || null,
          null,
          null,
          accessToken,
          new Date().toISOString(),
          new Date().toISOString(),
        )
        .run();

      body.player_id = newPlayerId;

      if (body.racquet) {
        const { brand, model } = parseRacketLabel(body.racquet);
        await env.DB.prepare(
          `
          INSERT INTO rackets (id, player_id, brand, model, year, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
        )
          .bind(
            crypto.randomUUID(),
            newPlayerId,
            brand,
            model,
            null,
            null,
            new Date().toISOString(),
            new Date().toISOString(),
          )
          .run();
      }
    }

    // Generate token for player if they don't have one
    if (body.player_id) {
      const player = await env.DB.prepare('SELECT access_token FROM players WHERE id = ?')
        .bind(body.player_id)
        .first();
      if (player && !player.access_token) {
        const newToken = generateAccessToken();
        await env.DB.prepare('UPDATE players SET access_token = ? WHERE id = ?')
          .bind(newToken, body.player_id)
          .run();
      }
    }

    // Insert stringing job
    const stmt = env.DB.prepare(`
      INSERT INTO stringing (id, player_id, racquet, string_mains, string_crosses, gauge_mains, gauge_crosses, tension_mains, tension_crosses, tension_unit, tension_unit_crosses, prestretch, prestretch_crosses, strung_at, notes, status, priority, created_at, player_own_string, labour_cost, material_cost, charge_total, string_tier, service_label, regrip, logo_color, pickup_time, picked_up_at, stringer_name, knots, player_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    await stmt
      .bind(
        jobId,
        body.player_id || null,
        body.racquet || null,
        body.string_mains || null,
        body.string_crosses || null,
        body.gauge_mains || null,
        body.gauge_crosses || null,
        body.tension_mains || null,
        body.tension_crosses || null,
        body.tension_unit || null,
        body.tension_unit_crosses || null,
        body.prestretch || null,
        body.prestretch_crosses || null,
        body.strung_at || null,
        body.notes || null,
        body.status || 'in_queue',
        body.priority || 'normal',
        body.created_at || new Date().toISOString(),
        body.player_own_string || 0,
        body.labour_cost || null,
        body.material_cost || null,
        body.charge_total || null,
        body.string_tier || 'regular',
        body.service_label || null,
        body.regrip || 0,
        body.logo_color || null,
        body.pickup_time || null,
        body.picked_up_at || null,
        body.stringer_name || null,
        body.knots || null,
        body.player_name || null,
      )
      .run();

    // Consume inventory if strings are provided and player doesn't own strings
    if (body.string_mains && !body.player_own_string) {
      try {
        // Find inventory item by string name
        const inventoryItem = await env.DB.prepare(
          'SELECT * FROM inventory WHERE name = ? AND category = ?',
        )
          .bind(body.string_mains, 'string')
          .first();

        if (inventoryItem && inventoryItem.quantity > 0) {
          // Decrement inventory quantity
          await env.DB.prepare(
            'UPDATE inventory SET quantity = quantity - 1, updated_at = ? WHERE id = ?',
          )
            .bind(new Date().toISOString(), inventoryItem.id)
            .run();

          // Record inventory consumption
          await env.DB.prepare(
            `
            INSERT INTO inventory_consumption (id, inventory_id, stringing_job_id, quantity_consumed, consumed_at, notes)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          )
            .bind(
              crypto.randomUUID(),
              inventoryItem.id,
              jobId,
              1,
              new Date().toISOString(),
              `Stringing job for ${body.player_name || 'player'}`,
            )
            .run();
        }
      } catch (error) {
        console.error('Error consuming inventory:', error);
        // Continue even if inventory consumption fails
      }
    }

    if (body.string_crosses && !body.player_own_string) {
      try {
        const inventoryItem = await env.DB.prepare(
          'SELECT * FROM inventory WHERE name = ? AND category = ?',
        )
          .bind(body.string_crosses, 'string')
          .first();

        if (inventoryItem && inventoryItem.quantity > 0) {
          await env.DB.prepare(
            'UPDATE inventory SET quantity = quantity - 1, updated_at = ? WHERE id = ?',
          )
            .bind(new Date().toISOString(), inventoryItem.id)
            .run();

          await env.DB.prepare(
            `
            INSERT INTO inventory_consumption (id, inventory_id, stringing_job_id, quantity_consumed, consumed_at, notes)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          )
            .bind(
              crypto.randomUUID(),
              inventoryItem.id,
              jobId,
              1,
              new Date().toISOString(),
              `Stringing job for ${body.player_name || 'player'}`,
            )
            .run();
        }
      } catch (error) {
        console.error('Error consuming inventory:', error);
      }
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'PUT') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const stmt = env.DB.prepare(`
      UPDATE stringing SET status = ?, strung_at = ?, picked_up_at = ?, notes = ?
      WHERE id = ?
    `);
    await stmt
      .bind(body.status, body.strung_at || null, body.picked_up_at || null, body.notes || null, id)
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'DELETE') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    // Rollback inventory consumption for this job
    const consumptions = await env.DB.prepare(
      'SELECT * FROM inventory_consumption WHERE stringing_job_id = ?',
    )
      .bind(id)
      .all();

    for (const consumption of consumptions.results) {
      try {
        await env.DB.prepare(
          'UPDATE inventory SET quantity = quantity + ?, updated_at = ? WHERE id = ?',
        )
          .bind(consumption.quantity_consumed, new Date().toISOString(), consumption.inventory_id)
          .run();
      } catch (error) {
        console.error('Error rolling back inventory:', error);
      }
    }

    // Delete inventory consumption records
    await env.DB.prepare('DELETE FROM inventory_consumption WHERE stringing_job_id = ?')
      .bind(id)
      .run();

    // Delete the stringing job
    await env.DB.prepare('DELETE FROM stringing WHERE id = ?').bind(id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
}

export async function handleInventory(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const id = url.pathname.split('/').pop();

    if (request.method === 'GET') {
      // Public read-only access - no authentication required
      if (id && id !== 'inventory') {
        const result = await env.DB.prepare('SELECT * FROM inventory WHERE id = ?')
          .bind(id)
          .first();
        if (!result) return new Response('Not Found', { status: 404, headers: corsHeaders });
        return new Response(JSON.stringify(result), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const result = await env.DB.prepare('SELECT * FROM inventory ORDER BY category, name').all();
      return new Response(JSON.stringify(result.results), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'POST') {
      // Requires admin session
      const isAdmin = await validateAdminSession(request, env);
      if (!isAdmin) {
        return new Response('Unauthorized', { status: 401, headers: corsHeaders });
      }

      const body = await request.json();
      const columns = await getTableColumns('inventory', env);
      const hasStringColumns = columns.has('string_type') && columns.has('string_characteristics');

      const stmt = env.DB.prepare(`
        INSERT INTO inventory (id, name, brand, category, price, quantity, status, notes, ${
          hasStringColumns ? 'string_type, string_characteristics, ' : ''
        }created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${hasStringColumns ? '?, ?, ' : ''}?, ?)
      `);

      const bindValues: any[] = [
        body.id || crypto.randomUUID(),
        body.name,
        body.brand || null,
        body.category || null,
        body.price || null,
        body.quantity || 0,
        body.status || 'in_stock',
        body.notes || null,
      ];

      if (hasStringColumns) {
        bindValues.push(body.string_type || null, body.string_characteristics || null);
      }
      bindValues.push(
        body.created_at || new Date().toISOString(),
        body.updated_at || new Date().toISOString(),
      );

      await stmt.bind(...bindValues).run();
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'PUT') {
      // Requires admin session
      const isAdmin = await validateAdminSession(request, env);
      if (!isAdmin) {
        return new Response('Unauthorized', { status: 401, headers: corsHeaders });
      }

      const body = await request.json();
      const columns = await getTableColumns('inventory', env);
      const hasStringColumns = columns.has('string_type') && columns.has('string_characteristics');
      const stmt = env.DB.prepare(`
        UPDATE inventory SET name = ?, brand = ?, category = ?, price = ?, quantity = ?, status = ?, notes = ?, ${
          hasStringColumns ? 'string_type = ?, string_characteristics = ?,' : ''
        } updated_at = ?
        WHERE id = ?
      `);
      const bindValues = [
        body.name,
        body.brand || null,
        body.category || null,
        body.price || null,
        body.quantity || 0,
        body.status || 'in_stock',
        body.notes || null,
      ];
      if (hasStringColumns) {
        bindValues.push(body.string_type || null, body.string_characteristics || null);
      }
      bindValues.push(new Date().toISOString(), id);

      await stmt.bind(...bindValues).run();
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'DELETE') {
      // Requires admin session
      const isAdmin = await validateAdminSession(request, env);
      if (!isAdmin) {
        return new Response('Unauthorized', { status: 401, headers: corsHeaders });
      }

      const consumption = await env.DB.prepare(
        'SELECT COUNT(*) AS count FROM inventory_consumption WHERE inventory_id = ?',
      )
        .bind(id)
        .first();

      if (consumption?.count > 0) {
        return new Response(
          JSON.stringify({
            error: 'inventory_item_in_use',
            message: 'This item has stringing consumption history and cannot be deleted.',
          }),
          { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }

      try {
        await env.DB.prepare('DELETE FROM inventory WHERE id = ?').bind(id).run();
      } catch (error: any) {
        const detail = error?.message || String(error);
        if (/FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(detail)) {
          return new Response(
            JSON.stringify({
              error: 'inventory_item_in_use',
              message: 'This item has related history and cannot be deleted.',
            }),
            { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
          );
        }
        throw error;
      }

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  } catch (err: any) {
    console.error('handleInventory error:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error', detail: err?.message || String(err) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
}

export async function handleHistory(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const url = new URL(request.url);
  const id = url.pathname.split('/').pop();

  if (request.method === 'GET') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    if (id && id !== 'history') {
      const result = await env.DB.prepare('SELECT * FROM history WHERE id = ?').bind(id).first();
      if (!result) return new Response('Not Found', { status: 404, headers: corsHeaders });
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const result = await env.DB.prepare('SELECT * FROM history ORDER BY created_at DESC').all();
    return new Response(JSON.stringify(result.results), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'POST') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const stmt = env.DB.prepare(`
      INSERT INTO history (id, player_id, racquet, notes, current_weight, target_weight, current_balance, target_balance, mass_added, mass_location, sw_delta, sw_result, created_at, price_currency, price_overgrip, price_specs_measurement, price_specs_matching, price_grip_replacement, price_bumper_grommet, price_other, price_other_label, price_total, player_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    await stmt
      .bind(
        body.id || crypto.randomUUID(),
        body.player_id || null,
        body.racquet || null,
        body.notes || null,
        body.current_weight || null,
        body.target_weight || null,
        body.current_balance || null,
        body.target_balance || null,
        body.mass_added || null,
        body.mass_location || null,
        body.sw_delta || null,
        body.sw_result || null,
        body.created_at || new Date().toISOString(),
        body.price_currency || null,
        body.price_overgrip || null,
        body.price_specs_measurement || null,
        body.price_specs_matching || null,
        body.price_grip_replacement || null,
        body.price_bumper_grommet || null,
        body.price_other || null,
        body.price_other_label || null,
        body.price_total || null,
        body.player_name || null,
      )
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'DELETE') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    await env.DB.prepare('DELETE FROM history WHERE id = ?').bind(id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
}

export async function handleRackets(
  request: Request,
  env: Env,
  corsHeaders: HeadersInit,
): Promise<Response> {
  const url = new URL(request.url);
  const id = url.pathname.split('/').pop();
  const playerId = url.searchParams.get('player_id');

  if (request.method === 'GET') {
    if (id && id !== 'rackets') {
      const result = await env.DB.prepare('SELECT * FROM rackets WHERE id = ?').bind(id).first();
      if (!result) return new Response('Not Found', { status: 404, headers: corsHeaders });
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    // Public demo filter - no auth required
    const demoFilter = url.searchParams.get('demo');
    if (demoFilter === 'true') {
      const result = await env.DB.prepare(
        `SELECT r.*,
          (SELECT COUNT(*) FROM demo_sessions ds WHERE ds.racket_id = r.id AND ds.returned_at IS NULL) as active_demos
         FROM rackets r
         WHERE r.available_for_demo = 1
         ORDER BY r.brand, r.model`,
      ).all();
      return new Response(JSON.stringify(result.results), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (playerId) {
      // Get rackets by player_id - requires player token or admin session
      const token = url.searchParams.get('token');
      const isAdmin = await validateAdminSession(request, env);

      if (!token && !isAdmin) {
        return new Response('Unauthorized', { status: 401, headers: corsHeaders });
      }

      if (token) {
        const tokenPlayerId = await validatePlayerToken(token, env);
        if (!tokenPlayerId || tokenPlayerId !== playerId) {
          return new Response('Unauthorized', { status: 401, headers: corsHeaders });
        }
      }

      const result = await env.DB.prepare(
        'SELECT * FROM rackets WHERE player_id = ? ORDER BY created_at DESC',
      )
        .bind(playerId)
        .all();
      return new Response(JSON.stringify(result.results), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    // Get all rackets - requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }
    const result = await env.DB.prepare('SELECT * FROM rackets ORDER BY created_at DESC').all();
    return new Response(JSON.stringify(result.results), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'POST') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const stmt = env.DB.prepare(`
      INSERT INTO rackets (id, player_id, brand, model, year, notes,
        head_size, length, static_weight, swing_weight, balance, stiffness,
        string_pattern, beam_width, grip_size, color, image_url,
        available_for_demo, available_for_sale, sale_price, sale_quantity, demo_condition,
        created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    await stmt
      .bind(
        body.id || crypto.randomUUID(),
        body.player_id || null,
        body.brand || null,
        body.model || null,
        body.year || null,
        body.notes || null,
        body.head_size || null,
        body.length || null,
        body.static_weight || null,
        body.swing_weight || null,
        body.balance || null,
        body.stiffness || null,
        body.string_pattern || null,
        body.beam_width || null,
        body.grip_size || null,
        body.color || null,
        body.image_url || null,
        body.available_for_demo || 0,
        body.available_for_sale || 0,
        body.sale_price || null,
        body.sale_quantity || 0,
        body.demo_condition || null,
        body.created_at || new Date().toISOString(),
        body.updated_at || new Date().toISOString(),
      )
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'PUT') {
    // Requires admin session or player token
    const token = url.searchParams.get('token');
    const isAdmin = await validateAdminSession(request, env);

    if (!token && !isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    const existing = await env.DB.prepare('SELECT * FROM rackets WHERE id = ?').bind(id).first();
    if (!existing) {
      return new Response('Not Found', { status: 404, headers: corsHeaders });
    }

    if (token && !isAdmin) {
      // Validate player token matches the racket's player_id
      const tokenPlayerId = await validatePlayerToken(token, env);
      if (!tokenPlayerId || tokenPlayerId !== (existing as any).player_id) {
        return new Response('Unauthorized', { status: 401, headers: corsHeaders });
      }
    }

    const body = await request.json();

    // Merge: only update fields that are provided in the request body
    const merged = {
      player_id: body.player_id !== undefined ? body.player_id : (existing as any).player_id,
      brand: body.brand !== undefined ? body.brand : (existing as any).brand,
      model: body.model !== undefined ? body.model : (existing as any).model,
      year: body.year !== undefined ? body.year : (existing as any).year,
      notes: body.notes !== undefined ? body.notes : (existing as any).notes,
      head_size: body.head_size !== undefined ? body.head_size : (existing as any).head_size,
      length: body.length !== undefined ? body.length : (existing as any).length,
      static_weight:
        body.static_weight !== undefined ? body.static_weight : (existing as any).static_weight,
      swing_weight:
        body.swing_weight !== undefined ? body.swing_weight : (existing as any).swing_weight,
      balance: body.balance !== undefined ? body.balance : (existing as any).balance,
      stiffness: body.stiffness !== undefined ? body.stiffness : (existing as any).stiffness,
      string_pattern:
        body.string_pattern !== undefined ? body.string_pattern : (existing as any).string_pattern,
      beam_width: body.beam_width !== undefined ? body.beam_width : (existing as any).beam_width,
      grip_size: body.grip_size !== undefined ? body.grip_size : (existing as any).grip_size,
      color: body.color !== undefined ? body.color : (existing as any).color,
      image_url: body.image_url !== undefined ? body.image_url : (existing as any).image_url,
      available_for_demo:
        body.available_for_demo !== undefined
          ? body.available_for_demo
          : (existing as any).available_for_demo,
      available_for_sale:
        body.available_for_sale !== undefined
          ? body.available_for_sale
          : (existing as any).available_for_sale,
      sale_price: body.sale_price !== undefined ? body.sale_price : (existing as any).sale_price,
      sale_quantity:
        body.sale_quantity !== undefined ? body.sale_quantity : (existing as any).sale_quantity,
      demo_condition:
        body.demo_condition !== undefined ? body.demo_condition : (existing as any).demo_condition,
    };

    const stmt = env.DB.prepare(`
      UPDATE rackets SET
        player_id = ?, brand = ?, model = ?, year = ?, notes = ?,
        head_size = ?, length = ?, static_weight = ?, swing_weight = ?, balance = ?, stiffness = ?,
        string_pattern = ?, beam_width = ?, grip_size = ?, color = ?, image_url = ?,
        available_for_demo = ?, available_for_sale = ?, sale_price = ?, sale_quantity = ?, demo_condition = ?,
        updated_at = ?
      WHERE id = ?
    `);
    await stmt
      .bind(
        merged.player_id,
        merged.brand,
        merged.model,
        merged.year,
        merged.notes,
        merged.head_size,
        merged.length,
        merged.static_weight,
        merged.swing_weight,
        merged.balance,
        merged.stiffness,
        merged.string_pattern,
        merged.beam_width,
        merged.grip_size,
        merged.color,
        merged.image_url,
        merged.available_for_demo,
        merged.available_for_sale,
        merged.sale_price,
        merged.sale_quantity,
        merged.demo_condition,
        new Date().toISOString(),
        id,
      )
      .run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'DELETE') {
    // Requires admin session
    const isAdmin = await validateAdminSession(request, env);
    if (!isAdmin) {
      return new Response('Unauthorized', { status: 401, headers: corsHeaders });
    }

    await env.DB.prepare('DELETE FROM rackets WHERE id = ?').bind(id).run();
    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
}
