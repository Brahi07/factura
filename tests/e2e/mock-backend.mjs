// Faux serveur Supabase en mémoire, branché sur Playwright (page.route). Imite fidèlement les règles de la
// base (numérotation, totaux calculés côté serveur, instantané de facture, accusés de lecture…).
import { randomUUID } from 'node:crypto';

export const MOCK_URL = 'https://mock.supabase.co';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'access-control-expose-headers': '*',
};

export function createBackend() {
  const state = {
    links: new Map(),        // jeton -> { email, kind, used }
    latest: new Map(),       // email -> dernier jeton valide
    signups: [],
    recoveries: [],
    logins: [],
    passwordUpdates: [],
    confirmDisabled: false,
    resends: [],
    rateLimitLinks: false,
    users: new Map(),        // email -> { id, email }
    profiles: new Map(),     // id -> profile
    invoices: [],
    products: [],           // mémoire produits (user_products), séparée par owner_id comme la RLS
    conversations: [],
    messages: [],
    blocks: [],
    events: [],
    otpRequests: [],
    log: [],
    failNextInvoice: null,
    offline: false,
    themes: [],             // app_themes (config validée comme la liste blanche SQL)
    storage: new Map(),     // bucket theme
    clientErrors: [],
    audit: [],
  };
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const ME = { current: null };

  function ensureUser(email) {
    if (!state.users.has(email)) {
      const id = randomUUID();
      state.users.set(email, { id, email, confirmed: true, password: null });
      state.profiles.set(id, {
        id, email, first_name: '', display_name: '', shop_name: '', shop_phone: null, phone: null, avatar_url: null,
        improve_opt_in: true, onboarded: false, is_admin: false, invoice_seq: 0, created_at: new Date().toISOString(),
      });
    }
    return state.users.get(email);
  }

  function issueLink(email, kind, redirect) {
    const token = randomUUID();
    state.links.set(token, { token, email, kind, used: false, redirect });
    state.latest.set(email, token);   // un nouveau lien invalide les précédents
    return token;
  }

  /** Simule le clic sur le lien de l'e-mail : renvoie ce que Supabase ajouterait à l'adresse de redirection. */
  function clickLink(token, { format = 'hash' } = {}) {
    const link = state.links.get(token);
    const err = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    if (!link || link.used || state.latest.get(link.email) !== token) return err;
    if (format === 'token_hash') return `?token_hash=${token}&type=${link.kind}`; // consommé à l'appel /verify
    link.used = true;
    const u = ensureUser(link.email); u.confirmed = true;
    const sess = sessionFor(u);
    return `#access_token=${sess.access_token}&expires_at=${sess.expires_at}&expires_in=3600&refresh_token=${sess.refresh_token}&token_type=bearer&type=${link.kind}`;
  }

  const sessionFor = (user) => ({
    access_token: `tok-${user.id}`, refresh_token: `ref-${user.id}`, expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer', user: { id: user.id, email: user.email, email_confirmed_at: user.confirmed ? new Date().toISOString() : null },
  });

  const uidFrom = (headers) => {
    const m = /^Bearer tok-(.+)$/.exec(headers.authorization || '');
    return m ? m[1] : null;
  };

  function computeInvoice(body, owner) {
    const items = body.items.map((i) => ({ name: String(i.name).trim(), qty: Number(i.qty), unit: i.unit || null, unit_price: Math.trunc(i.unit_price), amount: Math.round(Number(i.qty) * i.unit_price) }));
    const subtotal = items.reduce((s, i) => s + i.amount, 0);
    const discount = body.discount || 0;
    const total = subtotal - discount;
    const advance = body.advance || 0;
    return { items, subtotal, discount, total, advance, balance: total - advance, client_name: String(body.client_name).trim(), note: body.note ?? null };
  }

  const conversationView = (c, me) => {
    const otherId = c.user_a === me ? c.user_b : c.user_a;
    const o = state.profiles.get(otherId);
    const msgs = state.messages.filter((m) => m.conversation_id === c.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const last = msgs[0];
    return {
      conversation_id: c.id, other_id: otherId, other_name: o.display_name || o.shop_name || 'Utilisateur', other_avatar: o.avatar_url,
      last_kind: last?.kind ?? null, last_body: last?.body ?? null, last_at: last?.created_at ?? c.created_at, last_sender: last?.sender_id ?? null,
      unread: state.messages.filter((m) => m.conversation_id === c.id && m.sender_id !== me && !m.read_at).length,
      blocked: state.blocks.some((b) => b.blocker === me && b.blocked === otherId),
    };
  };

  async function handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const headers = req.headers();
    const reply = (status, body, extra = {}) => route.fulfill({
      status, headers: { ...CORS, 'content-type': 'application/json', ...extra },
      body: body === undefined || body === null ? '' : JSON.stringify(body),
    });
    if (state.offline) return route.abort('internetdisconnected');
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    let body = null;
    try { body = req.postData() ? JSON.parse(req.postData()) : null; } catch { body = null; }
    state.log.push(`${method} ${path}${url.search}`);

    // ---------- Auth (e-mail + mot de passe) ----------
    const limited = () => state.rateLimitLinks;
    const tooMany = () => reply(429, { error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' });
    const redirect = url.searchParams.get('redirect_to');
    if (path === '/auth/v1/signup') {
      const email = String(body.email).toLowerCase();
      if (limited()) return tooMany();
      if (!body.password || body.password.length < 6) return reply(422, { error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
      state.signups.push({ email, password: body.password, fullName: body.data?.full_name, redirect });
      if (state.users.has(email)) return reply(200, { id: randomUUID(), email, identities: [] }); // pas de doublon, pas de fuite
      const u = ensureUser(email);
      u.confirmed = false; u.password = body.password;
      state.profiles.get(u.id).display_name = String(body.data?.full_name || '').slice(0, 100); // trigger SQL 0002
      state.profiles.get(u.id).first_name = String(body.data?.full_name || '').split(' ')[0];
      if (state.confirmDisabled) { u.confirmed = true; return reply(200, sessionFor(u)); }
      issueLink(email, 'signup', redirect);
      return reply(200, { id: u.id, email, confirmation_sent_at: new Date().toISOString() });
    }
    if (path === '/auth/v1/resend') {
      const email = String(body.email).toLowerCase();
      if (limited()) return tooMany();
      state.resends.push({ email, type: body.type });
      const u = state.users.get(email);
      if (u && !u.confirmed) issueLink(email, 'signup', redirect);
      return reply(200, {});
    }
    if (path === '/auth/v1/recover') {
      const email = String(body.email).toLowerCase();
      if (limited()) return tooMany();
      state.recoveries.push({ email, redirect });
      if (state.users.has(email)) issueLink(email, 'recovery', redirect);
      return reply(200, {});
    }
    if (path === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const u = state.users.get(String(body.email).toLowerCase());
      state.logins.push(String(body.email).toLowerCase());
      if (!u || !u.password || u.password !== body.password) return reply(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      if (!u.confirmed) return reply(400, { error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
      return reply(200, sessionFor(u));
    }
    if (path === '/auth/v1/verify') {
      const link = state.links.get(body.token_hash);
      if (!link || link.used || link.token !== state.latest.get(link.email)) return reply(403, { error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
      link.used = true;
      const u = ensureUser(link.email); u.confirmed = true;
      return reply(200, sessionFor(u));
    }
    if (path === '/auth/v1/user') {
      const id = uidFrom(headers);
      const u = [...state.users.values()].find((x) => x.id === id);
      if (!u) return reply(401, { error_code: 'bad_jwt', msg: 'invalid JWT' });
      if (method === 'PUT') {
        if (!body.password || body.password.length < 6) return reply(422, { error_code: 'weak_password', msg: 'weak' });
        if (body.password === u.password) return reply(422, { error_code: 'same_password', msg: 'New password should be different from the old password.' });
        u.password = body.password; state.passwordUpdates.push(u.email);
      }
      return reply(200, { id: u.id, email: u.email, email_confirmed_at: u.confirmed ? new Date().toISOString() : null });
    }
    if (path === '/auth/v1/token') {
      const id = String(body.refresh_token).replace('ref-', '');
      const user = [...state.users.values()].find((u) => u.id === id);
      return user ? reply(200, sessionFor(user)) : reply(400, { error_code: 'refresh_token_not_found' });
    }
    if (path === '/auth/v1/logout') return reply(204, null);

    if (path === '/rest/v1/rpc/get_published_theme') {
      const t = state.themes.find((x) => x.status === 'published');
      return reply(200, t ? { id: t.id, name: t.name, version: t.version, published_at: t.published_at, config: t.config } : null);
    }
    if (path.startsWith('/storage/v1/object/public/theme/')) {
      const ok = state.storage.has(path.replace('/storage/v1/object/public/theme/', ''));
      return route.fulfill({ status: ok ? 200 : 404, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: ok ? PNG : '' });
    }
    const me = uidFrom(headers);
    if (!me) return reply(401, { message: 'JWT missing' });
    ME.current = me;

    // ---------- Profils ----------
    if (path === '/rest/v1/profiles') {
      const p = state.profiles.get(me);
      if (method === 'GET') return reply(200, [p]);
      if (method === 'PATCH') {
        const forbidden = ['is_admin', 'invoice_seq', 'email', 'id'].find((k) => k in body);
        if (forbidden) return reply(403, { message: 'permission denied for table profiles' });
        Object.assign(p, body); return reply(200, [p]);
      }
    }

    // ---------- Factures ----------
    if (path === '/rest/v1/invoices') {
      const q = url.searchParams;
      if (method === 'POST') {
        if (state.failNextInvoice) { const f = state.failNextInvoice; state.failNextInvoice = null; return reply(f.status, { message: f.message }); }
        if (body.owner_id !== me) return reply(403, { message: 'forbidden' });
        const dup = state.invoices.find((i) => i.owner_id === me && i.client_id === body.client_id);
        if (dup) return reply(201, []);
        const p = state.profiles.get(me);
        p.invoice_seq += 1;
        const row = { id: randomUUID(), owner_id: me, client_id: body.client_id, number: p.invoice_seq, ...computeInvoice(body), issued_on: body.issued_on, source: body.source, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        state.invoices.push(row);
        state.events.push({ kind: 'invoice', id: row.id });
        return reply(201, [row]);
      }
      if (method === 'GET') {
        let rows = state.invoices.filter((i) => i.owner_id === me);
        const id = q.get('id'); const cid = q.get('client_id');
        if (id) rows = rows.filter((r) => `eq.${r.id}` === id);
        if (cid) rows = rows.filter((r) => `eq.${r.client_id}` === cid);
        rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
        const lt = q.get('created_at'); if (lt?.startsWith('lt.')) rows = rows.filter((r) => r.created_at < lt.slice(3));
        const lim = Number(q.get('limit') || 1000);
        return reply(200, rows.slice(0, lim));
      }
      if (method === 'PATCH') {
        const id = (url.searchParams.get('id') || '').replace('eq.', '');
        const row = state.invoices.find((i) => i.id === id && i.owner_id === me);
        if (!row) return reply(200, []);
        Object.assign(row, computeInvoice({ ...row, ...body }));
        return reply(200, [row]);
      }
    }

    // ---------- Mémoire produits (user_products) : miroir de la fonction SQL remember_products + RLS ----------
    if (path === '/rest/v1/user_products') {
      const mine = state.products.filter((x) => x.owner_id === me);
      if (method === 'GET') return reply(200, [...mine].sort((a, b) => b.last_used_at.localeCompare(a.last_used_at)));
      if (method === 'DELETE') { const id = (url.searchParams.get('id') || '').replace('eq.', ''); state.products = state.products.filter((x) => !(x.id === id && x.owner_id === me)); return reply(204, null); }
      return reply(403, { message: 'permission denied for table user_products' }); // pas d'écriture directe
    }

    // ---------- RPC ----------
    const rpc = /^\/rest\/v1\/rpc\/(.+)$/.exec(path)?.[1];
    if (rpc === 'remember_products') {
      const key = (n) => String(n).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
      for (const it of body.p_items || []) {
        const name = String(it.name || '').trim(); const k = key(name);
        if (!k || /^[0-9 ]+$/.test(k)) continue;
        const price = Number.isInteger(it.price) && it.price > 0 ? it.price : null;
        const heard = key(it.heard || '');
        let row = state.products.find((x) => x.owner_id === me && x.name_key === k);
        if (!row) { row = { id: randomUUID(), owner_id: me, name, name_key: k, unit: it.unit || null, aliases: [], prices: [], uses: 0, last_used_at: '' }; state.products.push(row); }
        if (price) row.prices = [price, ...row.prices.filter((p) => p !== price)].slice(0, 5);
        if (heard && heard !== k && !row.aliases.includes(heard)) row.aliases = [heard, ...row.aliases].slice(0, 20);
        row.unit = it.unit || row.unit; row.uses += 1; row.last_used_at = new Date().toISOString();
      }
      return reply(204, null);
    }
    if (rpc === 'track_event') { if (state.profiles.get(me)?.suspended_at) return reply(204, null); state.events.push({ kind: body.p_kind, id: body.p_event_id }); return reply(204, null); }
    if (rpc === 'my_conversations') {
      return reply(200, state.conversations.filter((c) => c.user_a === me || c.user_b === me)
        .map((c) => conversationView(c, me)).filter((v) => v.last_kind || state.conversations.find((c) => c.id === v.conversation_id).created_by === me));
    }
    if (rpc === 'find_user_limited') {
      const q = String(body.p_query).toLowerCase().replace(/\s/g, '');
      const found = [...state.profiles.values()].filter((p) => p.id !== me && p.onboarded && (p.email === q || p.phone === q));
      return reply(200, found.map((p) => ({ id: p.id, display_name: p.display_name, shop_name: p.shop_name, avatar_url: p.avatar_url, email_hint: `${p.email[0]}***@${p.email.split('@')[1]}`, via: p.email === q ? 'email' : 'phone' })));
    }
    if (rpc === 'open_conversation') {
      const [a, b] = [me, body.p_other].sort();
      let c = state.conversations.find((x) => x.user_a === a && x.user_b === b);
      if (!c) { c = { id: randomUUID(), user_a: a, user_b: b, created_by: me, created_at: new Date().toISOString() }; state.conversations.push(c); }
      return reply(200, c.id);
    }
    if (rpc === 'conversation_info') {
      const c = state.conversations.find((x) => x.id === body.p_conversation && (x.user_a === me || x.user_b === me));
      return reply(200, c ? [conversationView(c, me)] : []);
    }
    if (rpc === 'mark_read') {
      state.messages.filter((m) => m.conversation_id === body.p_conversation && m.sender_id !== me && !m.read_at).forEach((m) => { m.read_at = new Date().toISOString(); });
      return reply(204, null);
    }
    if (rpc === 'set_blocked') {
      state.blocks = state.blocks.filter((b) => !(b.blocker === me && b.blocked === body.p_target));
      if (body.p_blocked) state.blocks.push({ blocker: me, blocked: body.p_target });
      return reply(204, null);
    }
    if (rpc === 'admin_stats') {
      if (!state.profiles.get(me).is_admin) return reply(400, { message: 'forbidden' });
      const series = Array.from({ length: body.p_days }, (_, i) => ({ day: new Date(Date.now() - (body.p_days - 1 - i) * 864e5).toISOString().slice(0, 10), visit: i % 3, install: i === 5 ? 1 : 0, invoice: i % 4 }));
      return reply(200, { generated_at: new Date().toISOString(), first_event_at: new Date(Date.now() - 40 * 864e5).toISOString(), users_total: state.profiles.size, totals: { visit: 51, install: 1, invoice: 10 }, today: { visit: 1, install: 0, invoice: 0 }, series });
    }
    if (rpc?.startsWith('admin_') || rpc === 'report_client_error') return adminRpc(rpc, body, me, reply);
    if (rpc === 'delete_my_account') { state.profiles.delete(me); return reply(204, null); }
    if (rpc === 'submit_corrections') return reply(204, null);

    if (method === 'POST' && path.startsWith('/storage/v1/object/theme/')) {
      if (!state.profiles.get(me)?.is_admin || state.profiles.get(me)?.suspended_at) return reply(403, { message: 'new row violates row-level security policy' });
      state.storage.set(path.replace('/storage/v1/object/theme/', ''), true);
      return reply(200, { Key: path });
    }

    // ---------- Messages ----------
    if (path === '/rest/v1/messages') {
      const q = url.searchParams;
      if (method === 'GET') {
        const cid = (q.get('conversation_id') || '').replace('eq.', '');
        let rows = state.messages.filter((m) => m.conversation_id === cid);
        const gt = q.get('created_at'); if (gt?.startsWith('gt.')) rows = rows.filter((m) => m.created_at > gt.slice(3));
        rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
        return reply(200, rows.slice(0, Number(q.get('limit') || 40)));
      }
      if (method === 'POST') {
        const conv = state.conversations.find((c) => c.id === body.conversation_id && (c.user_a === me || c.user_b === me));
        if (!conv || body.sender_id !== me) return reply(403, { message: 'forbidden' });
        const dup = state.messages.find((m) => m.sender_id === me && m.client_id === body.client_id);
        if (dup) return reply(201, []);
        const row = { id: randomUUID(), read_at: null, created_at: new Date().toISOString(), body: null, voice_path: null, voice_seconds: null, invoice_id: null, invoice_snapshot: null, ...body };
        if (body.kind === 'invoice') {
          const inv = state.invoices.find((i) => i.id === body.invoice_id && i.owner_id === me);
          if (!inv) return reply(404, { message: 'invoice_not_found' });
          const p = state.profiles.get(me);
          row.invoice_snapshot = { number: inv.number, client_name: inv.client_name, items: inv.items, subtotal: inv.subtotal, discount: inv.discount, advance: inv.advance, total: inv.total, balance: inv.balance, issued_on: inv.issued_on, note: inv.note, seller_name: p.shop_name || p.display_name, seller_phone: p.shop_phone };
        }
        state.messages.push(row);
        return reply(201, [row]);
      }
    }

    return reply(404, { message: `mock: route non gérée ${method} ${path}` });
  }

  function adminRpc(rpc, body, me, reply) {
    if (rpc === 'report_client_error') { state.clientErrors.push({ at: new Date().toISOString(), message: body.p_message, source: body.p_source }); return reply(204, null); }
    const p = state.profiles.get(me);
    if (!p?.is_admin || p.suspended_at) return reply(403, { code: '42501', message: 'forbidden' });
    const now = new Date(); const d0 = new Date(now.toISOString().slice(0, 10)).getTime();
    const profs = [...state.profiles.values()];
    const stamp = (a) => a.map((x) => ({ ...x, t: new Date(x.created_at).getTime() }));
    const log = (action, entity, id, meta) => state.audit.push({ at: now.toISOString(), action, entity, entity_id: id, admin: p.display_name || p.email, meta });
    const validate = (c) => {
      const KEYS = ['primary', 'primary_dark', 'page_bg', 'text', 'text_muted', 'button_bg', 'button_text', 'nav_bg', 'nav_active', 'chat_bg_color', 'bubble_mine', 'bubble_mine_text', 'bubble_other', 'bubble_other_text', 'input_bg', 'input_border', 'voice_bg', 'voice_wave', 'card_bg', 'radius_card', 'radius_button', 'radius_input', 'radius_bubble', 'chat_bg_opacity', 'card_style', 'button_style', 'voice_style', 'home_title', 'home_subtitle', 'welcome_text', 'chat_bg_image', 'logo'];
      for (const k of Object.keys(c || {})) if (!KEYS.includes(k)) throw Object.assign(new Error(`invalid_theme_key:${k}`), { bad: true });
      return c || {};
    };
    try {
      if (rpc === 'admin_overview') {
        const inv = state.invoices; const ev = (k) => state.events.filter((e) => e.kind === k).length;
        return reply(200, { generated_at: now.toISOString(), tracking_since: state.events.length ? now.toISOString() : null,
          users: { total: profs.length, suspended: profs.filter((x) => x.suspended_at).length, today: stamp(profs).filter((x) => x.t >= d0).length, week: profs.length, month: profs.length, dau: new Set(state.events.map((e) => e.user).filter(Boolean)).size, mau: new Set(state.events.map((e) => e.user).filter(Boolean)).size },
          invoices: { total: inv.length, today: inv.length, week: inv.length, month: inv.length, by_voice: inv.filter((i) => i.source === 'voice').length, shared: ev('share'), downloaded: ev('download') },
          conversations: { total: state.conversations.length, active_today: 0, messages_today: state.messages.length, messages_total: state.messages.length, voice_messages: state.messages.filter((m) => m.kind === 'voice').length, voice_dictations: ev('voice_dictation'), voice_confirmations: ev('voice_confirm') } });
      }
      if (rpc === 'admin_series') {
        const n = Math.min(60, Math.max(1, Math.round((new Date(body.p_to) - new Date(body.p_from)) / 864e5) + 1));
        return reply(200, Array.from({ length: n }, (_, i) => ({ bucket: new Date(new Date(body.p_from).getTime() + i * 864e5).toISOString().slice(0, 10), new_users: i === n - 1 ? profs.length : 0, invoices: i === n - 1 ? state.invoices.length : 0, messages: 0, active: 0, voice: 0 })));
      }
      if (rpc === 'admin_health') return reply(200, { generated_at: now.toISOString(), db_bytes: 12 * 1024 * 1024, storage_bytes: 2048, storage_objects: state.storage.size, connections: 3, rows: {}, errors_24h: state.clientErrors.length, errors_7d: state.clientErrors.length, recent_errors: state.clientErrors });
      if (rpc === 'admin_users') {
        const q = String(body.p_query || '').toLowerCase();
        return reply(200, profs.filter((x) => !q || x.email.includes(q) || (x.display_name || '').toLowerCase().includes(q)).map((x) => ({ id: x.id, display_name: x.display_name, shop_name: x.shop_name, email: x.email, created_at: x.created_at, suspended_at: x.suspended_at || null, suspended_reason: x.suspended_reason || null, is_admin: x.is_admin, invoices: state.invoices.filter((i) => i.owner_id === x.id).length, voice_invoices: 0, last_active: null })));
      }
      if (rpc === 'admin_set_suspended') {
        const t = state.profiles.get(body.p_user);
        if (!t || t.id === me || t.is_admin) return reply(403, { code: '42501', message: 'forbidden' });
        t.suspended_at = body.p_suspended ? now.toISOString() : null; t.suspended_reason = body.p_suspended ? body.p_reason : null;
        log(body.p_suspended ? 'admin_suspend' : 'admin_reactivate', 'user', t.id, { reason: body.p_reason });
        return reply(204, null);
      }
      if (rpc === 'admin_audit') return reply(200, [...state.audit].reverse());
      if (rpc === 'admin_theme_list') return reply(200, state.themes.map((t) => ({ ...t })));
      if (rpc === 'admin_theme_save') {
        const cfg = validate(body.p_config); let t = state.themes.find((x) => x.id === body.p_id && x.status === 'draft');
        if (!t) { t = { id: randomUUID(), status: 'draft', version: 0, created_at: now.toISOString() }; state.themes.push(t); }
        Object.assign(t, { name: body.p_name, config: cfg, updated_at: now.toISOString(), published_at: t.published_at || null }); log('admin_theme_save', 'theme', t.id, { name: t.name });
        return reply(200, t.id);
      }
      if (rpc === 'admin_theme_publish') {
        const t = state.themes.find((x) => x.id === body.p_id); if (!t || t.status === 'published') return reply(400, { message: 'theme_not_found' });
        const was = t.status; state.themes.filter((x) => x.status === 'published').forEach((x) => { x.status = 'archived'; });
        t.status = 'published'; t.version = Math.max(0, ...state.themes.map((x) => x.version)) + 1; t.published_at = t.updated_at = now.toISOString();
        log(was === 'archived' ? 'admin_theme_restore' : 'admin_theme_publish', 'theme', t.id, { name: t.name });
        return reply(200, { id: t.id, version: t.version });
      }
      if (rpc === 'admin_theme_unpublish') { state.themes.filter((x) => x.status === 'published').forEach((x) => { x.status = 'archived'; }); log('admin_theme_reset', 'theme', '-', {}); return reply(204, null); }
      if (rpc === 'admin_theme_delete_draft') { state.themes = state.themes.filter((x) => !(x.id === body.p_id && x.status === 'draft')); return reply(204, null); }
    } catch (e) { if (e.bad) return reply(400, { message: e.message }); throw e; }
    return reply(404, { message: `mock: rpc admin inconnue ${rpc}` });
  }

  return {
    state,
    clickLink,
    latestLink: (email) => state.latest.get(email),
    install: async (context) => { await context.route(`${MOCK_URL}/**`, handle); },
    /** Crée un utilisateur déjà inscrit (pour tester la messagerie). */
    seedUser(email, profile) {
      const u = ensureUser(email);
      Object.assign(state.profiles.get(u.id), { onboarded: true, ...profile });
      return u;
    },
  };
}
