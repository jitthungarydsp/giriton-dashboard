const SETTLEMENT_SCHEMA = "settlement";
const PUBLIC_SCHEMA = "public";
const HUB_SESSION_COOKIE = "jitt_hub_session";
const HUB_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function cleanEnv(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function cookieValue(request, name) {
  const cookieHeader = request.headers.get("cookie") || "";
  const cookie = cookieHeader
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : "";
}

function base64UrlEncode(value) {
  const bytes = value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value) {
  const base64 = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function normalizedLogin(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLocaleLowerCase()
    .replace(/\s+/g, " ");
}

function publicPwaUser(row) {
  const username = key(row?.username);
  const role = key(row?.role || "user");
  const isDashboardAdmin = ["admin", "superadmin"].includes(role.toLowerCase()) || normalizedLogin(username) === "admin";
  return {
    username,
    courierId: key(row?.courier_id || row?.courierId),
    role,
    canViewSettlementDashboard: isDashboardAdmin,
    canViewCoordinatorHub: role.toLowerCase() === 'supercoordinator',
  };
}

async function signingKey(env) {
  const secret = cleanEnv(env.SUPABASE_READ_KEY || env.SUPABASE_SERVICE_ROLE_KEY);
  if (!secret) throw new Error("Missing SUPABASE_READ_KEY.");
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`jitthub-session-v1:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function sameBytes(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

async function verifyPwaPassword(password, storedHash) {
  const [scheme, iterations, saltBase64, expectedBase64] = String(storedHash || "").split("$", 4);
  if (scheme !== "pbkdf2_sha256" || !/^\d+$/.test(iterations) || !saltBase64 || !expectedBase64) return false;
  try {
    const expected = base64UrlDecode(expectedBase64.replace(/\+/g, "-").replace(/\//g, "_"));
    const passwordKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const actual = new Uint8Array(await crypto.subtle.deriveBits({
      name: "PBKDF2",
      hash: "SHA-256",
      salt: base64UrlDecode(saltBase64.replace(/\+/g, "-").replace(/\//g, "_")),
      iterations: Number(iterations),
    }, passwordKey, expected.length * 8));
    return sameBytes(actual, expected);
  } catch {
    return false;
  }
}

async function findPwaUser(env, username) {
  const select = "courier_id,username,role,active,password_hash";
  const exactRows = await supabaseFetch(env, PUBLIC_SCHEMA, "pwa_users", {
    select,
    username: `eq.${username}`,
    limit: 1,
  });
  if (exactRows[0]) return exactRows[0];
  const wanted = normalizedLogin(username);
  const rows = await supabaseFetch(env, PUBLIC_SCHEMA, "pwa_users", { select, limit: 10000 });
  return rows.find((row) => normalizedLogin(row.username) === wanted) || null;
}

async function createHubSession(user, env) {
  const payload = base64UrlEncode(JSON.stringify({ user, expiresAt: Date.now() + HUB_SESSION_MAX_AGE_SECONDS * 1000 }));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(env), new TextEncoder().encode(payload)));
  return `${payload}.${base64UrlEncode(signature)}`;
}

async function readHubSession(request, env) {
  const token = cookieValue(request, HUB_SESSION_COOKIE);
  const [payload, signature] = token.split(".", 2);
  if (!payload || !signature) return null;
  try {
    const valid = await crypto.subtle.verify("HMAC", await signingKey(env), base64UrlDecode(signature), new TextEncoder().encode(payload));
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    return Number(data?.expiresAt || 0) > Date.now() ? data.user || null : null;
  } catch {
    return null;
  }
}

function hasSettlementDashboardAccess(user) {
  return Boolean(user && (user.canViewSettlementDashboard || isHubSuperCoordinator(user) || isHubTeamLead(user)));
}

// A coordinator is granted access only to explicitly reviewed Hub endpoints.
// Keep this policy separate from the admin authorization until each endpoint's
// response has a non-financial coordinator projection.
function isHubSuperCoordinator(user) {
  return key(user?.role).toLowerCase() === 'supercoordinator';
}
function isHubTeamLead(user) { return key(user?.role).toLowerCase() === 'teamlead'; }
function isHubOperationalRole(user) { return isHubSuperCoordinator(user)||isHubTeamLead(user); }

function hubSuperCoordinatorEndpointAllowed(path, method) {
  const allowed = {
    '/api/me': ['GET'], '/api/logout': ['POST'],
    '/api/courier-reki': ['GET'], '/api/hub-quality': ['POST'],
    '/api/courier360': ['GET'], '/api/courier360-active': ['GET'],
    '/api/courier360-profile': ['GET'], '/api/courier360-portrait': ['GET'],
    '/api/courier360-document': ['GET'],
    '/api/courier-attendance': ['GET'], '/api/courier360-route-search':['GET'],
    '/api/courier360-courier-routes':['GET'], '/api/courier360-vehicle-search':['GET'],
    '/api/courier-performance':['GET'],
    '/api/hub-vehicle-day':['GET','POST'],
  };
  return Boolean(allowed[path]?.includes(method));
}
function hubTeamLeadEndpointAllowed(path, method) {
  if(hubSuperCoordinatorEndpointAllowed(path,method))return true;
  const allowed={
    '/api/schedule-week':['GET'],'/api/schedule-courier-month':['GET'],
    '/api/schedule-month-brief':['GET'],'/api/schedule-day-draft':['GET'],
    '/api/schedule-booking-preview':['GET'],'/api/schedule-booking-attempts':['GET'],
    '/api/schedule-month-brief/hub-refresh':['GET','POST'],'/api/hub-vehicle-day':['GET','POST'],
    '/api/jobs':['GET','POST'],'/api/database-search':['GET'],'/api/teamlead-daily':['GET'],
  };
  return Boolean(allowed[path]?.includes(method));
}

// Select individual fields instead of returning a full courier_master row:
// future database columns must not silently become visible to this role.
function superCoordinatorCourierProfile(profile) {
  if (!profile || typeof profile !== 'object') return null;
  return Object.fromEntries(['courier_id','courier_name','phone_number','email','warehouse_name']
    .filter(field => Object.hasOwn(profile, field)).map(field => [field, profile[field]]));
}

// Non-financial fields in the operational and quality views. Unknown fields are
// omitted, so adding a new source field cannot widen coordinator access.
const SUPER_COORDINATOR_FIELDS = new Set(`
  courier courierId courier_id courierName courier_name id name warehouse warehouse_name warehouse_code email phone_number
  date periodStart performancePeriodStart month generatedAt updatedAt created_at updated_at source sources table available count
  operational currentWorking label fresh lastSourceAt hubStatus attendance attendanceFresh liveStatus liveDelay route routeHistory
  shifts nextShift dayStatistics logs at detail actor route_id work_date status shift_status warehouse_id deliveries_completed stops_total
  departed_at returned_at fetched_at start end active activity_status checkin_start checkin_end
  totalStops completedStops nextStop lastKnownNextStop stopsFresh stopsUpdatedAt departedAt returnedAt plannedReturn vehiclePlate lastUsedOn
  position orderId address state windowFrom windowTo plannedArrival estimatedArrival actualArrival delayMinutes note
  total completed express city other items type typeLabel stops orders routeType distanceKm durationMinutes
  monthlyPerformance summary routes qualitySummary noShowCount lateShiftCount uncleanedTimeWindowLateCount
  uncleanedTimeWindowLateMinutes cleanedTimeWindowLateCount cleanedTimeWindowLateMinutes ok details noShow lateShift
  uncleanedTimeWindowLate cleanedTimeWindowLateCount cleanedTimeWindowLateMinutes cleanedTimeWindowLate
  complaints complaintNote complaintAssignees complaintAssignments topic message created_by admin_response responded_at responded_by
  partnerDecision partnerDecisionWarning reason reference respondedAt
  forwarded_at closed_at affected_items routeId signalKind signalId signalCreatedAt signalOrigin courierWritten
  title category text work_date day shift_key late_start_minutes late_stop_count late_stop_minutes
  partial dates error
  couriers courier_id courierName courier_name profile canUploadPortrait warehouseCode statusLabel
  routeIds routeCount activeRows today isActive fetchedAt deliveryDate workDate arrival departure
  shifts status fresh directWarehouses searchText routeIds dateFrom dateTo activeWork registered
  noShowCount lateShiftCount late_start_minutes late_stop_count late_stop_minutes qualitySummary
  syncedAt attendanceFresh unmatchedShifts checkin checkout totalCount lastUpdated initial statusReason
  complaintsComplete respondedAt forwardedAt closedAt openedAt signalTopic signal_type message_type
  documents document_type file_name uploaded_at uploaded_by
`.trim().split(/\s+/));

function superCoordinatorOperationalProjection(value) {
  if(Array.isArray(value))return value.map(superCoordinatorOperationalProjection);
  if(!value||typeof value!=='object')return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([field])=>SUPER_COORDINATOR_FIELDS.has(field))
    .map(([field,item])=>[field,superCoordinatorOperationalProjection(item)]));
}


async function currentPwaUser(request, env) {
  return readHubSession(request, env);
}

async function requireDashboardUser(request, env) {
  const user = await currentPwaUser(request, env);
  if (!user) return { error: jsonResponse({ error: "Bejelentkezés szükséges." }, 401) };
  if (!hasSettlementDashboardAccess(user)) {
    return { error: jsonResponse({ error: "Ehhez az oldalhoz admin jogosultság szükséges." }, 403) };
  }
  return { user };
}

function authenticatedJson(payload, status, sessionToken = "") {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  if (sessionToken) {
    headers.set("set-cookie", `${HUB_SESSION_COOKIE}=${sessionToken}; Max-Age=${HUB_SESSION_MAX_AGE_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`);
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

async function authenticateAgainstPwa(env, username, password) {
  // The PWA backend is the source of truth for credentials.  In particular it
  // still supports the legacy user store while the account migration is in
  // progress; checking the Supabase table only would reject a valid PWA login.
  const pwaUrl = cleanEnv(env.PWA_API_URL || "https://futar.jitt.hu");
  const response = await fetch(`${pwaUrl}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (response.status === 401) return null;
  if (!response.ok) {
    throw new Error(`PWA belépési szolgáltatás hibája (${response.status}).`);
  }
  const payload = await response.json().catch(() => null);
  if (!payload?.user) throw new Error("A PWA belépési szolgáltatás érvénytelen választ adott.");
  return publicPwaUser(payload.user);
}

async function loginWithPwa(request, env) {
  const body = await request.json().catch(() => null);
  const username = String(body?.username || "").trim();
  const password = String(body?.password || "");
  if (!username || !password) {
    return jsonResponse({ error: "Felhasználónév és jelszó szükséges." }, 400);
  }

  const user = await authenticateAgainstPwa(env, username, password);
  if (!user) {
    return authenticatedJson({ error: "Hibás felhasználónév vagy jelszó." }, 401);
  }
  if (!hasSettlementDashboardAccess(user)) {
    return authenticatedJson({ error: "Ehhez az oldalhoz admin jogosultság szükséges." }, 403);
  }
  return authenticatedJson({ user }, 200, await createHubSession(user, env));
}

async function dashboardSession(request, env) {
  const result = await requireDashboardUser(request, env);
  if (result.error) return result.error;
  return jsonResponse({ user: result.user });
}

function logoutHub() {
  return new Response(JSON.stringify({ ok: true }), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "set-cookie": `${HUB_SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`,
    },
  });
}

function parseMonth(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/);
  if (match) {
    return `${match[1]}-${match[2]}-01`;
  }
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function monthEnd(periodStart) {
  const [year, month] = periodStart.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function money(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.round(number) : 0;
}

function metricNumber(value) {
  return value === null || value === undefined ? null : Number(value);
}

function key(value) {
  return String(value || "").trim();
}

function formatIdList(values) {
  return values
    .map((value) => key(value))
    .filter(Boolean)
    .map((value) => `"${value.replace(/"/g, '\\"')}"`)
    .join(",");
}

function formatNumericIdList(values) {
  return values
    .map((value) => key(value))
    .filter((value) => /^\d+$/.test(value))
    .join(",");
}

async function supabaseFetch(env, schema, table, params) {
  const supabaseUrl = cleanEnv(env.SUPABASE_URL);
  const supabaseKey = cleanEnv(env.SUPABASE_READ_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY);
  if (!supabaseUrl || !supabaseKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_READ_KEY.");
  }

  const url = new URL(`${supabaseUrl}/rest/v1/${table}`);
  Object.entries(params || {}).forEach(([name, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(name, String(value));
    }
  });

  const requested = Number(params?.limit || 1000);
  const rows = [];
  while (rows.length < requested) {
    const size = Math.min(500, requested - rows.length);
    url.searchParams.set("limit", String(size));
    url.searchParams.set("offset", String(Number(params?.offset || 0) + rows.length));
    const response = await fetch(url, { headers: {
      apikey: supabaseKey, authorization: `Bearer ${supabaseKey}`, "accept-profile": schema,
    }});
    const text = await response.text();
    if (!response.ok) throw new Error(`${schema}.${table}: HTTP ${response.status} ${text.slice(0,500)}`);
    const batch = text ? JSON.parse(text) : [];
    rows.push(...batch);
    if (batch.length < size) break;
  }
  return rows;
}

async function courierIdentityAliases(env) {
  const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
  if(!service)return [];
  return supabaseFetch({...env,SUPABASE_READ_KEY:service},PUBLIC_SCHEMA,'courier_identity_alias',{
    select:'legacy_courier_id,canonical_courier_id,effective_from',order:'legacy_courier_id',limit:5000,
  });
}

function settlementWasReset(states) {
  const settlement = states?.settlement || {};
  return key(settlement.status).toLowerCase() !== "done" && (
    /új pénzügyi snapshot|uj penzugyi snapshot/i.test(settlement.status_note || "") ||
    key(settlement.updated_by).toLowerCase() === "finance-snapshot-refresh"
  );
}

function statusForRow(row, closure) {
  const label = key(row.dashboardStatus);
  const states = row.workflowStates;
  if (states) {
    if (label === "Reklamáció") return label;
    if (settlementWasReset(states)) return "Elszámolás elfogadásra vár";
    if (key(states.invoice_payment?.status).toLowerCase() === "done" || closure?.status === "done") return "Kifizetve";
  }
  return ({ "TIG-re vár": "Teljesítés-összesítőre vár", "TIG elfogadásra vár": "Teljesítés-összesítő áttekintésre vár" })[label] || label || "Állapot nem elérhető";
}

const settlementWorkflowKeys = ['settlement','tig','invoice_submit','invoice_check','invoice_payment'];

function courierWorkflowProgress(row, closure) {
  const states = row.workflowStates || {};
  const readyAt = {
    'Elszámolás készül':0, 'Elszámolás':0, 'Elszámolás elfogadásra vár':0,
    'Teljesítés-összesítőre vár':1, 'Teljesítés-összesítő áttekintésre vár':1,
    'Számlafeltöltésre vár':2, 'Számla ellenőrzésre vár':3, 'Kifizetésre vár':4, 'Kifizetve':5,
  };
  if (settlementWasReset(states)) return {completed:[],current:'settlement'};
  const label = statusForRow(row, closure);
  const currentIndex = closure?.status === 'done' || states.invoice_payment?.status === 'done' ? 5 : readyAt[label];
  const completed = settlementWorkflowKeys.filter((action,index) => index < currentIndex || states[action]?.status === 'done');
  const hasEvidence = currentIndex !== undefined || settlementWorkflowKeys.some(action => Boolean(states[action]?.status));
  return {completed,current:hasEvidence ? settlementWorkflowKeys.find(action => !completed.includes(action)) || null : null};
}

async function loadLatestFinanceSnapshots(env, periodStart, courierId, { trendOnly = false, amountsOnly = false } = {}) {
  if(amountsOnly&&!courierId){
    try{
      const rows=await supabaseFetch(env,SETTLEMENT_SCHEMA,'rpc/hub_dashboard_finance_totals',{
        p_period_start:periodStart,order:'courier_id',limit:10000});
      const result=rows.map(row=>({...row,items:Object.entries(row.amounts||{}).map(([item_key,amount_value])=>({section:'finance',amount_kind:'huf',item_key,amount_value}))}));
      const byId=new Map(result.map(row=>[row.id,row]));
      for(let offset=0;offset<result.length;offset+=40){
        const batch=result.slice(offset,offset+40);
        const fees=await supabaseFetch(env,SETTLEMENT_SCHEMA,'courier_finance_snapshot_item',{select:'snapshot_id,section,item_key,amount_value,amount_kind',snapshot_id:`in.(${batch.map(row=>row.id).join(',')})`,section:'eq.finance',amount_kind:'eq.huf',item_key:'in.(vehicle_fee,device_fee)',order:'snapshot_id.asc,item_key.asc',limit:1000});
        for(const item of fees)byId.get(item.snapshot_id)?.items.push(item);
      }
      return result;
    }catch(error){if(!/HTTP (400|403|404)\b/.test(String(error.message)))throw error;}
  }
  // Load the whole month's identities, including couriers without an import row.
  const select = trendOnly ? 'id,courier_id,version' : amountsOnly
    ? 'id,courier_id,courier_name,warehouse_label,version,created_at,metadata_income_total:metadata->income_total,metadata_deduction_total:metadata->deduction_total,metadata_payable_total:metadata->payable_total'
    : 'id,courier_id,courier_name,warehouse_label,version,metadata,created_at';
  let parents;
  if(!courierId) {
    try {
      parents = await supabaseFetch(env, SETTLEMENT_SCHEMA, 'rpc/pwa_dashboard_latest_finance_snapshots', {
        p_period_start:periodStart,select,courier_id:courierId?`eq.${courierId}`:undefined,order:'courier_id.asc',limit:100000,
      });
    } catch(error) {
      // Older installations may not yet expose the read-only projection.
      // Real database/network errors must not be disguised as missing data.
      if(!/HTTP (400|403|404)\b/.test(String(error.message)))throw error;
    }
  }
  parents ??= await supabaseFetch(env, SETTLEMENT_SCHEMA, "courier_finance_snapshot", {
    select,
    period_start: `eq.${periodStart}`,
    courier_id: courierId ? `eq.${courierId}` : undefined,
    order: "courier_id.asc,version.desc,created_at.desc,id.desc", limit: courierId?1:100000,
  });
  const latest = new Map();
  for (const row of parents) if (!latest.has(key(row.courier_id))) latest.set(key(row.courier_id), row);
  const snapshots = [...latest.values()];
  if(amountsOnly)for(const snapshot of snapshots)snapshot.metadata={
    income_total:snapshot.metadata_income_total??snapshot.metadata?.income_total,
    deduction_total:snapshot.metadata_deduction_total??snapshot.metadata?.deduction_total,
    payable_total:snapshot.metadata_payable_total??snapshot.metadata?.payable_total,
  };
  // Only fetch item rows for the latest versions, not every historical version.
  const batchSize=trendOnly?100:40;
  for (let offset = 0; offset < snapshots.length; offset += batchSize) {
    const batch = snapshots.slice(offset, offset + batchSize);
    const items = await supabaseFetch(env, SETTLEMENT_SCHEMA, "courier_finance_snapshot_item", {
      select: trendOnly||amountsOnly?'snapshot_id,section,item_key,amount_value,amount_kind':"snapshot_id,section,item_key,item_label,amount_value,amount_kind,note,display_order",
      ...(trendOnly||amountsOnly?{section:'eq.finance',amount_kind:'eq.huf'}:{}),
      ...(amountsOnly?{item_key:'in.(base,tip,delay_bonus,compliance_bonus,address_bonus_kifli,kiflis_bonus_malus,monthly_bonus,monthly_malus,bonus_malus,manual_bonus,manual_malus,customer_rating,loyalty_bonus,correction,correction_income,correction_deduction,atm_effect,vehicle_fee,device_fee,other_expense,salary_advance,reserve,insurance_fee,income,deductions,payable)'}:{}),
      ...(trendOnly?{item_key:'in.(delay_bonus,compliance_bonus,address_bonus_kifli,kiflis_bonus_malus,monthly_bonus,monthly_malus,bonus_malus,manual_bonus,manual_malus,customer_rating,loyalty_bonus)'}:{}),
      // Match the unique (snapshot_id, section, item_key) index for stable, bounded paging.
      snapshot_id: `in.(${batch.map(row => row.id).join(",")})`, order: "snapshot_id.asc,section.asc,item_key.asc", limit: 100000,
    });
    const itemsBySnapshot=new Map(batch.map(row=>[row.id,[]]));
    for(const item of items)itemsBySnapshot.get(item.snapshot_id)?.push(item);
    for(const row of batch)row.items=itemsBySnapshot.get(row.id);
  }
  return snapshots;
}

async function loadSalaryAdvanceAdditions(env, periodStart, courierId) {
  const months=(Array.isArray(periodStart)?periodStart:[periodStart]).map(value=>value.slice(0,7)).sort();
  const [lastYear,lastMonth]=months[months.length-1].split('-').map(Number);
  const end=new Date(Date.UTC(lastYear,lastMonth,1)).toISOString().slice(0,10);
  const dateFilter={and:`(start_date.gte.${months[0]}-01,start_date.lt.${end})`, ...(courierId ? {courier_id:`eq.${courierId}`} : {})};
  const [plans, requests] = await Promise.all([
    supabaseFetch(env, SETTLEMENT_SCHEMA, "courier_salary_advance_plan", {
      select: "id,courier_id,courier_name,requested_amount_huf,start_date,status", ...dateFilter,status:'in.(open,done)',order: "id.asc", limit: 10000,
    }),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "courier_salary_advance_request", {
      select: "id,courier_id,courier_name,requested_amount_huf,start_date,status,plan_id", ...dateFilter,plan_id:'is.null',status:'in.(approved,paid,closed)',order: "id.asc", limit: 10000,
    }),
  ]);
  // A linked request and its repayment plan represent the same advance.
  return [...plans.filter(row => ["open","done"].includes(key(row.status).toLowerCase())),
    ...requests.filter(row => !row.plan_id && ["approved","paid","closed"].includes(key(row.status).toLowerCase()))]
    .filter(row => months.includes(key(row.start_date).slice(0,7)));
}

function snapshotAmountMap(snapshot) {
  const amounts = new Map();
  for (const item of snapshot?.items || []) {
    if (item?.section === "finance" && item?.amount_kind === "huf") {
      amounts.set(key(item.item_key), money(item.amount_value));
    }
  }
  return amounts;
}

function buildCourierRow(row, profile, workload, closure, snapshot, processMetric, { missingSummary = false } = {}) {
  // A PWA finance snapshot is the published, immutable financial source.  The
  // old profile view misses later manual corrections, which made the Hub show
  // a different total from the courier's actual settlement card.
  const values = snapshotAmountMap(snapshot);
  const metadata = snapshot?.metadata && typeof snapshot.metadata === "object" ? snapshot.metadata : {};
  const snapshotHasFinance = values.size > 0;
  const amount = (snapshotKey, fallback) => snapshotHasFinance
    ? money(values.get(snapshotKey) ?? 0) : money(fallback);
  const base = amount("base", row.courier_base_rate_huf);
  const tip = amount("tip", row.tip_huf);
  const delay = amount("delay_bonus", row.delay_bonus_huf);
  const compliance = amount("compliance_bonus", row.compliance_bonus_huf);
  const otherBonus = amount("address_bonus_kifli", row.other_route_bonus_huf);
  const kifliNet = amount("kiflis_bonus_malus", row.imported_bonus_huf - Math.abs(money(row.imported_malus_huf)));
  const importedBonus = values.has("kiflis_bonus_malus") ? Math.max(kifliNet, 0) : amount("monthly_bonus", row.imported_bonus_huf);
  const manualNet = amount("bonus_malus", row.manual_bonus_huf - Math.abs(money(row.manual_malus_huf)));
  const jittBonus = values.has("bonus_malus") ? Math.max(manualNet, 0) : amount("manual_bonus", row.manual_bonus_huf);
  const customerRating = amount("customer_rating", row.customer_rating_bonus_huf);
  const loyalty = amount("loyalty_bonus", row.loyalty_bonus_huf);
  const correctionNet = amount("correction", (row.correction_bonus_huf || row.correction_income_huf) - Math.abs(money(row.correction_deduction_huf)));
  const correctionIncome = values.has("correction_income") ? amount("correction_income", 0) : Math.max(correctionNet, 0);
  const bonus = delay + compliance + otherBonus + importedBonus + jittBonus + customerRating + loyalty;
  const monthlyMalus = values.has("kiflis_bonus_malus") ? Math.abs(Math.min(kifliNet, 0)) : values.has("monthly_malus")
    ? Math.abs(amount("monthly_malus", 0)) : Math.abs(Math.min(kifliNet, 0)) || Math.abs(money(row.imported_malus_huf || row.malus_huf));
  const jittMalus = values.has("bonus_malus") ? Math.abs(Math.min(manualNet, 0)) : values.has("manual_malus")
    ? Math.abs(amount("manual_malus", 0)) : Math.abs(Math.min(manualNet, 0)) || Math.abs(money(row.manual_malus_huf));
  const malus = monthlyMalus + jittMalus;
  const atm = Math.abs(Math.min(amount("atm_effect", -Math.abs(money(row.atm_deduction_huf || row.imported_atm_deduction_huf))), 0));
  const otherExpense = Math.abs(amount("other_expense", row.other_expense_huf));
  const salaryAdvance = Math.abs(amount("salary_advance", row.salary_advance_huf));
  const reserve = Math.abs(amount("reserve", row.target_reserve_topup_huf || row.reserve_addition_huf || row.reserve_deduction_huf));
  const insurance = Math.abs(amount("insurance_fee", row.insurance_fee_huf));
  const correctionDeduction = values.has("correction_deduction")
    ? Math.abs(amount("correction_deduction", 0)) : Math.abs(Math.min(correctionNet, 0));
  const otherDeduction = otherExpense + correctionDeduction;
  const income = values.has("income") ? amount("income", 0)
    : money(metadata.income_total ?? (base + tip + bonus));
  const deductions = Math.abs(values.has("deductions") ? amount("deductions", 0)
    : money(metadata.deduction_total ?? -(malus + atm + otherExpense + salaryAdvance + reserve + insurance)));
  // Corrections are stored separately in the PWA worksheet.  They must still
  // be part of the total negative financial effect shown in the Hub.
  const deductionImpact = (processMetric?.finance_available??processMetric?.closure_snapshot?.finance_available) ? money(processMetric.deductions_huf) : deductions + correctionDeduction;
  const payable = values.has("payable") ? amount("payable", 0)
    : money(metadata.payable_total ?? closure?.payable_huf ?? row.payable_huf);
  const routeCount = Number(workload?.completed_route_count || row.route_count || 0);
  const orderCount = Number(workload?.order_count || row.order_count || 0);
  const metric = processMetric || {};

  return {
    courierId: key(row.courier_id),
    courierName: key(snapshot?.courier_name || row.driver_name || profile?.courier_name || workload?.courier_name),
    email: key(profile?.email || profile?.billing_email),
    warehouse: key(snapshot?.warehouse_label || profile?.warehouse_name || "BUD"),
    status: statusForRow(row, closure),
    workflowProgress: courierWorkflowProgress(row, closure),
    routeCount,
    orderCount,
    base,
    tip,
    bonus,
    delay,
    compliance,
    otherBonus,
    performanceBonus: delay + compliance + otherBonus + customerRating + loyalty,
    salaryAdvanceAdded: money(row.salaryAdvanceAdded),
    importedBonus,
    manualBonus: jittBonus,
    customerRating,
    loyalty,
    malus,
    importedMalus: monthlyMalus,
    manualMalus: jittMalus,
    jittBonus,
    jittMalus,
    correctionIncome,
    correctionDeduction,
    atm,
    vehicleFee: values.has('vehicle_fee') ? Math.abs(values.get('vehicle_fee')) : null,
    deviceFee: values.has('device_fee') ? Math.abs(values.get('device_fee')) : null,
    salaryAdvance,
    reserve,
    insurance,
    otherDeduction,
    income,
    financeIncomeAvailable: snapshotHasFinance && (values.has('income') || values.has('base') || values.has('tip')),
    deductions,
    deductionImpact,
    payable,
    snapshotIsPublished: snapshotHasFinance,
    financeSnapshotId: snapshotHasFinance ? snapshot.id : null,
    closureStatus: key(closure?.status),
    bookedShiftCount: Number(workload?.booked_shift_count || 0),
    advanceBookedShiftCount: Number(workload?.advance_booked_shift_count || 0),
    giritonShiftCount: Number(workload?.giriton_shift_count || 0),
    invoiceIssueCount: Number(row.invoiceIssueCount || 0),
    processMetric: {
      hasData: Boolean(metric.courier_metric_id),
      financialComplaintCount: Number(metric.financial_complaint_count || 0),
      respondedComplaintCount: Number(metric.responded_complaint_count || 0),
      responseAverageHours: metricNumber(metric.response_average_hours),
      responseTimedCount: metric.response_timed_count??metric.closure_snapshot?.response_timed_count ?? null,
      openingToSettlementHours: metricNumber(metric.opening_to_settlement_hours),
      hasOpeningToSettlement: metric.opening_to_settlement_hours !== null && metric.opening_to_settlement_hours !== undefined,
      settlementToTigHours: metricNumber(metric.settlement_to_tig_hours),
      hasSettlementToTig: metric.settlement_to_tig_hours !== null && metric.settlement_to_tig_hours !== undefined,
      tigToInvoiceHours: metricNumber(metric.tig_to_invoice_hours),
      hasTigToInvoice: metric.tig_to_invoice_hours !== null && metric.tig_to_invoice_hours !== undefined,
      invoiceToPaidHours: metricNumber(metric.invoice_to_paid_hours),
      hasInvoiceToPaid: metric.invoice_to_paid_hours !== null && metric.invoice_to_paid_hours !== undefined,
      openingToPaidHours: metricNumber(metric.opening_to_paid_hours),
    },
  };
}

async function financeAttendance(request, env) {
  const periodStart=parseMonth(new URL(request.url).searchParams.get('month'));
  const [people,rows]=await Promise.all([
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{select:'courier_id,courier_name',order:'courier_id.asc',limit:10000}),
    supabaseFetch(env,PUBLIC_SCHEMA,'giriton_attendance_raw',{select:'courier_name,work_date,checkin_start,checkin_end',source_name:'eq.giriton-attendance-robot',and:`(work_date.gte.${periodStart},work_date.lte.${monthEnd(periodStart)})`,order:'work_date.asc,id.asc',limit:15000}),
  ]);
  if(people.length>=10000||rows.length>=15000)throw new Error('A jelenléti adatok nem teljesek.');
  const names=new Map();
  for(const person of people){const name=key(person.courier_name);if(name)names.set(name,names.has(name)?null:key(person.courier_id));}
  const map=new Map(),seen=new Set();
  const parse=value=>{const m=/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value||'');return m&&+m[1]<24&&+m[2]<60&&+(m[3]||0)<60?+m[1]*3600+ +m[2]*60+ +(m[3]||0):null;};
  for(const row of rows){
    const id=names.get(key(row.courier_name));if(!id)continue;
    const record=map.get(id)||{courierId:id,seconds:0,days:0,incomplete:false};map.set(id,record);
    const daily=id+'|'+row.work_date;if(seen.has(daily)){record.incomplete=true;continue;}seen.add(daily);
    if(!row.checkin_start&&!row.checkin_end)continue;
    const start=parse(row.checkin_start),end=parse(row.checkin_end);
    if(start===null||end===null){record.incomplete=true;continue;}
    record.seconds+=(end<start?end+86400:end)-start;record.days++;
  }
  return jsonResponse({periodStart,rows:[...map.values()]});
}

async function settlementDashboard(request, env) {
  const requestUrl = new URL(request.url);
  const periodStart = parseMonth(requestUrl.searchParams.get("month"));
  const periodEnd = monthEnd(periodStart);
  const limit = Math.min(Math.max(Number(requestUrl.searchParams.get("limit") || 120), 1), 500);

  const inactiveProfiles = await supabaseFetch(env, PUBLIC_SCHEMA, 'courier_master', {select:'courier_id,courier_name',hub_profile_active:'eq.false',limit:10000});
  if(inactiveProfiles.length>=10000) throw new Error('Az inaktív profilok listája nem teljes.');
  const inactiveIds = new Set(inactiveProfiles.map(row=>key(row.courier_id)));
  const summaryRows = (await supabaseFetch(env, SETTLEMENT_SCHEMA, "vw_courier_month_profile_snapshot", {
    select: "*",
    period_month: `eq.${periodStart}`,
    order: "payable_huf.desc",
    limit,
  })).filter(row=>!inactiveIds.has(key(row.courier_id)));

  const courierIds = [...new Set(summaryRows.map((row) => key(row.courier_id)).filter(Boolean))];
  const idFilter = formatIdList(courierIds);
  const numericIdFilter = formatNumericIdList(courierIds);

  const [profiles, workloads, closures, discrepancies, discrepancyCoverage, processMetricRows, courierProcessMetricRows, activePwaUsers, financeSnapshots, workflowDashboardRows, metricMonths, workflowStates, advanceAdditions, complaintRows] = await Promise.all([
    numericIdFilter
      ? supabaseFetch(env, PUBLIC_SCHEMA, "courier_master", {
          select: "courier_id,courier_name,email,billing_email,warehouse_name",
          courier_id: `in.(${numericIdFilter})`,
          limit,
        }).catch(() => [])
      : [],
    supabaseFetch(env, SETTLEMENT_SCHEMA, "courier_monthly_workload_summary", {
          select: "courier_id,courier_name,period_start,booked_shift_count,giriton_shift_count,completed_route_count,order_count",
          period_start: `eq.${periodStart}`,
          limit,
        }).catch(() => []),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "courier_monthly_closure", {
          select: "courier_id,courier_name,period_start,payable_huf,status,invoice_number,closed_at",
          period_start: `eq.${periodStart}`,
          limit,
        }).catch(() => []),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "vw_invoice_discrepancy_list", {
      select: "courier_id,courier_name,period_start,invoice_kind_label,issue_type,expected_amount_huf,uploaded_invoice_amount_huf,difference_huf,invoice_number",
      period_start: `eq.${periodStart}`,
      limit: 50,
    }).catch(() => []),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "vw_invoice_discrepancy_coverage", {
      select: "*",
      period_start: `eq.${periodStart}`,
      limit: 1,
    }).catch(() => []),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "monthly_process_metric_summary", {
      select: "*",
      period_start: `eq.${periodStart}`,
      limit: 1,
    }).catch(() => []),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "courier_monthly_process_metric", {
          select: "courier_metric_id,courier_id,courier_name,deductions_huf,malus_huf,other_deductions_huf,finance_available:closure_snapshot->finance_available,response_timed_count:closure_snapshot->response_timed_count,financial_complaint_count,responded_complaint_count,response_average_hours,opening_to_settlement_hours,settlement_to_tig_hours,tig_to_invoice_hours,invoice_to_paid_hours,opening_to_paid_hours",
          period_start: `eq.${periodStart}`,
          limit: 10000,
        }).catch(() => []),
    supabaseFetch(env, PUBLIC_SCHEMA, "pwa_users", {
      select: "courier_id,username,active",
      active: "eq.true",
      limit: 10000,
    }).catch(() => []),
    loadLatestFinanceSnapshots(env, periodStart, undefined, {amountsOnly:true}),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "vw_admin_settlement_dashboard_fast", {
      select: "courier_id,dashboard_status_label",
      period_start: `eq.${periodStart}`, limit: 10000,
    }).catch(() => []),
    supabaseFetch(env, SETTLEMENT_SCHEMA, "monthly_process_metric_summary", {
      select: "period_start", order: "period_start.desc", limit: 1000,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, "peopleforce_card_statuses", {
      select: "courier_id,action_key,status,status_note,updated_by",
      document_month: `eq.${periodStart}`, order: "id.asc", limit: 10000,
    }).catch(() => null),
    loadSalaryAdvanceAdditions(env, periodStart),
    supabaseFetch(env,PUBLIC_SCHEMA,'peopleforce_complaints',{
      select:'id,courier_id,status',document_month:`eq.${periodStart}`,status:'in.(new,open,in_progress)',order:'id.asc',limit:10000,
    }).catch(()=>null),
  ]);

  const summaryCourierIds = new Set(courierIds);
  const candidates = new Map(activePwaUsers.map(user => [key(user.courier_id), user]));
  for (const advance of advanceAdditions) if (!candidates.has(key(advance.courier_id))) candidates.set(key(advance.courier_id), {courier_id:advance.courier_id,username:advance.courier_name || advance.courier_id});
  for (const snapshot of financeSnapshots) if (!candidates.has(key(snapshot.courier_id))) candidates.set(key(snapshot.courier_id), {courier_id:snapshot.courier_id,username:snapshot.courier_name || snapshot.courier_id});
  for (const metric of courierProcessMetricRows) if (!candidates.has(key(metric.courier_id))) candidates.set(key(metric.courier_id), {courier_id:metric.courier_id,username:metric.courier_name});
  const missingPwaUsers = [...candidates.values()].filter((user) => {
    const courierId = key(user.courier_id);
    const username = key(user.username);
    return /^\d+$/.test(courierId) && Boolean(username) && !summaryCourierIds.has(courierId) && !inactiveIds.has(courierId);
  });
  const missingNumericIds = formatNumericIdList(missingPwaUsers.map((user) => user.courier_id));
  const missingProfiles = missingNumericIds
    ? await supabaseFetch(env, PUBLIC_SCHEMA, "courier_master", {
        select: "courier_id,courier_name,email,billing_email,warehouse_name",
        courier_id: `in.(${missingNumericIds})`,
        limit: 10000,
      }).catch(() => [])
    : [];

  const profileById = new Map([...profiles, ...missingProfiles].map((row) => [key(row.courier_id), row]));
  const workloadById = new Map(workloads.map((row) => [key(row.courier_id), row]));
  const closureById = new Map(closures.map((row) => [key(row.courier_id), row]));
  const advanceAddedById = new Map();
  for (const row of advanceAdditions) {
    const cid = key(row.courier_id);
    advanceAddedById.set(cid, (advanceAddedById.get(cid)||0) + Math.max(money(row.requested_amount_huf),0));
  }
  const statesById = new Map();
  for (const state of workflowStates || []) {
    if (key(state.action_key).startsWith("process:")) continue;
    const cid = key(state.courier_id);
    if (!statesById.has(cid)) statesById.set(cid, {});
    statesById.get(cid)[state.action_key] = state;
  }
  const workflowById = new Map(workflowDashboardRows.map(row => [key(row.courier_id),row.dashboard_status_label]));
  const courierProcessMetricById = new Map(courierProcessMetricRows.map((row) => [key(row.courier_id), row]));
  const financeSnapshotByCourier = new Map();
  financeSnapshots.forEach((snapshot) => {
    const courierId = key(snapshot.courier_id);
    if (courierId && !financeSnapshotByCourier.has(courierId)) {
      financeSnapshotByCourier.set(courierId, snapshot);
    }
  });
  const discrepancyCountByCourier = new Map();
  discrepancies.forEach((row) => {
    const courierId = key(row.courier_id);
    discrepancyCountByCourier.set(courierId, (discrepancyCountByCourier.get(courierId) || 0) + 1);
  });

  const couriers = summaryRows.map((sourceRow) => {
    const row = {
      ...sourceRow,
      route_count: sourceRow.completed_route_count || sourceRow.route_count,
      order_count: sourceRow.workload_order_count || sourceRow.order_count,
      invoiceIssueCount: discrepancyCountByCourier.get(key(sourceRow.courier_id)) || 0,
      dashboardStatus: workflowById.get(key(sourceRow.courier_id)),
      salaryAdvanceAdded: advanceAddedById.get(key(sourceRow.courier_id)) || 0,
      workflowStates: workflowStates ? statesById.get(key(sourceRow.courier_id)) || {} : null,
    };
    return buildCourierRow(
      row,
      profileById.get(key(row.courier_id)),
      workloadById.get(key(row.courier_id)),
      closureById.get(key(row.courier_id)),
      financeSnapshotByCourier.get(key(row.courier_id)),
      courierProcessMetricById.get(key(row.courier_id)),
    );
  });
  missingPwaUsers.forEach((user) => {
    couriers.push(buildCourierRow(
      { courier_id: user.courier_id, driver_name: user.username, dashboardStatus: workflowById.get(key(user.courier_id)), workflowStates: workflowStates ? statesById.get(key(user.courier_id)) || {} : null, salaryAdvanceAdded: advanceAddedById.get(key(user.courier_id)) || 0 },
      profileById.get(key(user.courier_id)),
      workloadById.get(key(user.courier_id)),
      closureById.get(key(user.courier_id)),
      financeSnapshotByCourier.get(key(user.courier_id)),
      courierProcessMetricById.get(key(user.courier_id)),
      { missingSummary: true },
    ));
  });

  applyCourierComplaintState(couriers,complaintRows,workflowStates);
  const courierAliases=await courierIdentityAliases(env).catch(()=>[]);
  const totals = couriers.reduce(
    (acc, row) => {
      acc.couriers += 1;
      acc.routes += row.routeCount;
      acc.orders += row.orderCount;
      acc.income += row.income;
      acc.deductions += row.deductionImpact;
      acc.payable += row.payable;
      acc.issues += row.status === "Eltérés" ? 1 : 0;
      acc.tigWait += row.status === "Teljesítés-összesítőre vár" ? 1 : 0;
      acc.invoiceCheck += row.status === "Számlaellenőrzés" ? 1 : 0;
      acc.payableReady += row.status === "Kifizethető" ? 1 : 0;
      return acc;
    },
    { couriers: 0, routes: 0, orders: 0, income: 0, deductions: 0, payable: 0, issues: 0, tigWait: 0, invoiceCheck: 0, payableReady: 0 },
  );

  return jsonResponse({
    source: "supabase",
    periodStart,
    periodEnd,
    generatedAt: new Date().toISOString(),
    totals,
    couriers,
    inactiveCouriers: inactiveProfiles.map(row=>({courierId:key(row.courier_id),courierName:key(row.courier_name),profileInactive:true})),
    courierAliases,
    discrepancies,
    discrepancyCoverage: discrepancyCoverage[0] || null,
    processMetrics: processMetricRows[0] || null,
    availableMonths: metricMonths.map(row => key(row.period_start).slice(0,7)),
    selectedCourier: couriers[0] || null,
  });
}

function trendMonths(periodStart) {
  const [year, month] = periodStart.split('-').map(Number);
  return [-2,-1,0].map(offset => new Date(Date.UTC(year,month-1+offset,1)).toISOString().slice(0,10));
}

async function loadSettlementTrends(periodStart, env) {
  const months = trendMonths(periodStart);
  const [summaries,advanceRows,...monthlySnapshots] = await Promise.all([supabaseFetch(env, SETTLEMENT_SCHEMA, 'monthly_process_metric_summary', {
    select: 'period_start,complaint_total,response_average_hours,source_counts,calculated_at',
    period_start: `in.(${months.join(',')})`, order: 'period_start.asc', limit: 3,
  }),loadSalaryAdvanceAdditions(env,months),...months.map(month=>loadLatestFinanceSnapshots(env,month,undefined,{trendOnly:true}))]);
  const rows = months.map((month,index) => {
    const snapshots=monthlySnapshots[index],advances=advanceRows.filter(row=>key(row.start_date).slice(0,7)===month.slice(0,7));
    const summary = summaries.find(row => row.period_start === month);
    const financial = snapshots.map(snapshot => buildCourierRow({courier_id:snapshot.courier_id},null,null,null,snapshot,null));
    const sum = field => financial.reduce((total,row)=>total+Number(row[field]||0),0);
    const timed = Number(summary?.source_counts?.response_timed_count || 0);
    return {
      month: month.slice(0,7), complaintCount: summary ? Number(summary.complaint_total) : null,
      responseAverageHours: summary && timed > 0 ? Number(summary.response_average_hours) : null,
      responseTimedCount: timed, bonusHuf: snapshots.length ? sum('bonus') : null,
      jittBonusHuf: snapshots.length ? sum('jittBonus') : null,
      kifliBonusHuf: snapshots.length ? sum('importedBonus') : null,
      malusHuf: snapshots.length ? sum('malus') : null,
      advanceCount: advances.filter(row=>money(row.requested_amount_huf)>0).length,
      advanceAmountHuf: advances.reduce((total,row)=>total+Math.max(money(row.requested_amount_huf),0),0),
      financeCoveredCouriers: snapshots.length,
      courierCount: summary?.source_counts?.courier_month_count ?? null,
      metricsCalculatedAt: summary?.calculated_at || null,
    };
  });
  return {source:'supabase',generatedAt:new Date().toISOString(),months:rows};
}

// Used only after the route's admin check. A bounded, one-minute cache also
// shares concurrent reads; failed queries are never cached as valid results.
const settlementTrendCache=new Map();
const SETTLEMENT_TREND_TTL_MS=60000;
async function settlementTrends(request, env) {
  const periodStart=parseMonth(new URL(request.url).searchParams.get('month'));
  const cacheKey=[cleanEnv(env.SUPABASE_URL),cleanEnv(env.SUPABASE_READ_KEY||env.SUPABASE_ANON_KEY||env.SUPABASE_SERVICE_ROLE_KEY),periodStart].join('|');
  let entry=settlementTrendCache.get(cacheKey);
  if(entry&&entry.expiresAt>Date.now())return jsonResponse(await entry.promise);
  if(settlementTrendCache.size>=12)settlementTrendCache.delete(settlementTrendCache.keys().next().value);
  entry={expiresAt:Infinity};
  entry.promise=loadSettlementTrends(periodStart,env).then(payload=>{entry.expiresAt=Date.now()+SETTLEMENT_TREND_TTL_MS;return payload}).catch(error=>{
    if(settlementTrendCache.get(cacheKey)===entry)settlementTrendCache.delete(cacheKey);
    throw error;
  });
  settlementTrendCache.set(cacheKey,entry);
  return jsonResponse(await entry.promise);
}

const budapestDayFormatter = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'});
function budapestDay(value = new Date()) {
  return budapestDayFormatter.format(value);
}

function courier360Identity(request) {
  const url=new URL(request.url), courierId=key(url.searchParams.get('courier'));
  if(!/^\d{1,12}$/.test(courierId)) throw Object.assign(new Error('Érvényes futár ID szükséges.'),{status:400});
  const date=url.searchParams.get('date')||budapestDay();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date) throw Object.assign(new Error('Érvényes operatív dátum szükséges.'),{status:400});
  const month=key(url.searchParams.get('month')||date.slice(0,7));
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Object.assign(new Error('Érvényes elszámolási hónap szükséges.'),{status:400});
  return {courierId,date,periodStart:month+'-01'};
}

const financeDrilldownCards = {
  base: ['Alapdíj'], tip: ['Borravaló'],
  importedBonus: ['Kiflis levonások / bónuszok'], importedMalus: ['Kiflis levonások / bónuszok'],
  jittBonus: ['JITT bónusz / malus'], jittMalus: ['JITT bónusz / malus'],
  correctionIncome: ['Korrekció +', 'Korrekció'], correctionDeduction: ['Korrekció -', 'Korrekció'],
  atm: ['ATM hatás'], salaryAdvance: ['Fizetés előleg', 'Fizetéselőleg'],
  reserve: ['Céltartalék 10%', 'Céltartalék'], insurance: ['Biztosítási díj', 'Biztosítás'],
};

function financeDrilldownRows(card, values) {
  const rows = [];
  for (const item of values) {
    if (!item || typeof item !== 'object') continue;
    const raw = item['Összeg'] ?? item.Osszeg ?? item.amount_value ?? item.amountHuf;
    if (raw === null || raw === undefined || raw === '') continue;
    const number = typeof raw === 'number' ? raw : Number(String(raw).replace(/\s|Ft/gi, '').replace(',', '.'));
    if (!Number.isFinite(number)) continue;
    const unit = item['Egységösszeg'];
    const calculation = item['Számítás'] || (item.Darab != null && unit != null ? `${item.Darab} × ${unit} Ft` : '');
    rows.push({label: key(item['Tétel'] || item['Megnevezés'] || item.item_label || card), amount: money(number),
      note: [calculation, item['Megjegyzés'] || item.note, item['Érvényesség']].map(key).filter(Boolean).join(' · ')});
  }
  return rows;
}

async function courierFinanceBreakdown(request, env) {
  const {courierId, periodStart} = courier360Identity(request);
  const url = new URL(request.url);
  if (url.searchParams.get('kind') === 'advance') {
    const rows = await loadSalaryAdvanceAdditions(env, periodStart, courierId);
    return jsonResponse({items: rows.map(row => ({label: 'Fizetési előleg', amount: money(row.requested_amount_huf), note: key(row.start_date)}))});
  }
  const id = key(url.searchParams.get('snapshot'));
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return jsonResponse({error:'Érvényes mentett elszámolás szükséges.'},400);
  const snapshots = await supabaseFetch(env, SETTLEMENT_SCHEMA, 'courier_finance_snapshot', {
    select:'id,version,created_at',id:`eq.${id}`,courier_id:`eq.${courierId}`,period_start:`eq.${periodStart}`,limit:1,
  });
  if (!snapshots.length) return jsonResponse({error:'A kártyához tartozó mentett elszámolás nem érhető el.'},404);
  const sources = await supabaseFetch(env, SETTLEMENT_SCHEMA, 'courier_finance_snapshot_source', {
    select:'payload',snapshot_id:`eq.${id}`,source_key:'eq.card_drilldowns',limit:1,
  });
  const cards = sources[0]?.payload || {};
  const items = Object.fromEntries(Object.entries(financeDrilldownCards).map(([field, names]) => [field, names.flatMap(name => {
    const rows = cards[name];
    return Array.isArray(rows) ? [financeDrilldownRows(name, rows)] : [];
  }).find(rows => rows.length) || []]));
  const routes = cards['Körök / túrák'];
  if (Array.isArray(routes)) {
    const tips = financeDrilldownRows('Borravaló', routes.map(row => ({
      amount_value: row?.['Borravaló'], item_label: row?.['Route ID'] ? `Route ID ${row['Route ID']}` : 'Túra', note: row?.['Excel dátum'],
    }))).filter(row => row.amount);
    if (tips.length) items.tipByRoute = tips;
  }
  return jsonResponse({snapshot: snapshots[0], items});
}

function courier360Fresh(at, now = new Date()) {
  const ms=Date.parse(at),age=(now.getTime()-ms)/60000;
  return Number.isFinite(ms)&&age>=-2&&age<=20;
}

function budapestMidnightUtc(date) {
  // Derive the Budapest offset on the requested date, including summer time.
  const noon=new Date(date+'T12:00:00Z');
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Budapest',hour:'2-digit',hour12:false}).format(noon));
  return new Date(Date.parse(date+'T00:00:00Z')-(hour-12)*3600000).toISOString();
}

function courier360Json(value) {
  if(typeof value==='string'){try{return JSON.parse(value)}catch{return {}}}
  return value&&typeof value==='object'?value:{};
}

function courier360Name(value) {
  return normalizedLogin(value).replace(/\b\d+\b/g,'').replace(/\s+/g,' ').trim();
}

const COMPLAINT_ASSIGNMENT_PREFIX='internal_complaint_assignment:';
function applyCourierComplaintState(couriers,complaints,states){
  const cases=new Map();
  for(const row of complaints||[]){if(!['new','open','in_progress'].includes(row.status))continue;const cid=key(row.courier_id);if(!cases.has(cid))cases.set(cid,[]);cases.get(cid).push(row)}
  const assignments=new Map();
  for(const state of states||[]){const value=complaintAssignment(state);if(value&&key(state.courier_id)===key(value.courierId))assignments.set(value.complaintId,value)}
  for(const courier of couriers){
    const active=cases.get(key(courier.courierId))||[];
    if(active.some(row=>row.status==='in_progress'))courier.status='Reklamáció / Folyamatban';
    courier.complaintAssignees=[...new Set(active.map(row=>assignments.get(key(row.id))?.assignee?.name).filter(Boolean))];
    courier.complaintAssignee=courier.complaintAssignees.join(', ');
    courier.complaintStateAvailable=complaints!==null&&states!==null;
  }
}
function complaintAssignment(row) {
  const value=courier360Json(row?.status_note);
  return row?.action_key?.startsWith(COMPLAINT_ASSIGNMENT_PREFIX)&&value.schemaVersion===1&&value.complaintId===row.action_key.slice(COMPLAINT_ASSIGNMENT_PREFIX.length)?value:null;
}
async function complaintAssignees(env) {
  const users=await supabaseFetch(env,PUBLIC_SCHEMA,'pwa_users',{courier_id:'eq.7644',active:'eq.true',select:'username,email,role',limit:1});
  const gurzo=users.find(row=>['admin','superadmin'].includes(key(row.role).toLowerCase()));
  const validEmail=value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key(value));
  return [{key:'bagoly_zoltan',name:'Bagoly Zoltán',email:'zoltan.bagoly@jitt.hu'},
    {key:'gurzo_balazs',name:'Gurzó Balázs',email:validEmail(gurzo?.email)?key(gurzo.email):null}];
}

function courier360Stops(route, storedStops=[]) {
  const raw=storedStops.length?storedStops:route.checkpoints||route.stopProgress||route.stops||[];
  if(!Array.isArray(raw))return [];
  return raw.filter(row=>row&&typeof row==='object').map((row,index)=>{
    const data={...courier360Json(row.stop_json),...row};
    const state=key(data.state||data.status).toUpperCase();
    const completed=['COMPLETED','DELIVERED','FINISHED','DONE'].includes(state)||Boolean(data.deliveredAt||data.realDepartureTime);
    const address=data.address||data.fullAddress||data.addressText||data.street;
    return {position:Number(data.sequence||data.position||data.stopPosition||index+1),orderId:key(data.order_id||data.orderId||data.customerOrderId||data.id),
      address:typeof address==='string'?address:null,state:completed?'COMPLETED':state||'UNKNOWN',
      windowFrom:data.deliverSince||data.customerSlotFrom||data.windowFrom||data.timeWindowFrom||null,
      windowTo:data.deliverTill||data.customerSlotTo||data.windowTo||data.timeWindowTo||null,
      plannedArrival:data.planned_arrival_at||data.plannedArrivalAt||data.plannedArrivalTime||null,
      estimatedArrival:data.estimatedArrivalAt||data.estimatedArrivalTime||data.eta||null,
      actualArrival:data.actual_arrival_at||data.actualArrivalAt||data.realArrivalTime||null,
      delayMinutes:metricNumber(data.delay_minutes??data.delayMinutes??data.deltaMinutes),
      note:key(data.deliveryNote||data.deliveryInstructions||data.customerNote),
      fetchedAt:row.fetched_at||null};
  }).sort((a,b)=>a.position-b.position);
}

function courier360RouteObjects(value, depth=0) {
  if(!value||typeof value!=='object'||depth>8)return [];
  if(Array.isArray(value))return value.flatMap(row=>courier360RouteObjects(row,depth+1));
  const isRoute=Boolean(value.cargoRouteId||value.routeExternalId||value.routeId||value.route_id)||
    Boolean(value.id&&(value.checkpoints||value.stopProgress));
  return [...(isRoute?[value]:[]),...Object.values(value).filter(v=>v&&typeof v==='object').flatMap(v=>courier360RouteObjects(v,depth+1))];
}

function courier360RouteActive({date, routeId, activityAt, returned, state}) {
  const activityMatches = !activityAt || !Number.isFinite(Date.parse(activityAt)) || budapestDay(new Date(activityAt)) === date;
  return Boolean(routeId && activityMatches && !returned &&
    ['ON_ROUTE','ON_TOUR','DELIVERING','SLIPPING','LATE','RETURNING','DRIVING','DEPARTED','IN_PROGRESS','ACTIVE','ON_THE_WAY','IN_ROUTE'].includes(state));
}

function courier360Working({fresh, routeActive, attendanceFresh, attended, state}) {
  if (fresh && state === 'NO_SHOW') return {working: false, label: 'Nem jelent meg'};
  if (fresh && routeActive) return {working: true, label: 'Túrán'};
  if (fresh && state === 'LOADING') return {working: true, label: 'Rakodik'};
  if (attendanceFresh && attended.checkin_end) return {working: false, label: 'Giritonból kijelentkezett'};
  if (attendanceFresh && attended.checkin_start) return {working: true, label: 'Giritonba bejelentkezve'};
  if (fresh && ['NO_SHOW','OFFLINE','FINISHED','INACTIVE'].includes(state))
    return {working: false, label: state === 'NO_SHOW' ? 'Hub: nem érkezett meg' : 'Nincs aktív munkavégzés'};
  if (attendanceFresh && /didn.t come|absent|nem érkezett/i.test(attended.activity_status || ''))
    return {working: false, label: 'Giriton: nem érkezett meg'};
  return {working: null, label: fresh ? 'Friss Hub-jelzés · ' + (state || 'ismeretlen állapot') : 'Nincs friss adat'};
}

function courier360ShiftEnabled(row) {
  return row.active !== false && !['cancelled','canceled','deleted','torolt','torolve'].includes(normalizedLogin(row.status));
}

function courier360RouteEvents(routeEventRaw,date) {
  const routeEventTypes=new Set(['SHIFT_AVAILABLE','ROUTE_ASSIGNED','DEPARTED','WAREHOUSE_ARRIVED']),eventSeen=new Set();
  const events=[];
  for(const row of routeEventRaw){const payload=courier360Json(row.response_json);for(const container of [payload,payload.shift,payload.route])for(const field of ['routeLogs','routeLog','logs','log','events','timeline']){
    const entries=container?.[field];if(!Array.isArray(entries))continue;
    for(const event of entries){if(!event||typeof event!=='object')continue;const type=key(event.type||event.eventType||event.event).toUpperCase(),at=event.occurredAt||event.createdAt||event.created_at||event.time||event.timestamp;
      if(!routeEventTypes.has(type)||!at||!Number.isFinite(Date.parse(at))||budapestDay(new Date(at))!==date)continue;
      const routeId=key(row.route_id||payload.routeId||payload.id),identity=[routeId,type,at].join('|');if(eventSeen.has(identity))continue;eventSeen.add(identity);
      events.push({type,at,routeId});
    }
  }}

  return events;
}

function courier360BuildOperational({date,now,monitor=[],detail=[],map=[],stops=[],statistics=[],checkins=[],attendance=[],bookings=[],giritonShifts=[]}) {
  const sameDay=row=>row.fetched_at&&budapestDay(new Date(row.fetched_at))===date;
  const newest=rows=>[...rows].sort((a,b)=>key(b.fetched_at||b.updated_at).localeCompare(key(a.fetched_at||a.updated_at)))[0];
  const signals=[...monitor.map(r=>({...r,source:'Hub monitoring'})),...map.map(r=>({...r,source:'Hub térkép'}))].filter(sameDay);
  const signal=newest(signals), rawDetail=newest(detail.filter(sameDay));
  const payload=courier360Json(rawDetail?.response_json);
  const signalJson=courier360Json(signal?.courier_json);
  const routeIds=[signal?.route_id,...(Array.isArray(signal?.route_ids)?signal.route_ids:[]),signalJson.cargoRouteId,signalJson.routeExternalId].filter(Boolean).map(String);
  const routes=courier360RouteObjects(payload);
  // Never attach another route's stops to the route in the newest monitoring signal.
  const route=routes.find(row=>routeIds.includes(key(row.cargoRouteId||row.routeExternalId||row.routeId||row.route_id||row.id)))||
    (!routeIds.length?(routes.find(row=>Boolean(row.checkpoints||row.stopProgress||row.stops))||{...courier360Json(payload.shift),stops:payload.stops}):
      routeIds.includes(key(rawDetail?.route_id))?{...courier360Json(payload.shift),stops:payload.stops}:null)||{};
  const dailyStats=statistics.filter(row=>row.work_date===date);
  const recordedRoute=[...dailyStats].filter(row=>key(row.route_id)).sort((a,b)=>
    key(b.departed_at||b.returned_at).localeCompare(key(a.departed_at||a.returned_at)) || Number(b.route_id)-Number(a.route_id))[0];
  const routeId=key(signal?.route_id||signalJson.cargoRouteId||signalJson.routeExternalId||route.cargoRouteId||route.routeExternalId||route.routeId||rawDetail?.route_id||routeIds[0]||recordedRoute?.route_id);
  const matchingStops=routeId?stops.filter(row=>key(row.route_id)===routeId&&sameDay(row)):[];
  const routeStops=routeId?courier360Stops(route,matchingStops):[];
  const stopsUpdatedAt=newest(matchingStops)?.fetched_at||(routeStops.length?rawDetail?.fetched_at:null)||null;
  const stopsFresh=Boolean(date===budapestDay(now)&&courier360Fresh(stopsUpdatedAt,now));
  const routeStat=dailyStats.find(row=>key(row.route_id)===routeId)||{};
  const lastSourceAt=signal?.fetched_at||rawDetail?.fetched_at||null;
  const fresh=Boolean(lastSourceAt&&date===budapestDay(now)&&courier360Fresh(lastSourceAt,now));
  const shiftState=key(signal?.shift_status||signalJson.shiftStatus).toUpperCase();
  const state=shiftState==='NO_SHOW'?'NO_SHOW':key(signal?.status||signalJson.status||route.status||(routeStat.returned_at?'RETURNED':'')).toUpperCase();
  const returned=route.realReturn||route.actualReturnAt||route.finishedAt||routeStat.returned_at||null;
  const departed=route.realDeparture||route.departedAt||routeStat.departed_at||signal?.departed_at||null;
  const activityAt=route.actualStartAt||route.plannedStartAt||route.departedAt||route.plannedDepartureAt||signalJson.plannedStartAt;
  const routeActive=courier360RouteActive({date,routeId,activityAt,returned,state});
  const attended=newest(attendance.map(row=>({...row,fetched_at:row.updated_at})))||null;
  const attendanceFresh=Boolean(attended&&date===budapestDay(now)&&courier360Fresh(attended.updated_at,now));
  const {working,label}=courier360Working({fresh,routeActive,attendanceFresh,attended,state});
  const nextStop=routeStops.find(stop=>!['COMPLETED','REJECTED','CANCELLED','CANCELED'].includes(stop.state))||null;
  const activeBookings=bookings.filter(courier360ShiftEnabled);
  const shifts=activeBookings.map(row=>({date:row.work_date,start:row.slot_from,end:row.slot_to,warehouse:row.warehouse_code||key(row.warehouse_id),
    label:row.shift_text,source:'Hub beosztott kezdési idősáv',updatedAt:row.last_seen_at||row.updated_at,isArrivalSlot:true}));
  for(const row of giritonShifts.filter(courier360ShiftEnabled))
    shifts.push({date:row.work_date,start:row.start_time,end:row.end_time,warehouse:row.warehouse,label:row.status,source:'Giriton beosztás',updatedAt:row.fetched_at||row.updated_at,isArrivalSlot:false});
  shifts.sort((a,b)=>(a.date+key(a.start)).localeCompare(b.date+key(b.start)));
  const seen=new Set(),uniqueShifts=shifts.filter(row=>{const key=[row.date,row.start,row.warehouse,row.source].join('|');if(seen.has(key))return false;seen.add(key);return true;});
  const nowParts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit',hour12:false}).format(now);
  const upcoming=uniqueShifts.find(row=>row.date>budapestDay(now)||(row.date===budapestDay(now)&&key(row.start).slice(0,5)>nowParts))||null;
  const logs=[];
  for(const container of [payload,payload.shift,route])for(const event of container?.log||container?.logs||container?.events||[]){
    if(typeof event!=='object')continue;
    const eventAt=event.occurredAt||event.createdAt||event.created_at||event.timestamp||event.time||null;
    if(eventAt&&Number.isFinite(Date.parse(eventAt))&&budapestDay(new Date(eventAt))!==date)continue;
    logs.push({at:eventAt,
      label:key(event.label||event.text||event.type||event.eventType||event.name),detail:key(event.message||event.description),source:'Hub napló'});
  }
  for(const row of checkins)logs.push({at:row.created_at,label:key(row.event_type),detail:key(row.shift_name||row.warehouse),source:'Futár műszakjelzés'});
  const stamp=(field,label)=>{for(const row of dailyStats)if(row[field])logs.push({at:row[field],label,detail:'Túra #'+row.route_id,source:'Hub túrastatisztika'})};
  stamp('queue_started_at','Sorbaállás');stamp('actual_shift_start_at','Tényleges műszakkezdés');stamp('departed_at','Raktári indulás');stamp('returned_at','Raktári visszaérkezés');
  logs.sort((a,b)=>key(a.at).localeCompare(key(b.at)));
  return {date,currentWorking:working,label,fresh,lastSourceAt,hubStatus:state||null,attendance:attended,attendanceFresh,
    liveStatus:fresh?courier360MonitorStatus(state,shiftState,routeActive,working):null,
    liveDelay:fresh?metricNumber(signalJson.delayMinutes):null,
    route:routeId?{id:routeId,status:state,warehouse:signal?.warehouse_code||rawDetail?.warehouse_code||routeStat.warehouse_code||null,stops:routeStops,
      totalStops:signal?.stops_total??routeStat.stops??(routeStops.length||null),completedStops:signal?.deliveries_completed??(routeStops.length?routeStops.filter(row=>row.state==='COMPLETED').length:null),
      nextStop:routeActive&&fresh&&stopsFresh?nextStop:null,lastKnownNextStop:nextStop,active:routeActive&&fresh,stopsFresh,stopsUpdatedAt,
      departedAt:departed,returnedAt:returned,plannedReturn:route.plannedReturn||route.plannedReturnAt||routeStat.planned_return_at||null,
      vehiclePlate:signal?.vehicle_plate||route.vehiclePlate||routeStat.vehicle_plate||null,updatedAt:lastSourceAt}:null,
    shifts:uniqueShifts,nextShift:upcoming,dayStatistics:dailyStats,logs};
}

const courierAttendanceClock = new Intl.DateTimeFormat('en-GB',{
  timeZone:'Europe/Budapest',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
});

function courierAttendanceBoard({date,now,hub,attendance,directory}) {
  const byId = new Map();
  const byName = new Map();
  const nameById = new Map();
  const validId = value => /^\d{1,12}$/.test(key(value)) ? key(value) : '';
  const register = (id,name) => {
    if (!id) return;
    const normalized = courier360Name(name);
    if (!normalized) return;
    if (!nameById.has(id)) nameById.set(id,key(name));
    if (!byName.has(normalized)) byName.set(normalized,new Set());
    byName.get(normalized).add(id);
  };
  for (const row of [...directory,...hub]) register(validId(row.courier_id),row.courier_name);

  const getCourier = (id,name) => {
    if (!byId.has(id)) byId.set(id,{courierId:validId(id),courierName:nameById.get(id) || key(name),shifts:[],checkin:'',checkout:'',uncertain:false});
    return byId.get(id);
  };
  let unmatchedShifts = 0;
  for (const row of hub) {
    if (!courier360ShiftEnabled(row) || normalizedLogin(row.status) === 'ures') continue;
    const name = courier360Name(row.courier_name);
    const names = byName.get(name);
    const id = validId(row.courier_id) || (names?.size === 1 ? [...names][0] : name && 'name:'+name);
    const start = scheduleTime(row.slot_from);
    const warehouse = key(row.warehouse_code).trim().toUpperCase().match(/\bBUD[12]\b/)?.[0] || '';
    if (!id || !start) { unmatchedShifts++; continue; }
    const courier = getCourier(id,row.courier_name);
    if (names?.size > 1 && !courier.courierId) courier.uncertain = true;
    if (!courier.shifts.some(shift=>shift.start===start && shift.warehouse===warehouse)) courier.shifts.push({start,warehouse});
  }

  for (const row of attendance) {
    const info = courier360Json(row.response_json);
    const explicitId = validId(info.courier_id || info.courier?.courier_id || info.courier?.courierId);
    const name = courier360Name(row.courier_name);
    const names = byName.get(name);
    const checkin = scheduleTime(row.checkin_start);
    if (!checkin) continue;
    if (!explicitId && names?.size > 1) {
      for (const candidate of names) if (byId.has(candidate)) byId.get(candidate).uncertain = true;
      continue;
    }
    const id = explicitId || (names?.size === 1 ? [...names][0] : name && 'name:'+name);
    const courier = byId.get(id) || (validId(id) ? getCourier(id,row.courier_name) : null);
    if (!courier) continue;
    const checkout = scheduleTime(row.checkin_end);
    if (!courier.checkin || checkin < courier.checkin) courier.checkin = checkin;
    if (checkout > courier.checkout) courier.checkout = checkout;
  }

  const syncedAt = attendance[0]?.fetched_at || null;
  const syncAge = +now - Date.parse(syncedAt);
  const attendanceFresh = syncedAt !== null && syncAge >= 0 && syncAge <= 30*60000;
  const [hour,minute,second] = courierAttendanceClock.format(now).split(':').map(Number);
  const currentMinute = hour*60 + minute + second/60;
  const priority = {overdue:0,due:1,upcoming:2,unknown:3,arrived:4};
  const couriers = [...byId.values()].map(({uncertain,...courier}) => {
    courier.shifts.sort((a,b)=>a.start.localeCompare(b.start)||a.warehouse.localeCompare(b.warehouse));
    const [startHour,startMinute] = (courier.shifts[0]?.start || '').split(':').map(Number);
    const untilStart = startHour*60 + startMinute - currentMinute;
    const status = courier.checkin ? 'arrived' : !courier.shifts.length ? 'unknown' : untilStart > 30 ? 'upcoming' :
      !attendanceFresh || uncertain ? 'unknown' : untilStart <= 0 ? 'overdue' : 'due';
    return {...courier,status};
  });
  couriers.sort((a,b)=>priority[a.status]-priority[b.status] ||
    (a.shifts[0]?.start || '99:99').localeCompare(b.shifts[0]?.start || '99:99') ||
    a.courierName.localeCompare(b.courierName,'hu'));
  return {date,syncedAt,attendanceFresh,unmatchedShifts,couriers};
}

async function courierAttendanceData(env,now = new Date()) {
  const date = budapestDay(now);
  const day = {work_date:'eq.'+date,order:'id.asc',limit:3000};
  const results = await Promise.allSettled([
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_shift_bookings_raw',{
      ...day,dsp_id:'eq.8',warehouse_id:'in.(1,2)',select:'courier_id,courier_name,warehouse_code,slot_from,status,active',
    }),
    supabaseFetch(env,PUBLIC_SCHEMA,'giriton_attendance_raw',{
      ...day,source_name:'eq.giriton-attendance-robot',order:'fetched_at.desc,id.asc',
      select:'courier_name,checkin_start,checkin_end,response_json,fetched_at',
    }),
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{
      select:'courier_id,courier_name',order:'courier_id.asc',limit:6000,
    }),
  ]);
  if (results[0].status==='rejected') {
    return jsonResponse({error:'A mai Hub-beosztás most nem tölthető be.'},502);
  }
  const [hub,attendance,directory] = results.map(result=>result.value || []);
  const partial = results.some((result,index)=>result.status==='rejected' || result.value.length >= (index === 2 ? 6000 : day.limit));
  return jsonResponse({...courierAttendanceBoard({date,now,hub,attendance,directory}),partial});
}

async function courier360CalendarShifts(env,courierId,date) {
  const month = date.slice(0,7);
  const first = month+'-01';
  const [year,number] = month.split('-').map(Number);
  const end = new Date(Date.UTC(year,number,1)).toISOString().slice(0,10);
  const params = {courier_id:`eq.${courierId}`,and:`(work_date.gte.${first},work_date.lt.${end})`,order:'id.asc',limit:1000};
  const results = await Promise.allSettled([
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_shift_bookings_raw',{...params,select:'work_date,status,active'}),
    supabaseFetch(env,PUBLIC_SCHEMA,'giriton_shifts_raw',{...params,select:'work_date,status'}),
  ]);
  if (results.every(result=>result.status==='rejected')) return jsonResponse({error:'A havi műszakok nem tölthetők be.'},502);
  const rows = results.flatMap(result=>result.value || []);
  return jsonResponse({courierId,month,dates:[...new Set(rows.filter(courier360ShiftEnabled).map(row=>row.work_date))].sort(),
    partial:results.some(result=>result.status==='rejected'||result.value.length===params.limit)});
}

function courier360MonthlyRoutes(rows) {
  const routes=new Map();
  for(const row of rows){
    if(row.route_id==null)continue;
    const id=String(row.route_id),previous=routes.get(id);
    if(!previous || (!previous.returned_at && row.returned_at))routes.set(id,row);
  }
  const result={total:routes.size,completed:0,tipHuf:0,express:0,city:0,other:0};
  const tips=new Map(), items=[];
  for(const row of routes.values()){
    const tipHuf=money(row.tip_huf);
    const completed=Number.isFinite(Date.parse(row.returned_at));
    const typeLabel=key(row.route_type_label||row.route_type);
    const type=typeLabel.toLowerCase().includes('express')?'express':typeLabel.toLowerCase().includes('city')?'city':'other';
    items.push({id:key(row.route_id),date:row.work_date,completed,returnedAt:row.returned_at,type,typeLabel,tipHuf,warehouse:row.warehouse_code,departedAt:row.departed_at,stops:row.stops,orders:row.orders,vehiclePlate:key(row.vehicle_plate)});
    result.tipHuf+=tipHuf;
    tips.set(row.work_date,(tips.get(row.work_date)||0)+tipHuf);
    if(completed){result.completed++;result[type]++;}
  }
  return {...result,items,dailyTips:[...tips].sort(([a],[b])=>a.localeCompare(b)).map(([date,amount])=>({date,amount}))};
}

function loadCourier360MonthlyRoutes(env,courierId,periodStart,now) {
  const nextPeriod=new Date(Date.UTC(Number(periodStart.slice(0,4)),Number(periodStart.slice(5,7)),1)).toISOString().slice(0,10);
  return supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_route_statistics',{
    courier_id:`eq.${courierId}`,select:'work_date,route_id,departed_at,returned_at,warehouse_code,orders,stops,tip_huf,vehicle_plate,route_type,route_type_label',
    and:`(work_date.gte.${periodStart},work_date.lt.${nextPeriod},work_date.lte.${budapestDay(now)})`,
    order:'work_date.asc,route_id.asc,source_updated_at.desc.nullslast,warehouse_id.asc,dsp_id.asc',limit:10000,
  }).then(courier360MonthlyRoutes);
}

async function loadCourier360JittAdjustments(env,courierId,month) {
  const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),1)).toISOString().slice(0,10);
  const rows=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY},
    SETTLEMENT_SCHEMA,'courier_settlement_adjustment',{
      courier_id:`eq.${courierId}`,is_active:'eq.true',deleted_at:'is.null',
      source_key:'like.google_bonus_malus:*',adjustment_type:'in.(bonus,malus,correction_income,correction_deduction)',
      and:`(effective_date.gte.${month},effective_date.lt.${end})`,
      select:'adjustment_type,amount_huf,effective_date,note',order:'effective_date.desc,id.asc',limit:5000,
    });
  const totals={bonus:0,malus:0,correction_income:0,correction_deduction:0};
  for(const row of rows)totals[row.adjustment_type]+=money(row.amount_huf);
  return {...totals,rows};
}

async function hubPwaFinanceSource(env,month,courier=null){
  const rows=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,'hub_pwa_finance_period',{
    period_start:'eq.'+month+'-01',select:'source_mode,visibility_mode',limit:1});
  if(courier){const own=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,'hub_pwa_finance_courier',{period_start:'eq.'+month+'-01',courier_id:'eq.'+courier,select:'source_mode,visibility_mode',limit:1});if(own[0])return {source:own[0].source_mode,phase:own[0].visibility_mode};}
  return {source:rows[0]?.source_mode||(month>='2026-11'?'excel':'devtest'),phase:rows[0]?.visibility_mode||'hidden'};
}
function hubFinanceSnapshotRows(result){
  return result.rows.map(row=>{
    const values={base:row.baseFeeHuf,vehicle_fee:row.vehicleUsageFeeHuf==null?null:-Math.abs(row.vehicleUsageFeeHuf),
      device_fee:row.deviceFeeHuf==null?null:-Math.abs(row.deviceFeeHuf),tip:row.tipHuf,delay_bonus:row.delayBonusHuf,
      compliance_bonus:row.complianceBonusHuf,address_bonus_kifli:row.extraBonusHuf,customer_rating:row.customerRatingBonusHuf,loyalty_bonus:row.loyaltyBonusHuf,
      manual_bonus:row.bonus,manual_malus:-Math.abs(row.malus||0),bonus_malus:(row.bonus||0)-(row.malus||0),
      correction_income:row.correctionIncomeHuf||0,correction_deduction:-Math.abs(row.correctionDeductionHuf||0),
      correction:(row.correctionIncomeHuf||0)-(row.correctionDeductionHuf||0),atm_effect:row.atmEffectHuf,
      salary_advance:row.activeAdvanceHuf==null?null:-Math.abs(row.activeAdvanceHuf),payable:row.finalAmountHuf};
    const labels={base:'Alapdíj',vehicle_fee:'Autóhasználati díj',device_fee:'Eszközhasználati díj',tip:'Borravaló',delay_bonus:'Késési bónusz',compliance_bonus:'Túramegfelelési bónusz',address_bonus_kifli:'Cím alapú bónusz',customer_rating:'Ügyfélértékelési bónusz',loyalty_bonus:'Lojalitási bónusz',salary_advance:'Fizetéselőleg',payable:'Kifizetendő',atm_effect:'ATM hatás',bonus_malus:'JITT bónusz / malus',manual_bonus:'Körbónusz',manual_malus:'Körmalusz',correction_income:'Korrekció +',correction_deduction:'Korrekció −',correction:'Korrekciók'};
    const counts=row.usageDetails?.counts||{};
    const items=Object.entries(values).filter(([,v])=>v!=null).map(([key,value],i)=>({section:'finance',item_key:key,item_label:labels[key]||key,amount_value:value,amount_kind:'huf',display_order:i}));
    for(const [key,value]of Object.entries({orders:counts.orders,routes:counts.routes??row.total,normal_routes:counts.normal,highlighted_routes:counts.highlighted,
      express_normal_routes:counts.expressNormal,express_highlighted_routes:counts.expressHighlighted}))if(value!=null)items.push({section:'finance',item_key:key,item_label:key,amount_value:value,amount_kind:'count',display_order:items.length});
    const income=['base','tip','delay_bonus','compliance_bonus','address_bonus_kifli','customer_rating','loyalty_bonus'].reduce((sum,key)=>sum+Number(values[key]||0),0)+(row.bonus||0)+(row.correctionIncomeHuf||0);
    items.push({section:'finance',item_key:'income',item_label:'Jóváírások',amount_value:income,amount_kind:'huf',display_order:items.length},
      {section:'finance',item_key:'deductions',item_label:'Levonások',amount_value:Number(row.finalAmountHuf||0)-income,amount_kind:'huf',display_order:items.length+1});
    const savedRow={...row};delete savedRow.bonusUpdatedAt;
    const drilldowns={};
    const usage=row.usageDetails||{};
    for(const [card,entries]of Object.entries({...usage.breakdowns,vehicle_fee:usage.vehicle||[],device_fee:usage.device||[]})){
      drilldowns[labels[card]||card]=entries.map(item=>({'Tétel':item.label,'Darab':item.quantity,'Mértékegység':item.unit,'Összeg':item.amount,'Számítás':item.note||''}));
    }
    return {courier_id:String(row.courierId),courier_name:row.courierName||String(row.courierId),items,
      metadata:{source:'hub_finance',hub_row:savedRow,card_drilldowns:drilldowns,payable_total:row.finalAmountHuf,file_name:result.excelFileName||'',session_id:result.excelSessionId||''}};
  });
}
async function hubFinanceRpc(env,name,payload){
  const response=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Profile':SETTLEMENT_SCHEMA,'content-type':'application/json'},body:JSON.stringify(payload)});
  const value=await response.json();if(!response.ok)throw Error(value.message||'A munkapéldány mentése nem sikerült.');return value;
}
async function hubExpenseInvoices(request, env, user=null) {
  const url = new URL(request.url);
  const credentials = cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
  if (!credentials) return jsonResponse({error:'A számlatár most nem érhető el.'},503);
  const month = url.searchParams.get('month') || '';
  const courier = url.searchParams.get('courier') || '';
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !/^\d{1,12}$/.test(courier))
    return jsonResponse({error:'Érvénytelen hónap vagy futár.'},422);

  const storage = cleanEnv(env.SUPABASE_URL) + '/storage/v1/object';
  const bucket = 'hub-invoice-archive';
  const prefix = 'hub-expense-invoices/' + month + '/' + courier;
  const headers = {apikey:credentials,authorization:'Bearer '+credentials};
  const validFile = /^[0-9a-f-]{36}--[A-Za-z0-9_.-]{1,110}\.pdf$/;
  const file = url.searchParams.get('file');
  if (request.method === 'GET' && file !== null) {
    if (!validFile.test(file)) return jsonResponse({error:'Érvénytelen fájlnév.'},422);
    const response = await fetch(`${storage}/authenticated/${bucket}/${prefix}/${encodeURIComponent(file)}`,{headers});
    if (!response.ok) return jsonResponse({error:'A számla nem tölthető le.'},response.status===404?404:502);
    return new Response(response.body,{headers:{'content-type':'application/pdf',
      'content-disposition':`attachment; filename="${file.split('--').slice(1).join('--')}"`,
      'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
  }
  if (request.method === 'GET') {
    const response = await fetch(`${storage}/list/${bucket}`,{method:'POST',
      headers:{...headers,'content-type':'application/json'},
      body:JSON.stringify({prefix,limit:100,sortBy:{column:'created_at',order:'desc'}})});
    const files = await response.json().catch(()=>null);
    if (!response.ok || !Array.isArray(files) || files.length>=100) return jsonResponse({error:'A teljes számlalista nem tölthető be.'},502);
    const meta=await supabaseFetch({...env,SUPABASE_READ_KEY:credentials},PUBLIC_SCHEMA,'hub_expense_invoice_metadata',{courier_id:'eq.'+courier,period_start:'eq.'+month+'-01',select:'storage_file,invoice_number',limit:1000});
    const numbers=new Map(meta.map(row=>[row.storage_file,row.invoice_number]));
    return jsonResponse({files:files.filter(row=>validFile.test(row.name)).map(row=>{
      const stored=row.name.split('--').slice(1).join('--'),type=stored.startsWith('device__')?'device':'expense',clean=stored.replace(/^device__/,''),match=clean.match(/^template_([0-9a-f-]{36})__(.*)$/i);
      return {name:match?match[2]:clean,file:row.name,type,templateId:match?match[1]:null,invoiceNumber:numbers.get(row.name)||null};
    })});
  }

  if (request.headers.get('origin') !== url.origin) return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(request.headers.get('content-type')?.includes('application/json')){
    const data=await request.json().catch(()=>null),name=String(data?.file||''),number=String(data?.invoiceNumber||'').trim();
    if(data?.action!=='saveInvoiceNumber'||!validFile.test(name)||!number||number.length>120||/[\r\n\x00-\x1f]/.test(number))return jsonResponse({error:'Érvénytelen számlaszám vagy fájl.'},422);
    const existing=await fetch(`${storage}/authenticated/${bucket}/${prefix}/${encodeURIComponent(name)}`,{method:'HEAD',headers});
    if(!existing.ok)return jsonResponse({error:'A számlafájl nem található.'},404);
    const metaUrl=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_expense_invoice_metadata');metaUrl.searchParams.set('on_conflict','courier_id,period_start,storage_file');
    const saved=await fetch(metaUrl,{method:'POST',headers:{...headers,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({courier_id:courier,period_start:month+'-01',storage_file:name,invoice_number:number,updated_by:String(user?.username||'Hub').slice(0,100)})});
    if(!saved.ok)return jsonResponse({error:'A számlaszám mentése nem sikerült.'},503);
    return jsonResponse({ok:true});
  }
  const limit = 10*1024*1024;
  if (Number(request.headers.get('content-length')) > limit+65536)
    return jsonResponse({error:'Legfeljebb 10 MB-os PDF tölthető fel.'},413);
  const form = await request.formData().catch(()=>null);
  const upload = form?.get('invoice_file');
  const invoiceType = String(form?.get('invoice_type') || 'expense');
  const invoiceNumber=String(form?.get('invoice_number')||'').trim();
  if(!invoiceNumber||invoiceNumber.length>120||/[\r\n\x00-\x1f]/.test(invoiceNumber)) return jsonResponse({error:'Add meg a számla sorszámát.'},422);
  if (!['expense','device'].includes(invoiceType)) return jsonResponse({error:'Érvénytelen számlatípus.'},422);
  const templateId=String(form?.get('template_id')||'');
  if(templateId){
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(templateId))return jsonResponse({error:'Érvénytelen számlasablon.'},422);
    const source={...env,SUPABASE_READ_KEY:credentials};
    const templates=await supabaseFetch(source,PUBLIC_SCHEMA,'hub_invoice_template',{id:'eq.'+templateId,select:'id',limit:1});
    if(!templates.length)return jsonResponse({error:'A kiválasztott számlasablon nem található.'},404);
  }
  if (!upload || typeof upload.arrayBuffer !== 'function' || upload.size < 5 || upload.size > limit)
    return jsonResponse({error:'Válassz legfeljebb 10 MB-os PDF-et.'},422);
  if (await upload.slice(0,5).text() !== '%PDF-') return jsonResponse({error:'PDF számlafájl szükséges.'},422);
  const label = upload.name.replace(/\.pdf$/i,'').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[^A-Za-z0-9_.-]+/g,'-').replace(/^[.-]+|[.-]+$/g,'').slice(0,templateId?50:102) || 'szamla';
  const eventId = crypto.randomUUID();
  const filename = eventId + '--' + (invoiceType === 'device' ? 'device__' : '') + (templateId?'template_'+templateId+'__':'') + label + '.pdf';
  const response = await fetch(`${storage}/${bucket}/${prefix}/${filename}`,{method:'POST',
    headers:{...headers,'content-type':'application/pdf'},body:upload});
  if (!response.ok) return jsonResponse({error:'A kiadási számlát nem sikerült feltölteni.'},502);
  const meta=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_expense_invoice_metadata',{method:'POST',headers:{apikey:credentials,authorization:'Bearer '+credentials,'content-type':'application/json',prefer:'return=minimal'},body:JSON.stringify({courier_id:courier,period_start:month+'-01',storage_file:filename,invoice_number:invoiceNumber,updated_by:String(user?.username||'Hub').slice(0,100)})});
  if(!meta.ok)return jsonResponse({error:'A PDF feltöltődött, de a számlaszám mentése sikertelen. Ellenőrizd a számlatárat; ne töltsd fel újra automatikusan.'},503);
  if(templateId)return jsonResponse({ok:true,templateId});
  try{
    const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
    const [profile]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+courier,select:'courier_id,courier_name',limit:1});
    await hubFinanceRpc(env,'hub_enqueue_status_emails',{p_batch:eventId,p_actor:user?.username||'Hub',p_template:'document_uploaded',p_rows:[{
      courier_id:courier,courier_name:key(profile?.courier_name),variables:{month,document_type:invoiceType === 'device' ? 'Eszközhasználati díj számla' : 'Kiadási számla',document_title:upload.name}}]});
    return jsonResponse({ok:true});
  }catch(error){console.error('Expense invoice email queue failed',error.name);return jsonResponse({ok:true,emailWarning:'A számla feltöltődött, de az e-mail értesítést nem sikerült sorba állítani.'});}
}

async function hubFinanceWorkflow(request,env,user){
  if(request.headers.get('origin')!==new URL(request.url).origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  let data,file=null;
  if(request.headers.get('content-type')?.startsWith('multipart/form-data')){
    const form=await request.formData();data=JSON.parse(form.get('payload')||'{}');file=form.get('invoice_file');
    if(!file||typeof file.arrayBuffer!=='function'||file.size===0||file.size>10*1024*1024)return jsonResponse({error:'Legfeljebb 10 MB méretű számlát válassz.'},422);
    const bytes=await file.arrayBuffer();data.fileName=file.name;data.fileSha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
  }else data=await request.json();
  if(!['overview','generate_tig','upload_invoice','recheck_invoice','inspect_invoice','reject_invoice','approve_invoice','settlement_preview','reset_summary'].includes(data.action)||!/^\d{1,12}$/.test(data.courierId||'')||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(data.month||''))return jsonResponse({error:'Érvénytelen pénzügyi művelet.'},422);
  return forwardHubFinanceWorkflow(env,user,data,file);
}
async function forwardHubFinanceWorkflow(env,user,data,file=null){
  const payload=JSON.stringify({data,actor:user.username,role:String(user.role).toLowerCase(),expires:Math.floor(Date.now()/1000)+60});
  const encoder=new TextEncoder(),key=await crypto.subtle.importKey('raw',encoder.encode('jitthub-finance-v1:'+cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=base64UrlEncode(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(payload))));
  let body=payload,headers={'content-type':'application/json','x-jitt-finance-signature':signature};
  if(file){body=new FormData();body.set('envelope',payload);body.set('invoice_file',file,file.name);headers={'x-jitt-finance-signature':signature};}
  let endpoint;
  try{endpoint=new URL('/api/internal/hub-finance-workflow',cleanEnv(env.PWA_API_URL||'https://futar.jitt.hu'));}catch{return jsonResponse({error:'Hibás PWA_API_URL beállítás a Hub Workerben.'},503);}
  if(endpoint.protocol==='http:')endpoint.protocol='https:';
  let response;
  try{response=await fetch(endpoint,{method:'POST',redirect:'manual',headers,body});}
  catch(error){console.error('Hub finance upstream request failed',error.name,error.message);return jsonResponse({error:'A Hub nem tud kapcsolódni a PWA backendhez. Ellenőrizd a Worker PWA_API_URL címét. Hibakód: '+(error.name||'FetchError')},503);}
  if(response.status>=300&&response.status<400)return jsonResponse({error:'A PWA_API_URL átirányítást ad. A Workerben a PWA backend közvetlen HTTPS-címét kell beállítani.'},503);
  if(response.ok&&data.action==='tig_pdf'&&response.headers.get('content-type')?.includes('application/pdf'))return new Response(response.body,{headers:{'content-type':'application/pdf','content-disposition':response.headers.get('content-disposition')||'attachment; filename="tig.pdf"','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
  if([404,405].includes(response.status)||!response.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'A PWA-kiszolgáló pénzügyi végpontja még nincs frissítve. A PWA backendjén a legfrissebb main verziót kell telepíteni.'},503);
  const value=await response.json().catch(()=>null);if(!value)return jsonResponse({error:'A PWA backend hibás JSON-választ adott.'},502);return response.ok?jsonResponse(value):jsonResponse({error:typeof value.detail==='string'?value.detail:'A pénzügyi művelet nem sikerült.'},response.status);
}
async function hubFinanceWorkbench(request,env,user){
  const url=new URL(request.url),body=request.method==='POST'?await request.json():null;
  const month=body?.month||url.searchParams.get('month'),courier=String(body?.courier||url.searchParams.get('courier')||'');
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month||'')||!/^\d+$/.test(courier))return jsonResponse({error:'Érvénytelen hónap vagy futár.'},400);
  const sourceEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
  const readDraft=async()=> (await supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_draft_preview',{period_start:'eq.'+month+'-01',courier_id:'eq.'+courier,select:'*',limit:1}))[0];
  // One calculation per request: publication needs the same verified base twice.
  let basePromise;
  const readBase=()=>basePromise??=(async()=>{
    const previewUrl=new URL('/api/pwa-finance-preview',request.url);previewUrl.search=new URLSearchParams({month,courier});
    const response=await hubFetch(new Request(previewUrl,{headers:request.headers}),env);
    const value=await response.json();if(!response.ok||!value.row)throw Error(value.error||'Nincs szerkeszthető elszámolás.');
    return {row:value.row.manualBaseRow||value.row,source:value.source,excelFileName:value.excelFileName,excelSessionId:value.excelSessionId};
  })();
  let draft=await readDraft();
  if(body){
    let base=null,source=draft?.source_mode||'excel',rows=null;
    if((['add','split_existing','remove_existing'].includes(body.action)&&!draft)||body.action==='recalculate'){const result=await readBase();base=result.row;source=result.source;}
    if(body.action==='publish'){
      if(!draft)throw Error('Nincs mentendő munkapéldány.');
      {
        const updated=await readBase();
        if(updated.row?.hubJobRole==='coordinator'&&(draft.base_row?.hubJobRole!=='coordinator'||draft.preview_row?.finalAmountHuf==null)){
          if(body.revision!==draft.revision)throw Error('A munkapéldány megváltozott. Töltsd újra.');
          if(updated.source!==draft.source_mode)throw Error('Az adatforrás megváltozott. Vesd el a munkapéldányt, majd töltsd újra.');
          await hubFinanceRpc(env,'hub_edit_finance_draft',{p_period:month+'-01',p_courier:courier,p_action:'recalculate',p_actor:user.username,p_revision:body.revision,p_base:updated.row,p_source:updated.source,p_item:null,p_rows:null,p_phase:'hidden'});
          draft=await readDraft();if(!draft)throw Error('A munkapéldány nem tölthető be.');body.revision=draft.revision;
        }
      }
      if(draft.preview_row?.finalAmountHuf==null){
        const row=draft.preview_row||{}, missing=[];
        if(row.netBaseFeeHuf==null)missing.push('elszámolási alapdíj');
        if(row.atmEffectHuf==null)missing.push('ATM-hatás');
        if(row.extraBonusHuf==null)missing.push('cím alapú bónusz');
        if(row.deviceFeeHuf==null)missing.push('eszközhasználati díj');
        if(Number(row.unpricedCompleted)>0)missing.push('túraárazás');
        if(Number(row.missingDelayBonus)>0)missing.push('késési bónusz');
        if(Number(row.missingComplianceBonus)>0)missing.push('túramegfelelési bónusz');
        if(row.loyaltyBonusHuf==null&&row.loyaltyStatus)missing.push('lojalitás: '+row.loyaltyStatus);
        throw Error('Az elszámolás végösszege nem számítható. Hiányzik vagy nem alkalmazható: '+(missing.join(', ')||'a számításhoz szükséges adat')+'. Koordinátornál ellenőrizd a rögzített elszámolást.');
      }
      const context=await readBase();
      if(context.source!==draft.source_mode)throw Error('Az adatforrás megváltozott. Vesd el a munkapéldányt, majd töltsd újra.');
      rows=hubFinanceSnapshotRows({...context,rows:[draft.preview_row]});
    }
    await hubFinanceRpc(env,'hub_edit_finance_draft',{p_period:month+'-01',p_courier:courier,p_action:body.action,p_actor:(body.action==='publish'?'hub-email:':'')+user.username,p_revision:body.revision??null,p_base:base,p_source:source,p_item:body.item||null,p_rows:rows,p_phase:body.phase||'hidden'});
    draft=await readDraft();
  }
  const defaultMonth=await latestHubExcelMonth(env)||month;
  let installmentsAvailable=false;
  try{await supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_card_item_replacement',{select:'original_id',limit:1});installmentsAvailable=true;}catch{}
  let reference;
  if(month==='2026-11'){
    const digits=month.replace('-','');
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(courier+'/'+digits)));
    const suffix=digest.reduce((value,byte)=>(value*256+byte)%1000000,0);
    reference=`JITT_${courier}_${digits}_${String(suffix).padStart(6,'0')}`;
  }
  if(draft)return jsonResponse({row:draft.preview_row,state:'draft',hasChanges:true,revision:draft.revision,source:draft.source_mode,defaultMonth,month,courier,reference,installmentsAvailable});
  const [prepared]=await supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_prepared_snapshot',{period_start:'eq.'+month+'-01',courier_id:'eq.'+courier,select:'id,source_mode,snapshot_row,created_at',order:'created_at.desc,id.desc',limit:1}).catch(()=>[]);
  const [snapshot]=await loadLatestFinanceSnapshots(sourceEnv,month+'-01',courier);
  if(prepared?.snapshot_row?.metadata?.hub_row&&(!snapshot?.created_at||prepared.created_at>snapshot.created_at))return jsonResponse({row:prepared.snapshot_row.metadata.hub_row,state:'prepared',hasChanges:false,revision:null,snapshotId:prepared.id,source:prepared.source_mode,defaultMonth,month,courier,reference,installmentsAvailable});
  if(snapshot?.metadata?.hub_row)return jsonResponse({row:snapshot.metadata.hub_row,state:'snapshot',hasChanges:false,revision:null,snapshotId:snapshot.id,defaultMonth,month,courier,reference,installmentsAvailable});
  const base=await readBase();return jsonResponse({row:base.row,state:'calculation',hasChanges:false,revision:null,defaultMonth,month,courier,reference,installmentsAvailable});
}

async function prepareHubFinanceSnapshot(env,month,source,courier,actor){
  const response=await monthlyFinancialOverview(env,month,true,source,courier,false);
  if(!response.ok)throw Error('A számítás nem tölthető be.');
  const result=await response.json();
  result.rows=(result.rows||[]).filter(row=>String(row.courierId)===courier);
  if(result.rows.length!==1||result.rows[0].finalAmountHuf==null)throw Error('Nincs teljes elszámolás ehhez a futárhoz.');
  result.rows=await hubFinanceRpc(env,'hub_apply_published_rows',{p_period:month+'-01',p_rows:result.rows});
  return hubFinanceRpc(env,'hub_prepare_finance_snapshot',{p_period:month+'-01',p_courier:courier,p_source:source,p_actor:actor,p_row:hubFinanceSnapshotRows(result)[0]});
}

function updateSnapshotAdvance(row, amount){
  if(!row||row.finalAmountHuf==null||row.activeAdvanceHuf==null||amount==null||!Number.isFinite(Number(amount)))throw Error('A mentett előleg nem frissíthető biztonságosan.');
  const updated={...row,activeAdvanceHuf:Number(amount),finalAmountHuf:Number(row.finalAmountHuf)+Number(row.activeAdvanceHuf)-Number(amount)};
  if(row.manualBaseRow)updated.manualBaseRow=updateSnapshotAdvance(row.manualBaseRow,amount);
  return updated;
}

async function saveHubFinancePublication(env,month,source,phase,actor,refresh=false,courier=null){
  if(!refresh&&!courier&&phase==='hidden'){
    const url=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_pwa_finance_courier');
    url.searchParams.set('period_start','eq.'+month+'-01');
    url.searchParams.set('visibility_mode','neq.hidden');
    const response=await fetch(url,{method:'PATCH',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Profile':SETTLEMENT_SCHEMA,'content-type':'application/json',prefer:'return=representation'},body:JSON.stringify({visibility_mode:'hidden',updated_by:'codex-monthly-hide',updated_at:new Date().toISOString()})});
    if(!response.ok)throw Error('Az egyéni futármegjelenítések elrejtése nem sikerült. A havi beállítás nem változott.');
  }
  if(refresh&&courier){
    const drafts=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,'hub_finance_draft',{period_start:'eq.'+month+'-01',courier_id:'eq.'+courier,select:'id',limit:1});
    if(drafts.length)throw Error('Szerkesztett munkapéldány vár mentésre.');
  }
  if(!refresh&&phase!=='hidden'){
    const sourceEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
    let drafts=await supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_draft',{period_start:'eq.'+month+'-01',...(courier?{courier_id:'eq.'+courier}:{}),select:'courier_id',order:'courier_id.asc',limit:10000});
    if(!courier&&drafts.length){
      const aliases=await courierIdentityAliases(sourceEnv);
      const legacy=new Set(aliases.filter(alias=>alias.effective_from<=month+'-01').map(alias=>String(alias.legacy_courier_id)));
      drafts=drafts.filter(row=>!legacy.has(String(row.courier_id)));
    }
    if(drafts.length){
      const ids=[...new Set(drafts.map(row=>String(row.courier_id)).filter(id=>/^\d+$/.test(id)))];
      const names=new Map();
      for(let start=0;start<ids.length;start+=100){
        const batch=ids.slice(start,start+100);
        const profiles=await supabaseFetch(sourceEnv,PUBLIC_SCHEMA,'courier_master',{select:'courier_id,courier_name',courier_id:`in.(${batch.join(',')})`,limit:batch.length}).catch(()=>[]);
        for(const profile of profiles)names.set(String(profile.courier_id),profile.courier_name);
      }
      const list=ids.map(id=>`${names.get(id)||'Ismeretlen futár'} #${id}`).join(', ');
      throw Error(`Szerkesztett munkapéldány miatt nem állítható be a megjelenítés (${drafts.length} futár): ${list}. Az érintett futárnál mentsd és publikáld, vagy vesd el a módosításokat.`);
    }
  }
  let result={rows:[]},advanceOnly=false;
  if(!refresh&&!courier&&phase!=='hidden'&&['excel','api'].includes(source)){
    const sourceEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
    const couriers=await hubFinanceEligibleCouriers(env,month,source);
    if(!couriers.length)throw Error('Nincs túrával rendelkező futár a kiválasztott hónapban.');
    const [prepared,overrides]=await Promise.all([
      supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_prepared_snapshot',{period_start:'eq.'+month+'-01',select:'courier_id,source_mode,snapshot_row,created_at',order:'created_at.desc,id.desc',limit:10000}),
      supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_pwa_finance_courier',{period_start:'eq.'+month+'-01',select:'courier_id,visibility_mode,updated_by',limit:10000})]);
    if(prepared.length>=10000||overrides.length>=10000)throw Error('A mentett snapshotok listája nem teljes.');
    const byCourier=new Map();for(const row of prepared)if(!byCourier.has(String(row.courier_id)))byCourier.set(String(row.courier_id),row);
    const hiddenByMonth=overrides.filter(row=>row.visibility_mode==='hidden'&&row.updated_by==='codex-monthly-hide');
    const own=new Set(overrides.filter(row=>!hiddenByMonth.includes(row)).map(row=>String(row.courier_id)));
    const target=couriers.filter(id=>!own.has(String(id)));
    const missing=target.filter(id=>!byCourier.has(String(id))||byCourier.get(String(id)).source_mode!==source);
    if(missing.length)throw Error('A publikálás előtt készíts snapshotot minden érintett futárnak. Hiányzik: '+missing.length+' futár.');
    const rows=target.map(id=>byCourier.get(String(id)).snapshot_row);
    if(!rows.length)throw Error('Nincs publikálható futár: az érintetteknél egyedi megjelenítési beállítás van.');
    if(source==='excel'){
      const current=await readHubWorkbookCourier(env,month+'-01',null);
      if(!current?.session_id||rows.some(row=>row.metadata?.session_id!==current.session_id))
        throw Error('Az Excel-feltöltés megváltozott a snapshotok készítése óta. Készíts friss snapshotokat.');
    }
    const published=await hubFinanceRpc(env,'hub_publish_finance_snapshots',{p_period:month+'-01',p_source:source,p_phase:phase,p_actor:'hub-email:'+actor,p_refresh:false,p_courier:null,p_rows:rows});
    const reopen=hiddenByMonth.map(row=>String(row.courier_id)).filter(id=>target.map(String).includes(id));
    for(let i=0;i<reopen.length;i+=100){
      const url=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_pwa_finance_courier');
      url.searchParams.set('period_start','eq.'+month+'-01');url.searchParams.set('courier_id','in.('+reopen.slice(i,i+100).join(',')+')');
      url.searchParams.set('visibility_mode','eq.hidden');url.searchParams.set('updated_by','eq.codex-monthly-hide');
      const response=await fetch(url,{method:'PATCH',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Profile':SETTLEMENT_SCHEMA,'content-type':'application/json'},body:JSON.stringify({visibility_mode:phase,source_mode:source,updated_by:actor,updated_at:new Date().toISOString()})});
      if(!response.ok)throw Error('A havi beállítás mentve, de egyes futárok visszakapcsolása nem sikerült.');
    }
    return {...published,skippedOverrides:couriers.length-target.length};
  }
  if(source!=='devtest'&&phase!=='hidden'){
    const response=await monthlyFinancialOverview(env,month,true,source,courier,false);
    if(!response.ok)throw Error('A számítás nem tölthető be.');
    result=await response.json();
    if(courier)result.rows=result.rows.filter(row=>String(row.courierId)===String(courier));
    if(!result.rows.length)throw Error('Nincs publikálható elszámolás a hónaphoz.');
    if(!courier){
      const overrides=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,'hub_pwa_finance_courier',{
        period_start:'eq.'+month+'-01',select:'courier_id',limit:10000});
      const own=new Set(overrides.map(row=>String(row.courier_id)));result.rows=result.rows.filter(row=>!own.has(String(row.courierId)));
    }
    const missing=result.rows.filter(row=>row.finalAmountHuf==null);
    if(missing.length&&refresh&&courier&&result.rows.length===1){
      const sourceEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
      const drafts=await supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_draft',{period_start:'eq.'+month+'-01',courier_id:'eq.'+courier,select:'id',limit:1});
      if(drafts.length)throw Error('Szerkesztett munkapéldány vár mentésre.');
      const [snapshot]=await loadLatestFinanceSnapshots(sourceEnv,month+'-01',courier);
      if(!snapshot?.metadata?.hub_row)throw Error('Nincs mentett elszámolás az előleg frissítéséhez.');
      const updated=updateSnapshotAdvance(snapshot.metadata.hub_row,missing[0].activeAdvanceHuf);
      if(updated.activeAdvanceHuf===Number(snapshot.metadata.hub_row.activeAdvanceHuf))return {ok:true,unchanged:1};
      result={rows:[updated],excelFileName:snapshot.metadata.file_name,excelSessionId:snapshot.metadata.session_id};advanceOnly=true;
    }else if(missing.length)throw Error('Ellenőrizendő elszámolás: '+missing.map(row=>row.courierName||row.courierId).slice(0,8).join(', '));
  }
  if(result.rows.length&&!advanceOnly)result.rows=await hubFinanceRpc(env,'hub_apply_published_rows',{p_period:month+'-01',p_rows:result.rows});
  const response=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/rpc/hub_publish_finance_snapshots',{
    method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,
      'Content-Profile':SETTLEMENT_SCHEMA,'content-type':'application/json'},
    body:JSON.stringify({p_period:month+'-01',p_source:source,p_phase:phase,p_actor:'hub-email:'+actor,p_refresh:refresh,p_courier:courier,p_rows:hubFinanceSnapshotRows(result)})});
  if(!response.ok){const error=await response.json().catch(()=>({}));throw Error(error.message||'A snapshotok mentése sikertelen.');}
  return response.json();
}
async function refreshPublishedHubSnapshots(env){
  const periods=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,'hub_pwa_finance_period',{
    visibility_mode:'neq.hidden',source_mode:'in.(excel,api)',select:'period_start,source_mode,visibility_mode',order:'period_start',limit:120});
  const individual=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,'hub_pwa_finance_courier',{
    visibility_mode:'neq.hidden',source_mode:'in.(excel,api)',select:'period_start,courier_id,source_mode,visibility_mode',order:'period_start,courier_id',limit:10000});
  for(const period of periods){
    try{await saveHubFinancePublication(env,period.period_start.slice(0,7),period.source_mode,period.visibility_mode,'hub-snapshot-refresh',true);}
    catch(error){console.error('Hub snapshot refresh',period.period_start,error.message);}
  }
  for(const period of individual){try{await saveHubFinancePublication(env,period.period_start.slice(0,7),period.source_mode,period.visibility_mode,'hub-snapshot-refresh',true,period.courier_id);}catch(error){console.error('Individual snapshot refresh',period.courier_id,error.message);}}

}

function monthlyVehicleFleet(ownership, internalVehicle) {
  const owner=key(ownership).toUpperCase().replace(/[\s-]+/g,'_');
  if(['COURIER_OWNED','COURIER_OWN_VEHICLE','FUTÁR_SAJÁT_AUTÓJA'].includes(owner))return 'Futár saját autója';
  if(['KIFLI','KIFLI_OWNED','KIFLI_CAR','CLIENT_OWNED','INTERNAL','INTERN'].includes(owner))return 'Kiflis autó';
  if(['DSP','DSP_OWNED','DSP_CAR','DSP_FLEET','EXTERNAL','EXTERN'].includes(owner))return 'Saját flottás';
  const internal=String(internalVehicle??'').trim().toLowerCase();
  if(['true','internal','intern'].includes(internal))return 'Kiflis autó';
  if(['false','external','extern'].includes(internal))return 'Saját flottás';
  return null;
}

function monthlyPricingRouteType(routeType) {
  const type=key(routeType).toUpperCase();
  if(/^(EXP|EXPRESS|EXPRESSZ)$/.test(type))return 'Expressz';
  if(/^(REGION|REGIONAL|RÉGIÓ|RÉGIÓS|REGIONÁLIS)$/.test(type))return 'Régió';
  if(/^(NORMAL|NORMÁL|CITY)$/.test(type))return 'City';
  return null;
}

function monthlyFridgeBelow1000(capacity) {
  const value=String(capacity??'').trim();
  if(!value)return true;
  const liters=Number(value.replace(',','.'));
  return Number.isFinite(liters)&&liters>0?liters<1000:null;
}

function monthlyPricingVehicleCategory(size, fleet, fridgeType) {
  if(fleet==='Saját flottás'&&fridgeType==='Aktív')return 'L2';
  const category=key(size).toUpperCase();
  if(category==='SMALL')return 'L1';
  if(category==='MEDIUM'||category==='LARGE')return 'L2';
  return category;
}

function monthlyRouteQualityBonus(route, feeTypes, rules, day, dayType, routeType, warehouse) {
  if(!Array.isArray(route.ruleBreakdown)||!rules?.length||!routeType)return null;
  const entries=route.ruleBreakdown.filter(item=>feeTypes.includes(key(item?.feeType).toLowerCase()));
  if(!entries.length)return null;
  const tierCode=value=>key(value).toLowerCase().replace(/[^a-z0-9]/g,'');
  const tiers=entries.map(item=>tierCode(item.matchedTier)).filter(Boolean);
  const amounts=entries.map(({amount})=>amount&&typeof amount==='object'?
    (!amount.currency||amount.currency==='HUF'?amount.amount:null):amount);
  const hasAmount=amounts.every(value=>key(value)||value===0)&&amounts.every(value=>Number.isFinite(Number(value)));
  if(!tiers.length&&!hasAmount)return null;
  const sourceAmount=amounts.reduce((sum,value)=>sum+Number(value),0);
  const applicable=rules.filter(rule=>day>=rule.valid_from&&(!rule.valid_to||day<=rule.valid_to)&&
    (rule.day_type==='any'||rule.day_type===dayType)&&(rule.route_type==='any'||rule.route_type===routeType)&&
    (!key(rule.warehouse_code)||key(rule.warehouse_code).toUpperCase()===warehouse));
  const rule=applicable.find(rule=>tiers.includes(tierCode(rule.level_code)))||
    (hasAmount&&applicable.find(rule=>(rule.threshold_min!=null||rule.threshold_max!=null)&&
      (rule.threshold_min==null||(rule.threshold_min_inclusive?sourceAmount>=Number(rule.threshold_min):sourceAmount>Number(rule.threshold_min)))&&
      (rule.threshold_max==null||(rule.threshold_max_inclusive?sourceAmount<=Number(rule.threshold_max):sourceAmount<Number(rule.threshold_max)))))||
    (hasAmount&&sourceAmount!==0&&applicable.find(rule=>{
      const companyAmount=Number(rule.company_amount_huf);
      return Math.abs(companyAmount-sourceAmount)<=0.5||
        (rule.calculation_unit==='per_order'&&Math.abs(companyAmount*Number(route.orderCount)-sourceAmount)<=0.5);
    }));
  if(!rule)return hasAmount&&sourceAmount===0?0:null;
  if(rule.calculation_unit==='per_order'){
    const orders=route.orderCount;
    return (key(orders)||orders===0)&&Number.isFinite(Number(orders))?Number(rule.courier_amount_huf)*Number(orders):null;
  }
  return ['fixed','per_route'].includes(rule.calculation_unit)?Number(rule.courier_amount_huf):null;
}

function monthlyVehicleRuleIndex(rules){
  const plate=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
  const hasPlatePricing=rules.some(rule=>rule.vehicle_plate),byPlate=new Map();
  if(hasPlatePricing)for(const rule of rules){
    const key=plate(rule.vehicle_plate);if(!key)continue;
    const entries=byPlate.get(key)||[];entries.push(rule);byPlate.set(key,entries);
  }
  for(const entries of byPlate.values())entries.sort((a,b)=>(a.priority??100)-(b.priority??100)||b.valid_from.localeCompare(a.valid_from)||String(a.id).localeCompare(String(b.id)));
  return {hasPlatePricing,byPlate};
}
function monthlyRoutePrice(day, routeType, size, fleet, fridgeType, capacity, rules, vehiclePlate, index=null) {
  const plate=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
  const route={City:'normal','Régió':'regional','Expressz':'express'}[routeType];
  if(index?.hasPlatePricing??rules.some(rule=>rule.vehicle_plate)){
    const candidates=index?(index.byPlate.get(plate(vehiclePlate))||[]):rules.filter(rule=>plate(vehiclePlate)&&plate(rule.vehicle_plate)===plate(vehiclePlate))
      .sort((a,b)=>(a.priority??100)-(b.priority??100)||b.valid_from.localeCompare(a.valid_from)||String(a.id).localeCompare(String(b.id)));
    const rule=candidates.find(rule=>rule.route_type===route&&rule.is_active!==false&&!rule.deleted_at&&day>=rule.valid_from&&(!rule.valid_to||day<=rule.valid_to));
    if(!rule||rule.base_amount_huf==null||rule.vehicle_fee_huf==null)return {baseFeeHuf:null,vehicleUsageFeeHuf:null,netBaseFeeHuf:null,priceRuleId:null};
    const base=Number(rule.base_amount_huf),fee=Number(rule.vehicle_fee_huf);
    const classification = rule.vehicle_class ? {vehicleSize:rule.vehicle_class} : {};
    const fridge = rule.fridge_type ? {fridgeType:rule.fridge_type==='active'?'Aktív':'Passzív'} : {};
    const capacityOverride = rule.fridge_capacity_l == null ? {} : {fridgeCapacity:rule.fridge_capacity_l};
    return {baseFeeHuf:base,vehicleUsageFeeHuf:fee,netBaseFeeHuf:base-fee,priceRuleId:rule.id,...classification,...fridge,...capacityOverride};
  }
  if(!fleet)return {baseFeeHuf:null,vehicleUsageFeeHuf:null,netBaseFeeHuf:null,priceRuleId:null};
  const category=monthlyPricingVehicleCategory(size,fleet,fridgeType);
  const below1000=monthlyFridgeBelow1000(capacity);
  const band=fleet==='Kiflis autó'?'kifli':category==='L1'&&fridgeType==='Passzív'?'l1_passive':
    category==='L2'&&fridgeType==='Passzív'&&below1000?'l2_passive':
    category==='L2'&&fridgeType==='Aktív'&&below1000!=null?(below1000?'l2_active_small':'l2_active_large'):null;
  const type={City:'normal','Régió':'regional','Expressz':'express'}[routeType];
  const rule=rules.find(rule=>rule.vehicle_band===band&&rule.route_type===type&&
    day>=rule.valid_from&&(!rule.valid_to||day<=rule.valid_to));
  if(!rule)return {baseFeeHuf:null,vehicleUsageFeeHuf:null,netBaseFeeHuf:null,priceRuleId:null};
  const base=Number(rule.base_amount_huf);
  const fee=fleet==='Futár saját autója'?0:Number(rule.vehicle_fee_huf);
  return {baseFeeHuf:base,vehicleUsageFeeHuf:fee,netBaseFeeHuf:base-fee,priceRuleId:rule.id};
}

// Older Hub uploads already retain every source cell in their own raw archive.
// Recover only the fee column, without touching or re-importing DevTest sessions.
function monthlyWorkbookUsageFees(raw) {
  const fees=new Map();
  const field=value=>String(value??'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const value=cell=>cell?.type==='f'?cell.cachedValue:cell?.value;
  for(const sheet of raw?.sheets||[]) {
    if(/(^|[^a-z])no([^a-z]|$)/i.test(sheet.name))continue;
    const source=sheet.rows||[];
    const header=source.find(row=>{
      const names=(row.cells||[]).map(cell=>field(value(cell)));
      return names.includes('routeuniqueid')&&names.includes('vehiclefee')&&names.includes('driver');
    });
    if(!header)continue;
    const columns=new Map(header.cells.map(cell=>[field(value(cell)),cell.column]));
    for(const row of source.filter(row=>row.sourceRowNo>header.sourceRowNo)) {
      const cells=new Map(row.cells.map(cell=>[cell.column,value(cell)]));
      const id=String(cells.get(columns.get('routeuniqueid'))??'').trim();
      const amount=column=>{
        const text=String(cells.get(column)??'').replace(/\s|Ft/gi,'').replace(',','.');
        return text!==''&&Number.isFinite(Number(text))?Math.abs(Number(text)):null;
      };
      const phoneColumn=columns.get('mobliefee')??columns.get('mobilefee');
      if(!/^\d+$/.test(id))continue;
      const fee={vehicle:amount(columns.get('vehiclefee')),device:phoneColumn==null?0:amount(phoneColumn)};
      // A repeated source identity cannot be safely matched to an imported route.
      fees.set(id,fees.has(id)?null:fee);
    }
  }
  return fees;
}

function monthlyExcelUsageDetails(routes, includeRouteRows=false) {
  const vehicles=new Map(),days=new Map();
  let missingVehicle=0,missingDevice=0;
  for(const route of routes) {
    const fee=Object.hasOwn(route,'vehicleUsageFeeHuf')?route.vehicleUsageFeeHuf:route.sourceVehicleUsageFeeHuf;
    if(fee==null)missingVehicle++;
    else {
      const label=key(route.vehiclePlate)||'Ismeretlen rendszám';
      const plate=label.toUpperCase().replace(/[^A-Z0-9]/g,'');
      const item=vehicles.get(plate)||{label,amount:0,quantity:0,unit:'túra',rates:[]};
      let rate=item.rates.find(rate=>rate.unitAmountHuf===Number(fee));if(!rate){rate={quantity:0,unitAmountHuf:Number(fee)};item.rates.push(rate);}rate.quantity++;
      item.amount-=Number(fee);item.quantity++;item.note=item.rates.map(rate=>rate.quantity+' túra × '+rate.unitAmountHuf.toLocaleString('hu-HU')+' Ft').join(' + ');vehicles.set(plate,item);
    }
    if(route.sourceDeviceFeeHuf==null||!route.day)missingDevice++;
    else days.set(route.day,(days.get(route.day)||0)-Number(route.sourceDeviceFeeHuf));
  }
  const breakdowns={};
  for(const [card,field]of Object.entries({base:'baseFeeHuf',tip:'tipHuf',delay_bonus:'delayBonusHuf',compliance_bonus:'complianceBonusHuf'})){
    const grouped=new Map();
    for(const route of routes){if(route[field]==null)continue;
      const label=card==='tip'?route.day:[route.vehiclePlate,route.pricingRouteType||route.routeType].filter(Boolean).join(' · ');
      const id=JSON.stringify([label,route[field]]),item=grouped.get(id)||{label:label||'Túra',quantity:0,unit:'túra',amount:0,unitAmountHuf:Number(route[field]),note:Number(route[field]).toLocaleString('hu-HU')+' Ft / túra'};
      item.quantity++;item.amount+=Number(route[field]);grouped.set(id,item);
    }
    breakdowns[card]=[...grouped.values()];
  }
  const routeRows=includeRouteRows?routes.map(route=>({
    day:route.day,warehouse:route.warehouse,vehicleFleet:route.vehicleFleet,
    vehicleModel:route.vehicleModel||route.vehicleSize,vehiclePlate:route.vehiclePlate,
    routeType:route.pricingRouteType||route.routeType,routeId:route.routeId,
    baseFeeHuf:route.baseFeeHuf,tipHuf:route.tipHuf,
    delayBonusHuf:route.delayBonusHuf,complianceBonusHuf:route.complianceBonusHuf,
  })):null;
  return {breakdowns,...(routeRows?{routeRows}:{}),vehicle:[...vehicles.values()],device:days.size?[{label:'Mobiltelefon',quantity:days.size,
    unit:'nap',amount:[...days.values()].reduce((sum,value)=>sum+value,0),
    note:'Azonos napon több túra is egy munkanapnak számít.'}]:[],missingVehicle,missingDevice,
    counts:{routes:routes.length,
      orders:routes.every(route=>route.orderCount!=null)?routes.reduce((sum,route)=>sum+Number(route.orderCount),0):null,
      normal:routes.every(route=>route.dayType)?routes.filter(route=>route.dayType==='normal').length:null,
      highlighted:routes.every(route=>route.dayType)?routes.filter(route=>route.dayType==='highlighted').length:null,
      expressNormal:routes.every(route=>route.dayType)?routes.filter(route=>route.pricingRouteType==='Expressz'&&route.dayType==='normal').length:null,
      expressHighlighted:routes.every(route=>route.dayType)?routes.filter(route=>route.pricingRouteType==='Expressz'&&route.dayType==='highlighted').length:null}};
}

async function monthlyExcelRoutes(env, first, courier=null) {
  const aliases=(await courierIdentityAliases(env)).filter(alias=>alias.effective_from<=first);
  const canonicalByLegacy=new Map(aliases.map(alias=>[key(alias.legacy_courier_id),key(alias.canonical_courier_id)]));
  const canonical=id=>canonicalByLegacy.get(key(id))||key(id);
  if(courier){
    const legacyIds=aliases.filter(alias=>key(alias.canonical_courier_id)===key(courier)).map(alias=>key(alias.legacy_courier_id));
    const books=await Promise.all([courier,...legacyIds].map(id=>readHubWorkbookCourier(env,first,id)));
    const book=books[0];
    if(!book)return {rows:[],adjustments:[],warnings:[],workbookId:null,sessionId:null,fileName:null,updatedAt:null};
    let routes=book.routes||[];
    let adjustments=book.adjustments||[];
    const warnings=[...(book.warnings||[])];
    if(book.filtered_archive){
      const fees=monthlyWorkbookUsageFees(book.filtered_archive);
      routes=routes.map(route=>({...route,sourceVehicleUsageFeeHuf:route.sourceVehicleUsageFeeHuf??fees.get(String(route.routeId))?.vehicle??null,
        sourceDeviceFeeHuf:route.sourceDeviceFeeHuf??fees.get(String(route.routeId))?.device??null}));
    }
    for(const legacy of books.slice(1)){
      if(!legacy)continue;
      if(adjustments.length&&(legacy.adjustments||[]).length)throw Error('Az összevont futárhoz mindkét azonosítón van Excel-korrekció; kézi egyeztetés szükséges.');
      const fees=legacy.filtered_archive?monthlyWorkbookUsageFees(legacy.filtered_archive):new Map();
      const seen=new Set(routes.map(route=>`${route.warehouse}/${route.day}/${route.routeId}`));
      for(const row of legacy.routes||[]){
        const identity=`${row.warehouse}/${row.day}/${row.routeId}`;if(seen.has(identity))continue;seen.add(identity);
        routes.push({...row,courierId:String(courier),sourceVehicleUsageFeeHuf:row.sourceVehicleUsageFeeHuf??fees.get(String(row.routeId))?.vehicle??null,
          sourceDeviceFeeHuf:row.sourceDeviceFeeHuf??fees.get(String(row.routeId))?.device??null});
      }
      adjustments=adjustments.concat((legacy.adjustments||[]).map(row=>({...row,courierId:String(courier)})));
    }
    if(routes.some(route=>route.sourceVehicleUsageFeeHuf==null))warnings.push('Hiányzó Excel Vehicle Fee: a járműhasználati díj ellenőrizendő.');
    return {rows:routes,adjustments,warnings,workbookId:book.id,sessionId:book.session_id,fileName:book.source_file_name,updatedAt:book.created_at};
  }
  const [book]=await supabaseFetch(env,PUBLIC_SCHEMA,'hub_finance_workbook',{
    settlement_month:'eq.'+first,select:'id,session_id,source_file_name,routes,adjustments,warnings,created_at,HUB_INVOICE_RAW!inner(deleted_at)',
    'HUB_INVOICE_RAW.deleted_at':'is.null',
    order:'created_at.desc,id.desc',limit:1,
  });
  const primaryRoutes=new Set((book?.routes||[]).filter(row=>key(row.courierId)===canonical(row.courierId)).map(row=>`${canonical(row.courierId)}/${row.warehouse}/${row.day}/${row.routeId}`));
  let routes=(book?.routes||[]).filter(row=>key(row.courierId)===canonical(row.courierId)||!primaryRoutes.has(`${canonical(row.courierId)}/${row.warehouse}/${row.day}/${row.routeId}`)).map(row=>({...row,courierId:canonical(row.courierId)}));
  const adjustments=(book?.adjustments||[]).map(row=>({...row,courierId:canonical(row.courierId)}));
  const adjustmentOrigins=new Map();
  for(const row of book?.adjustments||[]){const original=key(row.courierId),id=canonical(original),origins=adjustmentOrigins.get(id)||new Set();origins.add(original);adjustmentOrigins.set(id,origins);}
  if([...adjustmentOrigins.values()].some(origins=>origins.size>1))throw Error('Az összevont futárhoz mindkét azonosítón van Excel-korrekció; kézi egyeztetés szükséges.');
  const warnings=[...(book?.warnings||[])];
  if(book&&routes.some(route=>route.sourceVehicleUsageFeeHuf==null||route.sourceDeviceFeeHuf==null)) {
    const [archive]=await supabaseFetch(env,PUBLIC_SCHEMA,'HUB_INVOICE_RAW',{
      id:'eq.'+book.id,deleted_at:'is.null',select:'raw_data',limit:1,
    });
    const fees=monthlyWorkbookUsageFees(archive?.raw_data);
    routes=routes.map(route=>({...route,
      sourceVehicleUsageFeeHuf:route.sourceVehicleUsageFeeHuf??fees.get(String(route.routeId))?.vehicle??null,
      sourceDeviceFeeHuf:route.sourceDeviceFeeHuf??fees.get(String(route.routeId))?.device??null}));
  }
  if(routes.some(route=>route.sourceVehicleUsageFeeHuf==null))warnings.push('Hiányzó Excel Vehicle Fee: a járműhasználati díj ellenőrizendő.');
  return {rows:routes,adjustments,warnings,
    workbookId:book?.id||null,sessionId:book?.session_id||null,fileName:book?.source_file_name||null,updatedAt:book?.created_at||null};
}

async function readHubWorkbookCourier(env,period,courier){
  const serviceKey=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
  const response=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/rpc/hub_finance_workbook_courier',{
    method:'POST',headers:{apikey:serviceKey,authorization:'Bearer '+serviceKey,'content-type':'application/json','content-profile':PUBLIC_SCHEMA},
    body:JSON.stringify({p_period:period,p_courier:courier})});
  if(!response.ok)throw Error('A szűrt Excel-adatok nem érhetők el.');
  return response.json();
}

async function hubFinanceEligibleCouriers(env,month,source){
  const aliases=(await courierIdentityAliases(env)).filter(alias=>alias.effective_from<=month+'-01');
  const idsByLegacy=new Map(aliases.map(alias=>[key(alias.legacy_courier_id),key(alias.canonical_courier_id)]));
  const canonical=id=>idsByLegacy.get(key(id))||key(id);
  if(source==='excel'){
    const book=await readHubWorkbookCourier(env,month+'-01',null);
    if(!book)throw Error('Nincs feltöltött Excel a kiválasztott hónaphoz.');
    const ids=new Set(book.couriers.map(canonical));
    if(month==='2026-11'){
      const sourceEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
      const [plans,installments,nextRoutes]=await Promise.all([
        supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'courier_salary_advance_plan',{status:'eq.open',select:'id,courier_id',limit:30000}),
        supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'courier_salary_advance_installment',{status:'eq.open',select:'plan_id,amount_huf',limit:30000}),
        hubFinanceRpc(env,'hub_loyalty_next_routes',{p_period:month+'-01',p_courier:null})]);
      const outstanding=new Set(installments.filter(row=>money(row.amount_huf)>0).map(row=>key(row.plan_id)));
      const active=new Set(nextRoutes.filter(row=>Number(row.completed_routes)>0).map(row=>key(row.courier_id)));
      for(const plan of plans)if(outstanding.has(key(plan.id))&&!active.has(key(plan.courier_id)))ids.add(canonical(plan.courier_id));
    }
    return [...ids];
  }
  const [year,number]=month.split('-').map(Number),first=month+'-01',next=new Date(Date.UTC(year,number,1)).toISOString().slice(0,10);
  const sourceEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
  const groups=await Promise.all([1,2].map(warehouse=>supabaseFetch(sourceEnv,PUBLIC_SCHEMA,'courier_financial_overview_raw_bud'+warehouse,{
    year:'eq.'+year,month:'eq.'+number,dsp_id:'eq.8',status_code:'eq.200',select:'courier_id,response_json',limit:2000})));
  if(groups.some(group=>group.length>=2000))throw Error('A túrával rendelkező futárok listája nem teljes.');
  const ids=new Set();for(const row of groups.flat()){
    const payload=courier360Json(row.response_json)||{};
    if(Array.isArray(payload.routes)&&payload.routes.some(route=>{const day=key(route.deliveryDate).slice(0,10);return day>=first&&day<next&&/^\d+$/.test(key(route.routeId||route.route_id||route.id));}))ids.add(String(row.courier_id));
  }
  return [...new Set([...ids].map(canonical))];
}

function monthlyLoyaltyResult(period, profile, booking, nextCompletedRoutes, routes, rules, hasManual) {
  if(profile?.hub_job_role==='coordinator')return {amount:0,status:'Koordinátor – lojalitás nem alkalmazandó'};
  if(hasManual)return {amount:0,status:'Kézi lojalitási tétel'};
  const completed=routes.filter(route=>route.completed);
  if(completed.some(route=>!['City','Régió','Expressz'].includes(route.pricingRouteType)))
    return {amount:null,status:'Hiányzó túratípus'};
  const normal=completed.filter(route=>['City','Régió'].includes(route.pricingRouteType)).length;
  if(!normal)return {amount:0,status:'Nincs jogosult kör',count:0};
  if(nextCompletedRoutes===0)return {amount:0,status:'Nincs teljesített túra a következő hónapban'};
  if(nextCompletedRoutes==null)return {amount:null,status:'Hiányzik a következő havi túraadat'};
  if(!booking)return {amount:0,status:'Hiányzik a havi előfoglalás – 0 Ft lojalitási bónusz'};
  if(!Number.isInteger(booking.advance_bookings)||booking.advance_bookings<0)return {amount:null,status:'Hibás előfoglalás'};
  if(!profile||!/^\d{4}-\d{2}-\d{2}$/.test(profile.work_start_date||''))
    return {amount:null,status:'Hiányzik a jogviszony vagy a munkakezdés'};
  if(!rules.length)return {amount:null,status:'Hiányzó lojalitási paraméter'};
  const [year,month,day]=profile.work_start_date.split('-').map(Number);
  const [py,pm]=period.split('-').map(Number);
  const months=(py-year)*12+pm-month-(day>1?1:0);
  const applicable=rules.filter(rule=>rule.is_active!==false&&!rule.deleted_at&&rule.valid_from<=period&&
    (!rule.valid_to||rule.valid_to>=period)&&['normal','any'].includes(rule.route_type)&&
    rule.calculation_unit==='per_route'&&Number(rule.loyalty_months_required)<=months&&
    Number(rule.previous_normal_routes_min)<=booking.advance_bookings)
    .sort((a,b)=>Number(b.previous_normal_routes_min)-Number(a.previous_normal_routes_min)||Number(a.priority)-Number(b.priority));
  if(!applicable.length)return {amount:0,status:'Nem teljesül az előfoglalási sáv',count:normal,bookings:booking.advance_bookings};
  const rule=applicable[0],rate=Number(rule.bonus_amount_huf);
  if(rule.require_active_relationship!==false){
    if(typeof profile.active!=='boolean')return {amount:null,status:'Hiányzik a jogviszony állapota'};
    if(!profile.active||(profile.work_end_date&&profile.work_end_date<=period))return {amount:0,status:'Nem aktív jogviszony'};
  }
  if(rule.require_advance_booking!==false){
    if(booking.advance_bookings===0)return {amount:0,status:'Nincs havi előfoglalás'};
  }
  if(!Number.isFinite(rate)||rate<0)return {amount:null,status:'Hibás lojalitási paraméter'};
  return {amount:rate*normal,status:'Jogosult',rate,count:normal,bookings:booking.advance_bookings,nextCompletedRoutes};
}

async function monthlyHubLoyalty(env,first,next,routes,rows,courier) {
  const filter=courier?{courier_id:'eq.'+courier}:{};
  const [profiles,bookings,nextRoutes,rules,manual]=await Promise.all([
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{...filter,select:'courier_id,work_start_date,work_end_date,active,hub_job_role',order:'courier_id',limit:3000}),
    supabaseFetch(env,SETTLEMENT_SCHEMA,'hub_loyalty_booking_import',{...filter,period_start:'eq.'+first,select:'courier_id,advance_bookings',order:'courier_id',limit:3000}),
    hubFinanceRpc(env,'hub_loyalty_next_routes',{p_period:first,p_courier:courier||null}),
    supabaseFetch(env,SETTLEMENT_SCHEMA,'cfg_jitt_loyalty_bonus_rules',{is_active:'eq.true',deleted_at:'is.null',valid_from:'lt.'+next,or:`(valid_to.is.null,valid_to.gte.${first})`,order:'priority,id',limit:3000}),
    supabaseFetch(env,SETTLEMENT_SCHEMA,'hub_finance_card_item',{...filter,card_key:'eq.loyalty_bonus',valid_from:'lt.'+next,valid_to:'gte.'+first,select:'courier_id',limit:30000})
  ]);
  if(profiles.length>=3000||bookings.length>=3000||rules.length>=3000||manual.length>=30000)throw Error('A lojalitási adatok lekérdezése nem teljes.');
  const profileById=new Map(profiles.map(item=>[key(item.courier_id),item]));
  const bookingById=new Map(bookings.map(item=>[key(item.courier_id),item]));
  const manualIds=new Set(manual.map(item=>key(item.courier_id)));
  const nextById=new Map(nextRoutes.map(item=>[key(item.courier_id),Number(item.completed_routes)]));
  const current=new Map();
  for(const route of routes){const id=key(route.courierId);if(!current.has(id))current.set(id,[]);current.get(id).push(route);}
  return rows.map(row=>{
    const id=key(row.courierId);
    const loyalty=monthlyLoyaltyResult(first,profileById.get(id),bookingById.get(id),nextById.get(id)??0,current.get(id)||[],rules,manualIds.has(id));
    return {...row,loyaltyBonusHuf:loyalty.amount,loyaltyStatus:loyalty.status,loyaltyDetails:loyalty,
      finalAmountHuf:row.finalAmountHuf==null||loyalty.amount==null?null:row.finalAmountHuf+loyalty.amount};
  });
}

async function monthlyHubEfo(env,first,next,routes,rows,courier){
  const filter=courier?{courier_id:'eq.'+courier}:{};
  const assignments=await supabaseFetch(env,SETTLEMENT_SCHEMA,'courier_efo_assignment',{...filter,is_active:'eq.true',deleted_at:'is.null',valid_from:'lt.'+next,or:`(valid_to.is.null,valid_to.gte.${first})`,select:'id,courier_id,valid_from,valid_to,daily_deduction_huf',order:'id',limit:30000});
  if(assignments.length>=30000)throw Error('Az EFO időszakok listája nem teljes.');
  if(!assignments.length)return rows;
  const parameters=await supabaseFetch(env,SETTLEMENT_SCHEMA,'hub_efo_daily_parameter',{valid_from:'lt.'+next,select:'valid_from,amount_huf',order:'valid_from.desc',limit:1000});
  if(parameters.length>=1000)throw Error('Az EFO díjparaméterek listája nem teljes.');
  return rows.map(row=>{
    const rules=assignments.filter(rule=>key(rule.courier_id)===key(row.courierId));if(!rules.length)return row;
    const days=[...new Set(routes.filter(route=>key(route.courierId)===key(row.courierId)&&route.completed).map(route=>key(route.day)))].sort();
    const details=[];
    for(const day of days){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('EFO: hibás munkanap: '+row.courierName);
      const active=rules.filter(rule=>rule.valid_from<=day&&(!rule.valid_to||rule.valid_to>=day));
      if(active.length>1)throw Error('EFO: átfedő időszakok: '+row.courierName+' · '+day);
      if(!active.length)continue;
      const parameter=parameters.find(item=>item.valid_from<=day);
      const amount=Number(parameter?parameter.amount_huf:active[0].daily_deduction_huf);
      if(!Number.isSafeInteger(amount)||amount<0)throw Error('EFO: hiányzó vagy hibás napi díj: '+row.courierName+' · '+day);
      if(amount)details.push({type:'correction_deduction',category:'correction_deduction',amount,day,note:'EFO napi levonás · '+day+' · '+amount+' Ft',routeAdjustment:false});
    }
    if(details.length&&(row.adjustments||[]).some(item=>/\befo\b|egyszerűsített foglalkoztat/i.test(key(item.note))&&['malus','correction_deduction','manual_correction_deduction','other_expense'].includes(item.type)))
      throw Error('EFO: kézi levonás is szerepel '+row.courierName+' elszámolásában; ellenőrizd a dupla levonást.');
    const amount=details.reduce((sum,item)=>sum+item.amount,0);
    return {...row,efoDeductionHuf:amount,correctionDeductionHuf:Number(row.correctionDeductionHuf||0)+amount,
      otherEffectHuf:Number(row.otherEffectHuf||0)-amount,finalAmountHuf:row.finalAmountHuf==null?null:row.finalAmountHuf-amount,adjustments:[...(row.adjustments||[]),...details]};
  });
}

async function monthlyFinancialOverview(env,month,summary=false,selectedSource='api',courier=null,includeManual=true) {
  const [year,number]=month.split('-').map(Number);
  const first=month+'-01';
  const next=new Date(Date.UTC(year,number,1)).toISOString().slice(0,10);
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const excel=selectedSource!=='api'?await monthlyExcelRoutes(source,first,courier):null;
  const read=(table,params)=>supabaseFetch(source,PUBLIC_SCHEMA,table,params);
  const courierFilter=courier?{courier_id:'eq.'+courier}:{};
  const period={year:'eq.'+year,month:'eq.'+number,dsp_id:'eq.8',...courierFilter};
  const rulePeriod={is_active:'eq.true',deleted_at:'is.null',valid_from:'lt.'+next,or:`(valid_to.is.null,valid_to.gte.${first})`};
  const readRules=(table,order)=>supabaseFetch(source,SETTLEMENT_SCHEMA,table,{...rulePeriod,order,limit:3000}).catch(()=>null);
  const [bud1,bud2,details,vehicles,statistics,days,delayRules,complianceRules,vehicleRules]=await Promise.all([
    ...[1,2].map(warehouse=>read('courier_financial_overview_raw_bud'+warehouse,{
      ...period,status_code:'eq.200',select:'courier_id,courier_name,response_json,updated_at',
      order:'courier_id,updated_at.desc',limit:2000,
    })),
    read('courier_financial_overview_compliance',{...period,warehouse_id:'in.(1,2)',
      select:'warehouse_id,courier_id,route_id,vehicle_plate,vehicle_model,vehicle_ownership,fridge_config,warehouse_arrived_at',order:'warehouse_id,courier_id,route_id',limit:30000}),
    read('courier_hub_vehicle_raw',{dsp_id:'eq.8',warehouse_id:'in.(1,2)',
      select:'warehouse_id,registration_number,vehicle_type,list_response_json,detail_response_json,removed',
      order:'removed.asc.nullslast,warehouse_id,vehicle_id',limit:4000}),
    read('courier_hub_route_statistics',{...courierFilter,dsp_id:'eq.8',warehouse_id:'in.(1,2)',and:`(work_date.gte.${first},work_date.lt.${next})`,
      select:'warehouse_id,courier_id,route_id,tip_huf,tip_source,returned_at,route_type,route_type_label',order:'warehouse_id,courier_id,route_id,source_updated_at.desc.nullslast',limit:30000}),
    readRules('cfg_jitt_day_definitions','priority,id'),
    readRules('cfg_jitt_delay_bonus_rules','calculation_mode.asc,priority,id'),
    readRules('cfg_jitt_compliance_bonus_rules','calculation_mode.asc,priority,id'),
    supabaseFetch(source,SETTLEMENT_SCHEMA,'cfg_jitt_vehicle_rates',{...rulePeriod,is_active:undefined,order:'priority.asc,valid_from.desc,id.asc',limit:3000}),
  ]);
  const routeKey=(warehouse,courier,id)=>`${warehouse}/${courier}/${id}`;
  const priceIndex=monthlyVehicleRuleIndex(vehicleRules);
  const detailByRoute=new Map(details.map(row=>[routeKey(row.warehouse_id,row.courier_id,row.route_id),row]));
  const tips=new Map();
  const performance=new Map();
  for(const row of statistics) {
    const id=routeKey(row.warehouse_id,row.courier_id,row.route_id);
    if(row.tip_huf!=null&&row.tip_source&&row.tip_source!=='nincs adat'&&!tips.has(id))tips.set(id,money(row.tip_huf));
    if(!performance.has(id)||(!performance.get(id).returned_at&&row.returned_at))performance.set(id,row);
  }
  const plateKey=plate=>key(plate).toUpperCase().replace(/[^A-Z0-9]/g,'');
  const fleet=new Map();
  for(const vehicle of vehicles){
    const plate=plateKey(vehicle.registration_number);
    if(!plate)continue;
    const options=fleet.get(plate)||[];
    options.push(vehicle);
    fleet.set(plate,options);
  }
  const rows=new Map();
  let updatedAt=null;
  for(const [index,couriers] of [bud1,bud2].entries()){
    const warehouse=index+1;
    for(const courier of couriers){
      if(courier.updated_at&&(!updatedAt||courier.updated_at>updatedAt))updatedAt=courier.updated_at;
      const payload=courier360Json(courier.response_json)??{};
      for(const route of Array.isArray(payload.routes)?payload.routes:[]){
        const id=key(route?.routeId||route?.route_id||route?.id);
        const day=key(route?.deliveryDate).slice(0,10);
        const identity=routeKey(warehouse,courier.courier_id,id);
        if(!/^\d+$/.test(id)||day<first||day>=next||rows.has(identity))continue;
        const detail=detailByRoute.get(identity);
        const recorded=performance.get(identity);
        const plate=key(detail?.vehicle_plate)||key(route.vehicleRegistrationNumber);
        const options=fleet.get(plateKey(plate))||[];
        const vehicle=options.find(item=>item.warehouse_id===warehouse)||options[0];
        const config=key(detail?.fridge_config);
        const vehicleDetails=vehicle?.detail_response_json?.vehicle;
        const vehicleSize=key(vehicle?.list_response_json?.size)||key(vehicleDetails?.size);
        const code=key(vehicle?.list_response_json?.fridgeType||vehicleDetails?.fridgeType);
        const fridgeType=plateKey(plate)==='AIIW117'?'Aktív':
          config==='330 L / 45 bags'?'Aktív':config==='383.2 L'?'Passzív':
          code.startsWith('ACTIVE')?'Aktív':/^(PASSIVE|EPS_BOX)/.test(code)?'Passzív':null;
        const fridgeCapacity=config.match(/([0-9]+[.,]?[0-9]*)\s*L\b/i)?.[1]||
          vehicle?.list_response_json?.fridgeCapacityLiters||vehicleDetails?.fridgeCapacityLiters||null;
        const pricingRouteType=[route.routeLayer,route.routeType,recorded?.route_type,recorded?.route_type_label]
          .map(monthlyPricingRouteType).find(Boolean);
        const bonusRouteType={City:'normal','Régió':'regional','Expressz':'express'}[pricingRouteType];
        const weekday=new Date(day).getUTCDay()||7;
        const dayType=days?.find(rule=>day>=rule.valid_from&&(!rule.valid_to||day<=rule.valid_to)&&
          rule.weekdays?.includes(weekday))?.day_type||'normal';
        const delayBonusHuf=days&&monthlyRouteQualityBonus(route,['delay_performance','dataport_delay_performance'],delayRules,day,dayType,bonusRouteType,'BUD'+warehouse);
        const complianceBonusHuf=days&&monthlyRouteQualityBonus(route,['compliance'],complianceRules,day,dayType,bonusRouteType,'BUD'+warehouse);
        const vehicleFleet=monthlyVehicleFleet(detail?.vehicle_ownership,route.internalVehicle);
        const pricing=monthlyRoutePrice(day,pricingRouteType,vehicleSize,vehicleFleet,fridgeType,fridgeCapacity,vehicleRules,plate,priceIndex);
        const routeTip=[route.customerTipsTotal,route.tipsHuf,route.tipHuf]
          .map(value=>typeof value==='object'&&value!==null
            ? (!value.currency||value.currency==='HUF'?value.amount:null)
            : value)
          .find(value=>(typeof value==='number'||typeof value==='string')&&
            String(value).trim()!==''&&Number.isFinite(Number(value)));
        rows.set(identity,{day,warehouse:'BUD'+warehouse,courierId:courier.courier_id,
          courierName:key(courier.courier_name)||key(payload.courierName),routeId:id,
          vehiclePlate:plate,vehicleModel:key(detail?.vehicle_model)||key(vehicle?.vehicle_type),vehicleSize,
          vehicleFleet,pricingRouteType,
          fridgeType,fridgeCapacity,...pricing,delayBonusHuf,complianceBonusHuf,
          tipHuf:routeTip!=null?money(routeTip):tips.get(identity)??null,
          completed:[recorded?.returned_at,detail?.warehouse_arrived_at].some(value=>Number.isFinite(Date.parse(value))),
          routeType:key(recorded?.route_type_label||recorded?.route_type||route.routeLayer||route.routeType)||'Ismeretlen'});
      }
    }
  }
  const routes=[...rows.values()].map(row=>({...row,source:'API'}));
  const routeByCourierAndId=new Map();
  for(const route of routes){const id=String(route.courierId)+'/'+route.routeId;if(!routeByCourierAndId.has(id))routeByCourierAndId.set(id,route);}
  const excelRows=excel?excel.rows.map(route=>{
    const same=routeByCourierAndId.get(String(route.courierId)+'/'+route.routeId);
    const candidates=fleet.get(plateKey(route.vehiclePlate))||[];
    const warehouse=Number(route.warehouse.slice(-1));
    const vehicle=candidates.find(item=>item.warehouse_id===warehouse)||candidates[0];
    const vehicleDetails=vehicle?.detail_response_json?.vehicle;
    const vehicleSize=key(vehicle?.list_response_json?.size||vehicleDetails?.size);
    const fridgeCode=key(vehicle?.list_response_json?.fridgeType||vehicleDetails?.fridgeType);
    const sameVehicle=plateKey(route.vehiclePlate)===plateKey(same?.vehiclePlate)?same:null;
    const fridgeType=sameVehicle?.fridgeType||(plateKey(route.vehiclePlate)==='AIIW117'||fridgeCode.startsWith('ACTIVE')?'Aktív':
      /^(PASSIVE|EPS_BOX)/.test(fridgeCode)?'Passzív':null);
    const fridgeCapacity=sameVehicle?.fridgeCapacity??vehicle?.list_response_json?.fridgeCapacityLiters??vehicleDetails?.fridgeCapacityLiters??null;
    const vehicleFleet=monthlyVehicleFleet(null,route.internalVehicle);
    const pricingRouteType=monthlyPricingRouteType(route.routeLayer);
    const type={City:'normal','Régió':'regional','Expressz':'express'}[pricingRouteType];
    const weekday=new Date(route.day).getUTCDay()||7;
    const dayType=days?.find(rule=>route.day>=rule.valid_from&&(!rule.valid_to||route.day<=rule.valid_to)&&
      rule.weekdays?.includes(weekday))?.day_type||'normal';
    const price=monthlyRoutePrice(route.day,pricingRouteType,vehicleSize||sameVehicle?.vehicleSize,vehicleFleet,fridgeType,fridgeCapacity,vehicleRules,route.vehiclePlate,priceIndex);
    const sourceFee=route.sourceVehicleUsageFeeHuf;
    const platePricing=priceIndex.hasPlatePricing;
    const vehicleUsageFeeHuf=platePricing?price.vehicleUsageFeeHuf:sourceFee!=null&&Number.isFinite(Number(sourceFee))?Math.abs(Number(sourceFee)):null;
    return {...route,source:'Excel',vehicleFleet,vehicleSize:vehicleSize||sameVehicle?.vehicleSize,
      vehicleModel:key(vehicle?.vehicle_type)||sameVehicle?.vehicleModel,fridgeType,fridgeCapacity,
      pricingRouteType,routeType:pricingRouteType,dayType:days?.length?dayType:null,completed:true,
      ...price,vehicleUsageFeeHuf,
      netBaseFeeHuf:price.baseFeeHuf!=null&&vehicleUsageFeeHuf!=null?price.baseFeeHuf-vehicleUsageFeeHuf:null,
      delayBonusHuf:days&&monthlyRouteQualityBonus(route,['delay_performance','dataport_delay_performance'],delayRules,route.day,dayType,type,route.warehouse),
      complianceBonusHuf:days&&monthlyRouteQualityBonus(route,['compliance'],complianceRules,route.day,dayType,type,route.warehouse)};
  }):[];
  let resultRows=summary?[
    ...(selectedSource!=='excel'?(await monthlyFinancialCouriers(source,first,next,routes,'api',[],courier)).map(row=>({...row,source:'API'})):[]),
    ...(excel?(await monthlyFinancialCouriers(source,first,next,excelRows,'excel',excel.adjustments,courier)).map(row=>({...row,source:'Excel'})):[]),
  ]:[...(selectedSource!=='excel'?routes:[]),...excelRows];
  if(summary&&resultRows.length&&month>='2026-11') {
    if(selectedSource==='both'){
      const apiRows=resultRows.filter(row=>row.source==='API'),excelSummary=resultRows.filter(row=>row.source==='Excel');
      resultRows=[...await monthlyHubLoyalty(source,first,next,routes,apiRows,courier),...await monthlyHubLoyalty(source,first,next,excelRows,excelSummary,courier)];
    }else resultRows=await monthlyHubLoyalty(source,first,next,selectedSource==='excel'?excelRows:routes,resultRows,courier);
  }
  if(summary&&resultRows.length){
    if(selectedSource==='both'){
      resultRows=[...await monthlyHubEfo(source,first,next,routes,resultRows.filter(row=>row.source==='API'),courier),...await monthlyHubEfo(source,first,next,excelRows,resultRows.filter(row=>row.source==='Excel'),courier)];
    }else resultRows=await monthlyHubEfo(source,first,next,selectedSource==='excel'?excelRows:routes,resultRows,courier);
  }
  if(summary&&includeManual&&resultRows.length)resultRows=await hubFinanceRpc(env,'hub_apply_published_rows',{p_period:first,p_rows:resultRows});
  return jsonResponse({month,updatedAt:selectedSource==='excel'?excel.updatedAt:updatedAt,
    workbookId:excel?.workbookId,excelSessionId:excel?.sessionId,excelFileName:excel?.fileName,warnings:(excel?.warnings||[]).filter(warning=>!priceIndex.hasPlatePricing||!warning.startsWith('Hiányzó Excel Vehicle Fee:')),
    rows:resultRows.sort((a,b)=>(a.day||'').localeCompare(b.day||'')||key(a.courierName).localeCompare(key(b.courierName),'hu'))});

}

// Match DevTest load_courier_adjustments + deduplicate_adjustments_for_calculation.
// A source prefix does not turn a correction into a bonus or malus.
function monthlyExcelAdjustments(entries, first, next) {
  const date=value=>key(value).slice(0,10);
  const applicable=entries.filter(entry=>{
    const start=date(entry.valid_from)||date(entry.effective_date),end=date(entry.valid_to);
    return /^\d{4}-\d{2}-\d{2}$/.test(start)&&start<next&&(!end||end>=first)&&
      entry.is_active!==false&&!entry.deleted_at;
  });
  const created=entry=>{const time=Date.parse(entry.created_at);return Number.isFinite(time)?time:Infinity;};
  applicable.sort((a,b)=>{const first=created(a),second=created(b);return first===second?0:first-second;});
  const unique=new Map();
  for(const entry of applicable) {
    const type=key(entry.adjustment_type).toLowerCase();
    const note=key(entry.note),transaction=note.match(/Tranzakci[oó]\s*:\s*([^|;\n]+)/i)?.[1]?.trim().toLowerCase();
    const amount=Math.round(Number(entry.amount_huf)*100)/100;
    const identity=JSON.stringify([key(entry.courier_id),type,transaction?['transaction',transaction]:
      [amount,note.replace(/\s+/g,' ').toLowerCase()]]);
    unique.set(identity,{...entry,adjustment_type:type});
  }
  return [...unique.values()];
}

async function monthlyFinancialCouriers(env,first,next,routes,sourceMode='api',excelAdjustments=[],courier=null) {
  const excelMode=sourceMode==='excel';
  const filter=courier?{courier_id:'eq.'+courier}:{};
  const read=(table,params)=>supabaseFetch(env,SETTLEMENT_SCHEMA,table,{order:'id.asc',limit:30000,...(['courier_settlement_adjustment','courier_salary_advance_plan','courier_salary_advance_request'].includes(table)?filter:{}),...params});
  const [snapshots,adjustments,plans,requests,ratings,installments,ratingRules,openInstallments,nextRoutes,jobRoles]=await Promise.all([
    loadLatestFinanceSnapshots(env,first,courier),
    read('courier_settlement_adjustment',{select:excelMode?
      'id,courier_id,adjustment_type,amount_huf,effective_date,valid_from,valid_to,source_key,note,created_at,updated_at':
      'courier_id,adjustment_type,amount_huf,effective_date,source_key,note,updated_at',
      is_active:'eq.true',deleted_at:'is.null',and:excelMode?
        `(or(valid_from.lt.${next},and(valid_from.is.null,effective_date.lt.${next})),or(valid_to.is.null,valid_to.gte.${first}))`:
        `(effective_date.gte.${first},effective_date.lt.${next})`}),
    read('courier_salary_advance_plan',{select:'id,courier_id,courier_name,status',status:'in.(open,done)'}),
    read('courier_salary_advance_request',{select:'courier_id,courier_name,requested_amount_huf',status:'in.(approved,paid)',plan_id:'is.null'}),
    supabaseFetch(env,PUBLIC_SCHEMA,'bill_jitt_invoice_customer_rating_bonus',{
      ...filter,billing_month:'eq.'+first,select:'source_spreadsheet_id,courier_id,driver_name,average_rating,rating_count,bonus_total_huf',
      order:'imported_at.asc.nullslast,source_spreadsheet_id.asc,source_row_number.asc',limit:10000,
    }).catch(()=>[]),
    read('courier_salary_advance_installment',{select:'plan_id,amount_huf,status',status:'in.(open,done)',period_start:'eq.'+first}),
    read('cfg_jitt_customer_rating_rules',{is_active:'eq.true',deleted_at:'is.null',
      valid_from:'lt.'+next,or:`(valid_to.is.null,valid_to.gte.${first})`,order:'priority.asc,id.asc'}),
    first==='2026-11-01'?read('courier_salary_advance_installment',{select:'plan_id,amount_huf',status:'eq.open'}):[],
    first==='2026-11-01'?hubFinanceRpc(env,'hub_loyalty_next_routes',{p_period:first,p_courier:courier||null}):[],
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{...filter,hub_job_role:'eq.coordinator',select:'courier_id,courier_name,hub_job_role',order:'courier_id',limit:30000}),
  ]);
  if(jobRoles.length>=30000)throw Error('A koordinátori besorolások listája nem teljes.');
  const coordinatorIds=new Set(jobRoles.filter(row=>row.hub_job_role==='coordinator').map(row=>key(row.courier_id)));
  const couriers=new Map();
  const person=(id,name)=>{
    const keyId=key(id);
    if(!couriers.has(keyId))couriers.set(keyId,{courierId:keyId,courierName:key(name),total:0,completed:0,
      baseFeeHuf:null,vehicleUsageFeeHuf:null,netBaseFeeHuf:null,unpricedCompleted:0,unpricedRoutes:[],
      delayBonusHuf:null,complianceBonusHuf:null,missingDelayBonus:0,missingComplianceBonus:0,
      atmEffectHuf:excelMode?null:0,extraBonusHuf:excelMode?null:0,deviceFeeHuf:excelMode?null:0,otherEffectHuf:0,
      ...(excelMode?{correctionIncomeHuf:0,correctionDeductionHuf:0}:{}),
      tipHuf:null,missingTips:0,types:new Map(),activeAdvance:false,activeAdvanceHuf:0,bonus:0,malus:0,items:[],adjustments:[]});
    const row=couriers.get(keyId);
    if(!row.courierName&&name)row.courierName=key(name);
    return row;
  };
  if(courier&&coordinatorIds.has(key(courier))){const coordinator=jobRoles.find(row=>key(row.courier_id)===key(courier));person(courier,coordinator?.courier_name);}
  for(const route of routes){
    const row=person(route.courierId,route.courierName);
    row.total++;
    if(route.completed){
      row.completed++;
      if(route.delayBonusHuf==null)row.missingDelayBonus++;
      else row.delayBonusHuf=(row.delayBonusHuf??0)+route.delayBonusHuf;
      if(route.complianceBonusHuf==null)row.missingComplianceBonus++;
      else row.complianceBonusHuf=(row.complianceBonusHuf??0)+route.complianceBonusHuf;
      if(route.baseFeeHuf!=null)row.baseFeeHuf=(row.baseFeeHuf??0)+route.baseFeeHuf;
      if(route.vehicleUsageFeeHuf!=null)row.vehicleUsageFeeHuf=(row.vehicleUsageFeeHuf??0)+route.vehicleUsageFeeHuf;
      if(route.netBaseFeeHuf!=null)row.netBaseFeeHuf=(row.netBaseFeeHuf??0)+route.netBaseFeeHuf;
      else if(route.day>='2026-11-01'){row.unpricedCompleted++;row.unpricedRoutes.push({day:route.day,routeId:route.routeId,vehiclePlate:route.vehiclePlate,pricingRouteType:route.pricingRouteType});}
    }
    if(route.tipHuf==null)row.missingTips++;
    else row.tipHuf=(row.tipHuf??0)+route.tipHuf;
    const type=row.types.get(route.routeType)||{label:route.routeType,total:0,completed:0};
    type.total++;
    if(route.completed)type.completed++;
    row.types.set(route.routeType,type);
  }
  const firstRatingSource=ratings[0]?.source_spreadsheet_id;
  for(const rating of ratings){
    if(rating.source_spreadsheet_id!==firstRatingSource||!key(rating.courier_id))continue;
    const row=person(rating.courier_id,rating.driver_name);
    if(row.customerRating==null)row.customerRating=rating.average_rating;
    row.customerRatingBonusHuf=0;
  }
  for(const route of routes){
    const row=couriers.get(key(route.courierId));
    if(!row||row.customerRating==null||!route.completed)continue;
    const routeType={City:'normal','Régió':'regional','Expressz':'express'}[
      route.pricingRouteType||monthlyPricingRouteType(route.routeType)];
    const rating=Number(row.customerRating);
    const rule=ratingRules.find(rule=>(rule.route_type==='any'||rule.route_type===routeType)&&
      route.day>=rule.valid_from&&(!rule.valid_to||route.day<=rule.valid_to)&&
      (rule.rating_min_percent==null||rating>=Number(rule.rating_min_percent))&&
      (rule.rating_max_percent==null||rating<=Number(rule.rating_max_percent)));
    if(rule)row.customerRatingBonusHuf+=Number(rule.courier_amount_huf);
  }
  for(const snapshot of snapshots){
    person(snapshot.courier_id,snapshot.courier_name).items=(snapshot.items||[])
      .filter(item=>item.section==='finance'&&item.amount_kind==='huf'&&
        (!excelMode||!['atm_effect','address_bonus_kifli','device_fee','vehicle_fee','base','tip','delay_bonus','compliance_bonus'].includes(item.item_key)))
      .sort((a,b)=>Number(a.display_order)-Number(b.display_order))
      .map(item=>({key:item.item_key,label:key(item.item_label||item.item_key),amount:item.amount_value==null?null:money(item.amount_value)}));
  }
  for(const entry of (excelMode?monthlyExcelAdjustments(adjustments,first,next):adjustments)){
    if(excelMode&&(entry.adjustment_type==='atm_deduction'||
      /^hub_monthly_upload:(atm|extra-bonus|device-fee):/.test(key(entry.source_key))))continue;
    const row=person(entry.courier_id);
    const amount=money(entry.amount_huf);
    const routeAdjustment=key(entry.source_key).startsWith('google_bonus_malus:');
    if(excelMode) {
      const type=entry.adjustment_type;
      let category='other';
      if(type==='bonus'){row.bonus+=Math.abs(amount);category='bonus';}
      else if(type==='malus'){row.malus+=Math.abs(amount);category='malus';}
      else if(['correction','manual_correction','correction_income'].includes(type)){
        row.correctionIncomeHuf+=amount;row.otherEffectHuf+=amount;category='correction_income';
      } else if(['correction_deduction','manual_correction_deduction','other_expense'].includes(type)){
        row.correctionDeductionHuf+=Math.abs(amount);row.otherEffectHuf-=Math.abs(amount);category='correction_deduction';
      } else if(type==='customer_rating'){
        row.customerRatingBonusHuf=(row.customerRatingBonusHuf||0)+amount;category='customer_rating';
      }
      if(entry.updated_at&&(!row.bonusUpdatedAt||entry.updated_at>row.bonusUpdatedAt))row.bonusUpdatedAt=entry.updated_at;
      row.adjustments.push({type,category,amount,day:entry.effective_date,validFrom:entry.valid_from||entry.effective_date,
        validTo:entry.valid_to,note:entry.note,routeAdjustment});
      continue;
    }

    if(routeAdjustment&&['bonus','correction_income'].includes(entry.adjustment_type))row.bonus+=Math.abs(amount);
    if(routeAdjustment&&['malus','correction_deduction'].includes(entry.adjustment_type))row.malus+=Math.abs(amount);
    if(routeAdjustment&&entry.updated_at&&(!row.bonusUpdatedAt||entry.updated_at>row.bonusUpdatedAt))
      row.bonusUpdatedAt=entry.updated_at;
    if(entry.adjustment_type==='atm_deduction')row.atmEffectHuf-=Math.abs(amount);
    else if(key(entry.source_key).startsWith('hub_monthly_upload:extra-bonus:'))row.extraBonusHuf+=amount;
    else if(key(entry.source_key).startsWith('hub_monthly_upload:device-fee:'))row.deviceFeeHuf+=Math.abs(amount);
    else if(!routeAdjustment){
      const negative=['malus','other_expense','correction_deduction'].includes(entry.adjustment_type);
      row.otherEffectHuf+=negative?-Math.abs(amount):amount;
    }
    row.adjustments.push({type:entry.adjustment_type,amount,day:entry.effective_date,note:entry.note,routeAdjustment});
  }
  if(excelMode)for(const item of excelAdjustments){
    const row=person(item.courierId);
    if(row.total===0){
      row.baseFeeHuf=0;
      row.vehicleUsageFeeHuf=0;
      row.netBaseFeeHuf=0;
      row.delayBonusHuf=0;
      row.complianceBonusHuf=0;
      row.tipHuf=0;
    }
    row.atmEffectHuf=item.atmEffectHuf;
    row.extraBonusHuf=item.extraBonusHuf;
    row.deviceFeeHuf=item.deviceFeeHuf;
    row.otherEffectHuf+=item.excelCreditHuf||0;
    const credit=Number(item.excelCreditHuf)||0;
    if(credit>=0)row.correctionIncomeHuf+=credit;
    else row.correctionDeductionHuf+=Math.abs(credit);
    if(credit){
      const category=credit>0?'correction_income':'correction_deduction';
      row.adjustments.push({type:category,category,amount:Math.abs(credit),day:first,validFrom:first,note:'Claims of last month',routeAdjustment:false});
    }
  }
  const remainingByPlan=new Map();
  const completedThisMonthByPlan=new Map();
  for(const installment of installments){
    const id=key(installment.plan_id);
    remainingByPlan.set(id,(remainingByPlan.get(id)||0)+money(installment.amount_huf));
    if(installment.status==='done')completedThisMonthByPlan.set(id,(completedThisMonthByPlan.get(id)||0)+money(installment.amount_huf));
  }
  const outstandingByPlan=new Map();
  for(const installment of openInstallments){const id=key(installment.plan_id);outstandingByPlan.set(id,(outstandingByPlan.get(id)||0)+money(installment.amount_huf));}
  const nextCompleted=new Map(nextRoutes.map(item=>[key(item.courier_id),Number(item.completed_routes)||0]));
  for(const advance of plans) {
    let row=couriers.get(key(advance.courier_id));
    const outstanding=outstandingByPlan.get(key(advance.id))||0;
    const collectAll=first==='2026-11-01'&&advance.status==='open'&&(nextCompleted.get(key(advance.courier_id))||0)===0;
    if(excelMode&&collectAll&&outstanding>0&&!row){
      row=person(advance.courier_id,advance.courier_name);
      Object.assign(row,{baseFeeHuf:0,vehicleUsageFeeHuf:0,netBaseFeeHuf:0,delayBonusHuf:0,complianceBonusHuf:0,tipHuf:0,atmEffectHuf:0,extraBonusHuf:0,deviceFeeHuf:0,expenseOnly:true});
    }
    if(row){
      row.activeAdvance=true;
      const current=remainingByPlan.get(key(advance.id))||0;
      row.activeAdvanceHuf+=collectAll?outstanding+(completedThisMonthByPlan.get(key(advance.id))||0):current;
    }
  }
  // An approved request without a repayment plan is not a monthly installment.
  return [...couriers.values()].map(row=>{
    const hasUploadedAtm=row.adjustments.some(item=>item.type==='atm_deduction');
    const hasUploadedBonus=adjustments.some(item=>key(item.courier_id)===row.courierId&&key(item.source_key).startsWith('hub_monthly_upload:extra-bonus:'));
    for(const item of row.items){
      if(['reserve','insurance_fee'].includes(item.key))row.otherEffectHuf-=Math.abs(item.amount||0);
      if(['reserve_payment_credit','reserve_deduction_credit','previous_excel_balance'].includes(item.key))row.otherEffectHuf+=item.amount||0;
      if(!excelMode&&item.key==='atm_effect'&&!hasUploadedAtm)row.atmEffectHuf=-Math.abs(item.amount||0);
      if(!excelMode&&item.key==='address_bonus_kifli'&&!hasUploadedBonus)row.extraBonusHuf=item.amount||0;
    }
    if(coordinatorIds.has(row.courierId)&&row.total===0){
      // A coordinator with no recorded routes does not need courier-only inputs.
      for(const field of ['baseFeeHuf','vehicleUsageFeeHuf','netBaseFeeHuf','delayBonusHuf','complianceBonusHuf','tipHuf','atmEffectHuf','extraBonusHuf','deviceFeeHuf'])if(row[field]==null)row[field]=0;
      row.unpricedCompleted=0;row.missingDelayBonus=0;row.missingComplianceBonus=0;
      row.hubJobRole='coordinator';
    }
    const incomplete=(excelMode&&(row.atmEffectHuf==null||row.extraBonusHuf==null||row.deviceFeeHuf==null))||row.unpricedCompleted>0||row.missingDelayBonus>0||row.missingComplianceBonus>0||row.netBaseFeeHuf==null;
    row.finalAmountHuf=incomplete?null:row.netBaseFeeHuf+(row.delayBonusHuf||0)+(row.complianceBonusHuf||0)+
      (row.customerRatingBonusHuf||0)+(row.tipHuf||0)+row.bonus-row.malus-row.activeAdvanceHuf+
      row.atmEffectHuf+row.extraBonusHuf+row.otherEffectHuf-row.deviceFeeHuf;
    return {...row,...(excelMode?{usageDetails:monthlyExcelUsageDetails(routes.filter(route=>key(route.courierId)===row.courierId),Boolean(courier))}:{}),types:[...row.types.values()].sort((a,b)=>a.label.localeCompare(b.label,'hu'))};
  })
    .sort((a,b)=>a.courierName.localeCompare(b.courierName,'hu')||a.courierId.localeCompare(b.courierId));
}

function qualityPartnerDecisions(cases,mails,courierId){
  const uuid='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  const outcomes={'elfogadva':'accepted','elutasitva':'rejected','reszben elfogadva':'partially_accepted'};
  const references=new Map();
  for(const item of cases){const ref=String(item.forwarding_reference||'');if(ref)references.set(ref,(references.get(ref)||0)+1);}
  const decisions=[];
  for(const mail of mails){
    if(String(mail.courier_id)!==String(courierId)||!/(?:^|[<\s])noreply@appsheet\.com(?:>|\s|$)/i.test(String(mail.sender||'')))continue;
    const subject=String(mail.subject||''),body=String(mail.body_text||'');
    if(!/^Panasz\s+elb[íi]r[áa]lva\s*:/i.test(subject))continue;
    const outcomesFound=[...body.matchAll(/^\s*D[öo]nt[ée]s\s*:\s*([^\r\n]+)/gim)];
    const statuses=new Set(outcomesFound.map(m=>outcomes[fold(m[1])]));
    if(statuses.size!==1||statuses.has(undefined))continue;
    const status=[...statuses][0],subjectStatus=outcomes[fold(subject.split(/\s+[-–]\s+/).pop())];
    if(subjectStatus&&subjectStatus!==status)continue;
    const ids=new Set([...`${subject}\n${body}`.matchAll(new RegExp('(?:JITT\\s+reklam[áa]ci[óo]\\s*:\\s*|\\[JITT:)('+uuid+')','gi'))].map(m=>m[1].toLowerCase()));
    const refs=new Set([...body.matchAll(/^\s*Panasz\s+azonos[íi]t[óo]\s*:\s*(P-\d{6}-\d+)\s*$/gim)].map(m=>m[1]));
    const drivers=new Set([...body.matchAll(/^Fut[áa]r\s*:[^\r\n]*\(\s*#?(\d{3,8})\s*\)/gim)].map(m=>m[1]));
    const at=Date.parse(mail.received_at);
    if(ids.size>1||refs.size>1||drivers.size>1||(drivers.size&&!drivers.has(String(courierId)))||!Number.isFinite(at)||!/(?:Z|[+-]\d\d:\d\d)$/i.test(String(mail.received_at||'')))continue;
    const tail=body.slice(outcomesFound[outcomesFound.length-1].index+outcomesFound[outcomesFound.length-1][0].length);
    const reason=tail.match(/^\s*Indokl[áa]s\s*:\s*([\s\S]*?)(?=^\s*(?:K[ée]rj[üu]k\b|[ÜU]dv[öo]zlettel\b|Sent from\b)|$(?![\s\S]))/im)?.[1]?.trim().slice(0,5000)||'';
    decisions.push({status,reason,respondedAt:mail.received_at,reference:[...refs][0]||'',caseId:[...ids][0]||'',at});
  }
  for(const item of cases){
    const created=Date.parse(item.created_at),id=String(item.id||'').toLowerCase();
    if(!new RegExp('^'+uuid+'$','i').test(id))continue;
    const matches=decisions.filter(d=>(d.caseId===id||(!d.caseId&&d.reference&&d.reference===item.forwarding_reference&&references.get(d.reference)===1))&&(!Number.isFinite(created)||d.at>=created));
    if(!matches.length)continue;
    const latest=Math.max(...matches.map(d=>d.at)),newest=matches.filter(d=>d.at===latest);
    if(new Set(newest.map(d=>d.status)).size>1){item.partnerDecisionWarning='Azonos időpontú, eltérő Kifli-döntések ellenőrizendők.';continue;}
    const {status,reason,respondedAt,reference}=newest[0];item.partnerDecision={status,reason,respondedAt,reference};
  }
}

async function courier360Statistics(env,courierId,periodStart,now,canManageQuality=false){
  const next=new Date(Date.UTC(Number(periodStart.slice(0,4)),Number(periodStart.slice(5,7)),1)).toISOString().slice(0,10);
  const dateFilter=`(work_date.gte.${periodStart},work_date.lt.${next})`;
  const courier_id=`eq.${courierId}`;
  const monthly={courier_id,year:`eq.${Number(periodStart.slice(0,4))}`,month:`eq.${Number(periodStart.slice(5,7))}`,status_code:'eq.200',limit:20};
  const read=(table,params)=>supabaseFetch(env,PUBLIC_SCHEMA,table,params).catch(()=>null);
  const qualityEnv=canManageQuality ? {...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY} : env;
  const [routes,daily,quality,shifts,bud1,bud2,complaints,excel]=await Promise.all([
    loadCourier360MonthlyRoutes(env,courierId,periodStart,now).catch(()=>null),
    read('raw_jitt_invoice_perf_couriers_daily',{courier_id,and:dateFilter,select:'work_date,route_count,order_count,did_not_come_count,late_count',limit:1000}),
    read('pwa_courier_route_quality_report',{courier_id,period_start:'eq.'+periodStart,select:'work_date,route_id,shift_key,late_start_minutes,late_stop_count,late_stop_minutes',limit:2000}),
    read('courier_shift_overview_raw',{...monthly,select:'response_json'}),
    read('courier_financial_overview_raw_bud1',{...monthly,select:'response_json'}),
    read('courier_financial_overview_raw_bud2',{...monthly,select:'response_json'}),
    supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'pwa_quality_complaints',{courier_id,work_month:'eq.'+periodStart,
      select:'id,topic,status,created_at,forwarded_at,responded_at,closed_at,affected_items,forwarding_reference',order:'created_at.desc,id.asc',limit:1000}).catch(()=>null),
    supabaseFetch(env,SETTLEMENT_SCHEMA,'route_delay_form_draft',{courier_id,state:'eq.sent',and:dateFilter,
      select:'id,route_id,work_date,submitted_at',order:'submitted_at.desc,id.asc',limit:1000}).catch(()=>null),
  ]);
  const sum=(rows,field)=>rows?.reduce((total,row)=>total+(Number(row[field])||0),0)??null;
  const financialRows=[...(bud1||[]),...(bud2||[])];
  if(!financialRows.length)financialRows.push(...await read('courier_financial_overview_raw',{...monthly,select:'response_json'})||[]);
  const financial=new Map();
  for(const row of financialRows){
    const items=courier360Json(row.response_json).routes;
    if(!Array.isArray(items))continue;
    for(const route of items){
      if(!route||typeof route!=='object')continue;
      const id=key(route.routeId||route.id);
      if(id&&!financial.has(id))financial.set(id,route);
    }
  }
  const summary={
    routes:routes?.total||financial.size||sum(daily,'route_count'),
    orders:routes?.items.length?sum(routes.items,'orders'):financial.size?[...financial.values()].reduce((n,r)=>n+money(r.orderCount||r.orders),0):sum(daily,'order_count'),
    tipsTotalHuf:routes?.tipHuf||(financial.size?[...financial.values()].reduce((n,r)=>n+money(r.customerTipsTotal),0):routes?.tipHuf??null),
  };
  if([routes,daily,quality,shifts,bud1,bud2].every(value=>value===null)&&!financial.size)
    return jsonResponse({error:'A havi statisztikai adatforrások nem érhetők el.'},502);
  const details={noShow:[],lateShift:[],uncleanedTimeWindowLate:[],cleanedTimeWindowLate:[]};
  const recordedShifts=(shifts||[]).map(row=>courier360Json(row.response_json))
    .filter(row=>Array.isArray(row.shifts)||row.noShowShifts!=null||row.lateLoginShifts!=null||row.no_show_shifts!=null||row.late_login_shifts!=null);
  const noShowShifts=new Set(), noShowByDay=new Map();
  for(const month of recordedShifts){
    for(const shift of Array.isArray(month.shifts)?month.shifts:[]){
      if(!['no_show','no show','did_not_come','did not come','nem jelent meg'].includes(normalizedLogin(shift?.evaluation||shift?.status)))continue;
      const date=key(shift.date||shift.shiftDate).slice(0,10);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<periodStart||date>=next)continue;
      const start=scheduleTime(shift.plannedStart||shift.plannedStartAt),end=scheduleTime(shift.plannedEnd||shift.plannedEndAt);
      const id=JSON.stringify([date,month.warehouseId??month.warehouse_id,start,end]);
      if(noShowShifts.has(id))continue;
      noShowShifts.add(id);
      noShowByDay.set(date,(noShowByDay.get(date)||0)+1);
      details.noShow.push({date,label:start?[start,end].filter(Boolean).join('–'):'Műszak',note:'Nem jelent meg a műszakban'});
    }
  }
  for(const row of daily||[]){
    const remaining=money(row.did_not_come_count)-(noShowByDay.get(row.work_date)||0);
    if(remaining>0)details.noShow.push({date:row.work_date,label:'Műszak',note:`${remaining} eset`});
  }
  details.noShow.sort((a,b)=>a.date.localeCompare(b.date)||a.label.localeCompare(b.label));
  const lateShifts=new Set();
  for(const row of quality||[]){
    const label='Túra #'+key(row.route_id);
    if(row.late_start_minutes>0){
      const shift=row.shift_key||row.work_date+'|'+row.route_id;
      if(!lateShifts.has(shift))details.lateShift.push({date:row.work_date,label,note:`${row.late_start_minutes} perc`});
      lateShifts.add(shift);
    }
    if(row.late_stop_count>0)details.uncleanedTimeWindowLate.push({date:row.work_date,routeId:key(row.route_id),label,note:`${row.late_stop_count} cím · ${row.late_stop_minutes} perc`});
  }
  let cleanedMinutes=0,uncleanedCount=0,uncleanedMinutes=0;
  for(const [id,route] of financial){
    for(const order of Array.isArray(route.delayOrders)?route.delayOrders:[]){
      if(!order||typeof order!=='object')continue;
      const minutes=Number(order.delayMinutes||order.delay_minutes)||0,reason=key(order.cleanedReason||order.cleaned_reason);
      if(order.cleaned||reason){
        cleanedMinutes+=minutes;
        details.cleanedTimeWindowLate.push({date:key(route.deliveryDate||route.date).slice(0,10),routeId:id,label:'Túra #'+id,note:`${minutes} perc${reason?' · '+reason:''}`});
      }else{
        uncleanedCount++;
        uncleanedMinutes+=minutes;
        if(!quality?.length)details.uncleanedTimeWindowLate.push({date:key(route.deliveryDate||route.date).slice(0,10),routeId:id,label:'Túra #'+id,note:`${minutes} perc`});
      }
    }
  }
  const noShowCount=recordedShifts.length?recordedShifts.reduce((n,r)=>n+money(r.noShowShifts??r.no_show_shifts),0):sum(daily,'did_not_come_count');
  const lateShiftCount=recordedShifts.length?recordedShifts.reduce((n,r)=>n+money(r.lateLoginShifts??r.late_login_shifts),0):lateShifts.size||sum(daily,'late_count');
  const uncleanedTimeWindowLateCount=quality?.length?sum(quality,'late_stop_count'):financial.size?uncleanedCount:null;
  const cases=(complaints||[]).filter(row=>row.status!=='deleted').map(row=>({
    ...row,affected_items:Array.isArray(row.affected_items)?row.affected_items:[],
  }));
  let partnerDecisionsAvailable=true;
  if(cases.length){
    try{
      const mails=[];
      for(let offset=0;offset<10000;offset+=1000){
        const page=await supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'complaint_email_responses',{courier_id,select:'subject,sender,body_text,courier_id,received_at',order:'received_at.desc,mailbox.asc,gmail_id.asc',limit:1000,offset});
        mails.push(...page);if(page.length<1000)break;if(offset===9000)throw Error('A válaszok listája nem teljes.');
      }
      qualityPartnerDecisions(cases,mails,courierId);
    }catch{partnerDecisionsAvailable=false;}
  }
  for(const row of excel||[])cases.push({id:'excel:'+row.id,topic:'uncleanedTimeWindowLate',status:'forwarded',
    forwarded_at:row.submitted_at,affected_items:[{date:row.work_date,routeId:row.route_id}]});
  for(const [topic,events] of Object.entries(details))for(const event of events){
    event.complaints=cases.filter(row=>row.topic===topic&&row.affected_items.some(item=>{
      if(key(item?.date||item?.work_date).slice(0,10)!==event.date)return false;
      return !event.routeId||key(item?.routeId||item?.route_id)===event.routeId;
    })).map(({id,status,created_at,forwarded_at,responded_at,closed_at,partnerDecision,partnerDecisionWarning})=>({id,status,created_at,forwarded_at,responded_at,closed_at,partnerDecision,partnerDecisionWarning}));
    event.complaintsComplete=complaints!==null&&partnerDecisionsAvailable&&(topic!=='uncleanedTimeWindowLate'||excel!==null);
  }
  return jsonResponse({summary,qualitySummary:{
    noShowCount,lateShiftCount,uncleanedTimeWindowLateCount,
    uncleanedTimeWindowLateMinutes:quality?.length?sum(quality,'late_stop_minutes'):financial.size?uncleanedMinutes:null,
    cleanedTimeWindowLateCount:financial.size?details.cleanedTimeWindowLate.length:null,
    cleanedTimeWindowLateMinutes:financial.size?cleanedMinutes:null,
    ok:[noShowCount,lateShiftCount,uncleanedTimeWindowLateCount].every(value=>value===0),details,
  }});
}

async function courier360RouteDetail(env,courierId,date,routeId) {
  if (!/^\d{1,16}$/.test(routeId||'')) return jsonResponse({error:'Érvénytelen túraazonosító.'},400);
  const nextDay=new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
  const same={courier_id:`eq.${courierId}`,route_id:`eq.${routeId}`};
  const window={and:`(fetched_at.gte.${budapestMidnightUtc(date)},fetched_at.lt.${budapestMidnightUtc(nextDay)})`};
  const [statistics,history,stops,raw]=await Promise.allSettled([
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_route_statistics',{...same,work_date:`eq.${date}`,select:'warehouse_code,departed_at,returned_at,planned_return_at,vehicle_plate,stops,tip_huf,route_type_label,planned_km,planned_route_minutes,actual_km,actual_route_minutes',order:'source_updated_at.desc.nullslast',limit:1}),
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_live_monitoring_courier_snapshots',{...same,...window,select:'warehouse_code,departed_at,status,deliveries_completed,stops_total,vehicle_plate,fetched_at',order:'fetched_at.desc',limit:1}),
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_live_map_stop_latest',{...same,...window,select:'route_id,order_id,sequence,address,planned_arrival_at,actual_arrival_at,state,delay_minutes,stop_json,fetched_at',order:'sequence.asc',limit:2000}),
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_route_performance_detail_raw',{...same,year:`eq.${Number(date.slice(0,4))}`,month:`eq.${Number(date.slice(5,7))}`,status_code:'eq.200',select:'response_json',order:'fetched_at.desc',limit:4}),
  ]);
  const stat=statistics.value?.[0],signal=history.value?.[0],stored=stops.value||[];
  const rawRoute=(raw.value||[]).map(row=>courier360Json(row.response_json)).find(row=>
    key(row.deliveryDate||row.shift?.deliveryDate||row.shift?.plannedStartAt).slice(0,10)===date);
  if (!stat&&!signal&&!stored.length&&!rawRoute) {
    const failed=[statistics,history,stops,raw].every(result=>result.status==='rejected');
    return jsonResponse({error:failed?'A túraadatok jelenleg nem érhetők el.':'Ehhez a futárhoz és naphoz nincs ilyen túra.'},failed?502:404);
  }
  const addresses=courier360Stops(rawRoute||{},stored);
  return jsonResponse({courierId,date,route:{
    id:routeId,warehouse:stat?.warehouse_code||signal?.warehouse_code,departedAt:stat?.departed_at||signal?.departed_at,
    returnedAt:stat?.returned_at||rawRoute?.realReturn||rawRoute?.actualReturnAt||null,plannedReturn:stat?.planned_return_at,
    vehiclePlate:stat?.vehicle_plate||signal?.vehicle_plate,status:signal?.status,
    totalStops:signal?.stops_total??stat?.stops??(addresses.length||null),
    completedStops:signal?.deliveries_completed??(addresses.length?addresses.filter(stop=>stop.state==='COMPLETED').length:null),
    tipHuf:stat?.tip_huf??null,type:stat?.route_type_label,plannedDistanceKm:stat?.planned_km??rawRoute?.shift?.plannedKm??rawRoute?.plannedKm??null,plannedDurationMinutes:stat?.planned_route_minutes??null,distanceKm:stat?.actual_km,durationMinutes:stat?.actual_route_minutes,updatedAt:signal?.fetched_at,stops:addresses,
  }});
}

async function courierHubIdentity(env,courierId) {
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const [identity]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_hub_courier_identity_raw',{
    courier_id:'eq.'+courierId,dsp_id:'eq.8',select:'name_without_identifier,name_json,warehouse_code',
    order:'last_seen_at.desc.nullslast',limit:1,
  });
  if(!identity)return null;
  return {courier_id:courierId,courier_name:key(identity.name_without_identifier||identity.name_json),warehouse_code:identity.warehouse_code};
}

async function courier360HourlyRate(env, courierId, periodStart) {
  const master=await supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{select:'courier_id,courier_name',courier_id:`eq.${courierId}`,limit:2});
  const name=master.length===1 ? key(master[0].courier_name) : '';
  if(!name)return {available:false,reason:'A jelenléti név nem azonosítható egyértelműen.'};
  const [matches,attendance,snapshots]=await Promise.all([
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{select:'courier_id',courier_name:`eq.${name}`,limit:2}),
    supabaseFetch(env,PUBLIC_SCHEMA,'giriton_attendance_raw',{select:'work_date,checkin_start,checkin_end,activity_status',courier_name:`eq.${name}`,source_name:'eq.giriton-attendance-robot',and:`(work_date.gte.${periodStart},work_date.lte.${monthEnd(periodStart)})`,order:'work_date.asc',limit:100}),
    loadLatestFinanceSnapshots(env,periodStart,courierId,{amountsOnly:true}),
  ]);
  if(matches.length!==1||String(matches[0].courier_id)!==String(courierId))return {available:false,reason:'A jelenléti név több futárhoz tartozik.'};
  if(attendance.length>=100)return {available:false,reason:'A jelenléti adatok nem teljesek.'};
  const seen=new Set();let seconds=0,days=0,incomplete=0;
  for(const row of attendance){
    if(seen.has(row.work_date))return {available:false,reason:'Több jelenléti rekord van ugyanarra a napra.'};
    seen.add(row.work_date);
    if(!row.checkin_start&&!row.checkin_end)continue;
    const parse=value=>{const m=/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value||'');return m&&+m[1]<24&&+m[2]<60&&+(m[3]||0)<60?+m[1]*3600+ +m[2]*60+ +(m[3]||0):null;};
    const start=parse(row.checkin_start),end=parse(row.checkin_end);
    if(start===null||end===null){incomplete++;continue;}
    seconds+=(end<start?end+86400:end)-start;days++;
  }
  const snapshot=snapshots[0],items=snapshotAmountMap(snapshot);
  const amount=items.has('payable')?items.get('payable'):snapshot?.metadata?.payable_total;
  if(!snapshot||amount==null||!Number.isFinite(Number(amount)))return {available:false,reason:'Nincs mentett pénzügyi összeg ehhez a hónaphoz.',seconds,days,incomplete};
  if(!seconds)return {available:false,reason:'Nincs teljes becsekkolás és kicsekkolás a hónapban.',seconds,days,incomplete};
  return {available:true,seconds,days,incomplete,amountHuf:Number(amount),hourlyHuf:Math.round(Number(amount)*3600/seconds),snapshotAt:snapshot.created_at};
}

async function courier360ShiftHistory(env,courierId,date,email) {
  const {buildShiftHistory,selectMuszakproEvents}=await import('./courier360-shift-history.mjs');
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const validEmail=value=>/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
  const identities=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_hub_courier_identity_raw',{courier_id:'eq.'+courierId,dsp_id:'eq.8',select:'email',limit:100}).catch(()=>[]);
  const emails=[...new Set([email,...identities.map(row=>row.email)].map(value=>key(value).toLowerCase()).filter(validEmail))];
  const emailFilter=emails.length?`email.in.(${emails.join(',')})`:'';
  const availability={};
  const safe=async(name,schema,table,params)=>{try{const rows=await supabaseFetch(source,schema,table,{...params,limit:500});availability[name]=rows.length<500;return rows}catch{availability[name]=false;return []}};
  const work_date='eq.'+date;
  const bookingFilter=emailFilter?{or:`(courier_id.eq.${courierId},${emailFilter})`}:{courier_id:'eq.'+courierId};
  const deletionFilter=emailFilter?{or:`(hub_courier_id.eq.${courierId},${emailFilter})`}:{hub_courier_id:'eq.'+courierId};
  const dateTerms=`work_date.eq.${date},details_text.ilike.*${date}*,details_text.ilike.*BOX_BUD1_${date.replaceAll('-','')}*,details_text.ilike.*BOX_BUD2_${date.replaceAll('-','')}*`;
  const identityTerms=emails.flatMap(e=>[`email.eq.${e}`,`actor_email.eq.${e}`,`details_text.ilike.*${e}*`]).join(',');
  const [bookings,eventRows,deletions,hub,giriton,logs,failures]=await Promise.all([
    safe('MűszakPro foglalások','muszakpro','bookings',{work_date,...bookingFilter,select:'id,work_date,warehouse,shift_text,status,timestamp_text,admin_recorder,cancelled_at,cancelled_by',order:'id.asc'}),
    emails.length?safe('MűszakPro események','muszakpro','events',{and:`(or(${dateTerms}),or(${identityTerms}))`,select:'id,booking_code,action_type,timestamp_text,created_at,work_date,email,actor_email,shift_text,warehouse,details_text',order:'id.asc'}):(availability['MűszakPro események']=false,[]),
    safe('Törlési kérelmek',PUBLIC_SCHEMA,'external_shift_deletion_requests',{work_date,...deletionFilter,select:'id,warehouse,shift_text,shift_start,requested_at_text,deletion_status,message,processed_at',order:'id.asc'}),
    safe('Hub foglalások',PUBLIC_SCHEMA,'courier_hub_shift_bookings_raw',{work_date,courier_id:'eq.'+courierId,select:'id,warehouse_code,shift_text,slot_from,status,active,first_seen_at,last_seen_at,deleted_at',order:'id.asc'}),
    safe('Giriton beosztás',PUBLIC_SCHEMA,'giriton_shifts_raw',{work_date,courier_id:'eq.'+courierId,select:'warehouse,start_time,status,fetched_at',order:'start_time.asc'}),
    safe('Foglalási napló',PUBLIC_SCHEMA,'ops_giriton_auto_booking_log',{work_date,courier_id:'eq.'+courierId,select:'id,warehouse,shift_text,shift_start,status,message,created_at,response_json',order:'created_at.asc,id.asc'}),
    safe('Hub sikertelen foglalások',PUBLIC_SCHEMA,'hub_autobooking_failures',{work_date,courier_id:'eq.'+courierId,select:'id,warehouse,muszakpro_shift_start,hub_slot_from,reason,run_at,last_seen_at',order:'last_seen_at.asc,id.asc'}),
  ]);
  const changes=selectMuszakproEvents(eventRows,emails,date);
  return buildShiftHistory({bookings,changes,deletions,hub,giriton,logs,failures,availability});
}

async function courier360Data(request, env, now = new Date(), canManageQuality = false) {
  const identity=courier360Identity(request);
  const params = new URL(request.url).searchParams;
  if(!params.get('month')&&!params.get('scope')){
    const latest=await latestHubExcelMonth(env);if(latest)identity.periodStart=latest+'-01';
  }
  const {courierId,date,periodStart}=identity;
  const scope = params.get('scope');
  if (scope === 'route') return courier360RouteDetail(env,courierId,date,new URL(request.url).searchParams.get('route'));
  if (scope === 'calendar') return courier360CalendarShifts(env,courierId,date);
  if (scope === 'statistics') return courier360Statistics(env,courierId,periodStart,now,canManageQuality);
  if (scope === 'monthly-routes') return jsonResponse(await loadCourier360MonthlyRoutes(env,courierId,periodStart,now));
  const operationalMonth=params.get('operationalMonth')??date.slice(0,7);
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(operationalMonth)) throw Object.assign(new Error('Érvénytelen operatív hónap.'),{status:400});
  const performancePeriodStart=operationalMonth+'-01';
  if (scope === 'performance') {
    const [routes,adjustments,hourly]=await Promise.allSettled([
      loadCourier360MonthlyRoutes(env,courierId,performancePeriodStart,now),
      loadCourier360JittAdjustments(env,courierId,performancePeriodStart),
      courier360HourlyRate(env,courierId,performancePeriodStart),
    ]);
    return jsonResponse({courierId,performancePeriodStart,monthlyPerformance:routes.value??null,
      performanceAdjustments:adjustments.value??null,hourlyRate:hourly.value??null});
  }
  const dayOnly = scope === 'day' || scope === 'timeline';
  const sources=[];
  const safe=async(table,schema,params)=>{
    try{const rows=await supabaseFetch(env,schema,table,params);sources.push({table,available:true,count:rows.length});return rows;}
    catch{sources.push({table,available:false,count:null});return [];}
  };
  const monthly = (...args)=>dayOnly ? [] : safe(...args);
  const sameId={courier_id:`eq.${courierId}`};
  const endDate=dayOnly ? date : new Date(Date.parse(date)+31*86400000).toISOString().slice(0,10);
  const monthlyRoutes=dayOnly ? null : loadCourier360MonthlyRoutes(env,courierId,performancePeriodStart,now).catch(()=>null);
  const adjustments=dayOnly ? null : loadCourier360JittAdjustments(env,courierId,performancePeriodStart).catch(()=>null);
  const [profiles,masters,monitor,detail,map,storedStops,statistics,routeHistory,checkins,allAttendance,bookings,giritonShifts,complaints,documents,states,acceptances,metrics,closures,snapshots,advanceAdditions,dashboardRows,monthlyPerformance,performanceAdjustments,efoAssignments] = await Promise.all([
    safe('courier_master',PUBLIC_SCHEMA,{...sameId,select:dayOnly?'courier_id,courier_name,email':'courier_id,courier_name,warehouse_name,company_name,bank_account_number,email,employment_type',order:'courier_id.asc',limit:1}),
    safe('courier_hub_master',PUBLIC_SCHEMA,{...sameId,select:'courier_id,courier_name,user_number,giriton_person_id,warehouse_code,vehicle_registration_number,fetched_at',order:'fetched_at.desc',limit:4}),
    safe('courier_hub_live_monitoring_courier_snapshot_latest',PUBLIC_SCHEMA,{...sameId,select:'courier_id,route_id,status,shift_status,warehouse_code,deliveries_completed,stops_total,vehicle_plate,departed_at,courier_json,fetched_at',order:'fetched_at.desc',limit:4}),
    safe('courier_hub_live_monitoring_courier_latest',PUBLIC_SCHEMA,{...sameId,select:'courier_id,route_id,warehouse_code,response_json,fetched_at',status_code:'eq.200',order:'fetched_at.desc',limit:4}),
    safe('courier_hub_live_map_courier_latest',PUBLIC_SCHEMA,{...sameId,select:'courier_id,status,shift_status,warehouse_code,deliveries_completed,stops_total,vehicle_plate,route_ids,courier_json,fetched_at',order:'fetched_at.desc',limit:4}),
    dayOnly ? [] : safe('courier_hub_live_map_stop_latest',PUBLIC_SCHEMA,{...sameId,select:'route_id,order_id,sequence,address,planned_arrival_at,actual_arrival_at,state,delay_minutes,stop_json,fetched_at',and:`(fetched_at.gte.${budapestMidnightUtc(date)},fetched_at.lt.${budapestMidnightUtc(new Date(Date.parse(date)+86400000).toISOString().slice(0,10))})`,order:'fetched_at.desc,route_id.asc,sequence.asc',limit:2000}),
    safe('courier_hub_route_statistics',PUBLIC_SCHEMA,{...sameId,select:'work_date,route_id,warehouse_code,queue_started_at,actual_shift_start_at,route_assigned_at,departed_at,returned_at,planned_return_at,vehicle_plate,orders,stops,source_updated_at',work_date:`eq.${date}`,order:'route_id.asc',limit:100}),
    safe('courier_hub_live_monitoring_courier_snapshots',PUBLIC_SCHEMA,{
      ...sameId,select:'route_id,warehouse_code,status,departed_at,fetched_at',route_id:'neq.',
      and:`(fetched_at.gte.${budapestMidnightUtc(date)},fetched_at.lt.${budapestMidnightUtc(new Date(Date.parse(date)+86400000).toISOString().slice(0,10))})`,
      order:'fetched_at.desc,snapshot_key.asc,warehouse_id.asc,dsp_id.asc',limit:2000,
    }),
    safe('courier_shift_checkins',PUBLIC_SCHEMA,{...sameId,select:'work_date,event_type,created_at,warehouse,shift_name',work_date:`eq.${date}`,order:'created_at.asc',limit:200}),
    safe('giriton_attendance_raw',PUBLIC_SCHEMA,{select:'courier_name,activity_status,checkin_start,checkin_end,updated_at',work_date:`eq.${date}`,order:'courier_name.asc',limit:2000}),
    safe('courier_hub_shift_bookings_raw',PUBLIC_SCHEMA,{...sameId,select:'work_date,warehouse_code,warehouse_id,shift_text,slot_from,slot_to,status,active,last_seen_at,updated_at',and:`(work_date.gte.${date},work_date.lte.${endDate})`,order:'work_date.asc,slot_from.asc',limit:1000}),
    safe('giriton_shifts_raw',PUBLIC_SCHEMA,{...sameId,select:'work_date,start_time,end_time,warehouse,status,fetched_at',and:`(work_date.gte.${date},work_date.lte.${endDate})`,order:'work_date.asc,start_time.asc',limit:1000}),
    monthly('peopleforce_complaints',PUBLIC_SCHEMA,{...sameId,select:'id,document_type,document_month,message,status,created_by,created_at,admin_response,responded_at,responded_by',document_month:`eq.${periodStart}`,order:'created_at.desc',limit:1000}),
    monthly('peopleforce_documents',PUBLIC_SCHEMA,{...sameId,select:'id,document_type,title,file_name,mime_type,file_size,note,uploaded_by,uploaded_at',document_month:`eq.${periodStart}`,order:'uploaded_at.desc',limit:300}),
    monthly('peopleforce_card_statuses',PUBLIC_SCHEMA,{...sameId,select:'action_key,status,status_note,updated_by,created_at,updated_at',document_month:`eq.${periodStart}`,order:'updated_at.desc',limit:100}),
    monthly('pwa_workflow_acceptance_snapshots',SETTLEMENT_SCHEMA,{...sameId,select:'id,action_key,process_id,payable_huf,tig_final_total_huf,accepted_at,accepted_by',period_start:`eq.${periodStart}`,order:'accepted_at.asc',limit:300}),
    monthly('courier_monthly_process_metric',SETTLEMENT_SCHEMA,{...sameId,select:'*',period_start:`eq.${periodStart}`,limit:1}),
    monthly('courier_monthly_closure',SETTLEMENT_SCHEMA,{...sameId,select:'status,payable_huf,closed_at,closed_by,reopened_at,reopened_by,recipient_name,bank_account_number,payment_note,invoice_number,snapshot',period_start:`eq.${periodStart}`,limit:1}),
    dayOnly ? [] : loadLatestFinanceSnapshots(env,periodStart,courierId).then(rows=>{sources.push({table:'courier_finance_snapshot',available:true,count:rows.length});return rows}).catch(()=>{sources.push({table:'courier_finance_snapshot',available:false,count:null});return []}),
    dayOnly ? [] : loadSalaryAdvanceAdditions(env,periodStart,courierId).then(rows=>{sources.push({table:'Fizetési előlegek',available:true,count:rows.length});return rows}).catch(()=>{sources.push({table:'Fizetési előlegek',available:false,count:null});return []}),
    monthly('vw_admin_settlement_dashboard_fast',SETTLEMENT_SCHEMA,{select:'courier_id,dashboard_status_label',period_start:`eq.${periodStart}`,order:'courier_id.asc',limit:10000}),
    monthlyRoutes,adjustments,
    dayOnly ? [] : supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY},SETTLEMENT_SCHEMA,'courier_efo_assignment',{...sameId,select:'valid_from,valid_to',is_active:'eq.true',deleted_at:'is.null',valid_from:`lte.${new Date(Date.UTC(Number(periodStart.slice(0,4)),Number(periodStart.slice(5,7)),0)).toISOString().slice(0,10)}`,limit:1000}).then(rows=>{sources.push({table:'courier_efo_assignment',available:true,count:rows.length});return rows}).catch(()=>{sources.push({table:'courier_efo_assignment',available:false,count:null});return []}),
  ]);
  const hubIdentity=!profiles.length&&!masters.length&&!snapshots.length
    ?await courierHubIdentity(env,courierId).catch(()=>null):null;
  if(!profiles.length&&!masters.length&&!snapshots.length&&!metrics.length&&!monitor.length&&!hubIdentity) return jsonResponse({error:'A futárhoz nem található adat.'},404);
  const names=new Set([...profiles,...masters,...snapshots,...(hubIdentity?[hubIdentity]:[])].map(row=>courier360Name(row.courier_name)).filter(Boolean));
  const matchedAttendance=allAttendance.filter(row=>names.has(courier360Name(row.courier_name)));
  const attendanceNames=new Set(matchedAttendance.map(row=>key(row.courier_name)));
  const attendance=attendanceNames.size>1?[]:matchedAttendance;
  if(attendanceNames.size>1)sources.push({table:'Giriton névazonosítás',available:false,count:null});
  const operational=courier360BuildOperational({date,now,monitor,detail,map,stops:storedStops,statistics,checkins,attendance,bookings,giritonShifts});
  const routeIdsForEvents=[...new Set([...statistics,...routeHistory,{route_id:operational.route?.id}].map(row=>key(row.route_id)).filter(id=>/^\d{1,16}$/.test(id)))];
  const routeEventRaw=routeIdsForEvents.length?await safe('courier_route_performance_detail_raw',PUBLIC_SCHEMA,{...sameId,year:`eq.${Number(date.slice(0,4))}`,month:`eq.${Number(date.slice(5,7))}`,route_id:`in.(${routeIdsForEvents.join(',')})`,status_code:'eq.200',select:'route_id,response_json,fetched_at',order:'fetched_at.desc',limit:500}):[];
  operational.routeEvents=courier360RouteEvents([...routeEventRaw,...detail],date);
  const observedRoutes=new Map();
  for (const row of routeHistory) {
    const id=key(row.route_id);
    if (id && !observedRoutes.has(id)) observedRoutes.set(id,row);
  }
  operational.routeHistory=[...observedRoutes.values()];
  if(dayOnly){const shiftHistory=scope==='day'?await courier360ShiftHistory(env,courierId,date,profiles[0]?.email):null;return jsonResponse({courier:{id:courierId,name:key(profiles[0]?.courier_name)},date,operational,sources,shiftHistory});}
  const financeSnapshot=snapshots[0]||null;
  const paymentSources=financeSnapshot?await safe('courier_finance_snapshot_source',SETTLEMENT_SCHEMA,{
    snapshot_id:`eq.${financeSnapshot.id}`,source_key:'in.(tig_breakdown,courier_profile)',select:'source_key,payload',limit:10,
  }):[];
  const [complaintNotes,historyParents,assignees]=await Promise.all([
    safe('peopleforce_complaint_notes',PUBLIC_SCHEMA,{...sameId,period_start:`eq.${periodStart}`,select:'note,updated_by,updated_at',limit:1}),
    safe('courier_finance_snapshot',SETTLEMENT_SCHEMA,{...sameId,period_start:`eq.${periodStart}`,select:'id,version,previous_snapshot_id,created_at,created_by',order:'version.desc,created_at.desc,id.desc',limit:2}),
    complaintAssignees(env).catch(()=>[{key:'bagoly_zoltan',name:'Bagoly Zoltán',email:'zoltan.bagoly@jitt.hu'},{key:'gurzo_balazs',name:'Gurzó Balázs',email:null}]),
  ]);
  const previousParent=historyParents[0]?.id===financeSnapshot?.id?historyParents.find(row=>row.id===historyParents[0].previous_snapshot_id):null;
  const previousItems=previousParent?await safe('courier_finance_snapshot_item',SETTLEMENT_SCHEMA,{snapshot_id:`eq.${previousParent.id}`,section:'eq.finance',amount_kind:'eq.huf',select:'item_key,item_label,amount_value,section,amount_kind',limit:500}):[];
  const assignments=states.filter(row=>key(row.action_key).startsWith(COMPLAINT_ASSIGNMENT_PREFIX));
  const publicStates=states.filter(row=>!key(row.action_key).startsWith(COMPLAINT_ASSIGNMENT_PREFIX));
  const workflowStates=Object.fromEntries(publicStates.filter(row=>!key(row.action_key).startsWith('process:')).map(row=>[row.action_key,row]));
  const closure=closures[0]||null;
  const finance=financeSnapshot?buildCourierRow({courier_id:courierId,workflowStates,dashboardStatus:dashboardRows.find(row=>key(row.courier_id)===courierId)?.dashboard_status_label,salaryAdvanceAdded:advanceAdditions.filter(row=>key(row.courier_id)===courierId).reduce((s,r)=>s+money(r.requested_amount_huf),0)},profiles[0],null,closure,financeSnapshot,metrics[0]):null;
  const eventLog=[...operational.logs,...publicStates.map(row=>({at:row.updated_at,label:row.action_key+' · '+row.status,detail:row.status_note,actor:row.updated_by,source:'Elszámolási folyamat'})),
    ...acceptances.map(row=>({at:row.accepted_at,label:row.action_key+' elfogadása',detail:`Elfogadott összeg: ${row.payable_huf ?? row.tig_final_total_huf ?? '—'} Ft`,actor:row.accepted_by,source:'Elfogadási mentés'}))]
    .sort((a,b)=>key(b.at).localeCompare(key(a.at)));
  const legacyAliases=(await courierIdentityAliases(env).catch(()=>[])).filter(alias=>key(alias.canonical_courier_id)===courierId);
  return jsonResponse({courier:{id:courierId,name:key(profiles[0]?.courier_name||masters[0]?.courier_name||financeSnapshot?.courier_name||hubIdentity?.courier_name||courierId),warehouse:key(profiles[0]?.warehouse_name||masters[0]?.warehouse_code||hubIdentity?.warehouse_code),email:key(profiles[0]?.email)},
    date,periodStart,legacyAliases,generatedAt:now.toISOString(),operational,performancePeriodStart,monthlyPerformance,performanceAdjustments,finance,financeSnapshot:financeSnapshot?{id:financeSnapshot.id,version:financeSnapshot.version,createdAt:financeSnapshot.created_at,items:financeSnapshot.items}:null,
    complaints:complaints.filter(row=>key(row.status).toLowerCase()!=='deleted'),complaintNote:complaintNotes[0]||null,
    complaintAssignees:assignees,complaintAssignments:Object.fromEntries(assignments.map(row=>{const value=complaintAssignment(row);return [value?.complaintId,value]}).filter(([id,value])=>id&&value)),
    financeComparison:courier360FinanceComparison(financeSnapshot,previousParent,previousItems),documents,workflowStates,acceptances,closure,processMetric:metrics[0]||null,eventLog,sources,
    payment:courier360Payment({courierId,periodStart,profile:profiles[0],snapshot:financeSnapshot,paymentSources,documents,workflowStates,processStates:states,closure,acceptances,complaints,sources,efoAssignments})});
}

async function courier360FinanceDetails(url,env) {
  const courierId=key(url.searchParams.get('courier')),month=key(url.searchParams.get('month'));
  if(!/^\d{1,12}$/.test(courierId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvénytelen futár vagy hónap.'},400);
  const financeEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const periodStart=month+'-01',courier_id='eq.'+courierId;
  const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10);
  const [snapshot,profile,plans,requests,corrections]=await Promise.all([
    supabaseFetch(env,SETTLEMENT_SCHEMA,'courier_finance_snapshot',{courier_id,period_start:'eq.'+periodStart,select:'id,created_at',order:'version.desc,created_at.desc,id.desc',limit:1}),
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{courier_id,select:'vat_status',limit:1}).catch(()=>null),
    supabaseFetch(financeEnv,SETTLEMENT_SCHEMA,'courier_salary_advance_plan',{courier_id,status:'eq.open',select:'id'}).catch(()=>null),
    supabaseFetch(financeEnv,SETTLEMENT_SCHEMA,'courier_salary_advance_request',{courier_id,status:'in.(requested,approved,paid)',select:'status,requested_amount_huf,plan_id'}).catch(()=>null),
    supabaseFetch(financeEnv,SETTLEMENT_SCHEMA,'courier_settlement_adjustment',{courier_id,is_active:'eq.true',deleted_at:'is.null',valid_from:'eq.'+periodStart,valid_to:'eq.'+end,
      adjustment_type:'in.(correction_income,correction_deduction)',select:'id,source_key,adjustment_type,amount_huf,note,updated_at,created_by',order:'updated_at.desc,id.asc'}).catch(()=>null),
  ]);
  const [stored,installments]=await Promise.all([
    snapshot.length?supabaseFetch(env,SETTLEMENT_SCHEMA,'courier_finance_snapshot_source',{snapshot_id:'eq.'+snapshot[0].id,source_key:'in.(card_drilldowns,courier_profile,hub_finance_row)',select:'source_key,payload'}):[],
    plans?.length?supabaseFetch(financeEnv,SETTLEMENT_SCHEMA,'courier_salary_advance_installment',{plan_id:'in.('+plans.map(row=>row.id).join(',')+')',status:'eq.open',select:'amount_huf'}).catch(()=>null):[],
  ]);
  const pending=requests?.filter(row=>row.status==='requested');
  const unlinked=requests?.filter(row=>row.status!=='requested'&&!row.plan_id);
  return jsonResponse({
    snapshotId:snapshot[0]?.id||null,
    corrections,
    pendingCorrections:Boolean(snapshot.length&&corrections?.some(row=>Date.parse(row.updated_at)>Date.parse(snapshot[0].created_at))),
    vatStatus:key(profile?.[0]?.vat_status||courier360Json(stored.find(row=>row.source_key==='courier_profile')?.payload).vat_status),
    advance:plans&&requests&&installments?{pendingCount:pending.length,activeCount:requests.filter(row=>row.status!=='paid'||!row.plan_id).length,
      pendingHuf:pending.reduce((sum,row)=>sum+money(row.requested_amount_huf),0),
      remainingHuf:installments.reduce((sum,row)=>sum+money(row.amount_huf),0),unlinkedCount:unlinked.length}:null,
    drilldowns:courier360Json(stored.find(row=>row.source_key==='card_drilldowns')?.payload),
    savedRow:stored.find(row=>row.source_key==='hub_finance_row')?.payload||null,
  });
}

async function courier360SaveFinanceCorrection(request,env,user) {
  if(request.headers.get('origin')!==new URL(request.url).origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const b=await request.json().catch(()=>null),uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  if(!b||!/^\d{1,12}$/.test(b.courier)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month)
    ||!uuid.test(b.snapshot)||!uuid.test(b.operation)||(b.id&&(!uuid.test(b.id)||!Number.isFinite(Date.parse(b.expected))))
    ||!['correction_income','correction_deduction'].includes(b.type)||!Number.isSafeInteger(b.amount)||b.amount<=0||b.amount>1000000000
    ||typeof b.note!=='string'||!b.note.trim()||b.note.length>2000)return jsonResponse({error:'Adj meg érvényes összeget és indoklást.'},422);
  const credential=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
  if(!credential)return jsonResponse({error:'A pénzügyi mentés nincs konfigurálva.'},503);
  const response=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/rpc/save_hub_finance_correction',{
    method:'POST',headers:{apikey:credential,authorization:'Bearer '+credential,'content-type':'application/json','content-profile':SETTLEMENT_SCHEMA},
    body:JSON.stringify({p_courier:b.courier,p_month:b.month+'-01',p_snapshot:b.snapshot,p_id:b.id||null,p_expected:b.expected||null,
      p_operation:b.operation,p_type:b.type,p_amount:b.amount,p_note:b.note.trim(),p_actor:user.username}),
  });
  if(!response.ok)return jsonResponse({error:'A korrekció mentése nem érhető el.'},502);
  const result=await response.json();
  if(result==='saved')return jsonResponse({ok:true});
  return jsonResponse({error:result==='locked'?'Az elfogadott, számlázott vagy lezárt elszámolást vissza kell nyitni a javításhoz.':'A pénzügyi adatok időközben változtak. Frissítsd az adatlapot.'},409);
}

async function courier360SalaryAdvance(request,env,user) {
  const url=new URL(request.url),courier=key(url.searchParams.get('courier'));
  if(!/^\d{1,12}$/.test(courier))return jsonResponse({error:'Érvénytelen futárazonosító.'},400);
  const credential=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
  const isAdmin=['admin','superadmin'].includes(key(user.role).toLowerCase());
  const canManage=isAdmin&&Boolean(credential);
  if(request.method==='GET'){
    const source=credential?{...env,SUPABASE_READ_KEY:credential}:env;
    const courier_id='eq.'+courier;
    const [requests,installments,plans,invoiceResult]=await Promise.all([
      supabaseFetch(source,SETTLEMENT_SCHEMA,'courier_salary_advance_request',{courier_id,
        select:'id,status,requested_amount_huf,installment_months,monthly_amount_huf,start_date,note,requested_by,requested_at,approved_by,approved_at,paid_by,paid_at,plan_id,process_id,updated_at',
        order:'requested_at.desc,id.asc',limit:200}),
      supabaseFetch(source,SETTLEMENT_SCHEMA,'courier_salary_advance_installment',{courier_id,
        select:'plan_id,period_start,amount_huf,installment_no,installment_count,status',
        order:'period_start.asc,id.asc',limit:2000}),
      supabaseFetch(source,SETTLEMENT_SCHEMA,'courier_salary_advance_plan',{courier_id,select:'id,status,requested_amount_huf,installment_months,monthly_amount_huf,start_date,note,created_at',order:'start_date.desc,id.asc',limit:200}),
      supabaseFetch(source,PUBLIC_SCHEMA,'peopleforce_documents',{courier_id,select:'id,document_type,document_month,file_name,title,note,uploaded_at',order:'uploaded_at.desc,id.desc',limit:2000}).then(rows=>({rows,available:rows.length<2000}),()=>({rows:[],available:false})),
    ]);
    if(requests.length>=200||plans.length>=200||installments.length>=2000)throw new Error('Incomplete salary advance history');
    const invoices=invoiceResult.available?invoiceResult.rows.filter(d=>{const type=key(d.document_type);return type==='invoice'||/^process:[a-z0-9_-]+:invoice$/i.test(type)}).map(d=>({id:d.id,name:key(d.file_name)||key(d.title)||'Számla',month:d.document_month,processId:paymentDocumentProcess(d),uploadedAt:d.uploaded_at})).filter(d=>d.processId):[];
    return jsonResponse({requests,installments,plans,invoices,invoiceDocumentsAvailable:invoiceResult.available,canManage,
      ...(!credential&&isAdmin?{managementNotice:'Az előlegek megtekinthetők. Az éles Hub írási hozzáférésének beállítása még hiányzik.'}:{})});
  }
  if(!isAdmin||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Az előleg módosításához adminjog szükséges.'},403);
  if(!credential)return jsonResponse({error:'Az éles Hub írási hozzáférésének beállítása még hiányzik.'},503);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const b=await request.json().catch(()=>null);
  if(b?.action==='create'){
    if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(b.id)||!Number.isInteger(b.amount)||b.amount<1||b.amount>10000000||!Number.isInteger(b.months)||b.months<1||b.months>60||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(b.start)||typeof b.note!=='string'||b.note.length>1000)return jsonResponse({error:'Ellenőrizd az új előleg adatait.'},422);
    const source={...env,SUPABASE_READ_KEY:credential};
    const [person]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+courier,select:'courier_id,courier_name',limit:1});
    if(!person||!key(person.courier_name))return jsonResponse({error:'A futár nem található a futártörzsben.'},404);
    const response=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_salary_advance_request',{method:'POST',headers:{apikey:credential,authorization:'Bearer '+credential,'content-type':'application/json','content-profile':SETTLEMENT_SCHEMA,prefer:'return=minimal'},body:JSON.stringify({id:b.id,courier_id:courier,courier_name:key(person.courier_name),requested_amount_huf:b.amount,installment_months:b.months,monthly_amount_huf:Math.floor(b.amount/b.months),start_date:b.start+'-01',status:'requested',note:b.note.trim(),requested_by:key(user.username)}),signal:AbortSignal.timeout(12000)});
    if(response.ok)return jsonResponse({ok:true});
    if(response.status===409)return jsonResponse({error:'Ez az igény már rögzítve lehet. Frissítsd a listát.'},409);
    return jsonResponse({error:'Az új előlegigény mentése nem sikerült.'},502);
  }
  if(!b||!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(b.id)||
    typeof b.expected!=='string'||!Number.isFinite(Date.parse(b.expected))||
    !['approve','reject','close','schedule'].includes(b.action)||typeof b.note!=='string'||b.note.length>1000||
    (b.action==='schedule'&&(!Number.isInteger(b.amount)||b.amount<1||b.amount>10000000||
      !Number.isInteger(b.months)||b.months<1||b.months>60||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(b.start))))
    return jsonResponse({error:'Ellenőrizd az előleg adatait.'},422);
  const response=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/rpc/manage_hub_salary_advance',{
    method:'POST',headers:{apikey:credential,authorization:'Bearer '+credential,
      'content-type':'application/json','content-profile':SETTLEMENT_SCHEMA},
    body:JSON.stringify({p_request:b.id,p_courier:courier,p_expected:b.expected,p_action:b.action,p_actor:user.username,
      p_note:b.note.trim(),...(b.action==='schedule'?{p_amount:b.amount,p_months:b.months,p_start:b.start+'-01'}:{})}),
    signal:AbortSignal.timeout(12000),
  });
  if(!response.ok){
    const error=await response.json().catch(()=>null);
    if(error?.code==='PGRST202')return jsonResponse({error:'Az előlegkezelés adatbázis-migrációja még nincs telepítve.'},503);
    return jsonResponse({error:'Az előleg mentése most nem érhető el.'},502);
  }
  const result=await response.json();
  if(result==='saved')return jsonResponse({ok:true});
  return jsonResponse({error:({
    stale:'Az igény időközben változott. Nyisd meg újra.',
    active_month:'Jóváhagyott igénynél a számlázási hónap már rögzített.',
    below_paid:'Az összeg nem lehet kisebb a már levont részleteknél.',
  })[result]||'A művelet az igény jelenlegi állapotában nem végezhető el.'},409);
}

function courier360FinanceComparison(snapshot,previous,previousItems=[]) {
  if(!snapshot||!previous||!previousItems.length)return {available:false,rows:[]};
  const before=new Map(previousItems.map(row=>[row.item_key,row])),after=new Map((snapshot.items||[]).filter(row=>row.section==='finance'&&row.amount_kind==='huf').map(row=>[row.item_key,row]));
  const rows=[...new Set([...before.keys(),...after.keys()])].map(name=>{
    const old=before.get(name),current=after.get(name),oldAmount=paymentNumber(old?.amount_value),newAmount=paymentNumber(current?.amount_value);
    return {key:name,label:current?.item_label||old?.item_label||name,beforeHuf:oldAmount,afterHuf:newAmount,differenceHuf:oldAmount!==null&&newAmount!==null?newAmount-oldAmount:null};
  }).filter(row=>row.beforeHuf!==row.afterHuf);
  return {available:true,before:{id:previous.id,version:previous.version,createdAt:previous.created_at,createdBy:previous.created_by},after:{id:snapshot.id,version:snapshot.version,createdAt:snapshot.created_at},rows};
}

async function courier360AssignComplaint(body,env,user,executionContext) {
  const courierId=key(body.courierId),month=key(body.month),id=key(body.complaintId),operationId=key(body.operationId);
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId))return jsonResponse({error:'Hiányzó műveletazonosító. Frissítsd az ablakot.'},422);
  const [complaints,rows,assignees]=await Promise.all([
    supabaseFetch(env,PUBLIC_SCHEMA,'peopleforce_complaints',{id:`eq.${id}`,courier_id:`eq.${courierId}`,document_month:`eq.${month}-01`,select:'id,status,courier_name,message',limit:1}),
    supabaseFetch(env,PUBLIC_SCHEMA,'peopleforce_card_statuses',{courier_id:`eq.${courierId}`,document_month:`eq.${month}-01`,action_key:`eq.${COMPLAINT_ASSIGNMENT_PREFIX}${id}`,select:'action_key,status,status_note,updated_at',limit:1}),
    complaintAssignees(env),
  ]);
  const complaint=complaints[0],old=rows[0],previous=complaintAssignment(old);
  if(!complaint||complaint.status==='deleted')return jsonResponse({error:'A reklamáció nem található.'},404);
  if(previous?.assignmentId===operationId)return jsonResponse({ok:true,assignment:previous,message:'A felelős kijelölése már mentve van.'});
  if(['closed','resolved'].includes(complaint.status))return jsonResponse({error:'Lezárt reklamációt előbb nyiss vissza.'},409);
  if(old&&!previous)return jsonResponse({error:'A felelős mentése nem értelmezhető. Frissítsd az adatokat.'},409);
  if(key(body.expectedAssignmentId)!==key(previous?.assignmentId))return jsonResponse({error:'A felelőst időközben módosították. Frissítsd az ablakot.'},409);
  if(previous?.notification?.status==='sending')return jsonResponse({error:'Az értesítés küldése folyamatban van. Kérlek, várj a felelős módosításával.'},409);
  const assignee=assignees.find(row=>row.key===body.assigneeKey);
  if(!assignee?.email)return jsonResponse({error:'Ehhez a felelőshöz nincs ellenőrzött e-mail-cím.'},422);
  if(previous?.assignee?.key===assignee.key&&previous.assignee.email===assignee.email&&['pending','sent'].includes(previous.notification?.status))return jsonResponse({ok:true,assignment:previous,message:'Ez a felelős már ki van jelölve; nem küldtünk ismételt értesítést.'});
  const now=new Date().toISOString(),link=new URL('https://jitthub.jitthub.workers.dev/');
  link.searchParams.set('courier',courierId);link.searchParams.set('month',month);link.searchParams.set('complaint',id);
  const value={schemaVersion:1,complaintId:id,courierId,month,assignmentId:operationId,assignee,assignedAt:now,assignedBy:user.username,
    courierName:key(complaint.courier_name)||courierId,complaintMessage:key(complaint.message),hubUrl:link.href,
    notes:previous?.notes||[],notesRevision:previous?.notesRevision||'',
    notification:{status:'pending',queuedAt:now,sentAt:null},
    history:[...(previous?.history||[]),...(previous?[{assignee:previous.assignee,assignedAt:previous.assignedAt,assignedBy:previous.assignedBy,notification:previous.notification}]:[])].slice(-30)};
  const url=new URL(`${cleanEnv(env.SUPABASE_URL)}/rest/v1/peopleforce_card_statuses`),method=old?'PATCH':'POST';
  const data={courier_id:courierId,courier_name:value.courierName,document_month:month+'-01',action_key:COMPLAINT_ASSIGNMENT_PREFIX+id,status:'open',status_note:JSON.stringify(value),updated_by:user.username,updated_at:now};
  if(old)for(const [name,filter]of Object.entries({courier_id:`eq.${courierId}`,document_month:`eq.${month}-01`,action_key:`eq.${data.action_key}`,updated_at:`eq.${old.updated_at}`,status:`eq.${old.status}`}))url.searchParams.set(name,filter);
  else url.searchParams.set('on_conflict','courier_id,document_month,action_key');
  const credential=cleanEnv(env.SUPABASE_READ_KEY||env.SUPABASE_SERVICE_ROLE_KEY);
  const response=await fetch(url,{method,headers:{apikey:credential,authorization:`Bearer ${credential}`,'content-profile':PUBLIC_SCHEMA,'accept-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:old?'return=representation':'resolution=ignore-duplicates,return=representation'},body:JSON.stringify(data)});
  const saved=await response.json().catch(()=>null);
  if(!response.ok||!Array.isArray(saved)||saved.length!==1)return jsonResponse({error:'A kijelölés nem igazolható, vagy időközben módosult. Frissítsd az ablakot.'},409);
  // Wake the PWA host if its free instance is asleep. Delivery itself is owned
  // by the persisted queue and the PWA's existing SMTP/Resend configuration.
  if(executionContext?.waitUntil){
    const wakeUrl=new URL('/api/health',cleanEnv(env.PWA_API_URL||'https://futar.jitt.hu'));
    executionContext.waitUntil(fetch(wakeUrl,{headers:{accept:'application/json'},signal:AbortSignal.timeout(25000)}).catch(()=>{}));
  }
  return jsonResponse({ok:true,assignment:value,message:'A felelős mentve. Az e-mailes értesítés küldésre vár.'});
}

async function courier360ComplaintAction(request,env,user,executionContext) {
  if(request.headers.get('origin')!==new URL(request.url).origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const body=await request.json().catch(()=>null),courierId=key(body?.courierId),month=key(body?.month),id=key(body?.complaintId),action=key(body?.action);
  if(!/^\d{1,12}$/.test(courierId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||! /^[0-9a-f-]{36}$/i.test(id)||!['start','respond','close','reopen','note','assign'].includes(action))return jsonResponse({error:'Hiányzó vagy hibás reklamációs azonosítók.'},400);
  if(action==='assign')return courier360AssignComplaint(body,env,user,executionContext);
  const rows=await supabaseFetch(env,PUBLIC_SCHEMA,'peopleforce_complaints',{id:`eq.${id}`,courier_id:`eq.${courierId}`,document_month:`eq.${month}-01`,select:'id,status,admin_response,responded_at',limit:1});
  const row=rows[0];if(!row||row.status==='deleted')return jsonResponse({error:'A reklamáció nem található.'},404);
  const noteRows=await supabaseFetch(env,PUBLIC_SCHEMA,'peopleforce_complaint_notes',{courier_id:`eq.${courierId}`,period_start:`eq.${month}-01`,select:'note,updated_at',limit:1});
  let oldNote=noteRows[0];const now=new Date().toISOString();
  const supabaseUrl=cleanEnv(env.SUPABASE_URL),supabaseKey=cleanEnv(env.SUPABASE_READ_KEY||env.SUPABASE_SERVICE_ROLE_KEY);
  const headers={apikey:supabaseKey,authorization:`Bearer ${supabaseKey}`,'content-profile':PUBLIC_SCHEMA,'accept-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'return=representation'};
  const filter=value=>value==null?'is.null':`eq.${value}`;
  async function writeNote(text){
    const url=new URL(`${supabaseUrl}/rest/v1/peopleforce_complaint_notes`);let method='POST';
    if(oldNote){method='PATCH';url.searchParams.set('courier_id',`eq.${courierId}`);url.searchParams.set('period_start',`eq.${month}-01`);url.searchParams.set('updated_at',filter(oldNote.updated_at));}
    else url.searchParams.set('on_conflict','period_start,courier_id');
    const response=await fetch(url,{method,headers:{...headers,...(!oldNote?{prefer:'resolution=ignore-duplicates,return=representation'}:{})},body:JSON.stringify({courier_id:courierId,period_start:month+'-01',note:text,updated_by:user.username,updated_at:now})});
    const saved=await response.json().catch(()=>null);const ok=response.ok&&Array.isArray(saved)&&saved.length===1;if(ok)oldNote={note:text,updated_at:now};return ok;
  }
  if(action==='note'){
    const note=String(body.note??'').trim();if(note.length>20000)return jsonResponse({error:'A belső megjegyzés túl hosszú.'},422);
    if(String(body.expectedNote??'')!==String(oldNote?.note??''))return jsonResponse({error:'A havi belső megjegyzést időközben módosították. Frissítsd az ablakot.'},409);
    return await writeNote(note)?jsonResponse({ok:true}):jsonResponse({error:'A megjegyzés nem menthető, vagy időközben megváltozott. Frissítsd az ablakot.'},409);
  }
  if(!body.expected||row.status!==body.expected.status||(row.admin_response??null)!==(body.expected.adminResponse??null)||(row.responded_at??null)!==(body.expected.respondedAt??null))return jsonResponse({error:'A reklamáció időközben megváltozott. Frissítsd az ablakot.'},409);
  const closed=['closed','resolved'].includes(row.status);
  if(closed&&action!=='reopen'||!closed&&action==='reopen')return jsonResponse({error:'Az ügy állapota nem engedi ezt a műveletet.'},409);
  const responseText=key(body.response);
  if(['respond','close','reopen'].includes(action)&&(!responseText||responseText.length>5000))return jsonResponse({error:'Adj meg legfeljebb 5000 karakteres választ vagy indoklást.'},422);
  if(action==='close'){
    if(!['accepted','partial','rejected'].includes(body.decision)||body.financeReviewed!==true)return jsonResponse({error:'Add meg az eredményt, és ellenőrizd a pénzügyi hatást.'},422);
    const snapshots=await loadLatestFinanceSnapshots(env,month+'-01',courierId);
    if((snapshots[0]?.id||'')!==(body.snapshotId||''))return jsonResponse({error:'A pénzügyi mentés megváltozott. Ellenőrizd újra a pénzügyi hatást.'},409);
  }
  const update={status:({start:'in_progress',respond:'open',close:'closed',reopen:'open'})[action]};
  if(action==='reopen'){update.admin_response=null;update.responded_at=null;update.responded_by=null;}
  if(action==='respond'||action==='close'){update.admin_response=(action==='close'?`Eredmény: ${{accepted:'Elfogadva',partial:'Részben elfogadva',rejected:'Elutasítva'}[body.decision]}.\n`:'')+responseText;update.responded_at=now;update.responded_by='hub-email:'+user.username;}
  const preparation=`${now} | Ügy ${id} | ${user.username} | Művelet előkészítve: ${action}${responseText?' | '+responseText:''}${row.admin_response?'\nKorábbi válasz megőrizve: '+row.admin_response:''}`;
  if(!await writeNote([oldNote?.note,preparation].filter(Boolean).join('\n\n')))return jsonResponse({error:'Az ügyintézési bejegyzés nem őrizhető meg. Frissítsd az ablakot; az ügy állapota nem változott.'},409);
  const url=new URL(`${supabaseUrl}/rest/v1/peopleforce_complaints`);
  for(const [name,value] of Object.entries({id:`eq.${id}`,courier_id:`eq.${courierId}`,document_month:`eq.${month}-01`,status:filter(row.status),admin_response:filter(row.admin_response),responded_at:filter(row.responded_at)}))url.searchParams.set(name,value);
  const result=await fetch(url,{method:'PATCH',headers,body:JSON.stringify(update)}),saved=await result.json().catch(()=>null);
  if(!result.ok||!Array.isArray(saved)||saved.length!==1)return jsonResponse({error:'A módosítás nem igazolható. Frissítsd az ablakot.'},409);
  const event=`${now} | Ügy ${id} | ${user.username} | Művelet megtörtént: ${row.status} → ${update.status}`;
  let audit=false;try{audit=await writeNote([oldNote?.note,event].filter(Boolean).join('\n\n'));}catch{}
  return jsonResponse({ok:true,...(!audit?{warning:'Az ügy mentve, de a havi belső napló bejegyzése nem sikerült.'}:{})});
}

// Read the saved TIG, never recalculate money from an incomplete courier list.
function paymentNumber(value) {
  if(value===null||value===undefined||String(value).trim()==='')return null;
  const n=Number(value);return Number.isFinite(n)?Math.round(n):null;
}
function paymentDocumentProcess(document) {
  return key(document?.document_type).match(/^process:([a-z0-9_-]+):/i)?.[1]||key(document?.note).match(/Folyamat azonosító:\s*([a-z0-9_-]+)/i)?.[1]||'';
}
function paymentDocumentMode(document,periodStart='') {
  const type=key(document.document_type),note=key(document.note);
  const process=paymentDocumentProcess(document);
  if(process)return process===`kp_invoice_${periodStart.slice(0,7).replace('-','')}`&&(type==='invoice'||type===`process:${process}:invoice`)?'cash':null;
  if(!['invoice','cash_invoice','kp_invoice'].includes(type))return null;
  return ['cash_invoice','kp_invoice'].includes(type)||/^\s*kp\s/i.test(key(document.title))||
    /kp[_ -]sz[aá]mla/i.test(key(document.file_name))||/fizet[eé]si m[oó]d\s*:\s*(kp\b|k[eé]szp[eé]nz)/i.test(note)?'cash':'transfer';
}
function paymentDocumentAmount(document) {
  // Upload metadata is not a new PDF validation. Keep that distinction in the UI.
  const match=key(document?.note).match(/(?:brutt[óo]\s+[öo]sszesen|[öo]sszeg)\s*:\s*([0-9\s\u00a0.,]+)\s*Ft/i);
  if(!match)return null;
  const value=match[1].replace(/[\s\u00a0]/g,'').replace(/\.(?=\d{3}(?:[.,]|$))/g,'').replace(',','.');
  return paymentNumber(value);
}
function paymentInvoiceNumber(document) {
  const title=key(document?.title).replace(/^(?:kp\s+)?sz[aá]mla\s*/i,'');
  return title||'';
}
function courier360Payment({courierId,periodStart,profile={},snapshot,paymentSources=[],documents=[],workflowStates={},processStates=[],closure,acceptances=[],complaints=[],sources=[],efoAssignments=[]}) {
  const source=name=>courier360Json(paymentSources.find(row=>row.source_key===name)?.payload);
  const tig=source('tig_breakdown'),savedProfile=source('courier_profile');
  const latest={};
  const monthlyDocuments=documents.filter(d=>!paymentDocumentProcess(d)||paymentDocumentMode(d,periodStart)==='cash');
  for(const document of [...monthlyDocuments].sort((a,b)=>key(b.uploaded_at).localeCompare(key(a.uploaded_at))||key(b.id).localeCompare(key(a.id)))){
    const mode=paymentDocumentMode(document,periodStart);if(mode&&!latest[mode])latest[mode]=document;
  }
  const check=workflowStates.invoice_check||{},closed=closure?.status==='done'||workflowStates.invoice_payment?.status==='done';
  const compare=mode=>{
    const expected=paymentNumber(tig[mode==='cash'?'cashGrossHuf':'finalTotalHuf']),document=latest[mode]||null,actual=paymentDocumentAmount(document);
    const difference=expected!==null&&actual!==null?actual-expected:null;
    const result=!document?(mode==='cash'&&expected===0?'not_required':'missing'):difference===null?'unknown':Math.abs(difference)<=1?'match':'mismatch';
    // A newer upload must not inherit an older invoice's successful check.
    const process=paymentDocumentProcess(document),documentCheck=process?processStates.find(row=>row.action_key===`process:${process}:invoice_check`)||{}:check;
    const checkedAt=Date.parse(documentCheck.updated_at),uploadedAt=Date.parse(document?.uploaded_at);
    const checked=Boolean(document&&Number.isFinite(checkedAt)&&Number.isFinite(uploadedAt)&&checkedAt>=uploadedAt);
    return {expectedHuf:expected,actualHuf:actual,differenceHuf:difference,result,document,
      amountSource:actual===null?null:'upload_note',check:checked?documentCheck:null};
  };
  const transfer=compare('transfer'),cash=compare('cash');
  const payableItem=(snapshot?.items||[]).find(item=>item.section==='finance'&&item.item_key==='payable');
  const amount=closure?.status==='done'?paymentNumber(closure.payable_huf):paymentNumber(payableItem?.amount_value);
  const invoiceNumber=key(closure?.invoice_number)||paymentInvoiceNumber(latest.transfer);
  const bankAccount=key(closure?.status==='done'?closure.bank_account_number:profile?.bank_account_number);
  const recipientName=key(closure?.status==='done'?closure.recipient_name:profile?.company_name)||key(profile?.courier_name||savedProfile.courier_name);
  const efo=key(profile?.employment_type).toLowerCase()==='efo'||efoAssignments.some(row=>!row.valid_to||key(row.valid_to).slice(0,10)>=periodStart);
  const efoReady=efo&&workflowStates.settlement?.status==='done'&&workflowStates.tig?.status==='done';
  const blocking=[];
  if(efo&&!efoReady)blocking.push('Az EFO-s elszámolást és a teljesítés-összesítőt előbb el kell fogadni.');
  const failed=sources.filter(row=>row.available===false&&['courier_master','courier_finance_snapshot','courier_finance_snapshot_source','peopleforce_documents','peopleforce_card_statuses','courier_monthly_closure'].includes(row.table));
  if(failed.length)blocking.push('Egyes kifizetési források nem érhetők el.');
  if(!snapshot||amount===null)blocking.push('Hiányzik a mentett havi kifizetendő összeg.');
  if(!bankAccount)blocking.push('Hiányzik a kedvezményezett bankszámlaszáma.');
  if(!recipientName)blocking.push('Hiányzik a kedvezményezett neve.');
  const legacyAutoCheck=periodStart==='2026-11-01'&&key(check.status_note).toLowerCase().includes('automatikus ellenőrzése sikeres');
  if(!efo&&(check.status!=='done'||legacyAutoCheck)&&workflowStates.manual_invoice_skip?.status!=='done')blocking.push('A számla még nincs jóváhagyva.');
  if(!efo&&check.status==='open')blocking.push('A számlaellenőrzés nyitott.');
  if(!efo&&(periodStart==='2026-11-01'?[transfer]:[transfer,cash]).some(item=>item.document&&(!item.check||item.check.status!=='done'))&&workflowStates.manual_invoice_skip?.status!=='done')blocking.push('Az aktuális számlák jóváhagyása még nincs rögzítve.');
  if(!invoiceNumber&&!efo)blocking.push('Hiányzik az átutalásos számla sorszáma.');
  if(!efo&&periodStart!=='2026-11-01'&&cash.result==='missing'&&cash.expectedHuf>0&&workflowStates.manual_invoice_skip?.status!=='done')blocking.push('Hiányzik a szükséges KP-s számla.');
  if(!efo&&(transfer.result==='mismatch'||(periodStart!=='2026-11-01'&&cash.result==='mismatch')))blocking.push('A rögzített számlaösszeg eltér a teljesítésigazolástól.');
  const events=[];
  const add=(at,label,detail,actor,kind='event')=>{if(at)events.push({at,label,detail:detail||'',actor:actor||'',kind})};
  const labels={settlement:'Elszámolás',tig:'Teljesítésigazolás',invoice_submit:'Számlafeltöltés',invoice_check:'Számlaellenőrzés',invoice_payment:'Kifizetés'};
  for(const row of acceptances.filter(row=>!key(row.process_id)))add(row.accepted_at,`${labels[row.action_key]||row.action_key} elfogadva`,'Elfogadási mentés',row.accepted_by);
  for(const document of monthlyDocuments)add(document.uploaded_at,`${paymentDocumentMode(document,periodStart)==='cash'?'KP-s számla':paymentDocumentMode(document,periodStart)==='transfer'?'Átutalásos számla':'Dokumentum'} feltöltve`,key(document.title||document.file_name),document.uploaded_by);
  for(const row of complaints.filter(row=>!key(row.document_type).startsWith('process:')&&key(row.status)!=='deleted')){
    add(row.created_at,'Reklamáció érkezett',row.message,'','complaint');
    add(row.responded_at,'Reklamáció megválaszolva',row.admin_response,row.responded_by,'complaint');
  }
  for(const [action,row] of Object.entries(workflowStates))if(labels[action])add(row.updated_at,`${labels[action]} · ${row.status==='done'?'Kész':row.status==='open'?'Nyitott':row.status}`,row.status_note,row.updated_by,'current_state');
  for(const row of processStates)if(row.action_key===`process:kp_invoice_${periodStart.slice(0,7).replace('-','')}:invoice_check`)add(row.updated_at,`KP-s számla ellenőrzése · ${row.status==='done'?'Kész':'Nyitott'}`,row.status_note,row.updated_by,'current_state');
  add(closure?.closed_at,'Kifizetés rögzítve',key(courier360Json(closure?.snapshot).close_note),closure?.closed_by);
  add(closure?.reopened_at,'Havi kifizetés visszanyitva','',closure?.reopened_by);
  events.sort((a,b)=>key(b.at).localeCompare(key(a.at)));
  return {snapshotId:snapshot?.id||'',snapshotVersion:snapshot?.version??null,amountHuf:amount,
    efo,recipientName,bankAccount,invoiceNumber,paymentNote:key(closure?.status==='done'?closure.payment_note:'')||[courierId,invoiceNumber].filter(Boolean).join('-'),
    closed,closedAt:closure?.status==='done'?closure.closed_at:workflowStates.invoice_payment?.status==='done'?workflowStates.invoice_payment.updated_at:null,
    closedBy:closure?.status==='done'?closure.closed_by:workflowStates.invoice_payment?.status==='done'?workflowStates.invoice_payment.updated_by:null,
    transfer,cash,tigBreakdown:tig,tigDocuments:monthlyDocuments.filter(d=>['tig','performance_certificate'].includes(key(d.document_type))),
    canClose:!closed&&blocking.length===0,blockingReasons:blocking,events,periodStart};
}

function workflowGateBlocksPayment(rows,courierId,now=Date.now()){
  return rows.some(row=>{
    if(String(row.courier_id)===String(courierId))return row.action_key==='manual_process_hold'&&row.status==='done';
    if(row.courier_id!=='__workflow_gate__'||row.status!=='done')return false;
    try{const until=JSON.parse(row.status_note||'{}')?.unlockAt;if(!until)return true;const at=Date.parse(until);return !Number.isFinite(at)||now<at;}catch{return true;}
  });
}
async function courier360ClosePayment(request,env,user) {
  if(request.headers.get('origin')!==new URL(request.url).origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const body=await request.json().catch(()=>null);
  if(!/^\d{1,12}$/.test(key(body?.courierId))||!/^\d{4}-(0[1-9]|1[0-2])$/.test(key(body?.month))||! /^[0-9a-f-]{36}$/i.test(key(body?.snapshotId)))return jsonResponse({error:'Hiányzó vagy hibás kifizetési azonosítók.'},400);
  const url=new URL('/api/courier360',request.url);url.searchParams.set('courier',body.courierId);url.searchParams.set('month',body.month);url.searchParams.set('date',budapestDay(new Date()));
  const response=await courier360Data(new Request(url),env),data=await response.json();
  if(!response.ok)return jsonResponse(data,response.status);
  const payment=data.payment;
  if(payment.closed)return jsonResponse({ok:true,alreadyClosed:true});
  const gateRows=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},PUBLIC_SCHEMA,'peopleforce_card_statuses',{
    select:'courier_id,action_key,status,status_note',courier_id:`in.(${body.courierId},__workflow_gate__)`,document_month:`eq.${body.month}-01`,
    action_key:'in.(manual_process_hold,manual_gate_summary,manual_gate_invoice_manage,manual_gate_invoice_upload)',status:'eq.done',limit:4});
  const blocked=workflowGateBlocksPayment(gateRows,body.courierId);
  if(blocked)return jsonResponse({error:'A folyamat zárolt, ezért a kifizetés még nem rögzíthető.'},409);
  if(payment.snapshotId!==body.snapshotId)return jsonResponse({error:'A mentett elszámolás megváltozott. Nyisd meg újra a kifizetést.'},409);
  const drafts=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,'hub_finance_draft',{courier_id:'eq.'+body.courierId,period_start:'eq.'+body.month+'-01',select:'id',limit:1});
  if(drafts.length)return jsonResponse({error:'Előbb publikáld vagy vesd el a munkapéldány módosításait.'},409);
  if(!payment.canClose)return jsonResponse({error:payment.blockingReasons.join(' ')},409);
  const noCompanyInvoice=body.noCompanyInvoice===true;
  const exemptionReason=key(body.companyInvoiceReason);
  if(noCompanyInvoice&&(!exemptionReason||exemptionReason.length>500))return jsonResponse({error:'Add meg, miért nem szükséges céges kiadási számla.'},422);
  const note=key(body.note);
  if(note.length>2000||!note||!note.replace(/\D/g,'').includes(String(Math.abs(payment.amountHuf))))return jsonResponse({error:'A megjegyzés kötelező, és tartalmaznia kell a kifizetendő összeget.'},422);
  const financeEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const pendingCorrections=await supabaseFetch(financeEnv,SETTLEMENT_SCHEMA,'courier_settlement_adjustment',{
    courier_id:'eq.'+body.courierId,valid_from:'eq.'+body.month+'-01',adjustment_type:'in.(correction_income,correction_deduction)',
    is_active:'eq.true',deleted_at:'is.null',updated_at:'gt.'+data.financeSnapshot.createdAt,select:'id',limit:1,
  });
  if(pendingCorrections.length)return jsonResponse({error:'A mentett korrekció miatt előbb számítsd újra az elszámolást.'},409);
  // Prepare an exact, snapshot-bound notice before the transactional closure.
  const invoiceUrl=new URL('/api/courier360-expense-invoices',request.url);
  invoiceUrl.search=new URLSearchParams({courier:body.courierId,month:body.month});
  const invoiceResponse=await hubExpenseInvoices(new Request(invoiceUrl),env);
  if(!invoiceResponse.ok)return jsonResponse({error:'A céges számlák ellenőrzése sikertelen.'},503);
  const invoiceFiles=(await invoiceResponse.json()).files;
  if(!Array.isArray(invoiceFiles))return jsonResponse({error:'A céges számlák ellenőrzése sikertelen.'},503);
  if(!invoiceFiles.length&&!payment.efo&&!noCompanyInvoice)return jsonResponse({error:'Nincs céges kiadási PDF. Ha nem szükséges, jelöld ezt és add meg az indokát.'},409);
  const billingFiles=invoiceFiles.filter(file=>/^billingo-\d+\.pdf$/.test(file.name));
  const manualFiles=invoiceFiles.filter(file=>!/^billingo-\d+\.pdf$/.test(file.name));
  if(manualFiles.some(file=>!file.invoiceNumber))return jsonResponse({error:'Előbb add meg minden feltöltött céges számla sorszámát.'},409);
  let billingNumbers=[];
  if(billingFiles.length){
    const {getHubCompanyKey,billingRequest}=await import('./hub-billingo.mjs');
    const {resolveInvoiceNumbers}=await import('./hub-billingo-invoice-numbers.mjs');
    const credentials=await getHubCompanyKey(env);
    const records=billingFiles.map(file=>({billingo_document_id:Number(file.name.match(/^billingo-(\d+)\.pdf$/)[1])}));
    billingNumbers=(await resolveInvoiceNumbers(records,billingRequest,credentials)).map(row=>row.invoice_number);
  }
  const numbers=[...new Set([...manualFiles.map(file=>file.invoiceNumber),...billingNumbers])];
  const amounts=new Map((data.financeSnapshot?.items||[]).filter(item=>item.section==='finance').map(item=>[item.item_key,item.amount_value]));
  const income=amounts.get('income'),deductions=amounts.get('deductions');
  if(income==null||deductions==null||!Number.isSafeInteger(Number(income))||!Number.isSafeInteger(Number(deductions))||Number(income)+Number(deductions)!==Number(payment.amountHuf))return jsonResponse({error:'A bevétel, kiadás és kifizetendő összeg nem egyeztethető. Ellenőrizd a mentett elszámolást.'},409);
  const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY),stageUrl=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_payment_notice_stage');
  stageUrl.searchParams.set('on_conflict','courier_id,period_start,snapshot_id');
  const notice={month:body.month,invoice_number:payment.invoiceNumber,company_invoice_numbers:numbers,income_huf:Number(income),expense_huf:Math.abs(Number(deductions)),payable_huf:Number(payment.amountHuf),payment_recipient_name:payment.recipientName,notice_version:1,efo_invoice_exempt:payment.efo,company_invoice_exempt:noCompanyInvoice,company_invoice_exemption_reason:noCompanyInvoice?exemptionReason:''};
  const staged=await fetch(stageUrl,{method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'content-profile':SETTLEMENT_SCHEMA,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({courier_id:body.courierId,period_start:body.month+'-01',snapshot_id:body.snapshotId,payload:notice})});
  if(!staged.ok)return jsonResponse({error:'Az értesítő nem készíthető elő. Ellenőrizd az adatbázis-migrációt.'},503);
  const supabaseUrl=cleanEnv(env.SUPABASE_URL),supabaseKey=cleanEnv(env.SUPABASE_READ_KEY||env.SUPABASE_SERVICE_ROLE_KEY);
  // Reuse the existing transactional closure: no independent Hub financial writes.
  const result=await fetch(`${supabaseUrl}/rest/v1/rpc/pwa_close_monthly_payment`,{method:'POST',headers:{
    apikey:supabaseKey,authorization:`Bearer ${supabaseKey}`,'content-profile':SETTLEMENT_SCHEMA,'accept-profile':SETTLEMENT_SCHEMA,'content-type':'application/json',
  },body:JSON.stringify({p_courier_id:body.courierId,p_period_start:body.month+'-01',p_snapshot_id:body.snapshotId,p_invoice_number:payment.invoiceNumber,p_note:note+(noCompanyInvoice?'\nCéges kiadási számla nem szükséges: '+exemptionReason:''),p_actor:'hub-email:'+user.username})});
  const payload=await result.json().catch(()=>null);
  if(!result.ok||!payload?.ok)return jsonResponse({error:result.status===409?'Az elszámolás időközben megváltozott. Frissítsd az ablakot.':'A kifizetés lezárása nem sikerült. A meglévő adminisztrátori kifizetési felületen ellenőrizd a feltételeket.'},409);
  return jsonResponse({ok:true,alreadyClosed:Boolean(payload.alreadyClosed),emailStatus:payload.alreadyClosed?'unchanged':'queued'});
}

async function courier360ReopenPayment(request,env,user) {
  if(request.headers.get('origin')!==new URL(request.url).origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const body=await request.json().catch(()=>null),courierId=key(body?.courierId),month=key(body?.month),note=key(body?.note);
  if(!/^\d{1,12}$/.test(courierId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!note||note.length>1000)return jsonResponse({error:'Adj meg érvényes futárt, hónapot és indoklást.'},422);
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
  const closures=await supabaseFetch(source,SETTLEMENT_SCHEMA,'courier_monthly_closure',{courier_id:'eq.'+courierId,period_start:'eq.'+month+'-01',status:'eq.done',select:'id',limit:1});
  if(!closures.length)return jsonResponse({error:'A kifizetés már nincs lezárva. Frissítsd az ablakot.'},409);
  const pending=await supabaseFetch(source,SETTLEMENT_SCHEMA,'hub_courier_email_outbox',{courier_id:'eq.'+courierId,template_key:'eq.invoice_paid',state:'in.(pending,sending)',select:'id',limit:1});
  if(pending.length)return jsonResponse({error:'A kifizetési értesítő küldése még folyamatban van. Próbáld újra később.'},409);
  try {const result=await hubFinanceRpc(env,'pwa_reopen_monthly_payment',{p_courier_id:courierId,p_period_start:month+'-01',p_note:note,p_actor:String(user.username||'Hub').slice(0,100)});if(!result?.ok)throw Error('A visszanyitás nem igazolható.');return jsonResponse({ok:true});}
  catch(error){return jsonResponse({error:String(error?.message||'A visszanyitás nem sikerült.')},409)}
}

async function courier360ReturnWorkflow(request,env,user) {
  if(request.headers.get('origin')!==new URL(request.url).origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const body=await request.json().catch(()=>null),courier=key(body?.courierId),month=key(body?.month),target=key(body?.target),note=key(body?.note),snapshot=key(body?.snapshotId);
  if(!/^\d{1,12}$/.test(courier)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!/^[0-9a-f-]{36}$/i.test(snapshot)||!['settlement','tig','invoice_submit','invoice_check','invoice_payment'].includes(target)||!note||note.length>1000)return jsonResponse({error:'Adj meg érvényes futárt, hónapot, státuszt és indoklást.'},422);
  const url=new URL('/api/courier360',request.url);url.searchParams.set('courier',courier);url.searchParams.set('month',month);url.searchParams.set('date',budapestDay(new Date()));
  const response=await courier360Data(new Request(url),env),data=await response.json();
  if(!response.ok)return jsonResponse(data,response.status);
  if(data.payment?.closed)return jsonResponse({error:'Előbb külön nyisd vissza a lezárt kifizetést.'},409);
  if(data.payment?.snapshotId!==snapshot)return jsonResponse({error:'Az elszámolás megváltozott. Frissítsd az ablakot.'},409);
  if(data.payment?.efo&&['invoice_submit','invoice_check'].includes(target))return jsonResponse({error:'EFO esetén a számlázási lépések nem alkalmazhatók.'},409);
  try {const result=await hubFinanceRpc(env,'hub_return_monthly_workflow',{p_courier:courier,p_period:month+'-01',p_snapshot:snapshot,p_target:target,p_reason:note,p_actor:String(user.username||'Hub').slice(0,100)});return result?.ok?jsonResponse({ok:true}):jsonResponse({error:'A visszaállítás nem igazolható.'},409)}
  catch(error){const message=String(error?.message||'');const safe=['Az elszámolás megváltozott. Frissítsd az ablakot.','Előbb külön nyisd vissza a lezárt kifizetést.','Előbb publikáld vagy vesd el a munkapéldányt.','A korábbi folyamatlépések nem teljesek; válassz korábbi státuszt.'];return jsonResponse({error:safe.includes(message)?message:'A visszaállítás nem sikerült. Ellenőrizd az adatbázis-frissítést és próbáld újra.'},409)}
}

function normalizePaymentBankAccount(value) {
  const text=String(value??'').trim(),digits=text.replace(/[\s-]/g,'');
  if(!/^[0-9\s-]{8,40}$/.test(text)||![16,24,32].includes(digits.length))return null;
  return digits.match(/.{8}/g).join('-');
}
async function courier360SaveBankAccount(request,env,user) {
  if(request.headers.get('origin')!==new URL(request.url).origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const body=await request.json().catch(()=>null),courierId=key(body?.courierId),account=normalizePaymentBankAccount(body?.bankAccount);
  if(!/^\d{1,12}$/.test(courierId))return jsonResponse({error:'Érvénytelen futárazonosító.'},400);
  if(!account)return jsonResponse({error:'Adj meg 16, 24 vagy 32 számjegyet; szóköz és kötőjel használható.'},422);
  const rows=await supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{select:'courier_id,bank_account_number',courier_id:`eq.${courierId}`,limit:1});
  const profile=rows[0];if(!profile)return jsonResponse({error:'A futár törzsadata nem található.'},404);
  if(key(profile.bank_account_number))return normalizePaymentBankAccount(profile.bank_account_number)===account?jsonResponse({ok:true,alreadySaved:true}):jsonResponse({error:'A futárnak már van bankszámlaszáma. Frissítsd az ablakot; a meglévő adat itt nem írható felül.'},409);
  const supabaseUrl=cleanEnv(env.SUPABASE_URL),supabaseKey=cleanEnv(env.SUPABASE_READ_KEY||env.SUPABASE_SERVICE_ROLE_KEY),now=new Date().toISOString();
  const url=new URL(`${supabaseUrl}/rest/v1/courier_master`);
  url.searchParams.set('courier_id',`eq.${courierId}`);url.searchParams.set('bank_account_number',profile.bank_account_number==null?'is.null':`eq.${profile.bank_account_number}`);url.searchParams.set('select','courier_id');
  const headers={apikey:supabaseKey,authorization:`Bearer ${supabaseKey}`,'content-profile':PUBLIC_SCHEMA,'accept-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'return=representation'};
  // Compare-and-set fills only the missing value, including during concurrent edits.
  const response=await fetch(url,{method:'PATCH',headers,body:JSON.stringify({bank_account_number:account,billing_data_source:'jitt_hub_admin',billing_data_updated_at:now,updated_at:now})});
  if(!response.ok)return jsonResponse({error:'A bankszámlaszám nem menthető. Próbáld újra.'},502);
  const saved=await response.json().catch(()=>null);
  if(!Array.isArray(saved)||saved.length!==1)return jsonResponse({error:'A törzsadat időközben megváltozott. Frissítsd az ablakot.'},409);
  let auditSaved=false;
  try{const audit=await fetch(`${supabaseUrl}/rest/v1/courier_profile_change_log`,{method:'POST',headers:{...headers,'content-profile':SETTLEMENT_SCHEMA,'accept-profile':SETTLEMENT_SCHEMA,prefer:'return=minimal'},body:JSON.stringify({courier_id:courierId,changed_fields:{bank_account_number:{old:profile.bank_account_number||'',new:account}},changed_by:user.username,created_at:now})});auditSaved=audit.ok;}catch{}
  return jsonResponse({ok:true,...(!auditSaved?{warning:'A bankszámlaszám mentve, de a külön változásnapló bejegyzése nem sikerült.'}:{})});
}

let courier360LiveCache;
async function courier360SharedHeaders(env) {
  const token = cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_READ_KEY);
  const base = cleanEnv(env.SUPABASE_URL);
  if (!token || !base) return [];
  try {
    const response = await fetch(base+'/storage/v1/object/authenticated/hub-session-cache/session.json',{
      headers:{apikey:token,authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(4000),
    });
    if (!response.ok) return [];
    const payload = await response.json();
    return [payload.headers,payload.backupHeaders].flatMap(source=>{
      const cookie = key(source?.Cookie), authorization = key(source?.Authorization);
      return cookie || authorization ? [{...(cookie ? {cookie} : {}),...(authorization ? {authorization} : {})}] : [];
    });
  } catch { return []; }
}

function courier360DirectMonitor(env) {
  const cookie = key(env.COURIER_HUB_COOKIE);
  const authorization = key(env.COURIER_HUB_AUTHORIZATION);
  if (courier360LiveCache?.until > Date.now()) return courier360LiveCache.promise;
  const promise = courier360SharedHeaders(env).then(candidates=>{
    if (cookie || authorization) candidates.push({...(cookie ? {cookie} : {}),...(authorization ? {authorization} : {})});
    return Promise.all([1,2].map(async id => {
      const url = `https://courier-hub.kifli.hu/services/courier-hub-service/external/warehouses/${id}/live-monitoring-dashboard?dspId=8`;
      for (const headers of candidates) {
        try {
          const response = await fetch(url,{headers:{accept:'application/json',...headers},redirect:'error',signal:AbortSignal.timeout(5500)});
          if (response.status === 401 || response.status === 403) continue;
          if (!response.ok) return null;
          const payload = await response.json();
          const rows = Array.isArray(payload) ? payload : payload.couriers;
          if (!Array.isArray(rows)) return null;
          const fetched_at = new Date().toISOString();
          return {warehouse:`BUD${id}`,fetched_at,rows:rows.map(row=>({
            courier_id:row.courierId,courier_name:row.name || row.courierName,route_id:row.cargoRouteId || row.routeExternalId,
            status:row.status,shift_status:row.shiftStatus,delay_minutes:row.delayMinutes,
            warehouse_code:`BUD${id}`,courier_json:row,fetched_at,direct:true,
          }))};
        } catch { return null; }
      }
      return null;
    }));
  }).then(results=>results.filter(Boolean));
  courier360LiveCache = {until:Date.now()+15000,promise};
  return promise;
}

function courier360MonitorStatus(state, shiftState, routeActive, working) {
  if (state === 'NO_SHOW' || shiftState === 'NO_SHOW') return 'Nem jelent meg';
  if (['SLIPPING','LATE'].includes(state)) return 'Csúszik';
  if (state === 'LOADING' || shiftState === 'LOADING') return 'Rakodik';
  if (['WAITING','IN_QUEUE','QUEUED','QUEUE'].includes(state) || ['WAITING','IN_QUEUE','QUEUED','QUEUE'].includes(shiftState)) return 'Sorban vár';
  if (state === 'IDLE') return 'Tétlen';
  if (routeActive) return 'Túrán';
  if (working) return 'Műszakban';
  return '';
}

function courier360LoadingDetails(entry) {
  const objects=[entry,entry?.loading,entry?.loadingDetails,entry?.loadingInfo].filter(value=>value&&typeof value==='object'&&!Array.isArray(value));
  const scalar=value=>typeof value==='number'&&Number.isFinite(value)?String(value):typeof value==='string'?value.trim().slice(0,100):'';
  const first=(names)=>{for(const object of objects)for(const name of names){const value=object[name];const result=scalar(value)||scalar(value?.name)||scalar(value?.number);if(result)return result;}return '';};
  const ramp=first(['platformSectionMark','ramp','rampNumber','rampName','rampId','loadingRamp','loadingRampNumber','loadingDock','dockNumber']);
  const items=[];
  for(const [label,names] of [['Ládák',['crates','crateCount','numberOfCrates']],['Dobozok',['boxes','boxCount','numberOfBoxes']],['Zsákok',['bags','bagCount','numberOfBags']],['Hűtött',['chilled','chilledCount','chilledBoxes']],['Fagyasztott',['frozen','frozenCount','frozenBoxes']],['Száraz',['ambient','ambientCount','ambientBoxes']]]){
    const value=first(names);if(value)items.push({label,value});
  }
  for(const object of objects){
    for(const [field,label] of [['dryCarriageAndParking','Száraz kocsi'],['cooledCarriageAndParking','Hűtött kocsi']]){
      if(!Array.isArray(object[field]))continue;
      for(const carriage of object[field].slice(0,30)){
        const trolley=scalar(carriage?.trolleyEan),spot=scalar(carriage?.parkingSpotEan);
        if(trolley||spot)items.push({label,value:[trolley,spot?'parkoló: '+spot:''].filter(Boolean).join(' · ')});
      }
    }
    const list=object.loadingItems||object.packingItems;
    if(!Array.isArray(list))continue;
    for(const item of list.slice(0,30)){if(!item||typeof item!=='object')continue;const label=scalar(item.name)||scalar(item.label)||scalar(item.type);const value=scalar(item.quantity)||scalar(item.count);if(label&&value)items.push({label,value});}
  }
  const counts=[];
  for(const [field,label] of [['ordersInRoute','Rendelés'],['notScannedOrders','Nem szkennelt rendelés'],['notScannedBagEans','Nem szkennelt zsák'],['missingBags','Hiányzó zsák']]){
    const value=entry?.[field];if(typeof value==='number'&&Number.isFinite(value)&&value>=0)counts.push({label,value:String(value)});
  }
  if(entry?.dryCarriagePreparing===true)counts.push({label:'Száraz kocsi',value:'Előkészítés alatt'});
  if(entry?.cooledCarriagePreparing===true)counts.push({label:'Hűtött kocsi',value:'Előkészítés alatt'});
  const times=[];
  for(const [field,label] of [['minutesToLoading','Tervezett rakodásig'],['minutesToDeparture','Tervezett indulásig']]){
    const value=entry?.[field];if(typeof value==='number'&&Number.isFinite(value))times.push({label,value:String(value)+' perc'});
  }
  return ramp||items.length||counts.length||times.length?{ramp:ramp||null,items,counts,times}:null;
}

async function courier360ActiveCouriers(env, now = new Date(), includeAll = false) {
  const date = budapestDay(now);
  const recent = includeAll ? budapestMidnightUtc(date) : new Date(+now - 20 * 60000).toISOString();
  const common = 'courier_id,courier_name,status,warehouse_code,courier_json,fetched_at';
  const liveParams = {dsp_id:'eq.8', warehouse_id:'in.(1,2)', fetched_at: `gte.${recent}`, order: 'fetched_at.desc,courier_id.asc,warehouse_id.asc,dsp_id.asc', limit: 2000};
  const results = await Promise.allSettled([
    supabaseFetch(env, PUBLIC_SCHEMA, 'courier_hub_live_monitoring_courier_snapshot_latest', {
      ...liveParams, select: `${common},route_id,departed_at,shift_status,departure_status,delay_minutes,vehicle_plate`,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'courier_hub_live_map_courier_latest', {
      ...liveParams, select: `${common},route_ids,shift_status`,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'giriton_attendance_raw', {
      select: 'courier_name,activity_status,checkin_start,checkin_end,updated_at',
      work_date: `eq.${date}`, updated_at: `gte.${recent}`, order: 'updated_at.desc,id.asc', limit: 2000,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'courier_hub_route_statistics', {
      select: 'courier_id,work_date,route_id,returned_at',
      work_date: `eq.${date}`, returned_at: 'not.is.null', order: 'courier_id.asc,route_id.asc', limit: 2000,
    }),
    courier360DirectMonitor(env),
    supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_departure_dashboard_latest',{select:'warehouse_code,status_code,response_json,fetched_at',dsp_id:'eq.8',warehouse_id:'in.(1,2)',fetched_at:`gte.${recent}`,order:'fetched_at.desc',limit:2}),
  ]);
  const [monitor, map, attendance, statistics, direct, departures] = results.map(result => result.value || []);
  if (!direct.length && results.slice(0, 3).every(result => result.status === 'rejected')) {
    return jsonResponse({error: 'Az élő futárstátuszok most nem érhetők el.'}, 502);
  }
  const directWarehouses = new Set(direct.map(source=>source.warehouse));
  const snapshotRows = [...monitor,...map].filter(row=>!directWarehouses.has(row.warehouse_code));
  const group = new Map();
  function record(id) {
    if (!group.has(id)) group.set(id, {signals: [], statistics: [], attendance: []});
    return group.get(id);
  }
  for (const [source, rows] of [['signals', [...snapshotRows,...direct.flatMap(source=>source.rows)]], ['statistics', statistics]]) {
    for (const row of rows) {
      const id = key(row.courier_id);
      if (/^\d{1,12}$/.test(id)) record(id)[source].push(row);
    }
  }
  let attendanceUnavailable = false;
  if (attendance.length) {
    try {
      const directory = await supabaseFetch(env, PUBLIC_SCHEMA, 'courier_master', {
        select: 'courier_id,courier_name', order: 'courier_id.asc', limit: 10000,
      });
      const idsByName = new Map();
      for (const row of directory) {
        const name = courier360Name(row.courier_name), id = key(row.courier_id);
        if (!name || !/^\d{1,12}$/.test(id)) continue;
        if (!idsByName.has(name)) idsByName.set(name, new Set());
        idsByName.get(name).add(id);
      }
      for (const row of attendance) {
        const ids = idsByName.get(courier360Name(row.courier_name));
        if (ids?.size === 1) record(ids.values().next().value).attendance.push(row);
      }
    } catch { attendanceUnavailable = true; }
  }
  const departureLoading=new Map(),departureWaiting=new Map(),departureDetails=new Map();
  for(const snapshot of departures){if(snapshot.status_code!==200||!courier360Fresh(snapshot.fetched_at,now))continue;
    const payload=courier360Json(snapshot.response_json),routes=Array.isArray(payload.routes)?payload.routes:[];
    for(const entry of routes){const id=key(entry.courierId||entry.courier_id||entry.driverId),state=key(entry.departureStatus||entry.status).toUpperCase();
      if(/^\d{1,12}$/.test(id)){departureDetails.set(id,{snapshot,entry});const item=record(id);if(!item.signals.length)item.signals.push({courier_id:id,courier_name:entry.courierName||entry.name,warehouse_code:snapshot.warehouse_code,route_id:key(entry.routeId)||null,status:'ASSIGNED',fetched_at:snapshot.fetched_at});}
      if(/^\d{1,12}$/.test(id)&&state==='LOADING'){departureLoading.set(id,snapshot);const item=record(id);if(!item.signals.length)item.signals.push({courier_id:id,courier_name:entry.courierName||entry.name,warehouse_code:snapshot.warehouse_code,status:'LOADING',fetched_at:snapshot.fetched_at});}
    }
    for(const entry of Array.isArray(payload.couriersWithoutRoute)?payload.couriersWithoutRoute:[]){
      const id=key(entry.courierId||entry.courier_id);if(!/^\d{1,12}$/.test(id))continue;
      departureWaiting.set(id,snapshot);const item=record(id);
      if(!item.signals.length)item.signals.push({courier_id:id,courier_name:entry.courierName||entry.name,warehouse_code:snapshot.warehouse_code,status:'WAITING_FOR_ROUTE',fetched_at:snapshot.fetched_at});
    }
  }
  const couriers = [];
  for (const [id, sources] of group) {
    const signal = sources.signals
      .filter(row => (includeAll || courier360Fresh(row.fetched_at, now)) && budapestDay(new Date(row.fetched_at)) === date)
      .sort((a, b) => Date.parse(b.fetched_at) - Date.parse(a.fetched_at))[0];
    const info = courier360Json(signal?.courier_json);
    const shiftState = key(signal?.shift_status || info.shiftStatus).toUpperCase();
    const state = shiftState === 'NO_SHOW' ? 'NO_SHOW' : key(signal?.status || info.status).toUpperCase();
    const routeId = key(signal?.route_id || info.cargoRouteId || info.routeExternalId ||
      (Array.isArray(signal?.route_ids) ? signal.route_ids[0] : null));
    const returned = sources.statistics.find(row => key(row.route_id) === routeId)?.returned_at;
    const routeActive = courier360RouteActive({date, routeId, activityAt: info.plannedStartAt, returned, state});
    const sameAttendanceName = new Set(sources.attendance.map(row => key(row.courier_name))).size === 1;
    const attended = sameAttendanceName ? sources.attendance[0] : null;
    const fresh = courier360Fresh(signal?.fetched_at,now);
    const attendanceFresh = courier360Fresh(attended?.updated_at,now);
    const {working} = courier360Working({state,routeActive,fresh:Boolean(signal),attended,attendanceFresh});
    const departureState=key(signal?.departure_status||info.departureStatus).toUpperCase();
    const loadingSnapshot=departureLoading.get(id),dashboardLoading=loadingSnapshot&&(!signal||Date.parse(loadingSnapshot.fetched_at)>=Date.parse(signal.fetched_at));
    const waitingSnapshot=departureWaiting.get(id),dashboardWaiting=waitingSnapshot&&(!signal||Date.parse(waitingSnapshot.fetched_at)>=Date.parse(signal.fetched_at)||(['IDLE','WAITING_FOR_ROUTE',''].includes(state)&&!routeActive));
    const effectiveStatus=departureState==='LOADING'||dashboardLoading?'LOADING':state;
    const status = dashboardWaiting?'Túrára vár':courier360MonitorStatus(effectiveStatus,shiftState,routeActive,working);
    if ((!includeAll && working !== true && status !== 'Rakodik' && status !== 'Túrára vár') || (!status && !signal)) continue;
    const name = sources.signals[0]?.courier_name || sources.attendance[0]?.courier_name;
    const loadingRecord=departureDetails.get(id),loadingRouteId=key(loadingRecord?.entry?.routeId||loadingRecord?.entry?.cargoRouteId||loadingRecord?.entry?.routeExternalId);
    const matchingLoading=loadingRecord&&(!signal||Date.parse(loadingRecord.snapshot.fetched_at)>=Date.parse(signal.fetched_at)||(routeId&&loadingRouteId===routeId));
    const assignment=loadingRecord&&!loadingRecord.entry.warehouseDepartureReal?{routeId:loadingRouteId||null,warehouse:loadingRecord.snapshot.warehouse_code,observedAt:loadingRecord.snapshot.fetched_at,vehiclePlate:key(loadingRecord.entry.licencePlate||loadingRecord.entry.licensePlate||loadingRecord.entry.vehiclePlate)||null,loadingDetails:courier360LoadingDetails(loadingRecord.entry)}:null;
    const optionalNumber = value => value == null || value === '' ? null : metricNumber(value);
    couriers.push({courierId:id,courierName:signal?.courier_name || name || 'Futár',status:status || 'Nincs aktív jelzés',
      working:working === true||status==='Rakodik'||status==='Sorban vár'||status==='Túrára vár',routeActive:['Rakodik','Túrára vár'].includes(status)?false:routeActive,routeId:dashboardWaiting?null:routeId || null,warehouse:(dashboardWaiting?waitingSnapshot.warehouse_code:dashboardLoading?loadingSnapshot.warehouse_code:signal?.warehouse_code)||null,
      loadingDetails:!dashboardWaiting&&matchingLoading?courier360LoadingDetails(loadingRecord.entry):null,departureAssignment:assignment,
      vehiclePlate:fresh?key((matchingLoading&&!dashboardWaiting&&(loadingRecord.entry.vehiclePlate||loadingRecord.entry.licensePlate||loadingRecord.entry.licencePlate))||signal?.vehicle_plate||info.vehiclePlate||info.licensePlate||info.licencePlate)||null:null,
      waitingForRoute:Boolean(waitingSnapshot),waitingWarehouse:waitingSnapshot?.warehouse_code||null,waitingObservedAt:waitingSnapshot?.fetched_at||null,
      queueAt:info.queuedAt||info.availableForShiftSince||null,
      stale:dashboardWaiting||dashboardLoading?false:!(signal ? fresh : attendanceFresh),
      delayMinutes:optionalNumber(signal?.delay_minutes ?? info.delayMinutes),
      completedStops:optionalNumber(info.deliveriesCompleted),totalStops:optionalNumber(info.stopsTotal),
      at:dashboardWaiting?waitingSnapshot.fetched_at:dashboardLoading?loadingSnapshot.fetched_at:signal?.fetched_at || attended?.updated_at || null,
      source:dashboardWaiting||dashboardLoading?'Kifli Hub · indulási tábla':signal?.direct ? 'Kifli Hub · közvetlen' : signal ? 'Kifli Hub · mentett pillanatkép' : 'Giriton'});
  }
  couriers.sort((a, b) => Number(b.status === 'Túrán') - Number(a.status === 'Túrán') ||
    a.courierName.localeCompare(b.courierName, 'hu') || a.courierId.localeCompare(b.courierId));
  return jsonResponse({couriers, partial: attendanceUnavailable || results.some(result => result.status === 'rejected'),
    directWarehouses:[...directWarehouses]});
}

const canUploadCourierPortrait = user => ['admin','superadmin'].includes(key(user?.role).toLowerCase());

async function courier360Profile(request, env, user) {
  const courierId = key(new URL(request.url).searchParams.get('courier'));
  if (!/^\d{1,12}$/.test(courierId)) return jsonResponse({error: 'Érvényes futárazonosító szükséges.'}, 400);
  const [profile] = await supabaseFetch(env, PUBLIC_SCHEMA, 'courier_master', {
    select: 'courier_id,courier_name,phone_number,email,warehouse_name,company_name,company_address,tax_number,bank_account_number,billing_email,billing_data_updated_at,employment_type,vat_status,work_start_date,hub_job_role,hub_profile_active',
    courier_id: `eq.${courierId}`, limit: 1,
  });
  if (!profile) return jsonResponse({error: 'Ehhez a futárhoz nincs rögzített adatlap.'}, 404);
  return jsonResponse({profile,canUploadPortrait:canUploadCourierPortrait(user),canEditTaxStatus:['admin','superadmin'].includes(String(user.role||'').toLowerCase())});
}

async function courier360UpdateProfileBank(env,user,body) {
  const id=key(body?.courier),account=normalizePaymentBankAccount(body?.bankAccount),expected=body?.expectedBankAccount;
  if(!/^\d{1,12}$/.test(id)||!(expected===null||typeof expected==='string')||!account)return jsonResponse({error:'Adj meg 16, 24 vagy 32 számjegyből álló bankszámlaszámot.'},422);
  const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);if(!service)return jsonResponse({error:'A profil írási hozzáférése nincs beállítva.'},503);
  const source={...env,SUPABASE_READ_KEY:service};
  const [old]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+id,select:'courier_id,bank_account_number,billing_data_updated_at',limit:1});
  if(!old)return jsonResponse({error:'A futár adatlapja nem található.'},404);
  if((old.bank_account_number??null)!==expected)return jsonResponse({error:'A bankszámlaszám időközben változott. Töltsd újra az adatlapot.'},409);
  if(old.bank_account_number===account)return jsonResponse({ok:true,bankAccount:account,updatedAt:old.billing_data_updated_at||null,auditSaved:true});
  const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_master');target.searchParams.set('courier_id','eq.'+id);target.searchParams.set('bank_account_number',old.bank_account_number==null?'is.null':'eq.'+old.bank_account_number);
  const headers={apikey:service,authorization:'Bearer '+service,'content-profile':PUBLIC_SCHEMA,'accept-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'return=representation'};
  const now=new Date().toISOString(),saved=await fetch(target,{method:'PATCH',headers,body:JSON.stringify({bank_account_number:account,billing_data_source:'jitt_hub_admin',billing_data_updated_at:now,updated_at:now})});
  if(!saved.ok)return jsonResponse({error:'A bankszámlaszám mentése nem sikerült.'},503);
  const rows=await saved.json().catch(()=>null);if(!Array.isArray(rows)||rows.length!==1)return jsonResponse({error:'A bankszámlaszám időközben változott. Töltsd újra az adatlapot.'},409);
  let auditSaved=false;try{const audit=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_profile_change_log',{method:'POST',headers:{...headers,'content-profile':SETTLEMENT_SCHEMA,'accept-profile':SETTLEMENT_SCHEMA,prefer:'return=minimal'},body:JSON.stringify({courier_id:id,changed_fields:{bank_account_number:{old:old.bank_account_number||'',new:account}},changed_by:key(user.username),created_at:now})});auditSaved=audit.ok}catch{}
  return jsonResponse({ok:true,bankAccount:account,updatedAt:now,auditSaved});
}

async function courier360SaveWorkStart(env,user,body) {
  const id=String(body?.courier||''),value=String(body?.workStartDate||''),expected=body?.expectedWorkStartDate??null;
  if(!/^\d{1,12}$/.test(id)||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value||!(expected===null||typeof expected==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(expected)))return jsonResponse({error:'Adj meg érvényes munkakezdési dátumot.'},400);
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
  const [old]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+id,select:'courier_id,work_start_date',limit:1});
  if(!old)return jsonResponse({error:'A futár adatlapja nem található.'},404);
  if((old.work_start_date||null)!==expected)return jsonResponse({error:'A munkakezdés időközben változott. Töltsd újra az adatlapot.'},409);
  if(old.work_start_date===value)return jsonResponse({ok:true,workStartDate:value,auditSaved:true});
  const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_master');target.searchParams.set('courier_id','eq.'+id);target.searchParams.set('work_start_date',old.work_start_date?'eq.'+old.work_start_date:'is.null');
  const headers={apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'content-profile':PUBLIC_SCHEMA,'accept-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'return=representation'};
  const now=new Date().toISOString(),saved=await fetch(target,{method:'PATCH',headers,body:JSON.stringify({work_start_date:value,updated_at:now})});
  if(!saved.ok)return jsonResponse({error:'A munkakezdés mentése nem sikerült.'},503);
  if(!(await saved.json()).length)return jsonResponse({error:'A munkakezdés időközben változott. Töltsd újra az adatlapot.'},409);
  let auditSaved=false;
  try{const audit=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_profile_change_log',{method:'POST',headers:{...headers,'content-profile':SETTLEMENT_SCHEMA,'accept-profile':SETTLEMENT_SCHEMA,prefer:'return=minimal'},body:JSON.stringify({courier_id:id,changed_fields:{work_start_date:{old:old.work_start_date||'',new:value}},changed_by:user.username,created_at:now})});auditSaved=audit.ok;}catch{}
  return jsonResponse({ok:true,workStartDate:value,auditSaved});
}

async function courier360Portrait(request,env,user) {
  const courier=new URL(request.url).searchParams.get('courier')||'';
  if(!/^\d{1,12}$/.test(courier))return jsonResponse({error:'Érvénytelen futárazonosító.'},400);
  const base=cleanEnv(env.SUPABASE_URL),secret=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY);
  if(!base||!secret)return jsonResponse({error:'A profilkép nem érhető el.'},503);
  if(request.method==='PUT'){
    const origin=new URL(request.url).origin;
    if(request.headers.get('origin')!==origin||!canUploadCourierPortrait(user))return jsonResponse({error:'A feltöltéshez admin jogosultság szükséges.'},403);
    if(!env.SUPABASE_SERVICE_ROLE_KEY)return jsonResponse({error:'A profilkép-tároló nincs beállítva.'},503);
    if(request.headers.get('content-type')!=='image/jpeg')return jsonResponse({error:'JPEG kép szükséges.'},415);
    const reader=request.body?.getReader();
    if(!reader)return jsonResponse({error:'A képfájl hiányzik.'},400);
    const chunks=[];
    let size=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>1024*1024){await reader.cancel();return jsonResponse({error:'A kép legfeljebb 1 MB lehet.'},413);}
      chunks.push(value);
    }
    const bytes=new Uint8Array(size);
    let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes[size-2]!==255||bytes[size-1]!==217)
      return jsonResponse({error:'A fájl nem olvasható JPEG képként.'},400);
    const [profile]=await supabaseFetch(env,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+courier,select:'courier_id',limit:1});
    if(!profile)return jsonResponse({error:'A futár még nem szerepel a futártörzsben.'},404);
    const result=await fetch(`${base}/storage/v1/object/pwa-attachments/hub-courier-portraits/${courier}.jpg`,{
      method:'POST',headers:{apikey:secret,authorization:'Bearer '+secret,'content-type':'image/jpeg','x-upsert':'true'},body:bytes,
    });
    await result.body?.cancel();
    return result.ok?jsonResponse({saved:true}):jsonResponse({error:'A képet nem sikerült menteni.'},502);
  }
  const image=await fetch(`${base}/storage/v1/object/authenticated/pwa-attachments/hub-courier-portraits/${courier}.jpg`,{
    headers:{apikey:secret,authorization:`Bearer ${secret}`},
  });
  if(!image.ok||image.headers.get('content-type')?.split(';')[0]!=='image/jpeg') {
    return jsonResponse({error:'A profilkép nem érhető el.'},image.status>=500?502:404);
  }
  return new Response(image.body,{headers:{
    'content-type':'image/jpeg','cache-control':'private, no-store','x-content-type-options':'nosniff',
  }});
}

async function courier360Document(request,env,user=null) {
  const url=new URL(request.url),id=key(url.searchParams.get('id')),courier=key(url.searchParams.get('courier'));
  if(!/^[0-9a-f-]{36}$/i.test(id)||!/^\d{1,12}$/.test(courier))return jsonResponse({error:'Érvénytelen dokumentumazonosító.'},400);
  const rows=await supabaseFetch(env,PUBLIC_SCHEMA,'peopleforce_documents',{select:'document_type,file_name,mime_type,file_size,file_content_base64',id:`eq.${id}`,courier_id:`eq.${courier}`,limit:1});
  const row=rows[0];if(!row?.file_content_base64)return jsonResponse({error:'A dokumentum tartalma nem elérhető.'},404);
  if(isHubOperationalRole(user)&&row.document_type!=='complaint_response')return jsonResponse({error:'Ehhez a dokumentumhoz nincs jogosultság.'},403);
  if(Number(row.file_size)>20000000||row.file_content_base64.length>28000000)return jsonResponse({error:'A dokumentum túl nagy a megnyitáshoz.'},413);
  const bytes=Uint8Array.from(atob(row.file_content_base64),c=>c.charCodeAt(0));
  const mime=['application/pdf','image/png','image/jpeg','text/plain'].includes(row.mime_type)?row.mime_type:'application/octet-stream';
  const disposition=mime==='application/octet-stream'?'attachment':'inline';
  return new Response(bytes,{headers:{'content-type':mime,'cache-control':'no-store','x-content-type-options':'nosniff',
    'content-disposition':`${disposition}; filename*=UTF-8''${encodeURIComponent(key(row.file_name)||'dokumentum')}`}});
}

async function dailyAbsences(env, date) {
  const work_date = `eq.${date}`;
  const [attendance, hub] = await Promise.allSettled([
    supabaseFetch(env, PUBLIC_SCHEMA, 'pwa_today_worker_attendance', {
      select: 'courier_id,courier_name,warehouse,shift_name,start_time,attendance_status',
      work_date, order: 'start_time.asc,id.asc', limit: 10000,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'raw_jitt_invoice_perf_couriers_daily', {
      select: 'courier_id,courier_name,warehouse_code,did_not_come_count',
      work_date, dsp_code: 'eq.JIT', order: 'warehouse_id.asc,courier_id.asc,source_name.asc,dsp_id.asc', limit: 10000,
    }),
  ]);
  if (attendance.status === 'rejected' && hub.status === 'rejected') throw new Error('Attendance sources unavailable');
  const manualRows = attendance.value || [];
  const hubRows = hub.value || [];
  return {
    rows: groupRecordedAbsences(manualRows, hubRows),
    ...(attendance.status === 'rejected' || hub.status === 'rejected'
      ? {note: 'Az egyik jelenléti forrás nem érhető el.'}
      : {}),
    ...(manualRows.length === 0 && hubRows.length === 0 ? {empty: 'A mai napra még nincs jelenléti adat.'} : {}),
  };
}

function groupRecordedAbsences(manualRows, hubRows, giritonRows = [], directory = []) {
  const affected = new Map();
  function getCourier(date, id, name) {
    const identity = JSON.stringify([date, id || courier360Name(name)]);
    if (!affected.has(identity)) {
      affected.set(identity, {date, courier_id: id, courier_name: name, attendance: [], hub: Object.create(null), giriton: []});
    }
    const courier = affected.get(identity);
    courier.courier_name ||= name;
    return courier;
  }
  for (const row of manualRows) {
    if (row.attendance_status !== 'absent') continue;
    getCourier(row.work_date, key(row.courier_id), row.courier_name).attendance
      .push({warehouse: row.warehouse, shift: row.shift_name, start: row.start_time});
  }
  for (const row of hubRows) {
    if (!(row.did_not_come_count > 0)) continue;
    const courier = getCourier(row.work_date, key(row.courier_id), row.courier_name);
    const warehouse = key(row.warehouse_code) || '—';
    courier.hub[warehouse] = Math.max(courier.hub[warehouse] || 0, Number(row.did_not_come_count));
  }
  const idsByName = new Map();
  for (const row of directory) {
    const name = courier360Name(row.courier_name), id = key(row.courier_id);
    if (!name || !/^\d{1,12}$/.test(id)) continue;
    if (!idsByName.has(name)) idsByName.set(name, new Set());
    idsByName.get(name).add(id);
  }
  for (const row of giritonRows) {
    const info = courier360Json(row.response_json);
    const explicit = key(info.courier_id || info.courier?.courier_id || info.courier?.courierId);
    const candidates = idsByName.get(courier360Name(row.courier_name));
    const id = /^\d{1,12}$/.test(explicit) ? explicit : candidates?.size === 1 ? [...candidates][0] : '';
    const courier = getCourier(row.work_date, id, row.courier_name);
    const shift = key(row.shift_text);
    if (!courier.giriton.includes(shift)) courier.giriton.push(shift);
  }
  return [...affected.values()];
}

async function monthlyRecordedAbsences(env, month) {
  const start = month + '-01', end = new Date(start + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1);
  const range = `(work_date.gte.${start},work_date.lt.${end.toISOString().slice(0,10)})`;
  const sourceEnv = {...env, SUPABASE_READ_KEY: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_READ_KEY};
  async function readAbsences(table, params) {
    const limit = 500, rows = [];
    for (let offset = 0; ; offset += limit) {
      const page = await supabaseFetch(sourceEnv, PUBLIC_SCHEMA, table, {...params, and: range, limit, offset});
      rows.push(...page);
      if (page.length < limit) return rows;
    }
  }
  const sources = await Promise.allSettled([
    readAbsences('pwa_today_worker_attendance', {
      attendance_status: 'eq.absent', order: 'work_date.desc,id.asc',
      select: 'work_date,courier_id,courier_name,warehouse,shift_name,start_time,attendance_status',
    }),
    readAbsences('raw_jitt_invoice_perf_couriers_daily', {
      dsp_code: 'eq.JIT', did_not_come_count: 'gt.0',
      order: 'work_date.desc,warehouse_id.asc,courier_id.asc,source_name.asc,dsp_id.asc',
      select: 'work_date,courier_id,courier_name,warehouse_code,did_not_come_count',
    }),
    readAbsences('giriton_attendance_raw', {
      source_name: 'eq.giriton-attendance-robot', order: 'work_date.desc,id.asc',
      or: '(activity_status.ilike.didn*t come,activity_status.ilike.absent,activity_status.ilike.nem érkezett*,activity_status.ilike.nem jelent meg*)',
      select: 'work_date,courier_name,shift_text,response_json',
    }),
  ]);
  if (sources.every(source => source.status === 'rejected')) throw new Error('Attendance sources unavailable');
  const [manualRows, hubRows, giritonRows] = sources.map(source => source.value || []);
  const directoryLimit = 10000;
  const directory = giritonRows.length ? await supabaseFetch(sourceEnv, PUBLIC_SCHEMA, 'courier_master', {
    select: 'courier_id,courier_name', order: 'courier_id.asc', limit: directoryLimit,
  }).catch(() => null) : [];
  const rows = groupRecordedAbsences(manualRows, hubRows, giritonRows, directory || []);
  rows.sort((a,b) => b.date.localeCompare(a.date) ||
    key(a.courier_name).localeCompare(key(b.courier_name),'hu') || a.courier_id.localeCompare(b.courier_id));
  return jsonResponse({month, rows, partial: sources.some(source => source.status === 'rejected'),
    identityPartial: !directory || directory.length >= directoryLimit});
}

async function dailySalaryAdvances(env) {
  const limit=10000;
  const [plans,installments,requests]=await Promise.all([
    supabaseFetch(env,SETTLEMENT_SCHEMA,'courier_salary_advance_plan',{select:'id,courier_id,courier_name,requested_amount_huf,start_date,status',order:'start_date.desc,id.asc',limit}),
    supabaseFetch(env,SETTLEMENT_SCHEMA,'courier_salary_advance_installment',{select:'plan_id,period_start,amount_huf,status',order:'period_start.asc,id.asc',limit}),
    supabaseFetch(env,SETTLEMENT_SCHEMA,'courier_salary_advance_request',{select:'id,courier_id,courier_name,requested_amount_huf,start_date,status,plan_id,requested_at',order:'requested_at.desc,id.asc',limit}),
  ]);
  if([plans,installments,requests].some(rows=>rows.length>=limit))throw Error('Incomplete salary advance list');
  const balances=new Map();
  for(const row of installments){if(row.status!=='open')continue;if(!balances.has(row.plan_id))balances.set(row.plan_id,{remaining:0,nextPeriod:row.period_start});balances.get(row.plan_id).remaining+=money(row.amount_huf);}
  const linked=new Set(requests.map(row=>key(row.plan_id)).filter(Boolean));
  return [...requests.map(row=>({...row,...(balances.get(row.plan_id)||{})})),...plans.filter(row=>!linked.has(key(row.id))).map(row=>({...row,status:row.status==='open'?'plan':row.status,standalonePlan:true,...(balances.get(row.id)||{})}))];
}

async function latestHubExcelMonth(env){
  const [book]=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY},PUBLIC_SCHEMA,'hub_finance_workbook',{
    select:'settlement_month,HUB_INVOICE_RAW!inner(deleted_at)','HUB_INVOICE_RAW.deleted_at':'is.null',order:'created_at.desc,id.desc',limit:1});
  return book?.settlement_month?.slice(0,7)||null;
}

async function latestDailySettlementMonth(env) {
  const hubMonth=await latestHubExcelMonth(env);
  if(hubMonth)return hubMonth;
  const [run] = await supabaseFetch(env, SETTLEMENT_SCHEMA, 'processing_run', {
    select: 'session_id', status: 'in.(completed,completed_with_warnings)', finished_at: 'not.is.null',
    order: 'finished_at.desc,id.desc', limit: 1,
  });
  if (!run?.session_id) return null;
  const [configured] = await supabaseFetch(env, SETTLEMENT_SCHEMA, 'mobile_settlement_period_config', {
    select: 'period_start', session_id: `eq.${run.session_id}`, order: 'period_start.desc', limit: 1,
  });
  if (configured?.period_start) return configured.period_start.slice(0,7);
  const [summary] = await supabaseFetch(env, SETTLEMENT_SCHEMA, 'courier_settlement_summary', {
    select: 'period_start', session_id: `eq.${run.session_id}`, period_start: 'not.is.null',
    order: 'period_start.desc,id.desc', limit: 1,
  });
  return summary?.period_start?.slice(0,7) || null;
}

async function dailyOpenSettlements(env, periodStart) {
  const [workflows, closures] = await Promise.all([
    supabaseFetch(env, SETTLEMENT_SCHEMA, 'vw_admin_settlement_dashboard_fast', {
      select: 'courier_id,courier_name,period_start,dashboard_status_label,payable_huf',
      invoice_payment_done: 'eq.false',
      period_start: `eq.${periodStart}`,
      or: '(has_settlement_document.eq.true,settlement_started.eq.true,session_id.not.is.null,has_tig_document.eq.true,invoice_submit_done.eq.true,invoice_check_done.eq.true)',
      order: 'period_start.desc,courier_id.asc', limit: 10000,
    }),
    supabaseFetch(env, SETTLEMENT_SCHEMA, 'courier_monthly_closure', {
      select: 'courier_id,period_start', status: 'eq.done', period_start: `eq.${periodStart}`,
      order: 'courier_id.asc', limit: 10000,
    }),
  ]);
  if (workflows.length >= 10000 || closures.length >= 10000) throw new Error('Settlement list incomplete');
  const closed = new Set(closures.map(row => `${row.courier_id}|${row.period_start}`));
  return workflows.filter(row => !closed.has(`${row.courier_id}|${row.period_start}`));
}

const qualityCaseColumns = 'id,request_id,courier_id,courier_name,topic,status,created_at,created_by,forwarded_at,closed_at,responded_at,message,admin_response,affected_items,delivery:pwa_quality_complaint_deliveries(state)';

const generatedHubQualityMessages = new Set([
  'Műszakkésés ellenőrzése.', 'No-show jelzés ellenőrzése.', 'Nem mentesített címkésés ellenőrzése.',
]);

function qualityValidatedText(row, validatedIds, validatedItems) {
  const message = String(row.message ?? '').trim();
  if (!message || generatedHubQualityMessages.has(message)) return false;
  const items = row.affected_items || [];
  if (items.some(item => item.signalOrigin === 'automatic')) return false;
  const topic = row.topic === 'cleanedTimeWindowLate' ? 'uncleanedTimeWindowLate' : row.topic;
  return validatedIds.has(row.request_id) || items.some(item => validatedItems.has(
    `${row.courier_id}:${item.date}:${topic}:${topic === 'uncleanedTimeWindowLate' ? item.routeId : ''}`));
}

function qualityTextCase(row) {
  const message = String(row.message ?? '').trim();
  if (!message) return false;
  const items = row.affected_items || [];
  const marked = items.find(item => typeof item.courierWritten === 'boolean');
  if (marked) return marked.courierWritten;
  const signal = items.find(item => item.signalKind);
  if (signal) return signal.signalKind === 'note' || (signal.signalKind === 'route' &&
    signal.signalOrigin === 'courier' && message !== String(signal.label ?? '').trim());
  const author = normalizedLogin(row.created_by);
  return Boolean(author && author === normalizedLogin(row.courier_name));
}

function qualityAwaitingReview(row) {
  const delivery = Array.isArray(row.delivery) ? row.delivery[0] : row.delivery;
  return ['open', 'new', 'in_review'].includes(row.status) && !row.closed_at && !row.forwarded_at &&
    !['queued', 'processing', 'prepared', 'uncertain', 'sent'].includes(delivery?.state);
}

const hubGoogleConfirmation = 'Google-űrlap: kézi beküldést megerősítette a Hub ügykezelője.';

async function confirmHubTourNote(env, noteId, actor, kind = 'note') {
  const serviceKey = cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_READ_KEY);
  const source = {...env, SUPABASE_READ_KEY: serviceKey};
  const url = cleanEnv(env.SUPABASE_URL) + '/rest/v1/';
  const post = (path, body) => fetch(url + path, {method: 'POST', headers: {
    apikey: serviceKey, authorization: 'Bearer ' + serviceKey, 'content-type': 'application/json',
    'content-profile': PUBLIC_SCHEMA, prefer: 'return=representation',
  }, body: JSON.stringify(body)});
  try {
    const isRoute = kind === 'route';
    const [note] = await supabaseFetch(source, PUBLIC_SCHEMA, isRoute ? 'courier_route_alerts' : 'pwa_courier_route_notes', {
      select: isRoute ? 'id,courier_id,courier_name,route_id,alert_type,message,status,created_at' : 'id,courier_id,courier_name,route_id,work_date,note,created_at', id: 'eq.' + noteId, limit: 1,
    });
    if (!note) return jsonResponse({error: 'A futárjelzés nem található.'}, 404);
    if (isRoute && (note.status === 'auto' || !['delay','bag_missing','problem'].includes(note.alert_type)))
      return jsonResponse({error: 'Ez a jelzés nem rögzíthető kézi beküldésként.'}, 422);
    if (isRoute) note.work_date = budapestDay(new Date(note.created_at));
    const message = String(isRoute ? note.message ?? '' : note.note ?? '').trim();
    const route = String(note.route_id ?? '').trim();
    if (!route || /[,;\s]/.test(route) || !note.work_date || !String(note.courier_id ?? '') || message.length < 5) {
      return jsonResponse({error: 'A rögzítéshez túraszám, dátum, futárazonosító és legalább öt karakteres megjegyzés szükséges.'}, 422);
    }
    const findExisting = async () => {
      const response = await post('rpc/pwa_find_quality_route_complaint', {
        p_route_id: route, p_courier_id: String(note.courier_id),
      });
      if (!response.ok) throw new Error('Route complaint lookup failed');
      return (await response.json())[0];
    };
    const confirmExisting = item => item.affected_items?.some(affected =>
      affected.date === note.work_date && String(affected.routeId) === route)
      ? confirmHubGoogleSubmission(env, item.id, actor)
      : jsonResponse({error: 'A túrához már tartozik egy más dátumú reklamáció.'}, 409);
    const existing = await findExisting();
    if (existing) return confirmExisting(existing);
    const at = new Date().toISOString();
    const response = await post('pwa_quality_complaints?select=id,status,forwarded_at', {
      request_id: crypto.randomUUID(), courier_id: String(note.courier_id), courier_name: note.courier_name || 'Futár',
      topic: 'uncleanedTimeWindowLate', work_month: note.work_date.slice(0, 7) + '-01',
      message: message.slice(0, 5000), created_by: actor, status: 'forwarded', forwarded_at: at,
      forwarding_reference: hubGoogleConfirmation,
      history: [{action: 'forward', status: 'forwarded', actor, at, message: '', reference: hubGoogleConfirmation}],
      affected_items: [{date: note.work_date, label: isRoute ? 'Menet közbeni jelzés' : 'Túramegjegyzés', note: message.slice(0, 500), routeId: route,
        category: note.alert_type === 'bag_missing' ? 'Futárbüntetés' : 'Túra alatti késés', signalKind: kind, signalId: String(note.id),
        signalCreatedAt: note.created_at, signalOrigin: 'courier', courierWritten: true}],
    });
    const [saved] = response.ok ? await response.json() : [];
    if (saved?.id && saved.forwarded_at) return jsonResponse({ok: true, item: saved});
    const concurrent = await findExisting();
    if (concurrent) return confirmExisting(concurrent);
    return jsonResponse({error: 'A túramegjegyzés továbbítását nem sikerült rögzíteni.'}, 409);
  } catch {
    return jsonResponse({error: 'A túramegjegyzés továbbításának rögzítése most nem érhető el.'}, 502);
  }
}

async function confirmHubGoogleSubmission(env, id, actor) {
  const serviceKey = cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_READ_KEY);
  const source = {...env, SUPABASE_READ_KEY: serviceKey};
  const readCase = async () => (await supabaseFetch(source, PUBLIC_SCHEMA, 'pwa_quality_complaints', {
    select: qualityCaseColumns, id: 'eq.' + id, limit: 1,
  }))[0];
  const success = item => jsonResponse({ok: true, item});
  try {
    const current = await readCase();
    if (!current) return jsonResponse({error: 'A reklamáció nem található.'}, 404);
    if (current.forwarded_at || current.status === 'forwarded') return success(current);
    const delivery = Array.isArray(current.delivery) ? current.delivery[0] : current.delivery;
    if (current.status !== 'open' || ['queued', 'processing', 'sent'].includes(delivery?.state)) {
      return jsonResponse({error: 'Az ügy állapota közben megváltozott. Frissítsd a listát.'}, 409);
    }
    const url = cleanEnv(env.SUPABASE_URL) + '/rest/v1/rpc/pwa_manage_quality_complaint';
    const response = await fetch(url, {method: 'POST', headers: {
      apikey: serviceKey, authorization: 'Bearer ' + serviceKey, 'content-type': 'application/json',
      'content-profile': PUBLIC_SCHEMA,
    }, body: JSON.stringify({p_id: id, p_action: 'forward', p_message: '', p_actor: actor,
      p_reference: hubGoogleConfirmation})});
    const [saved] = response.ok ? await response.json() : [];
    if (saved?.id === id && saved.forwarded_at) {
      return success({id: saved.id, status: saved.status, forwarded_at: saved.forwarded_at});
    }
    // The existing database procedure serializes the status update with robot delivery.
    const latest = await readCase();
    if (latest?.forwarded_at || latest?.status === 'forwarded') return success(latest);
    return jsonResponse({error: 'A továbbítást nem sikerült rögzíteni. Frissítsd a listát, és ellenőrizd az ügy állapotát.'}, 409);
  } catch {
    return jsonResponse({error: 'A továbbítás rögzítése most nem érhető el.'}, 502);
  }
}

async function hubQualityAction(request, env, user) {
  const body = await request.json().catch(() => null);
  const operations = ['draft', 'approve', 'reply', 'close', 'record', 'confirm-google', 'create'];
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const signal = /^signal:(note:[1-9][0-9]{0,18}|route:(?:[0-9]{1,20}|[0-9a-f-]{36}))$/i;
  const note = /^signal:note:([1-9][0-9]{0,18})$/.exec(body?.id || '');
  const routeSignal = /^signal:route:(?:[0-9]{1,20}|[0-9a-f-]{36})$/i.test(body?.id || '');
  if (!operations.includes(body?.operation) || typeof body.id !== 'string' ||
      !(body.operation === 'confirm-google' && (note || routeSignal)) && !(body.operation === 'record' ? signal : uuid).test(body.id)) {
    return jsonResponse({error: 'Érvénytelen reklamációs művelet.'}, 400);
  }
  if (body.operation === 'confirm-google') {
    if (note) return confirmHubTourNote(env, note[1], user.username);
    if (routeSignal) return confirmHubTourNote(env, body.id.slice('signal:route:'.length), user.username, 'route');
    return confirmHubGoogleSubmission(env, body.id.toLowerCase(), user.username);
  }
  const secret = cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
  if (!secret) return jsonResponse({error: 'A reklamációkezelés most nem érhető el.'}, 503);
  const payload = JSON.stringify({operation: body.operation, id: body.id, data: body.data,
    actor: user.username, role: user.role, expires: Math.floor(Date.now() / 1000) + 60});
  const encoder = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey('raw', encoder.encode('jitthub-quality-v1:' + secret),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const signature = base64UrlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, encoder.encode(payload))));
  try {
    const url = new URL('/api/internal/hub-quality', cleanEnv(env.PWA_API_URL || 'https://futar.jitt.hu'));
    const response = await fetch(url, {method: 'POST', redirect: 'error',
      headers: {'content-type': 'application/json', 'x-jitt-quality-signature': signature}, body: payload});
    const result = await response.json();
    return response.ok ? jsonResponse(result) : jsonResponse({
      error: typeof result.detail === 'string' && response.status < 500 ? result.detail : 'A reklamációs művelet most nem sikerült.',
    }, response.status);
  } catch {
    return jsonResponse({error: 'A reklamációs szolgáltatás most nem érhető el.'}, 502);
  }
}

const invoiceWizardMethods=new Map([
  ['/api/hub/invoice/monthly-items/excel',['POST']],
  ['/api/hub/invoice/finance/excel',['POST']],
  ['/api/hub/invoice/parameters',['GET','POST']],
  ['/api/hub/invoice/parameters/vehicles',['POST']],
  ['/api/hub/invoice/parameters/vehicles/sync',['POST']],
  ['/api/hub/invoice/customer-rating/excel',['POST']],
  ['/api/hub/invoice/loyalty-bookings/excel',['POST']],
  ['/api/hub/invoice/raw',['GET']],
  ['/api/hub/invoice/raw/excel',['POST']],
  ['/api/hub/invoice/raw/compare',['POST']],
  ['/api/hub/invoice/raw/delete',['POST']],
  ['/api/hub/invoice/working',['GET','POST']],
]);

async function hubInvoiceWizard(request,url,env,user) {
  if(!invoiceWizardMethods.get(url.pathname)?.includes(request.method))
    return jsonResponse({error:'Érvénytelen feltöltési művelet.'},405);
  if(request.method==='GET'&&url.pathname==='/api/hub/invoice/parameters'){
    if(!['admin','superadmin'].includes(String(user.role).toLowerCase())&&String(user.username).toLowerCase()!=='admin')return jsonResponse({error:'Admin jogosultság szükséges.'},403);
    const plate=url.searchParams.get('plate');
    if(plate!==null){
      if(!/^[A-Z0-9]{1,16}$/.test(plate))return jsonResponse({error:'Érvénytelen rendszám.'},422);
      const vehicles=await supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_vehicle_raw',{
        dsp_id:'eq.8',registration_number:'ilike.'+[...plate].join('*'),
        select:'registration_number,list_response_json,detail_response_json',order:'removed.asc.nullslast,warehouse_id,vehicle_id',limit:30,
      });
      const vehicle=vehicles.find(row=>key(row.registration_number).toUpperCase().replace(/[^A-Z0-9]/g,'')===plate);
      const list=vehicle?.list_response_json||{}, detail=vehicle?.detail_response_json?.vehicle||{};
      const size=key(list.size||detail.size).toUpperCase();
      const code=key(list.fridgeType||detail.fridgeType).toUpperCase();
      const liters=Number(String(list.fridgeCapacityLiters??detail.fridgeCapacityLiters??'').replace(',','.'));
      return jsonResponse({
        vehicle_class:['SMALL','L1'].includes(size)?'L1':['MEDIUM','LARGE','L2'].includes(size)?'L2':null,
        fridge_type:code.startsWith('ACTIVE')?'active':/^(PASSIVE|EPS_BOX)/.test(code)?'passive':null,
        fridge_capacity_l:Number.isFinite(liters)&&liters>0?liters:null,
      });
    }
    const definitions=[['vehicle','cfg_jitt_vehicle_rates','Rendszámonkénti alapdíjak'],['base','cfg_jitt_base_rates','Korábbi alapdíjak'],['delay','cfg_jitt_delay_bonus_rules','Késési bónusz'],['compliance','cfg_jitt_compliance_bonus_rules','Túramegfelelési bónusz'],['days','cfg_jitt_day_definitions','Naptípusok'],['rating','cfg_jitt_customer_rating_rules','Ügyfélértékelés'],['periodic','cfg_jitt_periodic_fees','Időszakos díjak'],['loyalty','cfg_jitt_loyalty_bonus_rules','Lojalitási bónusz']];
    const selected=url.searchParams.get('table')||'vehicle',definition=definitions.find(([key])=>key===selected);
    if(!definition)return jsonResponse({error:'Ismeretlen paramétertábla.'},422);
    const rows=await supabaseFetch({...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY},SETTLEMENT_SCHEMA,definition[1],{deleted_at:'is.null',select:'*',order:'valid_from.desc,priority,id',limit:10000});
    return jsonResponse({tables:definitions.map(([key,,label])=>({key,label,...(key===selected?{rows}:{})}))});
  }
  const writing=request.method==='POST';
  if(writing&&request.headers.get('origin')!==url.origin)
    return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  const contentType=request.headers.get('content-type')||'';
  const upload=url.pathname.endsWith('/excel');
  if(writing&&!(upload?/^multipart\/form-data;\s*boundary=/.test(contentType):/^application\/json(?:;|$)/.test(contentType)))
    return jsonResponse({error:'Érvénytelen feltöltési formátum.'},415);
  if(upload&&Number(request.headers.get('content-length'))>11*1024*1024)
    return jsonResponse({error:'Az Excel-fájl legfeljebb 10 MB lehet.'},413);
  const secret=key(env.HUB_INVOICE_API_SECRET);
  const base=cleanEnv(env.HUB_INVOICE_API_URL);
  if(!secret||!base)return jsonResponse({error:'A Hub Excel-feltöltő szolgáltatása még nincs beállítva.'},503);
  const upstream=new URL(url.pathname+url.search,base);
  if(upstream.protocol!=='https:')return jsonResponse({error:'A Hub Excel-feltöltő címének HTTPS-t kell használnia.'},503);
  const encoder=new TextEncoder();
  const encoded=base64UrlEncode(encoder.encode(JSON.stringify({
    actor:user.username,role:user.role,expires:Math.floor(Date.now()/1000)+60,
    method:request.method,path:url.pathname,query:url.search.slice(1),
  })));
  const signingKey=await crypto.subtle.importKey('raw',encoder.encode('jitthub-invoice-v1:'+secret),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=base64UrlEncode(new Uint8Array(await crypto.subtle.sign('HMAC',signingKey,encoder.encode(encoded))));
  try{
    const response=await fetch(upstream,{method:request.method,redirect:'manual',signal:AbortSignal.timeout(120000),
      headers:{accept:'application/json','x-jitt-invoice-auth':encoded+'.'+signature,
        ...(writing?{'content-type':contentType}:{})},...(writing?{body:request.body}:{})});
    if(response.status>=300&&response.status<400)
      return jsonResponse({error:'A Hub Excel-feltöltő címe átirányítást ad vissza.'},502);
    if(response.ok)return new Response(response.body,{headers:{'content-type':'application/json','cache-control':'no-store'}});
    const error=await response.json().catch(()=>({}));
    return jsonResponse({error:(response.status<500||response.status===502||response.status===503)&&typeof error.detail==='string'?
      error.detail:'Az elszámolási feltöltő most nem érhető el.'},response.status);
  }catch{
    return jsonResponse({error:'Az elszámolási feltöltő most nem érhető el.'},502);
  }
}

async function dailyWrittenComplaints(env, month) {
  const start = month + '-01';
  const [year, number] = month.split('-').map(Number);
  const end = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
  const createdRange = `(created_at.gte.${budapestMidnightUtc(start)},created_at.lt.${budapestMidnightUtc(end)})`;
  const [cases, notes, alerts, resolved, validated] = await Promise.all([
    supabaseFetch(env, PUBLIC_SCHEMA, 'pwa_quality_complaints', {
      select: qualityCaseColumns, work_month: 'eq.' + start, order: 'created_at.desc,id.desc', limit: 10000,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'pwa_courier_route_notes', {
      select: 'id,courier_id,courier_name,work_date,route_id,note,updated_at,created_at',
      and: `(work_date.gte.${start},work_date.lt.${end})`, note: 'neq.', order: 'updated_at.desc,id.desc', limit: 10000,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'courier_route_alerts', {
      select: 'id,courier_id,courier_name,route_id,alert_type,message,status,created_at',
      and: createdRange, alert_type: 'in.(delay,bag_missing,problem)', order: 'created_at.desc,id.desc', limit: 10000,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'peopleforce_card_statuses', {
      select: 'action_key,courier_id', document_month: 'eq.' + start, status: 'eq.done',
      action_key: 'like.internal_complaint_assignment:duplicate-signal:route:*', order: 'action_key.asc', limit: 10000,
    }),
    supabaseFetch(env, PUBLIC_SCHEMA, 'pwa_quality_outreach_cases', {
      select: 'id,courier_id,work_date,topic,reference', active: 'eq.true',
      and: `(work_date.gte.${start},work_date.lt.${end})`, order: 'id.asc', limit: 10000,
    }),
  ]);
  if ([cases, notes, alerts, resolved, validated].some(rows => rows.length >= 10000)) throw new Error('Incomplete quality inbox');
  const validatedIds = new Set(validated.map(row => row.id));
  const validatedItems = new Set(validated.map(row =>
    `${row.courier_id}:${row.work_date}:${row.topic}:${row.topic === 'uncleanedTimeWindowLate' ? row.reference : ''}`));
  const signals = new Map();
  for (const [kind, rows] of [['note', notes], ['route', alerts]]) {
    for (const row of rows) {
      const message = String(kind === 'note' ? row.note : row.message ?? '').trim();
      if (!message || row.status === 'auto') continue;
      const id = `${kind}:${row.id}`;
      signals.set(id, {...row, id: 'signal:' + id, kind, message, status: 'open',
        created_at: row.updated_at || row.created_at, topic: kind === 'note' ? 'routeNote' : 'inTransitDelay',
        affected_items: [{date: row.work_date || budapestDay(new Date(row.created_at)), routeId: row.route_id}]});
    }
  }
  const routeKey = (row, route) => route ? `${row.courier_id}:${route}` : '';
  const routeCases = new Map();
  const linked = new Set();
  const result = [];
  const listed = new Map();
  for (const row of cases) {
    const items = row.affected_items || [];
    const source = items.map(item => `${item.signalKind}:${item.signalId}`).find(id => signals.has(id));
    for (const item of items) {
      if (item.signalKind && item.signalId) linked.add(`${item.signalKind}:${item.signalId}`);
      const route = routeKey(row, item.routeId);
      if (route && ['uncleanedTimeWindowLate', 'cleanedTimeWindowLate'].includes(row.topic)) {
        const matching = routeCases.get(route) || [];
        matching.push(row);
        routeCases.set(route, matching);
      }
    }
    const courierText = qualityTextCase(row) || Boolean(source);
    if (qualityAwaitingReview(row) && (courierText || qualityValidatedText(row, validatedIds, validatedItems))) {
      const written = {...row, message: source ? signals.get(source).message : row.message, textSource: courierText ? 'courier' : 'hub'};
      result.push(written);
      listed.set(row.id, written.message.trim());
    }
  }
  const duplicates = new Set(resolved.map(row => `${row.courier_id}:${row.action_key.split('duplicate-signal:')[1]}`));
  for (const [id, row] of signals) {
    if (linked.has(id) || duplicates.has(`${row.courier_id}:${id}`)) continue;
    const matching = routeCases.get(routeKey(row, row.route_id)) || [];
    if (matching.some(item => !qualityAwaitingReview(item))) continue;
    if (matching.some(item => listed.get(item.id) === row.message)) continue;
    const existing = matching[0];
    result.push(existing ? {...existing, message: row.message, signalTopic: row.topic} : row);
  }
  return result.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

async function dailyTasks(env, user, now = new Date(), months = {}) {
  const date = budapestDay(now);
  const operationalMonth = months.operational || date.slice(0,7);
  const canManageQuality = ['admin', 'superadmin'].includes(user.role.toLowerCase());
  const sourceEnv = {...env, SUPABASE_READ_KEY: env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_READ_KEY};
  const settlementMonth = months.settlement ? Promise.resolve(months.settlement) : latestDailySettlementMonth(sourceEnv).catch(() => null);
  const forSettlement = read => settlementMonth.then(month => {
    if (!month) throw new Error('Nincs elérhető elszámolási időszak.');
    return read(`${month}-01`);
  });
  const [quality, settlement, shifts, absences, payments, advances, shiftBlocks, roster, workflows, statuses, preparedSnapshots, workflowHolds, workflowGates, financeDrafts, taxChecks, companyInvoices] = await Promise.allSettled([
    canManageQuality ? dailyWrittenComplaints(sourceEnv, operationalMonth) : null,
    forSettlement(periodStart => supabaseFetch(env, PUBLIC_SCHEMA, 'peopleforce_complaints', {
      select: 'id,courier_id,courier_name,document_month,document_type,status,created_at',
      document_month: `eq.${periodStart}`,
      status: 'in.(new,open,in_progress)', order: 'created_at.asc,id.asc', limit: 10000,
    })),
    import('./shift-mismatch-cache.mjs').then(({cachedShiftMismatches})=>cachedShiftMismatches({
      project:cleanEnv(env.SUPABASE_URL),date,load:()=>supabaseFetch(sourceEnv, PUBLIC_SCHEMA, 'vw_muszakpro_hub_shift_time_mismatch', {
        select: 'courier_id,courier_name,warehouse_code,muszakpro_shift_start_time,hub_booking_shift_start_time,comparison_reason,comparison_status',
        work_date: `eq.${date}`, comparison_status: 'neq.PONTOS',
        order: 'muszakpro_shift_start_time.asc,warehouse_code.asc,courier_id.asc,muszakpro_source_row.asc,muszakpro_serial.asc',
        limit: 10000,
      })
    })),
    dailyAbsences(sourceEnv, date),
    forSettlement(periodStart => supabaseFetch(sourceEnv, SETTLEMENT_SCHEMA, 'vw_admin_settlement_dashboard_fast', {
      select: 'courier_id,courier_name,period_start,warehouse,payable_huf',
      dashboard_status_label: 'eq.Kifizetésre vár', payable_huf: 'gt.0',
      period_start: `eq.${periodStart}`,
      order: 'period_start.asc,courier_id.asc', limit: 10000,
    })),
    dailySalaryAdvances(sourceEnv),
    supabaseFetch(sourceEnv, PUBLIC_SCHEMA, 'courier_hub_shift_blocks_raw', {
      select: 'warehouse_code,slot_from,free_slots,status,subscribe_locked',
      work_date: `eq.${date}`, dsp_id: 'eq.8', order: 'id.asc', limit: 1000,
    }),
    supabaseFetch(sourceEnv, PUBLIC_SCHEMA, 'courier_master', {
      select: canManageQuality ? 'courier_id,courier_name,tax_number,hub_profile_active' : 'courier_id,courier_name,hub_profile_active', order: 'courier_id.asc', limit: 10000,
    }),
    forSettlement(periodStart => dailyOpenSettlements(sourceEnv,periodStart)),
    forSettlement(periodStart=>supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'vw_admin_settlement_dashboard_fast',{
      select:'courier_id,courier_name,period_start,dashboard_status_label,dashboard_status_detail,dashboard_status_sort,updated_at',
      period_start:'eq.'+periodStart,order:'courier_name.asc,courier_id.asc',limit:10000})),
    forSettlement(async periodStart=>{
      const rows=await supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_prepared_snapshot',{
        select:'courier_id,created_at',period_start:'eq.'+periodStart,order:'created_at.desc,id.desc',limit:10000});
      if(rows.length>=10000)throw new Error('A snapshotlista nem teljes.');
      return rows;
    }),
    forSettlement(periodStart=>supabaseFetch(sourceEnv,PUBLIC_SCHEMA,'peopleforce_card_statuses',{select:'courier_id,status',document_month:'eq.'+periodStart,action_key:'eq.manual_process_hold',status:'eq.done',limit:10000})),
    forSettlement(periodStart=>supabaseFetch(sourceEnv,PUBLIC_SCHEMA,'peopleforce_card_statuses',{select:'courier_id,action_key,status,status_note',courier_id:'eq.__workflow_gate__',document_month:'eq.'+periodStart,action_key:'in.(manual_gate_summary,manual_gate_invoice_manage,manual_gate_invoice_upload)',status:'eq.done',limit:3})),
    forSettlement(async periodStart=>{
      const rows=await supabaseFetch(sourceEnv,SETTLEMENT_SCHEMA,'hub_finance_draft',{select:'courier_id',period_start:'eq.'+periodStart,limit:10000});
      if(rows.length>=10000)throw new Error('A munkapéldányok listája nem teljes.');
      return rows;
    }),
    canManageQuality ? supabaseFetch(sourceEnv,PUBLIC_SCHEMA,'hub_courier_tax_check',{select:'courier_id,tax_number,status,checked_at',limit:10000}) : null,
    canManageQuality ? forSettlement(async periodStart => {
      const {listCompanyInvoiceCouriers} = await import('./hub-invoice-indicators.mjs');
      return listCompanyInvoiceCouriers(env, periodStart.slice(0,7));
    }) : null,
  ]);
  const section = result => result.status === 'fulfilled' ? {rows: result.value} : {error: 'Az adatok nem tölthetők be.'};
  const inactiveIds = roster.status === 'fulfilled' && roster.value.length < 10000
    ? new Set(roster.value.filter(row=>row.hub_profile_active===false).map(row=>key(row.courier_id))) : null;
  const activeSettlementSection = result => !inactiveIds ? {error:'A profilállapotok nem tölthetők be.'} :
    result.status === 'fulfilled' ? {rows: result.value.filter(row=>!inactiveIds.has(key(row.courier_id)))} : section(result);
  const freeStarts = shiftBlocks.status === 'fulfilled' ? new Set(shiftBlocks.value.filter(scheduleHasFreePlaces)
    .map(row => row.warehouse_code+'@'+scheduleTime(row.slot_from))) : null;
  const shiftSection = section(shifts);
  if (shiftSection.rows && freeStarts) shiftSection.rows = shiftSection.rows.map(row => ({...row,
    hubPlaceAvailable: freeStarts.has(row.warehouse_code+'@'+scheduleTime(row.muszakpro_shift_start_time)),
  }));
  return jsonResponse({
    date, operationalMonth, settlementMonth: await settlementMonth, generatedAt: now.toISOString(),
    quality: canManageQuality ? section(quality) : {error: 'Reklamációkezelő jogosultság szükséges.'},
    settlement: section(settlement),
    shifts: shiftSection,
    absences: absences.status === 'fulfilled' ? absences.value : section(absences),
    payments: activeSettlementSection(payments),
    advances: section(advances),
    roster: section(roster),
    workflows: activeSettlementSection(workflows),
    statuses: activeSettlementSection(statuses),
    preparedSnapshots: section(preparedSnapshots),
    workflowHolds: section(workflowHolds),
    workflowGates: section(workflowGates),
    financeDrafts: section(financeDrafts),
    taxChecks: canManageQuality ? section(taxChecks) : {error:'Admin jogosultság szükséges.'},
    companyInvoices: canManageQuality ? section(companyInvoices) : {error:'Admin jogosultság szükséges.'},
  });
}

function scheduleTime(value) {
  const match = key(value).match(/(?:^|\D)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
  return match ? match[1].padStart(2,'0') + ':' + match[2] : '';
}

function scheduleEmail(value) {
  return key(value).toLowerCase().replace(/\s+/g,'');
}

function scheduleTimestamp(value) {
  if (value == null || value === '') return null;
  const text = key(value);
  if (/^\d{10}(?:\d{3})?$/.test(text)) return new Date(Number(text) * (text.length === 10 ? 1000 : 1)).toISOString();
  // MűszakPro stores some local wall times as text. Preserve those separately from ISO instants.
  if (/^20\d\d[./-]\s*\d{1,2}[./-]\s*\d{1,2}\.?\s+\d{1,2}:\d{2}(?::\d{2})?$/.test(text)) return text;
  return /^20\d{2}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(text) && Number.isFinite(Date.parse(text)) ? text : null;
}

function scheduleIsCancelled(row) {
  return Boolean(row.cancelled_at || /torol|cancel|delet|inactive/.test(normalizedLogin(row.status + ' ' + row.event_type)));
}

const scheduleSheetIds = {BUD1:30983345,BUD2:723813954};
const scheduleSheetCache = new Map();

function scheduleCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i=0;i<text.length;i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i+1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (char === ',' || char === '\n' || char === '\r')) {
      row.push(field);
      field = '';
      if (char !== ',') {
        if (char === '\r' && text[i+1] === '\n') i++;
        rows.push(row);
        row = [];
      }
    } else field += char;
  }
  if (quoted) throw new Error('Hiányos Google Sheets export.');
  if (row.length || field) rows.push([...row,field]);
  return rows;
}

async function loadScheduleSheet(warehouse) {
  const cached = scheduleSheetCache.get(warehouse);
  if (cached?.until > Date.now()) return cached.promise;
  const promise = (async()=>{
    const url = 'https://docs.google.com/spreadsheets/d/1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg/export?format=csv&gid='+scheduleSheetIds[warehouse];
    const response = await fetch(url);
    if (!response.ok) throw Error('RobotShift export unavailable');
    const [header,...rows] = scheduleCsv(await response.text());
    const columns = ['Dátum','Raktár','BlockKey','DSP ID','Template név','Slot kezdete','KIFLI_BOOKING','MUSZAKPRO_BOOKING'].map(name=>header?.indexOf(name) ?? -1);
    if (columns.includes(-1)) throw Error('RobotShift export headers do not match');
    return rows.map(row=>columns.map(index=>key(row[index]))).filter(row=>row[1] === warehouse && row[2]);
  })();
  scheduleSheetCache.set(warehouse,{until:Date.now()+60000,promise});
  try { return await promise; }
  catch (error) { if (scheduleSheetCache.get(warehouse)?.promise === promise) scheduleSheetCache.delete(warehouse); throw error; }
}

async function loadScheduleLog(warehouse, first) {
  const dates = Array.from({length:7},(_,index)=>new Date(Date.parse(first+'T12:00:00Z')+index*86400000).toISOString().slice(0,10));
  const dateQuery = dates.map(date=>`D contains '${date}'`).join(' or ');
  const query = new URLSearchParams({gid:'1961182696',tqx:'out:csv',headers:'1',
    tq:`select A,B,C,D where D contains '${warehouse}' and (${dateQuery})`});
  const response = await fetch('https://docs.google.com/spreadsheets/d/1xtvIH4fbO7C-q_BUdBaTuDnPKAwgq694l2k5TxVBxOg/gviz/tq?'+query);
  if (!response.ok) throw Error('MűszakPro LOG unavailable');
  const [header,...rows] = scheduleCsv(await response.text());
  if (header?.join('|') !== 'Időpont|Felhasználó|Művelet|Adatok') throw Error('MűszakPro LOG export headers do not match');
  return rows.flatMap(([at,user_email,operation,raw_shift_data])=>{
    const shift_date = raw_shift_data?.match(/D[áa]tum:\s*(\d{4}-\d{2}-\d{2})/i)?.[1];
    const shift_time = raw_shift_data?.match(/M[űu]szak:\s*([^,]+)/i)?.[1];
    const targetWarehouse = raw_shift_data?.match(/Rakt[áa]r:\s*(BUD[12])/i)?.[1]?.toUpperCase();
    const booked_at = scheduleTimestamp(at);
    return targetWarehouse === warehouse && dates.includes(shift_date) && shift_time && booked_at
      ? [{shift_date,shift_time,user_email,operation,booked_at,raw_shift_data}] : [];
  });
}

function scheduleLogOrder(value) {
  const local = value.match(/^(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})\.?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!local) return Date.parse(value);
  return Date.UTC(+local[1],+local[2]-1,+local[3],+local[4],+local[5],+(local[6] || 0));
}

function buildScheduleWeek(warehouse, blocks, hub, bookings, logs, sheetRows = [], identity = [], keepEmails = false) {
  const byBlock = new Map(), byTime = new Map(), days = {};
  const dayTime = (day, time) => day + '|' + time;
  function addShift(row, missingBlock = false) {
    const list = days[row.work_date] ||= [];
    const time = scheduleTime(row.slot_from || row.shift_text);
    const entry = {id: row.id, time, name: row.template_name || row.shift_text || 'Műszak',
      assigned: row.assigned, uncertain: missingBlock, people: []};
    if (keepEmails) entry.end = scheduleTime(row.slot_to) ||
      key(row.shift_text).match(/(?:^|\D)(?:[01]?\d|2[0-3]):[0-5]\d\s*[-–—]\s*((?:[01]?\d|2[0-3]):[0-5]\d)(?!\d)/)?.[1]?.padStart(5,'0') || '';
    list.push(entry);
    return entry;
  }
  const hubKey = row => [row.work_date,row.dsp_id,row.block_key].join('|');
  for (const block of blocks) {
    const row = addShift(block);
    byBlock.set(hubKey(block), row);
    const k = dayTime(block.work_date, row.time);
    if (!byTime.has(k)) byTime.set(k, []);
    byTime.get(k).push(row);
  }
  for (const row of hub) {
    if (!row.active) continue;
    const k = hubKey(row);
    if (!byBlock.has(k)) {
      byBlock.set(k, addShift({...row,id:k}, true));
    }
    const entry = byBlock.get(k);
    const assignedAt = scheduleTimestamp(row.assigned_at);
    entry.people.push({id:key(row.courier_id), name:key(row.courier_name), email:scheduleEmail(row.email),
      hub:true, muszakpro:false, assignedAt, firstSeenAt:assignedAt ? null : row.first_seen_at || null});
  }
  const logGroups = new Map();
  for (const log of logs) {
    const operation = normalizedLogin(log.operation);
    const text = key(log.raw_shift_data);
    const member = text.match(/Fut.r:\s*([^\s,)]+@[^\s,)]+)/i)?.[1];
    const proxy = text.match(/Proxy:\s*([^\s,)]+@[^\s,)]+)/i)?.[1];
    const user = scheduleEmail(log.user_email);
    const target = scheduleEmail(member || user);
    const time = scheduleTime(log.shift_time);
    // Only booking/deletion events enter this sequence. Requests and Q-column adjustments are different actions.
    if (!target || !time || !log.booked_at || !/^(?:foglalas(?:\s|$)|(?:radir )?torles(?:\s|$))/.test(operation)) continue;
    const match = dayTime(log.shift_date,time) + '|' + target;
    const previous = logGroups.get(match);
    if (!previous || scheduleLogOrder(log.booked_at) >= scheduleLogOrder(previous.at)) {
      logGroups.set(match, {at:log.booked_at, actor:scheduleEmail(proxy || user), booked:operation.startsWith('foglalas')});
    }
  }
  const latest = new Map(), alone = new Map();
  for (const row of bookings) {
    const time = scheduleTime(row.shift_text);
    if (!time) continue;
    const identity = scheduleEmail(row.email) || key(row.courier_id);
    const bookingKey = JSON.stringify([row.work_date,time,identity || row.id,normalizedLogin(row.shift_text)]);
    const current = latest.get(bookingKey);
    const version = row.cancelled_at || row.updated_at || row.created_at || '';
    if (!current || Date.parse(version) >= Date.parse(current.version)) latest.set(bookingKey,{row,time,version});
  }
  for (const {row,time} of latest.values()) {
    if (scheduleIsCancelled(row)) continue;
    const match = dayTime(row.work_date,time);
    const candidates = byTime.get(match) || [];
    const name = normalizedLogin(row.shift_text).replace(/[\W_]+/g,'');
    const named = candidates.filter(candidate => normalizedLogin(candidate.name).replace(/[\W_]+/g,'') === name);
    const id = key(row.courier_id), email = scheduleEmail(row.email);
    const includesCourier = candidates.filter(candidate => candidate.people.some(person => id && person.id === id || email && person.email === email));
    let entry = candidates.length === 1 ? candidates[0] : named.length === 1 ? named[0] : includesCourier.length === 1 ? includesCourier[0] : null;
    if (!entry) {
      for (const candidate of candidates) candidate.uncertain = true;
      const separate = match + '|' + name;
      if (!alone.has(separate)) alone.set(separate, addShift({...row,id:separate}, true));
      entry = alone.get(separate);
    }
    const matching = entry.people.filter(person => id && person.id === id || email && person.email === email);
    if (matching.length > 1) entry.uncertain = true;
    const person = matching.length === 1 ? matching[0] : {id, name:key(row.courier_name), email, hub:false};
    if (matching.length !== 1) entry.people.push(person);
    person.id ||= id;
    person.name ||= key(row.courier_name);
    if(row.boxBooking&&!person.muszakpro)person.boxOnly=true;
    if(!row.boxBooking&&person.boxOnly)delete person.boxOnly;
    person.muszakpro = true;
    const event = email && logGroups.get(match+'|'+email);
    person.log = event?.booked ? {actor:event.actor || null,at:event.at} : null;
  }
  const identityByGiriton = new Map();
  for (const row of identity) {
    const giriton = key(row.giriton_person_id).toLowerCase();
    if (!giriton || !row.courier_id) continue;
    const existing = identityByGiriton.get(giriton);
    if (existing !== null && (!existing || key(existing.courier_id) === key(row.courier_id))) identityByGiriton.set(giriton,row);
    else identityByGiriton.set(giriton,null);
  }
  const sheetTokens = value => [...new Set(value.split(';').map(token=>token.trim().toLowerCase()).filter(Boolean))];
  for (const [work_date,,block_key,dsp_id,template_name,slot_from,q,r] of sheetRows) {
    const group = hubKey({work_date,dsp_id,block_key});
    let shift = byBlock.get(group);
    if (!shift) {
      shift = addShift({work_date,slot_from,template_name,id:group});
      byBlock.set(group,shift);
    }
    const qIds = new Set(sheetTokens(q)), rIds = new Set(sheetTokens(r));
    const previous = new Map(shift.people.filter(person=>person.id).map(person=>[person.id,person]));
    shift.sheet = true;
    shift.uncertain = false;
    shift.people = [...new Set([...qIds,...rIds])].map(giritonId=>{
      const profile = identityByGiriton.get(giritonId);
      const id = key(profile?.courier_id);
      const existing = previous.get(id);
      const hub = qIds.has(giritonId), muszakpro = rIds.has(giritonId);
      const log = muszakpro && profile?.email && logGroups.get(dayTime(work_date,shift.time)+'|'+scheduleEmail(profile.email));
      if (!id) shift.uncertain = true;
      return {id,giritonId,name:existing?.name || key(profile?.name_without_identifier || profile?.name_json),
        hub,muszakpro,assignedAt:hub ? existing?.assignedAt : null,firstSeenAt:hub ? existing?.firstSeenAt : null,
        log:muszakpro ? existing?.log || (log?.booked ? {actor:log.actor || null,at:log.at} : null) : null};
    });
  }
  // A MűszakPro booking whose start cannot be paired with a sheet block stays
  // visible with an uncertain status, with no inferred assignment to a different slot.
  for (const list of Object.values(days)) {
    list.sort((a,b)=>a.time.localeCompare(b.time)||a.name.localeCompare(b.name,'hu'));
    for (const shift of list) {
      const hubCount = shift.people.filter(person=>person.hub).length;
      if (!shift.sheet) shift.uncertain ||= shift.assigned != null && Number(shift.assigned) > hubCount;
      if (!keepEmails) shift.people.forEach(person => { delete person.email; });
    }
  }
  return {warehouse,days};
}

const scheduleBriefRefreshes=new Map();
const scheduleBriefNameVersion=10;

function scheduleMonthRange(month) {
  const start=month+'-01', next=new Date(start+'T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth()+1);
  return {start,end:new Date(+next-86400000).toISOString().slice(0,10)};
}

const scheduleHubRefreshes=new Map();
async function scheduleMonthHubRefresh(request,env) {
  const url=new URL(request.url), month=key(url.searchParams.get('month'));
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvényes hónap szükséges.'},400);
  const {start,end}=scheduleMonthRange(month);
  if(request.method==='GET'){
    const requestId=url.searchParams.get('requestId')||'';
    const prefix='jitt-hub-'+month+'-';
    if(!requestId.startsWith(prefix)||!/^[a-f0-9-]{36}$/.test(requestId.slice(prefix.length)))
      return jsonResponse({error:'Érvénytelen frissítés.'},400);
    const {scheduleHubRefreshJob}=await import('./functions/jobs-api.mjs');
    return jsonResponse({hubRefresh:await scheduleHubRefreshJob(env,month,start,end,requestId)});
  }
  if(request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
  if(!request.headers.get('content-type')?.includes('application/json'))return jsonResponse({error:'JSON kérés szükséges.'},415);
  const cacheKey=JSON.stringify([env.SUPABASE_URL,month]);
  let pending=scheduleHubRefreshes.get(cacheKey);
  if(!pending){
    pending=(async()=>{
      const headers=await courier360SharedHeaders(env);
      const hubs=await Promise.all(['BUD1','BUD2'].map(warehouse=>readScheduleHubRange(headers,start,end,warehouse)));
      if(hubs.every(Boolean)){
        return buildScheduleMonthBrief(month,{...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY},{
          blocks:hubs.flatMap(result=>result.blocks),bookings:hubs.flatMap(result=>result.bookings),fetchedAt:new Date().toISOString(),
        });
      }
      const {scheduleHubRefreshJob}=await import('./functions/jobs-api.mjs');
      return {hubRefresh:await scheduleHubRefreshJob(env,month,start,end)};
    })().finally(()=>scheduleHubRefreshes.delete(cacheKey));
    scheduleHubRefreshes.set(cacheKey,pending);
  }
  const result=await pending;
  return jsonResponse(result,result.hubRefresh?202:200);
}

async function scheduleMonthBrief(request,env,executionContext) {
  const params=new URL(request.url).searchParams;
  const month=key(params.get('month')), force=params.get('refresh')==='1';
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvényes hónap szükséges.'},400);
  const serviceKey=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
  const sources={...env,SUPABASE_READ_KEY:serviceKey||env.SUPABASE_READ_KEY};
  const saved=serviceKey&&!force?(await supabaseFetch(sources,PUBLIC_SCHEMA,'hub_schedule_month_brief_cache',{
    month_start:'eq.'+month+'-01',select:'payload,generated_at',limit:1,
  }).catch(()=>[]))[0]:null;
  const cached=saved?.payload?.nameVersion===scheduleBriefNameVersion?saved:null;
  const age=Date.now()-Date.parse(cached?.generated_at);
  if(!force&&cached?.payload&&age<(cached.payload.boxLogAvailable===false?15000:60000))
    return jsonResponse({...cached.payload,generatedAt:cached.generated_at});
  const cacheKey=JSON.stringify([sources.SUPABASE_URL,month]);
  let pending=scheduleBriefRefreshes.get(cacheKey);
  if(force&&pending){
    await pending.catch(()=>{});
    pending=scheduleBriefRefreshes.get(cacheKey);
  }
  if(!pending){
    pending=buildScheduleMonthBrief(month,sources).then(async payload=>{
      if(serviceKey){
        const url=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_schedule_month_brief_cache');
        url.searchParams.set('on_conflict','month_start');
        await fetch(url,{method:'POST',headers:{apikey:serviceKey,authorization:'Bearer '+serviceKey,
          'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},
          body:JSON.stringify({month_start:month+'-01',payload,generated_at:payload.generatedAt}),
        }).catch(()=>{});
      }
      return payload;
    }).finally(()=>scheduleBriefRefreshes.delete(cacheKey));
    scheduleBriefRefreshes.set(cacheKey,pending);
  }
  if(!force&&cached?.payload&&cached.payload.boxLogAvailable!==false&&age<120000&&executionContext?.waitUntil){
    executionContext.waitUntil(pending.catch(()=>{}));
    return jsonResponse({...cached.payload,generatedAt:cached.generated_at});
  }
  return jsonResponse(await pending);
}

function scheduleBriefName(value) {
  const name=key(value);
  return /\p{L}/u.test(name)&&!name.includes('@')?name:'';
}

function readScheduleMuszakpro(sources,query) {
  return supabaseFetch(sources,'muszakpro','bookings',query).catch(error=>{
    if(!/HTTP (?:404|406)\b/.test(error.message))throw error;
    return supabaseFetch(sources,PUBLIC_SCHEMA,'raw_muszakpro_bookings',query);
  });
}

function scheduleDirectoryIndex(rows) {
  const byId = new Map(), byEmail = new Map();
  const add = (index, key, candidate) => {
    if (!key) return;
    if (!index.has(key)) index.set(key, new Map());
    index.get(key).set(candidate.id + '|' + candidate.name.toLowerCase(), candidate);
  };
  for (const row of rows) {
    const id=key(row.courier_id),email=scheduleEmail(row.email);
    if(!/^\d{1,12}$/.test(id))continue;
    const name=scheduleBriefName(row.courier_name)||scheduleBriefName(row.name_without_identifier)||scheduleBriefName(row.name_json);
    const candidate={id,name};
    add(byId,id,candidate);
    if(email.includes('@'))add(byEmail,email,candidate);
  }
  return {byId, byEmail};
}

async function loadScheduleDirectory(sources,rows) {
  const emails=[...new Set(rows.filter(row=>!key(row.courier_id)).map(row=>scheduleEmail(row.email)).filter(email=>email.includes('@')))];
  const batches=[];
  for(let offset=0;offset<emails.length;offset+=50){
    const batch=emails.slice(offset,offset+50);
    const query={email:'in.('+batch.map(email=>JSON.stringify(email)).join(',')+')',order:'courier_id.asc',limit:500};
    batches.push(Promise.allSettled([
      supabaseFetch(sources,PUBLIC_SCHEMA,'courier_master',{...query,select:'courier_id,courier_name,email'}),
      supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_courier_identity_raw',
        {...query,dsp_id:'eq.8',select:'courier_id,name_without_identifier,name_json,email'}),
    ]));
  }
  const results=await Promise.all(batches);
  if(results.some(batch=>batch.every(result=>result.status==='rejected')))throw new Error('Courier directory unavailable');
  return scheduleDirectoryIndex([...rows,...results.flatMap(batch=>batch.flatMap(result=>result.value||[]))]);
}

function scheduleDirectoryMatch(index,id,email) {
  const candidates=id?index?.byId.get(id):index?.byEmail.get(email);
  if (!candidates) return null;
  const matches=[...candidates.values()];
  const ids=new Set(matches.map(row=>row.id));
  return ids.size===1?{id:matches[0].id,name:matches.find(row=>row.name)?.name||''}:null;
}

async function loadScheduleBriefNames(sources,ids) {
  const names=new Map();
  for(let offset=0;offset<ids.length;offset+=100){
    const batch=ids.slice(offset,offset+100);
    const query={courier_id:'in.('+batch.join(',')+')',order:'courier_id.asc',limit:batch.length};
    const [directory,identity]=await Promise.all([
      supabaseFetch(sources,PUBLIC_SCHEMA,'courier_master',{...query,select:'courier_id,courier_name'}).catch(()=>[]),
      supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_courier_identity_raw',{
        ...query,dsp_id:'eq.8',select:'courier_id,name_without_identifier,name_json',
      }).catch(()=>[]),
    ]);
    for(const row of [...directory,...identity]){
      const id=key(row.courier_id);
      const name=scheduleBriefName(row.courier_name)||scheduleBriefName(row.name_without_identifier)||scheduleBriefName(row.name_json);
      if(name&&!names.has(id))names.set(id,name);
    }
  }
  return names;
}

async function loadBoxBookings(period,sources) {
  const dateFilter=period.length===7?period+'-':period;
  const compact=period.replaceAll('-','');
  const first=period.length===7?period+'-01':period;
  const end=new Date(first+'T00:00:00Z');
  if(period.length===7)end.setUTCMonth(end.getUTCMonth()+1);
  else end.setUTCDate(end.getUTCDate()+1);
  const rows=await supabaseFetch(sources,'muszakpro','events',{
    select:'id,action_type,timestamp_text,actor_email,email,details_text,work_date,shift_text,warehouse,created_at,updated_at',
    action_type:'in.("FOGLALÁS (BOX)","TÖRLÉS (BOX)","TÖRLÉS","RADÍR TÖRLÉS","BOX BŐVÍTÉS (+MŰSZAK)")',
    or:`(and(work_date.gte.${first},work_date.lt.${end.toISOString().slice(0,10)}),details_text.ilike.*${dateFilter}*,details_text.ilike.*BOX_BUD1_${compact}*,details_text.ilike.*BOX_BUD2_${compact}*)`,
    order:'id.asc',limit:10000,
  });
  if(rows.length>=10000)throw new Error('Incomplete BOX history');
  const latest=new Map(), deletions=new Map();
  for(const row of rows){
    const data=row.details_text||'';
    const action=normalizedLogin(row.action_type);
    const plainDeletion=action==='torles'||action==='radir torles';
    const addition=action==='box bovites (+muszak)';
    if(action!=='foglalas (box)'&&action!=='torles (box)'&&!plainDeletion&&!addition)continue;
    const boxMatch=data.match(/Box:\s*(BOX_(BUD[12])_(20\d{2})(\d{2})(\d{2})_\d+)\b/i);
    const box=boxMatch?.[1].toUpperCase();
    const date=row.work_date||data.match(/D[áa]tum:\s*(20\d{2}-\d{2}-\d{2})/i)?.[1]||
      (boxMatch&&boxMatch.slice(3).join('-'));
    const warehouse=key(row.warehouse||data.match(/Rakt[áa]r:\s*(BUD[12])\b/i)?.[1]||boxMatch?.[2]).toUpperCase();
    const shift=row.shift_text||(addition?data.match(/Hozz[áa]adott:\s*([^|,]+)/i):data.match(/M[űu]szak:\s*([^,]+)/i))?.[1]?.trim();
    const member=data?.match(/Fut.r:\s*([^\s,)]+@[^\s,)]+)/i)?.[1];
    const proxy=data?.match(/Proxy:\s*([^\s,)]+@[^\s,)]+)/i)?.[1];
    const time=scheduleTime(shift), timestamp=scheduleTimestamp(row.timestamp_text)||row.created_at;
    if(!date?.startsWith(dateFilter)||!['BUD1','BUD2'].includes(warehouse)||!time||!timestamp)continue;
    const order=scheduleLogOrder(timestamp);
    if(!Number.isFinite(order))continue;
    const email=scheduleEmail(member||row.email||(plainDeletion&&(proxy||row.actor_email)));
    if(!email.includes('@'))continue;
    const shiftKey=JSON.stringify([date,warehouse,time,email]);
    if(plainDeletion){
      deletions.set(shiftKey,Math.max(order,deletions.get(shiftKey)??-Infinity));
      continue;
    }
    if(!box)continue;
    const id=JSON.stringify([shiftKey,box]);
    const previous=latest.get(id), booked=action==='foglalas (box)'||addition;
    if(!previous||order>previous.order||(order===previous.order&&!booked)){
      latest.set(id,{order,booked,shiftKey,row:{id,work_date:date,warehouse,shift_text:shift,email,boxBooking:true,updated_at:timestamp}});
    }
  }
  return Object.assign([...latest.values()].filter(event=>event.booked&&event.order>(deletions.get(event.shiftKey)??-Infinity))
    .map(event=>event.row),{updatedAt:rows.reduce((at,row)=>{
    const updated=row.updated_at||row.created_at;
    return Date.parse(updated)>(Date.parse(at)||0)?updated:at;
  },null)});
}

function scheduleDifferences(shifts,names,hubUncertain) {
  return shifts.flatMap(shift=>shift.people.filter(person=>Boolean(person.hub)!==Boolean(person.muszakpro)).map(person=>{
    const name=scheduleBriefName(person.name)||names.get(person.id);
    const id=/^\d{1,12}$/.test(person.id)?person.id:'';
    const email=scheduleEmail(person.email||(person.name?.includes('@')?person.name:''));
    return {name,id,email,row:{time:shift.time,name:name||(id?'#'+id:email||person.name)||'Azonosítatlan futár',
      courierId:id,source:person.hub?'Hub':'MűszakPro',...(person.boxOnly?{boxOnly:true}:{}),
      uncertain:Boolean(shift.uncertain||!id||(person.hub&&hubUncertain))}};
  }));
}

function scheduleHubShiftsByCourier(hubBookings,directory) {
  const shifts=new Map();
  for(const row of hubBookings){
    const id=key(row.courier_id)||scheduleDirectoryMatch(directory,'',scheduleEmail(row.email))?.id||'';
    const warehouse=row.warehouse_code;
    const time=scheduleTime(row.slot_from)||scheduleTime(row.shift_text);
    if(!row.active||scheduleIsCancelled(row)||!/^\d{1,12}$/.test(id)||!time||!row.work_date||
      !['BUD1','BUD2'].includes(warehouse))continue;
    const courierDay=row.work_date+'|'+id;
    if(!shifts.has(courierDay))shifts.set(courierDay,new Map());
    shifts.get(courierDay).set(warehouse+'|'+time,{warehouse,time});
  }
  return new Map([...shifts].map(([key,bySlot])=>[key,[...bySlot.values()]
    .sort((a,b)=>a.time.localeCompare(b.time)||a.warehouse.localeCompare(b.warehouse))]));
}

async function loadScheduleStandby(period,sources) {
  const first=period.length===7?period+'-01':period;
  const end=new Date(first+'T00:00:00Z');
  if(period.length===7)end.setUTCMonth(end.getUTCMonth()+1);
  else end.setUTCDate(end.getUTCDate()+1);
  const endDate=end.toISOString().slice(0,10);
  const events=await supabaseFetch(sources,'muszakpro','events',{
    select:'id,booking_code,action_type,email,actor_email,details_text,work_date,shift_text,warehouse,timestamp_text,created_at',
    booking_code:'ilike.TF-*',order:'id.asc',limit:5000,
    or:`(and(work_date.gte.${first},work_date.lt.${endDate}),details_text.ilike.*${period.length===7?period+'-':period}*)`,
  });
  if(events.length>=5000)throw new Error('Incomplete TF history');
  const latest=new Map();
  for(const event of events){
    const action=normalizedLogin(event.action_type);
    if(action!=='muszakkerelem (tf box)'&&action!=='foglalas'&&!action.includes('torles'))continue;
    const code=key(event.booking_code).toUpperCase();
    const at=scheduleLogOrder(scheduleTimestamp(event.timestamp_text)||event.created_at);
    if(!/^TF-[A-Z0-9_-]+$/.test(code)||!Number.isFinite(at))continue;
    const old=latest.get(code);
    if(!old||at>old.at||(at===old.at&&old.action==='muszakkerelem (tf box)'))latest.set(code,{event,at,action});
  }
  return [...latest.values()].flatMap(({event,action})=>{
    if(action!=='muszakkerelem (tf box)')return [];
    const details=event.details_text||'';
    const date=event.work_date||details.match(/D[áa]tum:\s*(20\d{2}-\d{2}-\d{2})/i)?.[1];
    const shift=event.shift_text||details.match(/(?:K[öo]r|M[űu]szak):\s*([^|,]+)/i)?.[1];
    const warehouse=key(event.warehouse||shift?.match(/\bBUD[12](?=_|\b)/i)?.[0]||
      details.match(/Rakt[áa]r:\s*(BUD[12])\b/i)?.[1]).toUpperCase();
    const time=scheduleTime(shift);
    const email=scheduleEmail(event.email||details.match(/Fut.r:\s*([^\s,)]+@[^\s,)]+)/i)?.[1]||event.actor_email);
    return date>=first&&date<endDate&&['BUD1','BUD2'].includes(warehouse)&&time&&email.includes('@')
      ? [{date,warehouse,time,email}] : [];
  });
}

function addScheduleStandby(differences,standbyRows,directory,names){
  for(const entry of standbyRows){
    const match=scheduleDirectoryMatch(directory,'',entry.email);
    const id=match?.id||'';
    const existing=differences.find(row=>row.source==='MűszakPro'&&row.time===entry.time&&
      (id?row.courierId===id:row.name===entry.email));
    if(existing){existing.standby=true;continue;}
    differences.push({time:entry.time,name:names.get(id)||match?.name||entry.email,courierId:id,
      source:'MűszakPro',standby:true,standbyOnly:true,uncertain:!id});
  }
  if(standbyRows.length)differences.sort((a,b)=>a.time.localeCompare(b.time));
  return differences;
}

function addScheduleHubShifts(row,date,hubShifts) {
  if(row.source==='MűszakPro'&&row.courierId)row.hubShifts=hubShifts.get(date+'|'+row.courierId)||[];
  return row;
}

async function buildScheduleMonthBrief(month,sources,liveHub) {
  const start=month+'-01',end=new Date(start+'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()+1);
  const windows=[];
  for(let offset=Date.parse(start);offset<end.getTime();offset+=7*86400000){
    const from=new Date(offset).toISOString().slice(0,10);
    const to=new Date(Math.min(offset+7*86400000,end.getTime())).toISOString().slice(0,10);
    windows.push({and:`(work_date.gte.${from},work_date.lt.${to})`,order:'id.asc',limit:3500});
  }
  async function read(table,params){
    const chunks=await Promise.all(windows.map(range=>table==='bookings'?readScheduleMuszakpro(sources,{...range,...params})
      :supabaseFetch(sources,PUBLIC_SCHEMA,table,{...range,...params})));
    if(chunks.some((rows,i)=>rows.length>=windows[i].limit))throw new Error('Incomplete schedule data');
    return chunks.flat();
  }
  const [blocks,hub,bookings,boxBookings,standby]=await Promise.all([
    liveHub?.blocks ?? read('courier_hub_shift_blocks_raw',{warehouse_code:'in.(BUD1,BUD2)',dsp_id:'eq.8',
      select:'id,work_date,dsp_id,warehouse_code,block_key,template_name,slot_from,assigned,free_slots,status,subscribe_locked,updated_at'}),
    liveHub?.bookings ?? read('courier_hub_shift_bookings_raw',{warehouse_code:'in.(BUD1,BUD2)',dsp_id:'eq.8',active:'eq.true',
      select:'work_date,dsp_id,warehouse_code,block_key,slot_from,shift_text,courier_id,courier_name,email,active,updated_at'}),
    read('bookings',{or:'(warehouse.ilike.BUD1*,warehouse.ilike.BUD2*)',
      select:'id,work_date,warehouse,shift_text,email,courier_id,courier_name,status,event_type,cancelled_at,created_at,updated_at'}),
    loadBoxBookings(month,sources).catch(()=>null),
    loadScheduleStandby(month,sources).catch(()=>null),
  ]);
  const users=await loadScheduleDirectory(sources,[...hub,...bookings,...(boxBookings||[]),...(standby||[])]).catch(()=>null);
  const boxLogAvailable=boxBookings!==null&&(!boxBookings.length||Boolean(users));
  const byEmail=new Map();
  for(const row of [...hub,...bookings]){
    const email=scheduleEmail(row.email), id=key(row.courier_id);
    if(!email||!id)continue;
    if(!byEmail.has(email))byEmail.set(email,new Set());
    byEmail.get(email).add(id);
  }
  const boxRows=(boxBookings||[]).map(row=>{
    const ids=byEmail.get(row.email), alias=scheduleDirectoryMatch(users,'',row.email);
    const candidates=new Set([...(ids||[]),alias?.id].filter(Boolean));
    const courierId=candidates.size===1?[...candidates][0]:'';
    return {...row,courier_id:courierId,courier_name:alias?.name||''};
  });
  const allBookings=[...bookings,...boxRows];
  for(const row of allBookings){
    const match=scheduleDirectoryMatch(users,key(row.courier_id),scheduleEmail(row.email));
    if(!match)continue;
    row.courier_id ||= match.id;
    row.courier_name ||= match.name;
  }
  const namesFromBookings=new Map();
  for(const rows of [hub,allBookings]){
    for(const row of rows){
      const id=key(row.courier_id),name=scheduleBriefName(row.courier_name);
      if(id&&name&&!namesFromBookings.has(id))namesFromBookings.set(id,name);
    }
  }
  const warehouses={},unnamed=[];
  for(const warehouse of ['BUD1','BUD2']){
    const warehouseBlocks=blocks.filter(row=>row.warehouse_code===warehouse);
    const {days}=buildScheduleWeek(warehouse,warehouseBlocks,hub.filter(row=>row.warehouse_code===warehouse),
      allBookings.filter(row=>key(row.warehouse).toUpperCase().startsWith(warehouse)),[],[],[],true);
    const warehouseStandby=(standby||[]).filter(row=>row.warehouse===warehouse);
    for(const entry of warehouseStandby)days[entry.date] ||= [];
    const capacity=buildScheduleDaySummary(warehouseBlocks,days,null);
    warehouses[warehouse]=Object.entries(days).sort(([a],[b])=>a.localeCompare(b)).map(([date,shifts])=>({
      date,free:capacity[date].free,
      differences:scheduleDifferences(shifts,namesFromBookings,!boxLogAvailable).map(({id,email,row,name})=>{
        if((!name&&(id||email))||(!id&&email))unnamed.push({id,email,row,name});
        return row;
      }),
    }));
  }
  const names=await loadScheduleBriefNames(sources,[...new Set(unnamed.map(person=>person.id).filter(Boolean))]);
  const unresolved=unnamed.filter(({id,row})=>{
    if(!names.has(id))return true;
    row.name=names.get(id);
    return false;
  });
  if(unresolved.length){
    for(const {id,email,row,name} of unresolved){
      const match=scheduleDirectoryMatch(users,id,email);
      if(!match)continue;
      row.name=name||match.name;
      row.courierId ||= match.id;
    }
  }
  const hubShifts=scheduleHubShiftsByCourier(hub,users);
  for(const [warehouse,days] of Object.entries(warehouses)){
    for(const day of days){
      addScheduleStandby(day.differences,(standby||[]).filter(row=>row.warehouse===warehouse&&row.date===day.date),users,namesFromBookings);
      for(const row of day.differences)addScheduleHubShifts(row,day.date,hubShifts);
    }
  }
  const latestUpdate=rows=>{
    const time=rows.reduce((latest,row)=>Math.max(latest,Date.parse(row.updated_at)||0),0);
    return time?new Date(time).toISOString():null;
  };
  const sourceUpdatedAt={hubBookings:liveHub?.fetchedAt||latestUpdate(hub),hubCapacity:liveHub?.fetchedAt||latestUpdate(blocks),
    muszakproBookings:latestUpdate(bookings),muszakproBox:boxBookings?.updatedAt||null};
  return {month,warehouses,boxLogAvailable,standbyAvailable:standby!==null,sourceUpdatedAt,
    hubLiveAt:liveHub?.fetchedAt,nameVersion:scheduleBriefNameVersion,generatedAt:new Date().toISOString()};
}

const scheduleCourierMonthReads=new Map();

async function readScheduleDraftHubDay(env, date, warehouse) {
  const headers = await courier360SharedHeaders(env);
  return readScheduleHubRange(headers,date,date,warehouse).catch(()=>null);
}

async function readScheduleHubRange(headers,start,end,warehouse) {
  const url = `https://courier-hub.kifli.hu/services/courier-hub-service/external/warehouses/${warehouse.slice(-1)}/dsps/8/shift-blocks?`+
    new URLSearchParams({dateFrom:start,dateTo:end});
  let failed=false;
  for (const candidate of headers) {
    try {
      const response=await fetch(url,{headers:{accept:'application/json',...candidate},redirect:'error',signal:AbortSignal.timeout(5500)});
      if(response.status===401||response.status===403)continue;
      if(!response.ok)throw Error('Hub request failed');
      const payload=await response.json();
      if(!Array.isArray(payload))throw Error('Invalid Hub data');
      const blocks=[],bookings=[];
      for(const row of payload){
        const date=row?.date||(start===end?start:'');
        if(!row?.blockKey||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<start||date>end||!Array.isArray(row.assignments))
          throw Error('Invalid Hub shift');
        const block={id:row.blockKey,block_key:row.blockKey,work_date:date,warehouse_code:warehouse,dsp_id:8,
          template_name:row.templateName,slot_from:row.slotFrom,slot_to:row.slotTo,status:row.status,
          assigned:row.assigned,opened:row.opened,subscribe_locked:row.subscribeLocked,
          free_slots:row.opened!=null&&row.assigned!=null?Math.max(0,Number(row.opened)-Number(row.assigned)):null};
        blocks.push(block);
        for(const assignment of row.assignments){
          if(assignment.active===false||scheduleIsCancelled(assignment))continue;
          const courier=assignment.courier||{};
          bookings.push({...block,active:true,courier_id:assignment.courierId??courier.courierId??assignment.courier_id??courier.courier_id,
            courier_name:courier.name||courier.courierName||courier.fullName||assignment.name||assignment.courierName,
            email:courier.email||courier.emailAddress||assignment.email||assignment.emailAddress});
        }
      }
      return {blocks,bookings};
    }catch{failed=true;}
  }
  if(failed)throw Error('Hub shifts unavailable');
  return null;
}

async function scheduleDayDraft(request, env) {
  const params=new URL(request.url).searchParams;
  const date=key(params.get('date')), warehouse=key(params.get('warehouse'));
  if(!['BUD1','BUD2'].includes(warehouse)||!/^20\d{2}-\d{2}-\d{2}$/.test(date)||new Date(date).toJSON()?.slice(0,10)!==date)
    return jsonResponse({error:'Érvényes napot és raktárt adj meg.'},400);
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const offset=days=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
  const range={and:`(work_date.gte.${offset(-1)},work_date.lte.${offset(1)})`,order:'id.asc',limit:3500};
  const read=(table,query)=>supabaseFetch(source,PUBLIC_SCHEMA,table,{...range,...query});
  const [blocks,hub,bookings,boxBookings,standby,live]=await Promise.all([
    read('courier_hub_shift_blocks_raw',{warehouse_code:'in.(BUD1,BUD2)',dsp_id:'eq.8',
      select:'id,work_date,dsp_id,warehouse_code,block_key,template_name,slot_from,slot_to,assigned,opened,free_slots,status,subscribe_locked'}),
    read('courier_hub_shift_bookings_raw',{warehouse_code:'in.(BUD1,BUD2)',dsp_id:'eq.8',active:'eq.true',
      select:'work_date,dsp_id,warehouse_code,block_key,slot_from,slot_to,shift_text,courier_id,courier_name,email,status,active'}),
    readScheduleMuszakpro(source,{work_date:'eq.'+date,warehouse:`ilike.${warehouse}*`,order:'id.asc',limit:3500,
      select:'id,work_date,warehouse,shift_text,email,courier_id,courier_name,status,event_type,cancelled_at,created_at,updated_at'})
      .then(rows=>rows.length<3500?rows:null).catch(()=>null),
    loadBoxBookings(date,source).catch(()=>null),
    loadScheduleStandby(date,source).catch(()=>null),
    readScheduleDraftHubDay(source,date,warehouse),
  ]);
  if([blocks,hub].some(rows=>rows.length>=range.limit))throw Error('Incomplete schedule data');
  const kept=row=>!live || row.work_date!==date || row.warehouse_code!==warehouse;
  const hubBlocks=[...blocks.filter(kept),...(live?.blocks||[])];
  const hubBookings=[...hub.filter(row=>kept(row)&&!scheduleIsCancelled(row)),...(live?.bookings||[])];
  const overlayBookings=[...(bookings||[]),...(boxBookings||[]).filter(row=>row.warehouse===warehouse)];
  const users=await loadScheduleDirectory(source,[...hubBookings,...overlayBookings,...(standby||[])]).catch(()=>null);
  const byEmail=new Map();
  const namedIds=[...new Set([...hubBookings,...overlayBookings].map(row=>key(row.courier_id)).filter(id=>/^\d{1,12}$/.test(id)))];
  const names=await loadScheduleBriefNames(source,namedIds);
  for(const row of [...hubBookings,...overlayBookings]){
    const id=key(row.courier_id), email=scheduleEmail(row.email), name=scheduleBriefName(row.courier_name);
    if(!id)continue;
    if(email)byEmail.set(email,byEmail.has(email)&&byEmail.get(email)!==id?'':id);
    if(name&&!names.has(id))names.set(id,name);
  }
  const resolve=row=>{
    const email=scheduleEmail(row.email), alias=scheduleDirectoryMatch(users,key(row.courier_id),email);
    const id=key(row.courier_id)||byEmail.get(email)||alias?.id||'';
    return {...row,courier_id:id,courier_name:names.get(id)||scheduleBriefName(row.courier_name)||alias?.name||''};
  };
  const hubRows=hubBookings.map(resolve), bookingRows=overlayBookings.map(resolve);
  const slots=[], fixed=[];
  for(const code of ['BUD1','BUD2']){
    const warehouseBlocks=hubBlocks.filter(row=>row.warehouse_code===code);
    const byId=new Map(warehouseBlocks.map(row=>[row.id,row]));
    const {days}=buildScheduleWeek(code,warehouseBlocks,hubRows.filter(row=>row.warehouse_code===code),[],[],[],[],true);
    for(const [day,shifts] of Object.entries(days)){
      for(const shift of shifts){
        const block=byId.get(shift.id);
        const people=[...new Map(shift.people.map((person,index)=>{
          const id=person.id? 'id:'+person.id : person.email? 'email:'+person.email : 'unknown:'+code+':'+shift.id+':'+index;
          return [id,{id,name:person.name||(person.id?'#'+person.id:person.email||'Azonosítatlan futár')}];
        })).values()];
        const interval={date:day,start:shift.time,end:shift.end};
        if(code!==warehouse||day!==date){
          if(people.length)fixed.push({...interval,warehouse:code,people:people.map(person=>person.id)});
          continue;
        }
        const hidden=block?Math.max(0,Number(block.assigned||0)-shift.people.filter(person=>person.hub).length):0;
        const capacity=block?Math.max(0,Number(block.opened??(Number(block.assigned||0)+Number(block.free_slots||0)))-hidden):0;
        slots.push({...interval,id:String(shift.id),name:shift.name,capacity,
          accepts:Boolean(block&&block.status==='OPEN'&&!block.subscribe_locked),people});
      }
    }
  }
  const {days}=buildScheduleWeek(warehouse,[],[],bookingRows,[],[],[],true);
  const overlay=new Map();
  for(const shift of days[date]||[]){
    if(!overlay.has(shift.time))overlay.set(shift.time,new Map());
    const people=overlay.get(shift.time);
    for(const person of shift.people){
      const name=person.name||(person.id?'#'+person.id:person.email||'Azonosítatlan futár');
      const id=person.id||person.email||name;
      if(!people.has(id)||!person.boxOnly)people.set(id,{name,courierId:person.id,boxOnly:!!person.boxOnly});
    }
  }
  const muszakpro=[...overlay].map(([start,people])=>({start,people:[...people.values()]}));
  const muszakproPartial=bookings===null||boxBookings===null||Boolean(boxBookings?.length&&!users);
  const dayBlocks=hubBlocks.filter(row=>row.warehouse_code===warehouse&&row.work_date===date);
  const dayHub=hubRows.filter(row=>row.warehouse_code===warehouse&&row.work_date===date);
  const combined=buildScheduleWeek(warehouse,dayBlocks,dayHub,bookingRows,[],[],[],true);
  const free=new Set(dayBlocks.filter(scheduleHasFreePlaces).map(row=>scheduleTime(row.slot_from)));
  const hubShifts=scheduleHubShiftsByCourier(hubRows);
  const differences=addScheduleStandby(scheduleDifferences(combined.days[date]||[],names,muszakproPartial).map(({row})=>row),
    (standby||[]).filter(row=>row.warehouse===warehouse),users,names)
    .map(row=>({...addScheduleHubShifts(row,date,hubShifts),available:row.source==='MűszakPro'&&!row.standbyOnly&&free.has(row.time)}));
  return jsonResponse({date,warehouse,slots,fixed,hubSource:live?'live':'saved',
    muszakpro,muszakproPartial,standbyAvailable:standby!==null,differences});
}

async function scheduleBookingPreview(request, env) {
  const params=new URL(request.url).searchParams;
  const date=key(params.get('work_date')), id=key(params.get('courier_id'));
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(date)||new Date(date).toJSON()?.slice(0,10)!==date||!/^[1-9]\d{0,11}$/.test(id))
    return jsonResponse({error:'Érvényes napot és Courier ID-t adj meg.'},400);
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const read=(table,query,schema=PUBLIC_SCHEMA)=>supabaseFetch(source,schema,table,query);
  const work_date='eq.'+date, courier_id='eq.'+id;
  const bookingColumns='work_date,email,shift_text,warehouse,booking_code,courier_id,courier_name';
  const bookingSources=[['muszakpro','bookings'],[PUBLIC_SCHEMA,'raw_muszakpro_bookings'],[PUBLIC_SCHEMA,'foglalasok_raw']];
  const [bookings,master,identities,blocks,assigned,boxBookings]=await Promise.all([
    Promise.allSettled(bookingSources.map(([schema,table])=>{
      const filters={work_date,order:'timestamp_text.asc,source_row.asc',limit:3500};
      return read(table,{...filters,select:bookingColumns+',status,cancelled_at'},schema).catch(error=>{
        if(!/HTTP 400/.test(error.message))throw error;
        return read(table,{...filters,select:bookingColumns},schema);
      });
    })),
    read('courier_master',{courier_id,select:'courier_name,email',limit:1}).catch(()=>[]),
    read('courier_hub_courier_identity_raw',{courier_id,dsp_id:'eq.8',select:'name_without_identifier,email',limit:100}).catch(()=>[]),
    read('courier_hub_shift_blocks_raw',{work_date,dsp_id:'eq.8',order:'warehouse_id.asc,slot_from.asc',limit:1000,
      select:'warehouse_code,warehouse_id,slot_from,shift_template_id,status,free_slots,assigned,opened,subscribe_locked'}),
    read('courier_hub_shift_bookings_raw',{work_date,courier_id,dsp_id:'eq.8',active:'eq.true',limit:1000,
      select:'warehouse_code,warehouse_id,slot_from,status,active'}),
    loadBoxBookings(date,source),
  ]);
  if(bookings.every(result=>result.status==='rejected')||bookings.some(result=>result.value?.length>=3500))
    throw new Error('Booking preview sources unavailable');
  const emails=new Set([...master,...identities].map(row=>scheduleEmail(row.email)).filter(Boolean));
  const warehouse=row=>key(row.warehouse_code).toUpperCase()||'BUD'+key(row.warehouse_id);
  const shiftKey=row=>warehouse(row)+'@'+scheduleTime(row.slot_from);
  const booked=new Set(assigned.filter(row=>!scheduleIsCancelled(row)).map(shiftKey));
  const byTime=new Map();
  for(const block of blocks){
    if(!/^\d+$/.test(key(block.shift_template_id))||Number(block.shift_template_id)<=0)continue;
    const slot=shiftKey(block);
    const free=block.free_slots==null?Math.max(Number(block.opened||0)-Number(block.assigned||0),0):Number(block.free_slots);
    const status=block.subscribe_locked?'LOCKED':key(block.status).toUpperCase();
    const priority=!status||status==='OPEN'?free:-1;
    if(!byTime.has(slot)||priority>byTime.get(slot).priority)
      byTime.set(slot,{templateId:String(block.shift_template_id),status,free,priority});
  }
  const seen=new Set(), items=new Map();
  let name=scheduleBriefName(master[0]?.courier_name)||scheduleBriefName(identities[0]?.name_without_identifier)||'';
  for(const row of [...bookings.flatMap(result=>result.value||[]),...boxBookings]){
    const email=scheduleEmail(row.email), rawWarehouse=key(row.warehouse).toUpperCase();
    const sourceKey=JSON.stringify([email,row.shift_text,rawWarehouse,row.booking_code]);
    if(seen.has(sourceKey))continue;
    seen.add(sourceKey);
    if(scheduleIsCancelled(row))continue;
    const rowId=key(row.courier_id);
    if(rowId?rowId!==id:!email||!emails.has(email))continue;
    const warehouse=['BUD1','BUD2'].find(code=>rawWarehouse.includes(code)||Number(rawWarehouse)===Number(code.slice(-1)));
    const time=scheduleTime(row.shift_text);
    if(!warehouse||!time)continue;
    name ||= scheduleBriefName(row.courier_name);
    const slot=warehouse+'@'+time;
    if(items.has(slot))continue;
    const block=byTime.get(slot), templateId=block?.templateId||'0';
    const state=booked.has(slot)?'booked':!block?'missing':block.status&&block.status!=='OPEN'?'closed':block.free<=0?'full':'hub';
    items.set(slot,{warehouse,time,templateId,state,shiftKey:slot+'@'+templateId});
  }
  return jsonResponse({date,courierId:id,name,items:[...items.values()].sort((a,b)=>a.time.localeCompare(b.time)||a.warehouse.localeCompare(b.warehouse))});
}

async function scheduleCourierMonth(request, env) {
  const params=new URL(request.url).searchParams;
  const month=key(params.get('month')),query=normalizedLogin(params.get('q')).replace(/^#/,'').trim();
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||query.length<2||query.length>100)
    return jsonResponse({error:'Érvényes hónap és futárkeresés szükséges.'},400);
  const start=month+'-01',end=new Date(Date.parse(start+'T00:00:00Z'));
  end.setUTCMonth(end.getUTCMonth()+1);
  const sources={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
  const range={and:`(work_date.gte.${start},work_date.lt.${end.toISOString().slice(0,10)})`,order:'id.asc',limit:12000};
  const cacheKey=JSON.stringify([sources.SUPABASE_URL,month]);
  let cached=scheduleCourierMonthReads.get(cacheKey);
  if(params.get('refresh')==='1'||!cached||Date.now()-cached.at>30000){
    if(scheduleCourierMonthReads.size>=8)scheduleCourierMonthReads.delete(scheduleCourierMonthReads.keys().next().value);
    const pending=Promise.all([
    supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_shift_bookings_raw',{...range,warehouse_code:'in.(BUD1,BUD2)',dsp_id:'eq.8',active:'eq.true',
      select:'work_date,dsp_id,warehouse_code,block_key,slot_from,shift_text,courier_id,courier_name,email,active'}),
    supabaseFetch(sources,PUBLIC_SCHEMA,'raw_muszakpro_bookings',{...range,or:'(warehouse.ilike.BUD1*,warehouse.ilike.BUD2*)',
      select:'id,work_date,warehouse,shift_text,email,courier_id,courier_name,status,event_type,cancelled_at,created_at,updated_at'}),
    ]);
    cached={at:Date.now(),pending};
    scheduleCourierMonthReads.set(cacheKey,cached);
    const entry=cached;
    pending.catch(()=>{if(scheduleCourierMonthReads.get(cacheKey)===entry)scheduleCourierMonthReads.delete(cacheKey);});
  }
  const [hub,bookings]=await cached.pending;
  if([hub,bookings].some(rows=>rows.length>=range.limit))
    return jsonResponse({error:'A havi beosztás nem tölthető be teljes egészében.'},502);
  const matches=person=>/^\d+$/.test(query) ? person.id===query : normalizedLogin(person.name).includes(query);
  const shiftsByPerson=[];
  for(const warehouse of ['BUD1','BUD2']){
    const warehouseHub=hub.filter(row=>row.warehouse_code===warehouse);
    const occupiedBlocks=new Map();
    for(const row of warehouseHub){
      const id=JSON.stringify([row.work_date,row.dsp_id,row.block_key]);
      if(!occupiedBlocks.has(id))occupiedBlocks.set(id,{...row,id});
    }
    const result=buildScheduleWeek(warehouse,[...occupiedBlocks.values()],warehouseHub,
      bookings.filter(row=>key(row.warehouse).toUpperCase().startsWith(warehouse)),[],[],[],true);
    for(const [date,shifts] of Object.entries(result.days)){
      for(const shift of shifts){
        for(const person of shift.people)shiftsByPerson.push({date,warehouse,time:shift.time,person});
      }
    }
  }
  const identities=new Map();
  for(const {person} of shiftsByPerson){
    if(!matches(person))continue;
    for(const value of [person.id,person.email].filter(Boolean)){
      const previous=identities.get(value);
      if(previous===null)continue;
      if(previous?.id&&person.id&&previous.id!==person.id)identities.set(value,null);
      else if(!previous||(!previous.id&&person.id))identities.set(value,person);
    }
  }
  const entries=shiftsByPerson.flatMap(({date,warehouse,time,person})=>{
    const alias=identities.get(person.id)||identities.get(person.email);
    if(!matches(person)&&(!alias||(alias.id&&person.id&&alias.id!==person.id)))return [];
    return [{date,warehouse,time,name:person.name||alias?.name,courierId:person.id||alias?.id,
      hub:Boolean(person.hub),muszakpro:Boolean(person.muszakpro)}];
  });
  return jsonResponse({month,entries});
}

async function scheduleWeek(request, env) {
  const url = new URL(request.url);
  const warehouse = url.searchParams.get('warehouse');
  const start = url.searchParams.get('week') || '';
  const quick = url.searchParams.get('view') === 'quick';
  const timestamp = Date.parse(start + 'T00:00:00Z');
  if (!['BUD1','BUD2'].includes(warehouse) || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString().slice(0,10) !== start || new Date(timestamp).getUTCDay() !== 1) {
    return jsonResponse({error:'Érvényes raktár és hétfői kezdődátum szükséges.'},400);
  }
  const end = new Date(timestamp + 7*86400000).toISOString().slice(0,10);
  const bounds = column => `(${column}.gte.${start},${column}.lt.${end})`;
  const base = {and:bounds('work_date'), limit:6000};
  const sources = {...env, SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_READ_KEY};
  const [blocks,hub,bookings,logRows,sheetExport,identity,directLog,capacityRows,giriton] = await Promise.all([
    supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_shift_blocks_raw',{...base,warehouse_code:`eq.${warehouse}`,order:'id.asc',
      select:'id,work_date,dsp_id,block_key,template_name,slot_from,assigned,free_slots,status,subscribe_locked'}),
    supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_shift_bookings_raw',{...base,warehouse_code:`eq.${warehouse}`,order:'id.asc',
      select:'work_date,dsp_id,block_key,slot_from,shift_text,courier_id,courier_name,email,active,first_seen_at,assigned_at:subscription_json->>assignedAt'}),
    supabaseFetch(sources,PUBLIC_SCHEMA,'raw_muszakpro_bookings',{...base,warehouse:`ilike.${warehouse}*`,order:'id.asc',
      select:'id,work_date,shift_text,email,courier_id,courier_name,status,event_type,cancelled_at,created_at,updated_at'}),
    quick ? null : supabaseFetch(sources,SETTLEMENT_SCHEMA,'courier_loyalty_booking_log',{and:bounds('shift_date'),warehouse:`ilike.${warehouse}*`,order:'source_row.asc,source_key.asc',limit:8000,
      select:'shift_date,shift_time,user_email,operation,booked_at,raw_shift_data,fetched_at'}).catch(()=>null),
    quick ? null : loadScheduleSheet(warehouse).catch(()=>null),
    quick ? null : supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_courier_identity_raw',{
      select:'courier_id,giriton_person_id,name_without_identifier,name_json,email',order:'courier_id.asc',limit:6000,
    }).catch(()=>null),
    quick ? null : loadScheduleLog(warehouse,start).catch(()=>null),
    supabaseFetch(sources,PUBLIC_SCHEMA,'pwa_schedule_capacity_calendar_daily',{
      ...base,warehouse_code:`eq.${warehouse}`,dsp_id:'eq.8',
      select:'work_date,required_slots,booked_slots,free_slots,coverage_percent',limit:7,
    }).catch(()=>[]),
    supabaseFetch(sources,PUBLIC_SCHEMA,'giriton_shifts_raw',{
      ...base,warehouse:`eq.${warehouse}`,select:'source_name,work_date,start_time,end_time,courier_id,courier_name,email,status,fetched_at,booked,maximum,title:response_json->>shift_title',order:'id.asc',
    }).then(rows=>rows.length<6000?rows:null).catch(()=>null),
  ]);
  if (blocks.length >= 6000 || hub.length >= 6000 || bookings.length >= 6000 || logRows?.length >= 8000) {
    return jsonResponse({error:'A heti adatsor nem tölthető be teljes egészében.'},502);
  }
  const sheetRows = (sheetExport || []).filter(row=>row[0]>=start && row[0]<end);
  const sheetAvailable = Boolean(sheetRows.length && identity?.length && identity.length<6000);
  const raw = buildScheduleWeek(warehouse,blocks,hub,bookings,[],[],[],true);
  return jsonResponse({...buildScheduleWeek(warehouse,blocks,hub,bookings,directLog ?? logRows ?? [],sheetAvailable ? sheetRows : [],identity || []),
    sheetAvailable,daySummary:buildScheduleDaySummary(blocks,raw.days,giriton),
    capacity:Object.fromEntries(capacityRows.map(row=>[row.work_date,row])),
    logDirect:directLog !== null,logAvailable:directLog !== null || logRows !== null,
    logUpdatedAt: (logRows || []).reduce((last,row)=>key(row.fetched_at)>last?key(row.fetched_at):last,'') || null});
}

function scheduleHasFreePlaces(row) {
  return Number(row.free_slots)>0 && row.status==='OPEN' && !row.subscribe_locked;
}

function buildScheduleDaySummary(blocks,days,giriton) {
  const latest=new Map(),giritonKeys=new Set();
  for(const row of giriton||[]){
    if(row.source_name==='giriton-shifts-express')continue;
    if(row.fetched_at&&(latest.get(row.work_date)||'')<row.fetched_at)latest.set(row.work_date,row.fetched_at);
  }
  const lookup=(date,time,value)=>JSON.stringify([date,time,value]);
  const expressByDay=new Map();
  for(const row of giriton||[]){
    if(row.source_name==='giriton-shifts-express'){
      const time=scheduleTime(row.start_time),end=scheduleTime(row.end_time);
      if(!time)continue;
      if(!expressByDay.has(row.work_date))expressByDay.set(row.work_date,new Map());
      const slots=expressByDay.get(row.work_date),id=lookup(time,end,row.title);
      if(!slots.has(id))slots.set(id,{time,end,title:row.title,booked:row.booked,maximum:row.maximum,couriers:[]});
      if(row.status==='GIRITON_OK'&&row.courier_name)slots.get(id).couriers.push(row.courier_name);
      continue;
    }
    if(row.status!=='GIRITON_OK'||!row.fetched_at||row.fetched_at!==latest.get(row.work_date))continue;
    for(const value of [key(row.courier_id),scheduleEmail(row.email)].filter(Boolean))
      giritonKeys.add(lookup(row.work_date,scheduleTime(row.start_time),value));
  }
  const result={};
  for(const date of new Set([...Object.keys(days),...expressByDay.keys()])){
    const rows=days[date]||[];
    const free=blocks.filter(row=>row.work_date===date&&scheduleHasFreePlaces(row))
      .map(row=>({id:row.id,time:scheduleTime(row.slot_from),name:row.template_name,slots:Number(row.free_slots)}))
      .sort((a,b)=>a.time.localeCompare(b.time));
    const missing=[];
    for(const shift of rows){
      for(const person of shift.people){
        if(!person.muszakpro||person.hub||[person.id,person.email].some(value=>value&&giritonKeys.has(lookup(date,shift.time,value))))continue;
        const status=shift.uncertain||!person.id||!latest.has(date)?'check':'missing';
        missing.push({id:shift.id,time:shift.time,name:person.name,courierId:person.id,
          email:person.id?'':scheduleEmail(person.email),status});
      }
    }
    const express=[...(expressByDay.get(date)?.values()||[])].sort((a,b)=>a.time.localeCompare(b.time));
    result[date]={free,missing,express,giritonAvailable:latest.has(date),giritonUpdatedAt:latest.get(date)||null};
  }
  return result;
}

async function hubFetch(request, env, executionContext) {
    const url = new URL(request.url);

    if (url.pathname === "/api/login") {
      if (request.method !== "POST") return jsonResponse({ error: "Use POST." }, 405);
      try {
        return await loginWithPwa(request, env);
      } catch (error) {
        return jsonResponse({ error: `A PWA-belépés nem érhető el: ${error instanceof Error ? error.message : String(error)}` }, 502);
      }
    }

    if (url.pathname === "/api/me") {
      if (request.method !== "GET") return jsonResponse({ error: "Use GET." }, 405);
      try {
        return await dashboardSession(request, env);
      } catch (error) {
        return jsonResponse({ error: `A PWA-munkamenet nem ellenőrizhető: ${error instanceof Error ? error.message : String(error)}` }, 502);
      }
    }

    if (url.pathname === "/api/logout") {
      if (request.method !== "POST") return jsonResponse({ error: "Use POST." }, 405);
      return logoutHub();
    }

    if(url.pathname.startsWith('/api/')) {
      const current = await currentPwaUser(request,env);
      if(isHubSuperCoordinator(current) && !hubSuperCoordinatorEndpointAllowed(url.pathname,request.method))
        return jsonResponse({error:'Ehhez a művelethez nincs jogosultság.'},403);
      if(isHubTeamLead(current) && !hubTeamLeadEndpointAllowed(url.pathname,request.method))
        return jsonResponse({error:'Ehhez a művelethez nincs jogosultság.'},403);
    }

    if(url.pathname==='/api/courier-performance'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      const {performanceQuery}=await import('./courier-performance.mjs');
      let query;try{query=performanceQuery(url.searchParams);}catch(error){return jsonResponse({error:error.message},400);}
      if(query.type==='bookings'){
        try{
          const sources={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
          const rows=await readScheduleMuszakpro(sources,{work_date:'gte.'+query.from,and:'(work_date.lte.'+query.to+')',warehouse:'ilike.BUD'+query.warehouse+'*',select:'id,work_date,courier_id,courier_name,email,warehouse,shift_text,booking_code,serial,status,cancelled_at',order:'id.asc',limit:50001});
          if(rows.length>50000)throw Error('Túl sok foglalás: válassz rövidebb időszakot.');
          const saved=await supabaseFetch(sources,PUBLIC_SCHEMA,'muszakpro_booking_identity_matches',{work_date:'gte.'+query.from,and:'(work_date.lte.'+query.to+')',select:'work_date,hub_warehouse,hub_courier_id,hub_courier_name,robot_courier_id,robot_courier_name,muszakpro_booking_rows,updated_at',order:'work_date.asc,id.asc',limit:50001});
          if(saved.length>50000)throw Error('Túl sok mentett foglalás.');
          const activeDates=new Set(rows.map(row=>key(row.work_date)));
          for(const day of saved){
            if(activeDates.has(key(day.work_date))||!Array.isArray(day.muszakpro_booking_rows))continue;
            for(const booking of day.muszakpro_booking_rows){
              if(!booking||!key(booking.warehouse||day.hub_warehouse).toUpperCase().startsWith('BUD'+query.warehouse))continue;
              rows.push({...booking,work_date:day.work_date,warehouse:booking.warehouse||day.hub_warehouse,courier_id:booking.courier_id||day.hub_courier_id||day.robot_courier_id,courier_name:booking.courier_name||day.hub_courier_name||day.robot_courier_name});
            }
          }
          const directory=await loadScheduleDirectory(sources,rows);
          const result=new Map(),seen=new Set();let unmatched=0;
          for(const row of rows){
            if(row.cancelled_at||/^(cancelled|canceled|deleted|inactive|torolve|törölve|torolt|törölt)$/i.test(key(row.status)))continue;
            const found=scheduleDirectoryMatch(directory,key(row.courier_id),scheduleEmail(row.email));
            const id=key(row.courier_id)||found?.id||'';
            if(!/^\d{1,12}$/.test(id)){unmatched++;continue;}
            const start=(key(row.shift_text).match(/\b\d{1,2}:\d{2}/)||[])[0]||key(row.shift_text)||key(row.booking_code);
            if(!key(row.work_date)||!start){unmatched++;continue;}
            const identity=[row.work_date,id,key(row.warehouse).toUpperCase(),start].join('|');
            if(seen.has(identity))continue;seen.add(identity);
            const item=result.get(id)||{courierId:id,courierName:found?.name||key(row.courier_name),bookingCount:0};item.bookingCount++;result.set(id,item);
          }
          return jsonResponse({couriers:[...result.values()],unmatched,fetchedAt:new Date().toISOString(),warehouse:query.warehouse});
        }catch(error){return jsonResponse({error:'A MűszakPro-foglalások nem tölthetők be.'},503);}
      }
      if(query.type==='detail'){
        try{
          const sources={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
          const rows=await supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_performance_detail',{courier_id:'eq.'+query.courier,warehouse_id:'eq.'+query.warehouse,dsp_id:'eq.8',requested_date:'lte.'+query.to,select:'requested_date,response_json,fetched_at',order:'requested_date.desc,fetched_at.desc',limit:1});
          if(!rows.length)return jsonResponse({error:'Ehhez a futárhoz és időszakhoz még nincs mentett kategorizálás.'},404);
          const {projectPerformance}=await import('./courier-performance.mjs');
          return jsonResponse({...projectPerformance('detail',rows[0].response_json),requestedDate:rows[0].requested_date,fetchedAt:rows[0].fetched_at,source:'database'});
        }catch(error){return jsonResponse({error:'A mentett kategorizálás nem érhető el.'},503);}
      }
      if(query.type==='summary'){
        try{
          const sources={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
          const snapshots=await supabaseFetch(sources,PUBLIC_SCHEMA,'raw_jitt_invoice_perf_bud'+query.warehouse,{date_from:'eq.'+query.from,date_to:'eq.'+query.to,dsp_id:'eq.8',dsp_code:'eq.JIT',source_name:'eq.courier_hub_performance_couriers',status_code:'eq.200',select:'response_json,fetched_at',order:'fetched_at.desc',limit:1});
          const snapshot=snapshots[0];if(snapshot&&Array.isArray(snapshot.response_json?.couriers)&&snapshot.response_json.couriers.length){
            const {projectPerformance}=await import('./courier-performance.mjs');return jsonResponse({...projectPerformance('summary',snapshot.response_json),fetchedAt:new Date().toISOString(),sourceUpdatedAt:snapshot.fetched_at,warehouse:query.warehouse,source:'courier_hub_snapshot'});
          }
        }catch(error){ /* Try an exact upstream snapshot below. */ }
        try{
          const candidates=await courier360SharedHeaders(env),cookie=key(env.COURIER_HUB_COOKIE),authorization=key(env.COURIER_HUB_AUTHORIZATION);
          if(cookie||authorization)candidates.push({...(cookie?{cookie}:{}),...(authorization?{authorization}:{})});
          for(const headers of candidates){
            let response;try{response=await fetch(query.url,{headers:{accept:'application/json',...headers},redirect:'error',signal:AbortSignal.timeout(15000)});}catch{continue;}
            if(!response.ok)continue;
            const payload=await response.json();if(!Array.isArray(payload?.couriers)||!payload.couriers.length||payload.dateFrom!==query.from||payload.dateTo!==query.to)continue;
            const {projectPerformance}=await import('./courier-performance.mjs');const projected=projectPerformance('summary',payload),now=new Date().toISOString();
            const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY),base=cleanEnv(env.SUPABASE_URL);if(!service||!base)throw Error('Missing storage credentials');
            const destination=new URL(base+'/rest/v1/raw_jitt_invoice_perf_bud'+query.warehouse);destination.searchParams.set('on_conflict','source_name,dsp_code,dsp_id,warehouse_id,date_from,date_to');
            const record={source_name:'courier_hub_performance_couriers',dsp_code:'JIT',dsp_id:8,warehouse_id:Number(query.warehouse),warehouse_code:'BUD'+query.warehouse,date_from:query.from,date_to:query.to,request_url:query.url,status_code:200,response_json:payload,fetched_at:now,updated_at:now,fetch_batch_id:crypto.randomUUID()};
            const saved=await fetch(destination,{method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(record)});
            if(!saved.ok)throw Error('Snapshot storage failed');
            return jsonResponse({...projected,fetchedAt:now,sourceUpdatedAt:now,warehouse:query.warehouse,source:'courier_hub_snapshot'});
          }
        }catch(error){ /* Preserve existing data; do not claim approximate counts are exact. */ }
        return jsonResponse({error:'Ehhez az időszakhoz nincs pontosan egyező Hub-összesítő az adatbázisban, és most nem sikerült frissíteni.'},503);
      }
      try{
        const sources={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
        const range={work_date:'gte.'+query.from,and:'(work_date.lte.'+query.to+')',warehouse_id:'eq.'+query.warehouse,dsp_id:'eq.8',limit:50001};
        if(query.courier)range.courier_id='eq.'+query.courier;
        const tasks=[];
        if(query.type!=='shifts')tasks.push(supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_route_statistics',{...range,order:'work_date.asc,route_id.asc',select:'courier_id,courier_name,route_id,work_date,orders,stops,late_stop_count,vehicle_plate,departed_at,returned_at,updated_at'}));else tasks.push(Promise.resolve([]));
        if(query.type!=='routes')tasks.push(supabaseFetch(sources,PUBLIC_SCHEMA,'courier_shift_overview',{...range,order:'work_date.asc,shift_key.asc',select:'courier_id,courier_name,work_date,shift_start,shift_end,actual_start_at,evaluation,raw_shift,updated_at'}));else tasks.push(Promise.resolve([]));
        if(query.type==='routes')tasks.push(supabaseFetch(sources,PUBLIC_SCHEMA,'courier_hub_performance_routes',{...range,order:'work_date.asc,route_id.asc',select:'route_id,work_date,raw_route'}));else tasks.push(Promise.resolve([]));
        const [routes,shifts,performanceRoutes]=await Promise.all(tasks);if(routes.length>50000||shifts.length>50000||performanceRoutes.length>50000)throw Error('Túl sok adat: válassz rövidebb időszakot.');
        const {databasePerformance}=await import('./courier-performance-db.mjs');return jsonResponse(databasePerformance(query,routes,shifts,performanceRoutes));
      }catch(error){return jsonResponse({error:'Az adatbázisból nem sikerült betölteni a statisztikát.'},503);}
    }

    if (url.pathname === '/api/jobs') {
      if (!['GET', 'POST'].includes(request.method)) return jsonResponse({ error: 'Csak GET vagy POST kérés támogatott.' }, 405);
      const access = await requireDashboardUser(request, env);
      if (access.error) return access.error;
      const teamlead=isHubTeamLead(access.user);
      if(teamlead&&url.search&&(!url.searchParams.has('job')||!url.searchParams.has('run')||[...url.searchParams.keys()].some(k=>!['job','run'].includes(k))))return jsonResponse({error:'A részletes jobnaplóhoz nincs jogosultság.'},403);
      try {
        const { jobsRequest } = await import('./functions/jobs-api.mjs');
        return await jobsRequest(request, url, env, jsonResponse, {teamlead});
      } catch {
        return jsonResponse({ error: 'A Jobok felület most nem érhető el.' }, 502);
      }
    }

    if(url.pathname==='/api/courier360-salary-advance'){
      if(!['GET','POST'].includes(request.method))return jsonResponse({error:'Csak GET vagy POST kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      try{return await courier360SalaryAdvance(request,env,access.user);}
      catch{return jsonResponse({error:'A fizetési előleg adatai most nem érhetők el.'},502);}
    }

    if (['/api/courier360-payment-close','/api/courier360-payment-reopen','/api/courier360-workflow-return','/api/courier360-bank-account','/api/courier360-complaint'].includes(url.pathname)) {
      if(request.method!=='POST')return jsonResponse({error:'Use POST.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      try{return url.pathname.endsWith('workflow-return')?await courier360ReturnWorkflow(request,env,access.user):url.pathname.endsWith('payment-reopen')?await courier360ReopenPayment(request,env,access.user):url.pathname.endsWith('complaint')?await courier360ComplaintAction(request,env,access.user,executionContext):url.pathname.endsWith('bank-account')?await courier360SaveBankAccount(request,env,access.user):await courier360ClosePayment(request,env,access.user)}
      catch{return jsonResponse({error:'A művelet nem menthető. Frissítsd az adatokat és ellenőrizd a források elérhetőségét.'},500)}
    }

    if(url.pathname==='/api/courier360-finance-correction'){
      if(request.method!=='POST')return jsonResponse({error:'Use POST.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      try{return await courier360SaveFinanceCorrection(request,env,access.user)}
      catch{return jsonResponse({error:'A korrekció nem menthető.'},502)}
    }

    if(url.pathname==='/api/courier360-finance-details'){
      if(request.method!=='GET')return jsonResponse({error:'Use GET.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      try{return await courier360FinanceDetails(url,env)}
      catch{return jsonResponse({error:'A pénzügyi részletek most nem érhetők el.'},502)}
    }

    if(url.pathname==='/api/monthly-financial-refresh'){
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      if(!['admin','superadmin'].includes(key(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      if(!['POST','GET'].includes(request.method))return jsonResponse({error:'Érvénytelen művelet.'},405);
      if(request.method==='POST'&&request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
      const month=url.searchParams.get('month')||'';
      const requestId=url.searchParams.get('requestId');
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||
        (requestId&&!new RegExp('^'+month+'-[a-f0-9-]{36}$').test(requestId))||
        (request.method==='GET'&&!requestId))return jsonResponse({error:'Érvénytelen frissítési kérés.'},400);
      try{
        const {monthlyFinanceRefresh}=await import('./functions/jobs-api.mjs');
        return jsonResponse(await monthlyFinanceRefresh(env,month,request.method==='GET'?requestId:null));
      }catch{return jsonResponse({error:'A forrásfrissítés most nem indítható vagy ellenőrizhető.'},502);}
    }

    if(url.pathname==='/api/hub/billingo-template-invoice'){
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      if(!['GET','POST'].includes(request.method))return jsonResponse({error:'Nem támogatott művelet.'},405);
      if(request.method==='POST'&&request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
      const data=request.method==='POST'?await request.json().catch(()=>null):Object.fromEntries(url.searchParams);
      const courier=String(data?.courier||''),month=String(data?.month||'');
      if(!/^\d{1,12}$/.test(courier)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvénytelen futár vagy hónap.'},422);
      try{
        const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
        const [profile]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+courier,select:'courier_id,company_name,company_address,tax_number',limit:1});
        const tax=String(profile?.tax_number||'').replace(/\D/g,'');
        const {getHubCompanyKey,billingRequest}=await import('./hub-billingo.mjs');
        const apiKey=await getHubCompanyKey(env);
        if(['downloadIssued','retryArchive','allowNewInvoice'].includes(data.action)){
          const templateId=String(data.templateId||'');
          if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(templateId))return jsonResponse({error:'Érvénytelen sablonazonosító.'},422);
          if(data.action==='downloadIssued'&&request.method!=='GET'||data.action!=='downloadIssued'&&request.method!=='POST')return jsonResponse({error:'Nem támogatott művelet.'},405);
          const historical=data.action==='downloadIssued'&&String(data.historical||'')==='1';
          const requestedDocument=Number(data.documentId||0);
          if(historical&&(!Number.isSafeInteger(requestedDocument)||requestedDocument<=0))return jsonResponse({error:'Érvénytelen számlaazonosító.'},422);
          const [record]=await supabaseFetch(source,PUBLIC_SCHEMA,historical?'hub_billingo_issuance_history':'hub_billingo_issuance',{courier_id:'eq.'+courier,period_start:'eq.'+month+'-01',template_id:'eq.'+templateId,...(historical?{billingo_document_id:'eq.'+requestedDocument}:{}),select:'state,billingo_document_id',limit:1});
          const documentId=Number(record?.billingo_document_id);
          if(!record||!['issued','archived'].includes(record.state)||!Number.isSafeInteger(documentId)||documentId<=0)return jsonResponse({error:'Ehhez a sablonhoz nincs igazolt Billingo-számla.'},404);
          const {createBillingoAdapters,archiveIssued}=await import('./hub-billingo-issue.mjs');
          const adapters=createBillingoAdapters({base:cleanEnv(env.SUPABASE_URL),service:cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY),apiKey,actor:String(access.user.username||'Hub').slice(0,100)});
          const issueKey={courier,month,templateId};
          if(data.action==='allowNewInvoice'){
            if(Number(data.documentId)!==documentId)return jsonResponse({error:'A számla időközben megváltozott; frissítsd az ablakot.'},409);
            const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY),base=cleanEnv(env.SUPABASE_URL);
            const response=await fetch(base+'/rest/v1/rpc/hub_billingo_allow_new_invoice',{method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'content-type':'application/json'},body:JSON.stringify({p_courier:courier,p_period:month+'-01',p_template:templateId,p_document:documentId,p_actor:String(access.user.username||'Hub').slice(0,100)})});
            if(!response.ok)return jsonResponse({error:'Az új számla előkészítése nem sikerült. Ellenőrizd az adatbázis-migrációt.'},503);
            if(await response.json()!==true)return jsonResponse({error:'A számla időközben megváltozott; frissítsd az ablakot.'},409);
            return jsonResponse({ok:true});
          }
          if(data.action==='retryArchive'){
            const result=await archiveIssued({...adapters,key:issueKey,documentId,context:{invoiceType:data.invoiceType==='device'?'device':'expense'}});
            return jsonResponse(result.state==='archived'?result:{...result,error:result.message},result.state==='archived'?200:502);
          }
          const pdf=await adapters.billingo.download(documentId),bytes=new Uint8Array(pdf);
          if(bytes.length<5||bytes.length>10*1024*1024||String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')return jsonResponse({error:'A Billingo nem olvasható PDF-et adott vissza.'},502);
          return new Response(pdf,{headers:{'content-type':'application/pdf','content-disposition':`inline; filename="billingo-${documentId}.pdf"`,'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
        }
        if(tax.length!==11)return jsonResponse({error:'A futár profiljában teljes adószám szükséges.'},422);
        const [blocksResult,issuances,history]=await Promise.all([
          billingRequest('/document-blocks',apiKey),
          supabaseFetch(source,PUBLIC_SCHEMA,'hub_billingo_issuance',{courier_id:'eq.'+courier,period_start:'eq.'+month+'-01',select:'template_id,state,billingo_document_id',limit:100}),
          supabaseFetch(source,PUBLIC_SCHEMA,'hub_billingo_issuance_history',{courier_id:'eq.'+courier,period_start:'eq.'+month+'-01',select:'template_id,state,billingo_document_id',order:'archived_at.desc',limit:100}).catch(()=>null)
        ]);
        const rows=value=>Array.isArray(value)?value:Array.isArray(value?.data)?value.data:[];
        const {findBillingoPartners}=await import('./hub-billingo-partner.mjs');
        const blocks=rows(blocksResult),partners=await findBillingoPartners({request:billingRequest,apiKey,taxNumber:tax,companyName:profile.company_name,documentIds:[...issuances,...(history||[])].map(row=>row.billingo_document_id)});
        if(request.method==='GET'){
          const records=[...issuances,...(history||[]).map(row=>({...row,historical:true}))];
          let numbered=records,invoiceNumbersAvailable=true;
          try { const {resolveInvoiceNumbers}=await import('./hub-billingo-invoice-numbers.mjs');numbered=await resolveInvoiceNumbers(records,billingRequest,apiKey); }
          catch { invoiceNumbersAvailable=false; }
          return jsonResponse({blocks,partners,profile,historyAvailable:history!==null,invoiceNumbersAvailable,issuances:numbered});
        }
        if(data.action==='createPartner'){
          if(partners.length)return jsonResponse({error:'Ehhez az adószámhoz már található Billingo-partner; frissítsd a listát.'},409);
          const {partnerFromCourier}=await import('./hub-billingo-partner.mjs');
          let payload;try{payload=partnerFromCourier(profile,data.address);}catch(error){return jsonResponse({error:error.message},422);}
          let response;
          try{response=await fetch('https://api.billingo.hu/v3/partners',{method:'POST',redirect:'manual',headers:{'X-API-KEY':apiKey,'content-type':'application/json',accept:'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});}
          catch{return jsonResponse({error:'A partner létrehozásának eredménye nem igazolható. Ellenőrizd a Billingóban, mielőtt újra próbálod.'},503);}
          if(!response.ok)return jsonResponse({error:`A Billingo-partner nem hozható létre (HTTP ${response.status}).`},response.status>=500?502:response.status);
          const created=await response.json().catch(()=>null);
          if(!Number.isSafeInteger(Number(created?.id))||Number(created.id)<=0||String(created.taxcode||'').replace(/\D/g,'').slice(0,8)!==tax.slice(0,8))return jsonResponse({error:'A partner létrehozásának eredménye nem igazolható. Ellenőrizd a Billingóban.'},502);
          return jsonResponse({partner:{id:created.id,name:created.name,taxcode:created.taxcode}});
        }
        const templateId=String(data.templateId||''),snapshotId=String(data.snapshotId||'');
        if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(templateId)||!snapshotId)return jsonResponse({error:'Sablon és mentett elszámolás szükséges.'},422);
        const partnerId=Number(data.partnerId),blockId=Number(data.blockId);
        if(!Number.isSafeInteger(partnerId)||partnerId<=0)return jsonResponse({error:'Válassz érvényes Billingo-partnert.'},422);
        if(!Number.isSafeInteger(blockId)||!blocks.some(b=>Number(b.id)===blockId))return jsonResponse({error:'A kiválasztott Billingo-számlatömb nem érhető el. Frissítsd a kifizetési ablakot.'},422);
        const selectedPartner=await billingRequest('/partners/'+partnerId,apiKey);
        const {partnerMatchesCourier}=await import('./hub-billingo-partner.mjs');
        if(!partnerMatchesCourier(selectedPartner,partnerId,tax))return jsonResponse({error:'A kiválasztott Billingo-partner adószáma nem egyezik a futár adatlapjával.'},422);
        const [templates,snapshots]=await Promise.all([supabaseFetch(source,PUBLIC_SCHEMA,'hub_invoice_template',{id:'eq.'+templateId,select:'id,name,lines',limit:1}),loadLatestFinanceSnapshots(source,month+'-01',courier)]);
        if(!templates[0]||!snapshots[0]||snapshots[0].id!==snapshotId)return jsonResponse({error:'A sablon vagy a mentett elszámolás megváltozott; frissítsd az előnézetet.'},409);
        const {buildTemplateInvoice}=await import('./hub-billingo-expense.mjs');
        const document=buildTemplateInvoice({courierId:courier,month,template:templates[0],snapshot:snapshots[0],partnerId,blockId,fulfillmentDate:String(data.fulfillmentDate||''),dueDate:String(data.dueDate||''),paymentMethod:String(data.paymentMethod||''),vatByLine:data.vatByLine});
        const {issueTemplateInvoice,createBillingoAdapters}=await import('./hub-billingo-issue.mjs');
        const adapters=createBillingoAdapters({base:cleanEnv(env.SUPABASE_URL),service:cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY),apiKey,actor:String(access.user.username||'Hub').slice(0,100)});
        const result=await issueTemplateInvoice({...adapters,key:{courier,month,templateId},document,context:{snapshotId,invoiceType:data.invoiceType==='device'?'device':'expense'}});
        return jsonResponse(result.state==='archived'?result:{...result,error:result.message||'A számla állapota nem igazolható.'},result.state==='archived'?200:409);
      }catch(error){return jsonResponse({error:String(error?.message||'A Billingo-művelet nem sikerült.').slice(0,300)},error?.status||503);}
    }

    if(url.pathname==='/api/hub/invoice-templates'){
      if(!['GET','POST'].includes(request.method))return jsonResponse({error:'Nem támogatott művelet.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY),base=cleanEnv(env.SUPABASE_URL);
      if(!service||!base)return jsonResponse({error:'A sablontár nincs beállítva.'},503);
      if(request.method==='GET'){
        try{const rows=await supabaseFetch({...env,SUPABASE_READ_KEY:service},PUBLIC_SCHEMA,'hub_invoice_template',{select:'id,block_name,name,lines,updated_at',order:'block_name.asc,name.asc',limit:500});return jsonResponse({templates:rows});}
        catch{return jsonResponse({error:'A számlasablonok nem tölthetők be. Ellenőrizd a sablontár telepítését.'},503);}
      }
      if(request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
      if(Number(request.headers.get('content-length'))>65536)return jsonResponse({error:'A sablon túl nagy.'},413);
      const data=await request.json().catch(()=>null),name=String(data?.name||'').trim(),blockName=String(data?.blockName||'').trim(),lines=data?.lines;
      const keys=['vehicle_fee','device_fee','atm_effect','malus','salary_advance','reserve','insurance_fee','correction_deduction'];
      if(!blockName||blockName.length>120||!name||name.length>120||!Array.isArray(lines)||lines.length<1||lines.length>30||lines.some(line=>!line||typeof line.name!=='string'||!line.name.trim()||line.name.length>160||!Array.isArray(line.sources)||!line.sources.length||line.sources.some(source=>!keys.includes(source))))return jsonResponse({error:'Adj nevet a sablonnak és minden számlasornak, majd válassz hozzá tételeket.'},422);
      const all=lines.flatMap(line=>line.sources);if(new Set(all).size!==all.length)return jsonResponse({error:'Egy kiadási tétel csak egyszer szerepelhet a sablonban.'},422);
      const id=data.id?String(data.id):crypto.randomUUID();if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))return jsonResponse({error:'Érvénytelen sablonazonosító.'},422);
      const target=new URL(base+'/rest/v1/hub_invoice_template');target.searchParams.set('on_conflict','id');
      try{const response=await fetch(target,{method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({id,block_name:blockName,name,lines:lines.map(line=>({name:line.name.trim(),sources:line.sources})),updated_at:new Date().toISOString(),updated_by:String(access.user.username||'Hub').slice(0,100)})});
        if(!response.ok)return jsonResponse({error:'A számlasablon nem menthető. Ellenőrizd a sablontár telepítését.'},503);const rows=await response.json();return jsonResponse({template:rows[0]});
      }catch{return jsonResponse({error:'A számlasablon nem menthető.'},503);}
    }

    if(url.pathname==='/api/billingo-tax-check'){
      if(request.method!=='POST')return jsonResponse({error:'Nem támogatott kérés.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      if(request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérésforrás.'},403);
      const data=await request.json().catch(()=>null),taxNumber=String(data?.taxNumber||'').trim();
      const saveKey=data?.action==='saveCompanyKey',apiKey=saveKey?String(data?.apiKey||'').trim():'';
      if(data?.action==='checkCourier'){
        const courier=String(data.courier||'');
        if(!/^\d{1,12}$/.test(courier))return jsonResponse({error:'Érvénytelen futárazonosító.'},400);
        const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
        const [profile]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+courier,select:'courier_id,tax_number',limit:1});
        if(!profile)return jsonResponse({error:'A futár adatlapja nem található.'},404);
        const savedTax=String(profile.tax_number||'').trim();
        if(!/^(?:\d{8}|\d{11}|\d{8}-\d-\d{2})$/.test(savedTax))return jsonResponse({error:'Ments el egy érvényes formátumú adószámot az adatlapon.'},422);
        const {hubBillingoAction}=await import('./hub-billingo.mjs');
        const result=await hubBillingoAction(env,{action:'checkTax',taxNumber:savedTax});
        if(result.status!==200)return jsonResponse(result.body,result.status);
        const resultCode=result.body?.result?.result;
        const status=resultCode==='validation_ok'?'valid':resultCode==='invalid_tax_number'?'invalid':'unknown';
        if(status==='unknown')return jsonResponse({error:'A Billingo válasza alapján az adószám érvényessége nem állapítható meg.'},502);
        const [current]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+courier,select:'tax_number',limit:1});
        if(String(current?.tax_number||'').trim()!==savedTax)return jsonResponse({error:'Az adószám időközben megváltozott; indítsd újra az ellenőrzést.'},409);
        const checkedAt=new Date().toISOString(),service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
        const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_courier_tax_check');target.searchParams.set('on_conflict','courier_id');
        const saved=await fetch(target,{method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({courier_id:courier,tax_number:savedTax,status,checked_at:checkedAt})});
        if(!saved.ok)return jsonResponse({error:'Az ellenőrzés eredményét nem sikerült elmenteni.'},503);
        return jsonResponse({status,taxNumber:savedTax,checkedAt});
      }

      if(saveKey&&!/^[\x21-\x7e]{1,512}$/.test(apiKey))return jsonResponse({error:'Csak a Billingo API-kulcsot másold be, szóköz, sortörés és felirat nélkül.',diagnostics:{stage:'validation',code:'INVALID_API_KEY_FORMAT'}},400);
      if(!saveKey&&!/^(?:\d{8}|\d{11}|\d{8}-\d-\d{2})$/.test(taxNumber))return jsonResponse({error:'Adj meg egy 8 vagy 11 számjegyű magyar adószámot.'},400);
      const {hubBillingoAction}=await import('./hub-billingo.mjs');
      const result=await hubBillingoAction(env,{action:saveKey?'saveCompanyKey':'checkTax',apiKey,taxNumber});
      return jsonResponse(result.body,result.status);
    }

    if(url.pathname==='/api/courier360-settlement-status'){
      if(request.method!=='POST')return jsonResponse({error:'Nem támogatott kérés.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const data=await request.json().catch(()=>null);
      if(!/^\d+$/.test(data?.courierId||'')||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(data?.month||'')||!String(data?.note||'').trim())return jsonResponse({error:'Futár, hónap és indok szükséges.'},400);
      const payload=JSON.stringify({data,actor:access.user.username,role:access.user.role,expires:Math.floor(Date.now()/1000)+60});
      try{
        const encoder=new TextEncoder(),key=await crypto.subtle.importKey('raw',encoder.encode('jitthub-status-v1:'+cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
        const signature=base64UrlEncode(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(payload))));
        const response=await fetch(new URL('/api/internal/hub-settlement-status',cleanEnv(env.PWA_API_URL||'https://futar.jitt.hu')),{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-jitt-status-signature':signature},body:payload});
        const result=await response.json();return response.ok?jsonResponse(result):jsonResponse({error:typeof result.detail==='string'?result.detail:'A státuszváltás nem sikerült.'},response.status);
      }catch{return jsonResponse({error:'A státuszváltó szolgáltatás nem érhető el.'},503);}
    }

    if(['/api/courier360-tig.pdf','/api/courier360-settlement-quality'].includes(url.pathname)){
      if(request.method!=='GET')return jsonResponse({error:'GET kérés szükséges.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const data={action:url.pathname.endsWith('.pdf')?'tig_pdf':'settlement_quality',courierId:url.searchParams.get('courierId'),month:url.searchParams.get('month'),snapshotId:url.searchParams.get('snapshotId'),card:url.searchParams.get('card')};
      if(!/^\d{1,12}$/.test(data.courierId||'')||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(data.month||'')||(data.action==='tig_pdf'||data.snapshotId)&&! /^[0-9a-f-]{36}$/i.test(data.snapshotId||''))return jsonResponse({error:'Érvénytelen pénzügyi azonosító.'},422);
      try{return await forwardHubFinanceWorkflow(env,access.user,data);}catch{return jsonResponse({error:'A TIG letöltése most nem érhető el.'},503);}
    }
    if(url.pathname==='/api/courier360-expense-invoices'){
      if(!['GET','POST'].includes(request.method))return jsonResponse({error:'Nem támogatott művelet.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      if(request.method==='POST'&&!['admin','superadmin'].includes(key(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      try{return await hubExpenseInvoices(request,env,access.user);}
      catch{return jsonResponse({error:'A Hub számlatára nem érhető el.'},502);}
    }
    if(url.pathname==='/api/courier360-finance-workflow'){
      if(request.method!=='POST')return jsonResponse({error:'POST kérés szükséges.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      try{return await hubFinanceWorkflow(request,env,access.user);}catch(error){console.error('Hub finance workflow failed',error.name,error.message);return jsonResponse({error:'A Hub pénzügyi kérése hibával leállt. Hibakód: '+(error.name||'UnknownError')+'. '+(/^[a-zA-Z0-9_ .:-]{1,160}$/.test(error.message||'')?error.message:'Ellenőrizd a Worker naplóját.')},503);}
    }
    if(url.pathname==='/api/hub-finance-workbench'){
      if(!['GET','POST'].includes(request.method))return jsonResponse({error:'Nem támogatott művelet.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      try{return await hubFinanceWorkbench(request,env,access.user);}catch(error){return jsonResponse({error:error.message},409);}
    }

    if(url.pathname==='/api/courier360-finance-forecast'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(key(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const month=url.searchParams.get('month')||'',courier=url.searchParams.get('courier')||'';
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||!/^\d{1,12}$/.test(courier))return jsonResponse({error:'Érvénytelen hónap vagy futár.'},400);
      try{
        const source=await (await monthlyFinancialOverview(env,month,true,'api',courier)).json();
        const row=source.rows.find(item=>String(item.courierId)===courier)||null;
        const {calculateFinanceForecast}=await import('./hub-finance-forecast.mjs');
        const {financeForecastDailySyncStatus}=await import('./functions/jobs-api.mjs');
        const sync=await financeForecastDailySyncStatus(env);
        return jsonResponse({month,courier,source:'API-szinkron',updatedAt:source.updatedAt,sync,row,...calculateFinanceForecast({row,month,updatedAt:source.updatedAt})});
      }catch(error){console.warn('Finance forecast failed',error.name);return jsonResponse({error:'Az előrejelzés pénzügyi forrásai most nem érhetők el.'},503);}
    }

    if(url.pathname==='/api/pwa-finance-preview'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasás támogatott.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const month=url.searchParams.get('month')||'',courier=url.searchParams.get('courier')||'';
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||!/^\d+$/.test(courier))return jsonResponse({error:'Érvénytelen hónap vagy futár.'},400);
      try{
        const sourceEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
        let config;try{config=await hubPwaFinanceSource(env,month,courier);}catch{config={source:month>='2026-11'?'excel':'devtest',phase:'hidden'};}
        if(config.source!=='devtest'){
          const result=await (await monthlyFinancialOverview(env,month,true,config.source,courier)).json();
          return jsonResponse({...config,excelFileName:result.excelFileName,excelSessionId:result.excelSessionId,row:result.rows.find(row=>String(row.courierId)===courier)||null});
        }
        const [snapshot]=await loadLatestFinanceSnapshots(sourceEnv,month+'-01',courier);
        if(!snapshot)return jsonResponse({...config,row:null});
        if(snapshot.metadata?.hub_row)return jsonResponse({...config,row:snapshot.metadata.hub_row});
        const values=Object.fromEntries(snapshot.items.filter(row=>row.section==='finance').map(row=>[row.item_key,Number(row.amount_value)]));
        const row={source:'DevTest',courierId:courier,courierName:snapshot.courier_name,items:[],bonus:values.manual_bonus||0,malus:Math.abs(values.manual_malus||0),correctionIncomeHuf:values.correction_income||0,correctionDeductionHuf:Math.abs(values.correction_deduction||0)};
        for(const [field,item]of Object.entries({baseFeeHuf:'base',tipHuf:'tip',delayBonusHuf:'delay_bonus',complianceBonusHuf:'compliance_bonus',extraBonusHuf:'address_bonus_kifli',customerRatingBonusHuf:'customer_rating',finalAmountHuf:'payable',loyaltyBonusHuf:'loyalty_bonus'}))row[field]=values[item]??null;
        for(const [field,item]of Object.entries({vehicleUsageFeeHuf:'vehicle_fee',deviceFeeHuf:'device_fee',activeAdvanceHuf:'salary_advance'}))row[field]=values[item]==null?null:Math.abs(values[item]);
        row.atmEffectHuf=values.atm_effect??null;row.total=values.routes;
        return jsonResponse({...config,row});
      }catch(error){return jsonResponse({error:error.message||'Az elszámolás nem tölthető be.'},503);}
    }

    if(url.pathname==='/api/hub-finance-couriers'){
      if(request.method!=='GET')return jsonResponse({error:'Csak GET kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const month=url.searchParams.get('month')||'',source=url.searchParams.get('source')||'';
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||!['excel','api'].includes(source))return jsonResponse({error:'Érvénytelen hónap vagy forrás.'},400);
      try{
        return jsonResponse({couriers:await hubFinanceEligibleCouriers(env,month,source)});
      }catch(error){return jsonResponse({error:error.message||'A túrával rendelkező futárok nem tölthetők be.'},503);}
    }

    if(url.pathname==='/api/hub-finance-prepare'){
      if(request.method!=='POST')return jsonResponse({error:'Csak POST kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase())||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const body=await request.json().catch(()=>null);
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(body?.month||'')||!/^\d{1,12}$/.test(body?.courier||'')||!['excel','api'].includes(body?.source))return jsonResponse({error:'Érvénytelen hónap, futár vagy forrás.'},400);
      try{return jsonResponse(await prepareHubFinanceSnapshot(env,body.month,body.source,body.courier,access.user.username));}
      catch(error){return jsonResponse({error:error.message||'A snapshot mentése nem sikerült.'},503);}
    }

    if(url.pathname==='/api/pwa-finance-source'){
      if(!['GET','POST'].includes(request.method))return jsonResponse({error:'Nem támogatott kérés.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const body=request.method==='POST'?await request.json().catch(()=>null):null;
      const month=body?.month||url.searchParams.get('month')||'';
      const courier=body?.courier||url.searchParams.get('courier')||null;
      if(courier&&!/^\d+$/.test(courier))return jsonResponse({error:'Érvénytelen futár.'},400);
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvénytelen hónap.'},400);
      try{
        let publication=null;
        if(body){
          if(!['hidden','original','settlement_only','settlement_and_tig'].includes(body.phase)||!['excel','api','devtest'].includes(body.source))return jsonResponse({error:'Érvénytelen forrás.'},400);
          publication=await saveHubFinancePublication(env,month,body.source,body.phase,access.user.username,false,courier);
        }
        return jsonResponse({month,...await hubPwaFinanceSource(env,month,courier),...(publication?{publication}:{})});
      }catch(error){return jsonResponse({error:error.message||'A snapshotok publikálása nem sikerült.'},503);}
    }

    if (url.pathname === '/api/monthly-financial-overview') {
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const month=url.searchParams.get('month')||'';
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvénytelen hónap.'},400);
      const selectedSource=url.searchParams.get('source')||'api';
      if(!['api','excel','both'].includes(selectedSource))return jsonResponse({error:'Érvénytelen adatforrás.'},400);
      const courier=url.searchParams.get('courier')||null;
      if(courier&&!/^\d+$/.test(courier))return jsonResponse({error:'Érvénytelen futár.'},400);
      try{return await monthlyFinancialOverview(env,month,url.searchParams.get('view')==='couriers',selectedSource,courier)}
      catch(error){
        const sourceError=/^(?:public|settlement)\.([a-z0-9_]+): HTTP (\d{3})\b/.exec(error?.message||'');
        console.warn('Monthly financial overview failed',month,sourceError?.[1]||error?.name||'Error',sourceError?.[2]||'');
        return jsonResponse({error:'A havi pénzügyi adatok most nem érhetők el.'},502);
      }
    }

    if(url.pathname==='/api/hub-courier-email'){
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(key(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      if(request.method==='GET'){
        const id=key(url.searchParams.get('courier'));if(!/^\d{1,12}$/.test(id))return jsonResponse({error:'Hibás futárazonosító.'},422);
        try{const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
          const [rows,profiles]=await Promise.all([
            supabaseFetch(source,SETTLEMENT_SCHEMA,'hub_courier_email_outbox',{courier_id:'eq.'+id,select:'id,template_key,state,created_at,finished_at,error_type',order:'created_at.desc',limit:20}),
            supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+id,select:'email,billing_email',limit:1})]);
          return jsonResponse({rows,recipient:key(profiles[0]?.email||profiles[0]?.billing_email)});
        }catch{return jsonResponse({error:'Az e-mail napló nem tölthető be.'},503);}
      }
      if(request.method!=='POST'||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérés.'},403);
      const d=await request.json().catch(()=>null),id=key(d?.courierId),subject=key(d?.subject),body=String(d?.body||'').trim();
      if(!/^\d{1,12}$/.test(id)||! /^[0-9a-f-]{36}$/i.test(key(d?.batch))||!subject||subject.length>200||/[\r\n]/.test(subject)||!body||body.length>20000)return jsonResponse({error:'Érvényes futár, tárgy és szöveg szükséges.'},422);
      try{
        const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
        const [profile]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+id,select:'courier_id,courier_name,email,billing_email',limit:1});
        if(!profile||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key(profile.email||profile.billing_email)))return jsonResponse({error:'A futárhoz nincs érvényes e-mail-cím.'},422);
        const queued=await hubFinanceRpc(env,'hub_enqueue_status_emails',{p_batch:d.batch,p_actor:access.user.username,p_template:'free_text',p_rows:[{courier_id:id,courier_name:key(profile.courier_name),variables:{custom_subject:subject,custom_body:body}}]});
        return jsonResponse({ok:true,queued});
      }catch(error){console.error('Hub courier email queue failed',error.name);return jsonResponse({error:'Az e-mail sorba állítása nem sikerült.'},503);}
    }

    if(url.pathname==='/api/hub-status-email'){
      if(request.method!=='POST'||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérés.'},403);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(key(access.user.role).toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const data=await request.json().catch(()=>null),month=key(data?.month),status=key(data?.status),ids=data?.courierIds;
      const templates={'Elszámolásra vár':'status_settlement_missing','Elszámolás elfogadásra vár':'status_settlement_acceptance_waiting','Elszámolás elfogadására vár':'status_settlement_acceptance_waiting','Teljesítés-összesítő elfogadására vár':'status_tig_acceptance_waiting','Teljesítés-összesítőre vár':'status_tig_missing','Teljesítés-összesítő áttekintésre vár':'status_tig_acceptance_waiting','Számlafeltöltésre vár':'status_invoice_upload_waiting','Számlaellenőrzésre vár':'status_invoice_check_waiting','Reklamáció':'status_complaint_open','Bejelentések':'status_complaint_open','Kifizetésre vár':'status_payment_waiting','Kifizetve':'status_paid','Új fizetés előleg':'status_salary_advance_open','Kifizetésre vár (Fizetés előleg)':'status_payment_waiting','Kifizetve (Fizetés előleg)':'status_paid'};
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||!templates[status]||!Array.isArray(ids)||ids.length<1||ids.length>500||!ids.every(id=>/^\d{1,12}$/.test(id))||new Set(ids).size!==ids.length||! /^[0-9a-f-]{36}$/i.test(key(data.batch)))return jsonResponse({error:'Érvénytelen státusz vagy címzettlista.'},422);
      try{
        const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
        const live=await supabaseFetch(source,SETTLEMENT_SCHEMA,'vw_admin_settlement_dashboard_fast',{period_start:'eq.'+month+'-01',courier_id:'in.('+ids.join(',')+')',select:'courier_id,courier_name,dashboard_status_label,payable_huf',limit:500});
        if(live.length!==ids.length||live.some(row=>key(row.dashboard_status_label)!==status))return jsonResponse({error:'A címzettek státusza időközben változott. Frissítsd a listát.'},409);
        const profiles=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'in.('+ids.join(',')+')',select:'courier_id,email,billing_email',limit:500});
        const valid=new Set(profiles.filter(p=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key(p.email||p.billing_email))).map(p=>key(p.courier_id)));
        const rows=live.filter(row=>valid.has(key(row.courier_id))).map(row=>({courier_id:key(row.courier_id),courier_name:key(row.courier_name),variables:{month,amount_huf:row.payable_huf==null?'':new Intl.NumberFormat('hu-HU').format(row.payable_huf)+' Ft',status_note:status}}));
        if(!rows.length)return jsonResponse({error:'A kiválasztott futárokhoz nincs érvényes e-mail-cím.'},422);
        const queued=await hubFinanceRpc(env,'hub_enqueue_status_emails',{p_batch:data.batch,p_actor:access.user.username,p_template:templates[status],p_rows:rows});
        return jsonResponse({ok:true,queued,missing:ids.length-rows.length});
      }catch(error){console.error('Hub status email queue failed',error.name);return jsonResponse({error:'Az e-mailek sorba állítása nem sikerült.'},503);}
    }

    if (url.pathname === '/api/month-workflow-gate') {
      if(request.method!=='POST')return jsonResponse({error:'Nem támogatott kérés.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role||'').toLowerCase())||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const data=await request.json().catch(()=>null),month=String(data?.month||''),keys={summary:'manual_gate_summary',invoice_manage:'manual_gate_invoice_manage',invoice_upload:'manual_gate_invoice_upload'};
      if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||!Object.hasOwn(keys,data?.stage)||typeof data?.locked!=='boolean')return jsonResponse({error:'Érvénytelen hónap vagy folyamatlépés.'},400);
      let until=null;
      if(data.locked&&data.unlockAt){
        if(typeof data.unlockAt!=='string'||!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(data.unlockAt)||!Number.isFinite(Date.parse(data.unlockAt))||new Date(data.unlockAt).toISOString()!==data.unlockAt||Date.parse(data.unlockAt)<=Date.now())return jsonResponse({error:'A feloldás időpontja legyen a jövőben.'},400);
        until=data.unlockAt;
      }
      if(data.locked){
        try{
          const pwaUrl=new URL('/api/health',cleanEnv(env.PWA_API_URL||'https://futar.jitt.hu'));
          if(pwaUrl.protocol!=='https:')return jsonResponse({error:'A PWA ellenőrzéséhez HTTPS-cím szükséges.'},503);
          const health=await fetch(pwaUrl,{headers:{'cache-control':'no-cache'},signal:AbortSignal.timeout(8000)}),info=health.ok?await health.json():null;
          if(info?.workflow_gates_version!==1)return jsonResponse({error:'A PWA háttérszolgáltatásán még nincs telepítve az időzített lakat. Próbáld újra a telepítés után.'},503);
        }catch{return jsonResponse({error:'A PWA lakatkezelése most nem ellenőrizhető; a zárolás nem történt meg.'},503);}
      }
      const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/peopleforce_card_statuses');target.searchParams.set('on_conflict','courier_id,document_month,action_key');
      const result=await fetch(target,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'content-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({courier_id:'__workflow_gate__',document_month:month+'-01',action_key:keys[data.stage],status:data.locked?'done':'open',status_note:JSON.stringify({unlockAt:until}),updated_by:access.user.username,updated_at:new Date().toISOString()})});
      return result.ok?jsonResponse({ok:true,locked:data.locked,unlockAt:until}):jsonResponse({error:'A folyamatlépés lakatját nem sikerült menteni.'},503);
    }
    if (url.pathname === '/api/courier-workflow-hold') {
      if(request.method!=='POST')return jsonResponse({error:'Nem támogatott kérés.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role||'').toLowerCase())||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const data=await request.json().catch(()=>null),month=String(data?.month||''),ids=Array.isArray(data?.couriers)?data.couriers:[data?.courier];
      const couriers=[...new Set(ids.map(id=>String(id||'')))];
      if(!couriers.length||couriers.length>500||couriers.some(id=>!/^\d{1,12}$/.test(id))||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||typeof data?.locked!=='boolean')return jsonResponse({error:'Érvénytelen futárlista vagy hónap.'},400);
      const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/peopleforce_card_statuses');target.searchParams.set('on_conflict','courier_id,document_month,action_key');
      const now=new Date().toISOString(),items=couriers.map(courier=>({courier_id:courier,document_month:month+'-01',action_key:'manual_process_hold',status:data.locked?'done':'open',status_note:data.locked?'Adminisztrátor által zárolva.':'Adminisztrátor által feloldva.',updated_by:access.user.username,updated_at:now}));
      const result=await fetch(target,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'content-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(items.length===1?items[0]:items)});
      return result.ok?jsonResponse({ok:true,locked:data.locked,count:couriers.length}):jsonResponse({error:'A folyamat zárolását nem sikerült menteni.'},503);
    }
    if(url.pathname==='/api/teamlead-daily'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!isHubTeamLead(access.user))return jsonResponse({error:'Teamlead jogosultság szükséges.'},403);
      const date=budapestDay(new Date()),source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
      const [roster,shifts,absences]=await Promise.allSettled([
        supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{select:'courier_id,courier_name,hub_profile_active',order:'courier_name.asc,courier_id.asc',limit:10000}),
        supabaseFetch(source,PUBLIC_SCHEMA,'vw_muszakpro_hub_shift_time_mismatch',{select:'courier_id,courier_name,warehouse_code,muszakpro_shift_start_time,hub_booking_shift_start_time,comparison_reason,comparison_status',work_date:'eq.'+date,comparison_status:'neq.PONTOS',order:'muszakpro_shift_start_time.asc,courier_id.asc',limit:10000}),
        dailyAbsences(source,date),
      ]);
      const section=result=>{if(result.status!=='fulfilled')return {error:'Az adatok nem tölthetők be.'};const rows=Array.isArray(result.value)?result.value:result.value?.rows;if(!Array.isArray(rows)||rows.length>=10000)return {error:'Az adatok nem érhetők el teljes egészükben.'};return {rows};};
      const rosterSafe=section(roster);if(rosterSafe.rows)rosterSafe.rows=rosterSafe.rows.map(row=>({courier_id:row.courier_id,courier_name:row.courier_name,hub_profile_active:row.hub_profile_active}));
      const shiftsSafe=section(shifts);if(shiftsSafe.rows)shiftsSafe.rows=shiftsSafe.rows.map(row=>({courier_id:row.courier_id,courier_name:row.courier_name,warehouse_code:row.warehouse_code,muszakpro_shift_start_time:row.muszakpro_shift_start_time,hub_booking_shift_start_time:row.hub_booking_shift_start_time,comparison_reason:row.comparison_reason,comparison_status:row.comparison_status}));
      const safe=section(absences);if(safe.rows)safe.rows=safe.rows.map(row=>({courier_id:row.courier_id,courier_name:row.courier_name,attendance:(row.attendance||[]).map(item=>({warehouse:item.warehouse,start:item.start,shift:item.shift})),hub:Object.fromEntries(['BUD1','BUD2'].filter(code=>Number.isFinite(Number(row.hub?.[code]))).map(code=>[code,Number(row.hub[code])]))}));
      if(absences.status==='fulfilled'&&absences.value?.note)safe.note=absences.value.note;
      return jsonResponse({date,generatedAt:new Date().toISOString(),roster:rosterSafe,shifts:shiftsSafe,absences:safe});
    }
    if (url.pathname === '/api/daily-tasks') {
      if (request.method !== 'GET') return jsonResponse({error: 'Csak olvasási kérés támogatott.'}, 405);
      const access = await requireDashboardUser(request, env);
      if (access.error) return access.error;
      const operational=url.searchParams.get('operationalMonth'), settlement=url.searchParams.get('settlementMonth');
      if ([operational,settlement].some(month => month !== null && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)))
        return jsonResponse({error:'Érvénytelen hónap.'},400);
      return dailyTasks(env, access.user, undefined, {operational,settlement});
    }

    if(invoiceWizardMethods.has(url.pathname)){
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      if(url.pathname==='/api/hub/invoice/customer-rating/excel'&&
        !['admin','superadmin'].includes(key(access.user.role).toLowerCase()))
        return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      return hubInvoiceWizard(request,url,env,access.user);
    }

    if (url.pathname === '/api/hub-quality') {
      if (request.method !== 'POST') return jsonResponse({error: 'Csak POST kérés támogatott.'}, 405);
      const access = await requireDashboardUser(request, env);
      if (access.error) return access.error;
      if (!['admin', 'superadmin', 'supercoordinator', 'teamlead'].includes(access.user.role.toLowerCase()) ||
          request.headers.get('origin') !== url.origin) {
        return jsonResponse({error: 'Reklamációkezelő jogosultság szükséges.'}, 403);
      }
      return hubQualityAction(request, env, access.user);
    }

    if (url.pathname === '/api/courier-reki') {
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      if(!['admin','superadmin','supercoordinator','teamlead'].includes(access.user.role.toLowerCase()))return jsonResponse({error:'Reklamációkezelő jogosultság szükséges.'},403);
      const month=url.searchParams.get('month')||'';
      if(!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvénytelen hónap.'},400);
      const start=month+'-01';
      const [year,number]=month.split('-').map(Number);
      const end=new Date(Date.UTC(year,number,1)).toISOString().slice(0,10);
      const qualityEnv={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
      try{
        const createdRange=`(created_at.gte.${budapestMidnightUtc(start)},created_at.lt.${budapestMidnightUtc(end)})`;
        const [cases,excel,couriers,alerts,shifts,notes,resolutions]=await Promise.all([
          supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'pwa_quality_complaints',{
            work_month:'eq.'+start,select:qualityCaseColumns,
            order:'created_at.desc,id.desc',limit:10000,
          }),
          supabaseFetch(qualityEnv,SETTLEMENT_SCHEMA,'route_delay_form_draft',{
            state:'eq.sent',and:`(work_date.gte.${start},work_date.lt.${end})`,
            select:'id,courier_id,courier_name,route_id,work_date,submitted_at,source_filename,source_row',order:'submitted_at.desc,id.desc',limit:10000,
          }),
          supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'courier_master',{select:'courier_id,courier_name',order:'courier_id.asc',limit:10000}),
          supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'courier_route_alerts',{
            select:'id,courier_id,courier_name,route_id,alert_type,message,status,created_at',
            alert_type:'in.(delay,bag_missing,problem)',and:createdRange,order:'created_at.desc,id.desc',limit:10000,
          }),
          supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'courier_shift_checkins',{
            select:'id,courier_id,courier_name,work_date,shift_name,event_type,created_at',event_type:'in.(shift_late,coordinator_shift_late)',
            and:`(work_date.gte.${start},work_date.lt.${end})`,order:'created_at.desc,id.desc',limit:10000,
          }),
          supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'pwa_courier_route_notes',{
            select:'id,courier_id,courier_name,route_id,work_date,note,updated_at,created_at',
            note:'neq.',and:`(work_date.gte.${start},work_date.lt.${end})`,order:'id.asc',limit:10000,
          }),
          supabaseFetch(qualityEnv,PUBLIC_SCHEMA,'peopleforce_card_statuses',{
            select:'action_key',document_month:'eq.'+start,status:'eq.done',
            action_key:'like.internal_complaint_assignment:duplicate-signal:*',order:'action_key.asc',limit:10000,
          }),
        ]);
        const linked=new Set(cases.flatMap(row=>(row.affected_items||[]).map(item=>`${item.signalKind}:${item.signalId}`)));
        const duplicates=new Set(resolutions.map(row=>row.action_key.split('duplicate-signal:')[1]));
        const signals=[...alerts.map(row=>({...row,kind:'route'})),...shifts.map(row=>({...row,kind:'shift'})),...notes.map(row=>({...row,kind:'note',message:row.note}))]
          .filter(row=>row.status!=='auto'&&!linked.has(row.kind+':'+row.id)&&!duplicates.has(row.kind+':'+row.id));
        return jsonResponse({cases,excel,couriers,signals});
      }catch{return jsonResponse({error:'A reklamációs lista most nem tölthető be.'},502);}
    }

    if (url.pathname === '/api/courier-finance-breakdown') {
      if (request.method !== 'GET') return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access = await requireDashboardUser(request,env);
      if (access.error) return access.error;
      try { return await courierFinanceBreakdown(request, env); }
      catch (error) { return jsonResponse({error:error.status === 400 ? error.message : 'A tételbontás nem tölthető be.'},error.status === 400 ? 400 : 500); }
    }

    if(url.pathname==='/api/hub-vehicle-day'){
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      const source={...env,SUPABASE_READ_KEY:cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY)||env.SUPABASE_READ_KEY};
      if(request.method==='GET'){
        const date=url.searchParams.get('date')||'';
        if(!/^20\d{2}-\d{2}-\d{2}$/.test(date)||new Date(date).toJSON()?.slice(0,10)!==date)return jsonResponse({error:'Érvénytelen nap.'},400);
        try{const {hubVehicleDay}=await import('./hub-vehicle-day.mjs');return jsonResponse(await hubVehicleDay(date,source,supabaseFetch));}
        catch(error){console.warn('Hub vehicle day failed',error?.message);return jsonResponse({error:'A Hub-autóbeosztás nem tölthető be. Ellenőrizd az adatbázis-migrációt és az adatforrásokat.'},503);}
      }
      if(request.method==='POST'){
        if(!cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY))return jsonResponse({error:'Az autóbeosztás mentése nincs beállítva.'},503);
        let body;try{body=await request.json()}catch{return jsonResponse({error:'Érvénytelen kérés.'},400)}
        const booking=key(body.bookingId),plate=key(body.plate).toUpperCase().replace(/[\s-]/g,'');
        if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(booking)||!/^(?:[A-Z]{3,4}[0-9]{3}|[A-Z]{2}[0-9]{5})$/.test(plate))return jsonResponse({error:'Válassz érvényes Hub-műszakot és autót.'},400);
        const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);
        try{const result=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/rpc/hub_assign_shift_vehicle',{method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'content-type':'application/json'},body:JSON.stringify({p_booking_id:booking,p_plate:plate,p_actor:key(access.user.username||access.user.email||'Hub')})});
          const payload=await result.text();if(!result.ok){
            if(payload.includes('VEHICLE_ALREADY_ASSIGNED'))return jsonResponse({error:'Az autó ebben az időszakban már másik műszakhoz van rendelve.'},409);
            if(payload.includes('SHIFT_NOT_ACTIVE'))return jsonResponse({error:'A Hub-műszak már nem aktív. Frissítsd az oldalt.'},409);
            if(payload.includes('SHIFT_TIME_MISSING'))return jsonResponse({error:'A Hub-műszak pontos időpontja hiányzik.'},409);
            if(payload.includes('VEHICLE_NOT_AVAILABLE'))return jsonResponse({error:'Az autó nem aktív vagy nem ehhez a raktárhoz tartozik.'},409);
            return jsonResponse({error:'Az autó mentése nem sikerült. Ellenőrizd az adatbázis-migrációt.'},503);
          }return jsonResponse(JSON.parse(payload));
        }catch{return jsonResponse({error:'Az autóbeosztás mentése nem érhető el.'},503)}
      }
      return jsonResponse({error:'Nem támogatott kérés.'},405);
    }

    if(url.pathname==='/api/vehicle-calendar'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const month=url.searchParams.get('month');
      if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month||'')||month==='9999-12')
        return jsonResponse({error:'Érvénytelen hónap.'},400);
      try{
        const {vehicleCalendar}=await import('./vehicle-calendar-api.mjs');
        const sources={...env,SUPABASE_READ_KEY:cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY)||env.SUPABASE_READ_KEY};
        return jsonResponse({days:await vehicleCalendar(month,sources,supabaseFetch)});
      }catch(error){
        console.warn('360 Car calendar request failed',error?.name||'Error');
        return jsonResponse({error:'A havi autóbeosztás most nem tölthető be.'},502);
      }
    }

    if(url.pathname==='/api/vehicle-condition'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const plate=(url.searchParams.get('plate')||'').trim().toUpperCase().replace(/[\s-]/g,'');
      if(!/^(?:[A-Z]{3,4}[0-9]{3}|[A-Z]{2}[0-9]{5})$/.test(plate))
        return jsonResponse({error:'Érvénytelen rendszám.'},400);
      try{
        const {vehicleCondition}=await import('./vehicle-calendar-api.mjs');
        const sources={...env,SUPABASE_READ_KEY:cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY)||env.SUPABASE_READ_KEY};
        return jsonResponse(await vehicleCondition(plate,sources,supabaseFetch));
      }catch(error){
        console.warn('360 Car condition request failed',error?.name||'Error');
        return jsonResponse({error:'Az autó állapota most nem tölthető be.'},502);
      }
    }

    if(url.pathname==='/api/vehicle-comparison'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const from=url.searchParams.get('from'),to=url.searchParams.get('to');
      const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&new Date(value).toJSON()?.slice(0,10)===value;
      if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>30*86400000)
        return jsonResponse({error:'Legfeljebb 31 napos dátumtartomány adható meg.'},400);
      try{
        const {vehicleComparison}=await import('./vehicle-comparison-api.mjs');
        const sources={...env,SUPABASE_READ_KEY:cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY)||env.SUPABASE_READ_KEY};
        return jsonResponse({rows:await vehicleComparison({from,to},sources,supabaseFetch)});
      }catch(error){
        const sourceError=String(error?.message||'').match(/^public\.([a-z_]+): HTTP (\d{3})/);
        if(sourceError)console.warn('360 Car source failed',sourceError[1],sourceError[2]);
        else console.warn('360 Car request failed',error?.name||'Error');
        return jsonResponse({error:'Az autóbeosztások és a túraautók most nem tölthetők be.'},502);
      }
    }

    if(url.pathname==='/api/courier360-adjustment-search'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const prefix='google_bonus_malus:1G58HK2dyefsIOOBEZIlI9gDuAiFCe4zKHNgPYg3OiXM:629006360:';
      const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
      const read=params=>supabaseFetch(source,SETTLEMENT_SCHEMA,'courier_settlement_adjustment',{
        select:'id,courier_id,source_key,adjustment_type,amount_huf,effective_date,note,created_at,updated_at,deleted_at,is_active',
        order:'effective_date.desc,created_at.desc,id.desc',...params,
      });
      const id=url.searchParams.get('id');
      const q=key(url.searchParams.get('q'));
      const normalized=q.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
      const type=url.searchParams.get('type');
      if(id?!/^[a-f0-9-]{36}$/i.test(id):q.length>100||(q&&!normalized))
        return jsonResponse({error:'Érvénytelen keresés.'},400);
      try{
        const format=row=>{
          const [, , ,transaction,name='']=row.source_key.split(':');
          return {...row,source_key:undefined,transaction,name:name.replace(/-/g,' ')};
        };
        if(id){
          const [current]=await read({id:'eq.'+id,source_key:'like.'+prefix+'*',limit:1});
          if(!current)return jsonResponse({error:'A tétel nem található.'},404);
          const transaction=current.source_key.split(':')[3];
          const versions=await read({courier_id:'eq.'+current.courier_id,source_key:'like.'+prefix+transaction+':*',order:'created_at.desc,id.desc',limit:100});
          return jsonResponse({item:format(current),versions:versions.map(format)});
        }
        const term=q.replace(/[^\p{L}\p{N} -]/gu,'').trim();
        const matches=normalized
          ? /^(s|tr)-\d+$/.test(normalized)?{and:`(source_key.like.${prefix}${normalized}:*)`}
            : /^\d+$/.test(normalized)?{courier_id:'eq.'+normalized}
            : {or:`(source_key.ilike.*${normalized.split('-').join('*')}*,note.ilike.*${term}*)`}
          : {};
        const rows=await read({source_key:'like.'+prefix+'*',is_active:'eq.true',deleted_at:'is.null',...matches,
          adjustment_type:type==='bonus'?'in.(bonus,correction_income)':type==='malus'?'in.(malus,correction_deduction)':undefined,limit:10});
        return jsonResponse({items:rows.map(format)});
      }catch{return jsonResponse({error:'A bónusz- és malusztételek nem tölthetők be.'},502);}
    }

    if(url.pathname==='/api/courier360-courier-routes'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const today=budapestDay(),from=url.searchParams.get('from')||today,to=url.searchParams.get('to')||from;
      const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&new Date(value).toJSON()?.slice(0,10)===value;
      if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>30*86400000)
        return jsonResponse({error:'Érvényes napot vagy legfeljebb 31 napos időszakot adj meg.'},400);
      const courier=key(url.searchParams.get('courier'));
      const name=key(url.searchParams.get('name'));
      if(courier?!/^\d{1,12}$/.test(courier):name.length<2||name.length>80||!/[\p{L}\p{N}]/u.test(name)||!/^[\p{L}\p{N} .'-]+$/u.test(name))
        return jsonResponse({error:'Érvényes futárnév vagy azonosító szükséges.'},400);
      const read=(table,params)=>supabaseFetch(env,PUBLIC_SCHEMA,table,params);
      try{
        const profileOnly=url.searchParams.get('profile')==='1';
        const people=courier&&!profileOnly?[{courier_id:courier}]:await read('courier_master',{
          ...(courier?{courier_id:'eq.'+courier}:{courier_name:'ilike.*'+name.split(/[ .'-]+/).filter(Boolean).join('*')+'*'}),
          select:'courier_id,courier_name',order:'courier_id.asc',limit:20,
        });
        if(profileOnly){
          const identity=courier&&!people.length?await courierHubIdentity(env,courier):null;
          if(identity)people.push(identity);
          return jsonResponse({couriers:people.map(row=>({courierId:key(row.courier_id),courierName:row.courier_name}))});
        }
        if(!people.length)return jsonResponse({routes:[]});
        const ids=people.map(row=>key(row.courier_id)).filter(id=>/^\d{1,12}$/.test(id));
        if(!ids.length)return jsonResponse({routes:[]});
        const filter={courier_id:'in.('+ids.join(',')+')'};
        const [stats,live]=await Promise.all([
          read('courier_hub_route_statistics',{...filter,and:`(work_date.gte.${from},work_date.lte.${to})`,
            select:'route_id,courier_id,courier_name,work_date,warehouse_code,vehicle_plate,departed_at',
            order:'work_date.desc,departed_at.desc.nullslast,route_id.desc,courier_id.asc,warehouse_id.asc,dsp_id.asc',limit:500}),
          from<=today&&to>=today?read('courier_hub_live_monitoring_courier_snapshots',{...filter,route_id:'neq.',
            fetched_at:'gte.'+budapestMidnightUtc(today),select:'route_id,courier_id,courier_name,fetched_at,warehouse_code,vehicle_plate,departed_at',
            order:'fetched_at.desc',limit:500}).catch(()=>[]):[],
        ]);
        const routes=new Map();
        for(const row of [...stats,...live]){
          const routeId=key(row.route_id),courierId=key(row.courier_id),date=row.work_date||today;
          const identity=[courierId,date,routeId].join(':');
          if(!routeId||routes.has(identity))continue;
          routes.set(identity,{routeId,courierId,date,courierName:row.courier_name||people.find(person=>key(person.courier_id)===courierId)?.courier_name,
            warehouse:row.warehouse_code,vehiclePlate:row.vehicle_plate,departedAt:row.departed_at});
        }
        return jsonResponse({routes:[...routes.values()].sort((a,b)=>b.date.localeCompare(a.date)||key(b.departedAt).localeCompare(key(a.departedAt)))});
      }catch{return jsonResponse({error:'A futár túrái jelenleg nem tölthetők be.'},502);}
    }

    if(url.pathname==='/api/courier360-route-search'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const routeId=key(url.searchParams.get('route'));
      if(!/^\d{1,16}$/.test(routeId))return jsonResponse({error:'Érvénytelen túraazonosító.'},400);
      const same={route_id:'eq.'+routeId};
      const read=(table,params)=>supabaseFetch(env,PUBLIC_SCHEMA,table,{...same,...params});
      const [stored,live]=await Promise.allSettled([
        read('courier_hub_route_statistics',{select:'courier_id,courier_name,work_date,warehouse_code,vehicle_plate,departed_at',order:'work_date.desc,source_updated_at.desc.nullslast',limit:20}),
        read('courier_hub_live_monitoring_courier_snapshot_latest',{select:'courier_id,fetched_at,warehouse_code,vehicle_plate,departed_at,courier_json',order:'fetched_at.desc',limit:20}),
      ]);
      if(stored.status==='rejected'&&live.status==='rejected')return jsonResponse({error:'A túrakeresés jelenleg nem érhető el.'},502);
      const routes=new Map();
      for(const row of [...(stored.value||[]),...(live.value||[])]){
        const courierId=key(row.courier_id);
        if(!courierId||routes.has(courierId))continue;
        const date=row.work_date||(row.fetched_at?budapestDay(new Date(row.fetched_at)):null);
        if(date)routes.set(courierId,{routeId,courierId,date,courierName:row.courier_name||courier360Json(row.courier_json).name,warehouse:row.warehouse_code,vehiclePlate:row.vehicle_plate,departedAt:row.departed_at});
      }
      return jsonResponse({routes:[...routes.values()]});
    }

    if(url.pathname==='/api/courier360-vehicle-search'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      const plate=key(url.searchParams.get('plate')).toUpperCase().replace(/[\s-]/g,'');
      const month=url.searchParams.get('month')??budapestDay().slice(0,7);
      if(!/^(?:[A-Z]{2}[0-9]{1,5}|[A-Z]{3,4}[0-9]{0,3})$/.test(plate))return jsonResponse({error:'Érvénytelen rendszám.'},400);
      if(!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month))return jsonResponse({error:'Érvénytelen operatív hónap.'},400);
      const start=month+'-01';
      const next=new Date(start+'T00:00:00Z');
      next.setUTCMonth(next.getUTCMonth()+1);
      const end=next.toISOString().slice(0,10);
      try{
        const matches=new Map();
        const limit=500;
        for(let offset=0;;offset+=limit){
          const rows=await supabaseFetch(env,PUBLIC_SCHEMA,'courier_hub_route_statistics',{
            and:`(work_date.gte.${start},work_date.lt.${end})`,
            vehicle_plate:'ilike.'+plate.split('').join('*')+'*',
            select:'courier_id,courier_name,vehicle_plate,work_date',
            order:'work_date.desc,route_id.desc,warehouse_id.asc,dsp_id.asc,courier_id.asc',limit,offset,
          });
          for(const row of rows){
            const id=key(row.courier_id);
            const normalized=key(row.vehicle_plate).toUpperCase().replace(/[^A-Z0-9]/g,'');
            const match=id+':'+normalized;
            if(id&&normalized.startsWith(plate)&&!matches.has(match))
              matches.set(match,{courierId:id,courierName:row.courier_name,vehiclePlate:normalized,lastUsedOn:row.work_date});
          }
          if(rows.length<limit)break;
        }
        return jsonResponse({couriers:[...matches.values()]});
      }catch{return jsonResponse({error:'A rendszámkeresés jelenleg nem érhető el.'},502)}
    }

    if (['/api/database-search','/api/database-search-receipt'].includes(url.pathname)) {
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      if(!['admin','superadmin'].includes(access.user.role.toLowerCase())&&!(isHubTeamLead(access.user)&&url.pathname==='/api/database-search'))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      try {
        const {searchDatabase,databaseReceipt}=await import('./database-search-api.mjs');
        const sources={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
        const dependencies={read:supabaseFetch,loadRobot:loadScheduleSheet,midnight:budapestMidnightUtc,respond:jsonResponse,operationalOnly:isHubTeamLead(access.user)};
        return await (url.pathname.endsWith('-receipt')?databaseReceipt:searchDatabase)(url,sources,dependencies);
      } catch(error) {
        return jsonResponse({error:'Az adatforrás most nem tölthető be. Próbálj rövidebb időszakot, vagy frissíts később.'},502);
      }
    }

    if(url.pathname==='/api/schedule-booking-attempts'){
      if(request.method!=='GET')return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      const {date,warehouse,courier,time}=Object.fromEntries(url.searchParams);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||new Date(date).toJSON()?.slice(0,10)!==date||
        !['BUD1','BUD2'].includes(warehouse)||!/^\d{1,12}$/.test(courier||'')||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time||''))
        return jsonResponse({error:'Érvénytelen műszakadatok.'},400);
      const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_READ_KEY};
      const filters={work_date:'eq.'+date,warehouse:'ilike.'+warehouse,courier_id:'eq.'+courier,limit:500};
      const [hub,giriton]=await Promise.allSettled([
        supabaseFetch(source,PUBLIC_SCHEMA,'hub_autobooking_failures',{...filters,select:'muszakpro_shift_start,hub_slot_from,reason,run_at,last_seen_at',order:'run_at.desc.nullslast,last_seen_at.desc'}),
        supabaseFetch(source,PUBLIC_SCHEMA,'ops_giriton_auto_booking_log',{...filters,select:'shift_start,shift_text,status,message,created_at',order:'created_at.desc'}),
      ]);
      if(hub.status==='rejected'&&giriton.status==='rejected')
        return jsonResponse({error:'A foglalási naplók jelenleg nem érhetők el.'},502);
      const reason=value=>{
        const text=key(value).toLowerCase();
        if(text.includes('not on the roster of this dsp'))return 'A Hub elutasította a foglalást, mert a futárazonosító nincs a DSP névsorában.';
        if(text.includes('overlap'))return 'A foglalást műszakátfedés miatt elutasították.';
        if(text.includes('already_assigned'))return 'A rendszer szerint a futár már be volt osztva.';
        if(text.includes('missing_exact_hub_block'))return 'Ehhez a kezdéshez nincs pontos Hub-műszak.';
        if(text.includes('hub_block_not_open'))return 'A Hub-műszak zárva van.';
        if(text.includes('no_free_slot'))return 'A Hub-műszakban nincs szabad hely.';
        if(text.includes('hub_assignment_uncertain'))return 'A Hub nem igazolta vissza a foglalást.';
        if(text.includes('hub_booking_not_started'))return 'A Hub-foglalás nem indult el.';
        if(text.includes('courier_not_found')||text.includes('courier not found'))return 'A foglalási rendszer nem találta a futárt.';
        if(text.includes('invalid_shift_staffing_request')||text.includes('invalid shift staffing'))return 'A Kifli API érvénytelennek minősítette a beosztási kérést.';
        if(text.includes('no_exact')||text.includes('no_matching'))return 'Nem talált azonos kezdésű foglalható műszakot.';
        if(text.includes('api_booking_failed'))return 'A Kifli API hibát adott a foglalásnál.';
        return /^[a-z0-9_]{3,80}$/.test(text)?text:'A foglalás sikertelen, részletes ok nincs megjeleníthető formában.';
      };
      const attempts=[
        ...(hub.value||[]).map(row=>({source:'Kifli Hub',at:row.run_at||row.last_seen_at,
          time:scheduleTime(row.muszakpro_shift_start)||scheduleTime(row.hub_slot_from),message:reason(row.reason)})),
        ...(giriton.value||[]).map(row=>({source:'Giriton',at:row.created_at,
          time:scheduleTime(row.shift_start)||scheduleTime(row.shift_text),message:row.status==='GIRITON_COMPLETED'
            ?'A Giriton-foglalási lépés lefutott.':reason(row.message||row.status)})),
      ].sort((a,b)=>key(b.at).localeCompare(key(a.at)));
      const otherTimes=new Map();
      for(const row of attempts) {
        const key=row.time+'|'+row.source;
        if(row.time&&row.time!==time&&!otherTimes.has(key))otherTimes.set(key,row);
      }
      return jsonResponse({attempts:attempts.filter(row=>row.time===time).slice(0,10),
        relatedAttempts:[...otherTimes.values()].slice(0,20),
        partial:hub.status==='rejected'||giriton.status==='rejected'});
    }

    if(url.pathname==='/api/schedule-month-brief/hub-refresh'){
      if(!['GET','POST'].includes(request.method))return jsonResponse({error:'Csak GET vagy POST kérés támogatott.'},405);
      const access=await requireDashboardUser(request,env);
      if(access.error)return access.error;
      try{return await scheduleMonthHubRefresh(request,env);}
      catch(error){return jsonResponse({error:error.publicMessage||'Az élő Hub-adatok most nem tölthetők be.'},502);}
    }

    if (['/api/schedule-week','/api/schedule-courier-month','/api/schedule-month-brief','/api/schedule-booking-preview','/api/schedule-day-draft'].includes(url.pathname)) {
      if (request.method !== 'GET') return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access = await requireDashboardUser(request,env);
      if (access.error) return access.error;
      try {
        const handler={'/api/schedule-week':scheduleWeek,'/api/schedule-courier-month':scheduleCourierMonth,
          '/api/schedule-month-brief':scheduleMonthBrief,'/api/schedule-booking-preview':scheduleBookingPreview,
          '/api/schedule-day-draft':scheduleDayDraft}[url.pathname];
        return await handler(request,env,executionContext);
      }
      catch { return jsonResponse({error:'A beosztás adatai most nem tölthetők be.'},502); }
    }

    if (url.pathname === '/api/courier-attendance/absences') {
      if (request.method !== 'GET') return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access = await requireDashboardUser(request,env);
      if (access.error) return access.error;
      const month = url.searchParams.get('month') || '';
      if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return jsonResponse({error:'Érvénytelen hónap.'},400);
      try { return await monthlyRecordedAbsences(env, month); }
      catch { return jsonResponse({error:'A havi hiányzások most nem tölthetők be.'},502); }
    }

    if (url.pathname === '/api/courier-attendance') {
      if (request.method !== 'GET') return jsonResponse({error:'Csak olvasási kérés támogatott.'},405);
      const access = await requireDashboardUser(request,env);
      if (access.error) return access.error;
      return courierAttendanceData(env);
    }

    if (url.pathname === '/api/courier360-active') {
      if (request.method !== 'GET') return jsonResponse({error: 'Csak olvasási kérés támogatott.'}, 405);
      const access = await requireDashboardUser(request, env);
      if (access.error) return access.error;
      return courier360ActiveCouriers(env,new Date(),url.searchParams.get('scope') === 'all');
    }

    if(url.pathname==='/api/hub-efo-daily-parameter'){
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      if(!['admin','superadmin'].includes(String(access.user.role||'').toLowerCase()))return jsonResponse({error:'Admin jogosultság szükséges.'},403);
      const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
      if(request.method==='GET'){
        try{return jsonResponse({items:await supabaseFetch(source,SETTLEMENT_SCHEMA,'hub_efo_daily_parameter',{select:'valid_from,amount_huf,updated_at',order:'valid_from.desc',limit:100})});}
        catch{return jsonResponse({error:'Az EFO-paramétertábla még nincs telepítve: sql/hub_efo_daily_parameters.sql.'},503);}
      }
      if(request.method!=='POST'||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Érvénytelen kérés.'},403);
      const body=await request.json().catch(()=>null);
      if(!/^20\d{2}-(0[1-9]|1[0-2])-\d{2}$/.test(body?.validFrom||'')||!Number.isSafeInteger(body?.amount)||body.amount<0||body.amount>2147483647)return jsonResponse({error:'Érvényes dátum és nem negatív egész összeg szükséges.'},400);
      const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/hub_efo_daily_parameter');target.searchParams.set('on_conflict','valid_from');
      const result=await fetch(target,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'Content-Profile':SETTLEMENT_SCHEMA,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({valid_from:body.validFrom,amount_huf:body.amount,updated_by:access.user.username,updated_at:new Date().toISOString()})});
      return result.ok?jsonResponse({ok:true}):jsonResponse({error:'Az EFO napi díj mentése nem sikerült.'},503);
    }

    if (url.pathname === '/api/courier360-profile') {
      if (!['GET','POST'].includes(request.method)) return jsonResponse({error:'Nem támogatott kérés.'},405);
      const access = await requireDashboardUser(request, env);
      if (access.error) return access.error;
      if(request.method==='POST'){
        if(!['admin','superadmin'].includes(String(access.user.role||'').toLowerCase())||request.headers.get('origin')!==url.origin)return jsonResponse({error:'Admin jogosultság szükséges.'},403);
        const body=await request.json().catch(()=>null),id=String(body?.courier||''),classification=body?.classification,month=body?.month,effective=body?.effectiveFrom;
        if(body?.action==='profile_active'){
          if(!/^\d{1,12}$/.test(id)||typeof body.active!=='boolean'||typeof body.expectedActive!=='boolean')return jsonResponse({error:'Érvénytelen profilállapot.'},400);
          try{await hubFinanceRpc(env,'hub_set_profile_active',{p_courier:id,p_active:body.active,p_expected:body.expectedActive,p_actor:access.user.username});return jsonResponse({ok:true,active:body.active});}
          catch(error){return jsonResponse({error:'A profilállapot mentése nem sikerült: '+error.message},409);}
        }
        if(body?.action==='job_role'){
          if(!/^\d{1,12}$/.test(id)||!['courier','coordinator'].includes(body.role))return jsonResponse({error:'Érvénytelen beosztás.'},400);
          const service=cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY);if(!service)return jsonResponse({error:'A profil írási hozzáférése nincs beállítva.'},503);
          const source={...env,SUPABASE_READ_KEY:service};
          const [old]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+id,select:'courier_id,hub_job_role',limit:1});
          if(!old)return jsonResponse({error:'A futár adatlapja nem található.'},404);
          if(old.hub_job_role!==body.expectedRole)return jsonResponse({error:'A beosztás időközben változott. Töltsd újra az adatlapot.'},409);
          const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_master');target.searchParams.set('courier_id','eq.'+id);target.searchParams.set('hub_job_role','eq.'+old.hub_job_role);
          const headers={apikey:service,authorization:'Bearer '+service,'content-profile':PUBLIC_SCHEMA,'accept-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'return=representation'};
          const result=await fetch(target,{method:'PATCH',headers,body:JSON.stringify({hub_job_role:body.role})});
          if(!result.ok)return jsonResponse({error:'A beosztás mentése nem sikerült. Ellenőrizd az adatbázis-migrációt.'},503);
          if(!(await result.json()).length)return jsonResponse({error:'A beosztás időközben változott. Töltsd újra az adatlapot.'},409);
          let auditSaved=true;if(old.hub_job_role!==body.role){try{const audit=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_profile_change_log',{method:'POST',headers:{...headers,'content-profile':SETTLEMENT_SCHEMA,'accept-profile':SETTLEMENT_SCHEMA,prefer:'return=minimal'},body:JSON.stringify({courier_id:id,changed_fields:{hub_job_role:{old:old.hub_job_role,new:body.role}},changed_by:access.user.username})});auditSaved=audit.ok;}catch{auditSaved=false;}}
          return jsonResponse({ok:true,role:body.role,auditSaved});
        }
        if(body?.action==='bank_account'){try{return await courier360UpdateProfileBank(env,access.user,body)}catch{return jsonResponse({error:'A bankszámlaszám mentése most nem érhető el.'},503)}}
        if(body?.action==='work_start_date'){try{return await courier360SaveWorkStart(env,access.user,body)}catch{return jsonResponse({error:'A munkakezdés mentése most nem érhető el.'},503)}}
        if(body?.action==='billing_profile'){
          if(!/^\d{1,12}$/.test(id)||!body.fields||typeof body.fields!=='object')return jsonResponse({error:'Érvénytelen adatlap.'},400);
          const names=['company_name','company_address','tax_number','billing_email'];
          if(names.some(k=>typeof body.fields[k]!=='string'||body.fields[k].length>300))return jsonResponse({error:'Érvénytelen számlázási adat.'},400);
          const fields=Object.fromEntries(names.map(k=>[k,body.fields[k].trim()]));
          if(fields.billing_email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.billing_email))return jsonResponse({error:'Érvénytelen számlázási e-mail-cím.'},400);
          const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
          const [old]=await supabaseFetch(source,PUBLIC_SCHEMA,'courier_master',{courier_id:'eq.'+id,select:'courier_id,company_name,company_address,tax_number,billing_email,billing_data_updated_at',limit:1});
          if(!old)return jsonResponse({error:'A futár adatlapja nem található.'},404);
          if((old.billing_data_updated_at||null)!==(body.expectedUpdatedAt||null))return jsonResponse({error:'Az adatlap időközben változott. Töltsd újra.'},409);
          const target=new URL(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_master');target.searchParams.set('courier_id','eq.'+id);target.searchParams.set('billing_data_updated_at',old.billing_data_updated_at?'eq.'+old.billing_data_updated_at:'is.null');
          const headers={apikey:env.SUPABASE_SERVICE_ROLE_KEY,authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,'content-profile':PUBLIC_SCHEMA,'accept-profile':PUBLIC_SCHEMA,'content-type':'application/json',prefer:'return=representation'};
          const now=new Date().toISOString(),saved=await fetch(target,{method:'PATCH',headers,body:JSON.stringify({...fields,billing_data_source:'jitt_hub_admin',billing_data_updated_at:now,updated_at:now})});
          if(!saved.ok)return jsonResponse({error:'A számlázási adatok mentése nem sikerült.'},503);
          if(!(await saved.json()).length)return jsonResponse({error:'Az adatlap időközben változott. Töltsd újra.'},409);
          const changed=Object.fromEntries(names.filter(k=>(old[k]||'')!==fields[k]).map(k=>[k,{old:old[k]||'',new:fields[k]}]));
          let auditSaved=true;
          if(Object.keys(changed).length){try{const audit=await fetch(cleanEnv(env.SUPABASE_URL)+'/rest/v1/courier_profile_change_log',{method:'POST',headers:{...headers,'content-profile':SETTLEMENT_SCHEMA,'accept-profile':SETTLEMENT_SCHEMA,prefer:'return=minimal'},body:JSON.stringify({courier_id:id,changed_fields:changed,changed_by:access.user.username,created_at:now})});auditSaved=audit.ok;}catch{auditSaved=false;}}
          return jsonResponse({ok:true,updatedAt:now,auditSaved});
        }
        if(!/^\d{1,12}$/.test(id)||!['efo','alanyi','afas'].includes(classification)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month||'')||(classification==='efo'&&(!/^20\d{2}-(0[1-9]|1[0-2])-\d{2}$/.test(effective||'')||effective.slice(0,7)!==month)))return jsonResponse({error:'Érvényes besorolás és a kiválasztott hónapra eső EFO-kezdőnap szükséges.'},400);
        try{await hubFinanceRpc(env,'hub_set_courier_classification',{p_courier:id,p_classification:classification,p_effective:classification==='efo'?effective:null,p_actor:access.user.username});}
        catch(error){return jsonResponse({error:'A besorolás mentése nem sikerült: '+error.message},409);}
        if(classification!=='efo')return jsonResponse({ok:true,snapshot:'unchanged'});
        try{
          const config=await hubPwaFinanceSource(env,month,id);
          if(!['excel','api'].includes(config.source))return jsonResponse({ok:true,snapshot:'failed',message:'A besorolás mentve, de a snapshot forrása nem támogatott.'});
          const snapshot=config.phase==='hidden'?await prepareHubFinanceSnapshot(env,month,config.source,id,access.user.username):await saveHubFinancePublication(env,month,config.source,config.phase,access.user.username,true,id);
          if(snapshot.skipped)return jsonResponse({ok:true,snapshot:'failed',message:'A besorolás mentve, de a snapshot frissítését a rendszer kihagyta.'});
          return jsonResponse({ok:true,snapshot:config.phase==='hidden'?'prepared':'published',result:snapshot});
        }catch(error){return jsonResponse({ok:true,snapshot:'failed',message:'A besorolás mentve, de a snapshot nem frissült: '+error.message});}
      }
      try { return await courier360Profile(request, env, access.user); }
      catch { return jsonResponse({error: 'A futár adatlapja most nem tölthető be.'}, 502); }
    }

    if (["/api/courier360","/api/courier360-document","/api/courier360-portrait"].includes(url.pathname)) {
      if(request.method!=="GET"&&!(url.pathname==='/api/courier360-portrait'&&request.method==='PUT'))
        return jsonResponse({error:'Nem támogatott kérés.'},405);
      const access=await requireDashboardUser(request,env);if(access.error)return access.error;
      try{
        if(url.pathname.endsWith('-portrait'))return await courier360Portrait(request,env,access.user);
        if(url.pathname.endsWith('-document'))return await courier360Document(request,env,access.user);
        const canManageQuality=['admin','superadmin','supercoordinator','teamlead'].includes(String(access.user.role||'').toLowerCase());
        return await courier360Data(request,env,undefined,canManageQuality);
      }
      catch(error){return jsonResponse({error:error instanceof Error?error.message:String(error)},error.status===400?400:500)}
    }

    if (url.pathname === "/api/settlement-trends") {
      if (request.method !== "GET") return jsonResponse({error:"Read-only endpoint. Use GET."},405);
      try {
        const access = await requireDashboardUser(request, env);
        if (access.error) return access.error;
        return await settlementTrends(request,env);
      } catch (error) {
        return jsonResponse({error:error instanceof Error ? error.message : String(error)},500);
      }
    }

    if (url.pathname === "/api/finance-attendance") {
      if(request.method!=='GET')return jsonResponse({error:'Read-only endpoint. Use GET.'},405);
      try {const access=await requireDashboardUser(request,env);if(access.error)return access.error;return await financeAttendance(request,env);}
      catch(error){return jsonResponse({error:error instanceof Error?error.message:String(error)},500);}
    }

    if (url.pathname === "/api/settlement-dashboard") {
      if (request.method !== "GET") {
        return jsonResponse({ error: "Read-only endpoint. Use GET." }, 405);
      }
      try {
        const access = await requireDashboardUser(request, env);
        if (access.error) return access.error;
        return await settlementDashboard(request, env);
      } catch (error) {
        return jsonResponse(
          {
            source: "error",
            error: error instanceof Error ? error.message : String(error),
          },
          500,
        );
      }
    }

    return env.ASSETS.fetch(request);
}
async function wakePendingCourierEmail(env){
  const source={...env,SUPABASE_READ_KEY:env.SUPABASE_SERVICE_ROLE_KEY};
  const pending=await supabaseFetch(source,SETTLEMENT_SCHEMA,'hub_courier_email_outbox',{state:'eq.pending',select:'id',limit:1});
  if(!pending.length)return;
  const target=new URL('/api/health',cleanEnv(env.PWA_API_URL||'https://futar.jitt.hu'));
  if(target.protocol==='http:')target.protocol='https:';
  await fetch(target,{headers:{accept:'application/json'},signal:AbortSignal.timeout(60000)});
}
export default {
  // Temporarily pause the expensive full snapshot sweep while database connectivity is degraded.
  async scheduled(event,env,ctx){ctx.waitUntil(wakePendingCourierEmail(env).catch(error=>console.error('Courier email wake failed',error.name)));},
  async fetch(request,env,ctx){
    let response=await hubFetch(request,env,ctx);
    const path=new URL(request.url).pathname;
    const scopedUser=path.startsWith('/api/') ? isHubOperationalRole(await currentPwaUser(request,env)) : false;
    if(request.method==='GET' && response.ok && path.startsWith('/api/courier') && path!=='/api/courier-reki' && path!=='/api/courier-performance' && path!=='/api/courier360-portrait' && path!=='/api/courier360-document'){
      if(scopedUser){
        const content=await response.json();
        if(path==='/api/courier360'&&Array.isArray(content.documents))
          content.documents=content.documents.filter(doc=>doc.document_type==='complaint_response');
        const clean=superCoordinatorOperationalProjection(content);
        if(path==='/api/courier360'&&!new URL(request.url).searchParams.get('scope')){
          clean.documents ||= [];clean.eventLog=clean.operational?.logs||[];clean.workflowStates={};
          clean.complaints ||= [];clean.sources ||= [];clean.complaintAssignments={};
          clean.performanceAdjustments=null;clean.finance=null;clean.financeSnapshot=null;clean.payment=null;
        }
        response=jsonResponse(clean,response.status);
      }
    }
    if(request.method==='POST'&&response.ok&&ctx?.waitUntil&&['/api/courier360-complaint','/api/courier360-payment-close','/api/hub-finance-workbench','/api/pwa-finance-source','/api/hub-status-email','/api/hub-courier-email','/api/courier360-expense-invoices'].includes(path)){
      const wakeUrl=new URL('/api/health',cleanEnv(env.PWA_API_URL||'https://futar.jitt.hu'));
      if(wakeUrl.protocol==='http:')wakeUrl.protocol='https:';
      ctx.waitUntil(fetch(wakeUrl,{headers:{accept:'application/json'},signal:AbortSignal.timeout(60000)}).catch(()=>{}));
    }
    if(!scopedUser&&request.method!=='GET'&&response.ok&&ctx?.waitUntil&&new URL(request.url).pathname.startsWith('/api/')&&!['/api/hub-finance-workbench','/api/courier360-finance-workflow','/api/hub-finance-prepare','/api/hub/invoice-templates'].includes(new URL(request.url).pathname))
      ctx.waitUntil(refreshPublishedHubSnapshots(env).catch(error=>console.error('Hub snapshot background refresh',error.message)));
    return response;
  }
};
