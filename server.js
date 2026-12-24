/* КВН Трансферы — HTTP-сервер (Саратовская область).
   Node >= 22.5, без внешних зависимостей: только встроенный node:sqlite.

   Переменные окружения:
     PORT, HOST, KVN_DB
     KVN_ADMIN_EMAIL   — e-mail пользователя, которого при регистрации/входе сделать администратором
                         (может управлять лигами и назначать редакторов лиг)
     KVN_ADMIN_PASSWORD — пароль для автосоздания админа при первом запуске (если e-mail ещё не занят) */

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const DB_PATH = process.env.KVN_DB || path.join(__dirname, "data", "kvn.db");
const ADMIN_EMAIL = (process.env.KVN_ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.KVN_ADMIN_PASSWORD || "";

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

/* ── Справочники ──────────────────────────────────────────── */
// Лиги по умолчанию (Саратовская область). Редакторы лиг могут добавлять свои.
const DEFAULT_LEAGUES = [
  { slug: "sar", name: "Саратовская лига КВН", city: "Саратов" },
  { slug: "oblast", name: "Лига КВН Саратовской области", city: "Саратов" },
  { slug: "student", name: "Студенческая лига КВН", city: "Саратов" },
  { slug: "school", name: "Школьная лига КВН", city: "Саратов" },
  { slug: "engels", name: "Энгельсская лига КВН", city: "Энгельс" },
  { slug: "volga", name: "КВН на Волге", city: "Энгельс",
    description: "Официальная лига МС КВН. Игры проходят в Энгельсе, в ЦНТ «Дружба»." }
];

/* Реальные команды КВН Саратовской области (по открытым источникам: humorpedia.ru, kvn.ru, сайты Энгельсского района).
   У таких команд нет аккаунта на сайте: карточка создаётся с captain_user_id = NULL и полем captain_name. */
const SEED_TEAMS = [
  // Саратов
  { name: "Саратов", city: "Саратов", league: "sar", color: "#e0234e", captain: "Кирилл Лопаткин",
    info: "Основана в 2011 году. Чемпионы Премьер-лиги 2013, дважды полуфиналисты Высшей лиги 2014 и 2015. Капитан — Кирилл Лопаткин." },
  { name: "СПИКЛ", city: "Саратов", league: "sar", color: "#2f6fed", captain: "Максим Волков",
    info: "Основана в 2016 году. Полуфиналисты Высшей лиги 2026, четвертьфиналисты Высшей лиги 2025, полуфиналисты Премьер-лиги 2022. Капитан — Максим Волков." },
  { name: "DT", city: "Саратов", league: "sar", color: "#111827", captain: "Расул Абдулгапуров",
    info: "Основана в 2021 году. Участники Премьер-лиги 2024, финалисты официальной лиги «КВН на Волге» 2021–2022. Капитан — Расул Абдулгапуров." },
  { name: "Треугольник Олегыча", city: "Саратов", league: "sar", color: "#8b5cf6", captain: "Виктория Затикян",
    info: "Женская команда, основана в 2022 году. Бронзовые призёры официальной лиги «КВН на Волге» 2024. Капитан — Виктория Затикян." },
  { name: "Просто команда", city: "Саратов", league: "sar", color: "#f59e0b", captain: "",
    info: "Команда КВН из Саратова, участники шоу «Концерты» (2 сезон)." },
  { name: "Парадокс", city: "Саратов", league: "sar", color: "#0ea5e9", captain: "",
    info: "Команда КВН из Саратова, участники Первой лиги 2006 года." },
  // Энгельс
  { name: "Зелёнка", city: "Энгельс", league: "engels", color: "#16a34a", captain: "Семён Соловов",
    info: "Основана в 2024 году. Чемпионы официальной лиги «КВН на Волге» 2025, четвертьфиналисты лиги «Молодёжь Москвы» 2025. Капитан — Семён Соловов." },
  { name: "HD им. Гарика Оганисяна", city: "Энгельс", league: "engels", color: "#fb7185", captain: "Дмитрий Пур",
    info: "Основана в 2018 году. Чемпионы официальной лиги «КВН на Волге» 2018, финалисты Премьер-лиги 2020, участники Первой лиги 2019. Капитан — Дмитрий Пур." },
  { name: "Лас-Вегас", city: "Энгельс", league: "engels", color: "#eab308", captain: "Алексей Королёв",
    info: "Основана в 2008 году (из команды «Пилигрим»). Полуфиналисты Премьер-лиги 2013, участники Высшей лиги 2014. Капитан — Алексей Королёв." }
];

// Города Саратовской области (для подсказок и фильтра)
const CITIES = [
  "Саратов", "Энгельс", "Балаково", "Балашов", "Вольск", "Пугачёв", "Ртищево",
  "Аткарск", "Маркс", "Петровск", "Красноармейск", "Новоузенск", "Ершов", "Хвалынск",
  "Аркадак", "Калининск", "Красный Кут", "Шиханы", "Светлый", "Татищево", "Дергачи",
  "Базарный Карабулак", "Лысые Горы", "Воскресенское", "Степное", "Ровное", "Ивантеевка",
  "Озинки", "Перелюб", "Питерка", "Мокроус", "Александров Гай", "Духовницкое", "Балтай", "Турки"
];

const POSITIONS = ["Капитан", "Фронтмен", "Актёр", "Автор", "Звукач", "Танцор", "Режиссёр", "Хореограф"];
const STATUSES = ["free", "looking", "contract"];
const SKILL_KEYS = ["mastery", "charisma", "improv", "writing", "stage"];
const TEAM_KINDS = ["команда", "студия", "театр"];

/* ── Схема ────────────────────────────────────────────────── */
const schemeSql = () => `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    is_editor INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS leagues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    city TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS league_editors (
    league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (league_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE RESTRICT,
    kind TEXT NOT NULL DEFAULT 'команда',
    city TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#e0234e',
    slogan TEXT NOT NULL DEFAULT '',
    info TEXT NOT NULL DEFAULT '',
    captain_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    captain_name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position TEXT NOT NULL,
    city TEXT NOT NULL,
    age INTEGER NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'looking',
    team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
    looking_league INTEGER REFERENCES leagues(id) ON DELETE SET NULL,
    value INTEGER,
    open_to_offers INTEGER NOT NULL DEFAULT 1,
    skills_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fee INTEGER,
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    type TEXT NOT NULL,
    player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
    player_name TEXT NOT NULL,
    from_team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
    from_team_name TEXT,
    to_team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
    to_team_name TEXT,
    fee INTEGER,
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_offers_player ON offers(player_id);
  CREATE INDEX IF NOT EXISTS idx_offers_team ON offers(team_id);
  CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);
  CREATE INDEX IF NOT EXISTS idx_teams_league ON teams(league_id);
  CREATE INDEX IF NOT EXISTS idx_players_league ON players(looking_league);
`;
db.exec(schemeSql());

// Миграция базы прошлой версии (где лиги были строковыми id в teams.league / players.looking_league)
const teamCols = db.prepare("PRAGMA table_info(teams)").all().map((c) => c.name);
if (!teamCols.includes("league_id")) migrateLegacyLeagues();

const now = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);

function runInTransaction(fn) {
  db.exec("BEGIN");
  try { const out = fn(); db.exec("COMMIT"); return out; }
  catch (err) { db.exec("ROLLBACK"); throw err; }
}

/* ── Стартовое наполнение лиг ─────────────────────────────── */
const leagueBySlug = db.prepare("SELECT * FROM leagues WHERE slug = ?");
const leagueByName = db.prepare("SELECT * FROM leagues WHERE name = ?");
const insertLeagueStmt = db.prepare(
  "INSERT INTO leagues (slug, name, city, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)");

runInTransaction(() => {
  for (const l of DEFAULT_LEAGUES) {
    if (!leagueBySlug.get(l.slug)) insertLeagueStmt.run(l.slug, l.name, l.city, l.description || "", null, now());
  }
});

// Версия схемы — для миграций, которые нельзя выразить через CREATE TABLE IF NOT EXISTS
function schemaVersion() {
  const row = db.prepare("PRAGMA user_version").get();
  return row ? Number(row.user_version) : 0;
}

// v4: команды из открытых источников — без аккаунта капитана (captain_user_id NULL + captain_name)
//     и поле info (справка о команде, отдельно от девиза в slogan). Старые данные, добавленные до
//     миграции, переносятся из slogan в info: раньше в slogan хранился девиз команды.
//     Таблицу teams пересобираем, поэтому до DROP TABLE отключаем foreign_keys: без этого DROP
//     старой таблицы (teams_v3) выполнит ON DELETE SET NULL/CASCADE для игроков и заявок
//     (в схеме v3 таблицы players/offers ссылаются на teams). Ссылки в players/offers/events после
//     переименования указывают на teams_v3 (SQLite не обновляет их при DROP), поэтому эти три
//     таблицы пересобираем из их исходного DDL (из schemeSql ниже) с переносом всех строк.
if (schemaVersion() < 4) {
  const cols = db.prepare("PRAGMA table_info(teams)").all().map((c) => c.name);
  if (!cols.includes("captain_name")) {
    const fkWas = db.prepare("PRAGMA foreign_keys").get().foreign_keys;
    db.exec("PRAGMA foreign_keys = OFF");
    try {
      runInTransaction(() => {
        db.exec(`
          ALTER TABLE teams RENAME TO teams_v3;
          CREATE TABLE teams (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE RESTRICT,
            kind TEXT NOT NULL DEFAULT 'команда',
            city TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#e0234e',
            slogan TEXT NOT NULL DEFAULT '',
            info TEXT NOT NULL DEFAULT '',
            captain_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            captain_name TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
          );
          INSERT INTO teams (id, name, league_id, kind, city, color, slogan, info, captain_user_id, captain_name, created_at)
            SELECT id, name, league_id, kind, city, color, '', slogan, captain_user_id, '', created_at FROM teams_v3;
        `);
        const dataOf = (name) => db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all();
        const playersData = dataOf("players"), offersData = dataOf("offers"), eventsData = dataOf("events");
        db.exec("DROP TABLE players; DROP TABLE offers; DROP TABLE events;");
        db.exec(schemeSql());
        const ins = (name, rows) => {
          if (!rows.length) return;
          const keys = Object.keys(rows[0]);
          const stmt = db.prepare(`INSERT INTO ${name} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`);
          for (const r of rows) stmt.run(...keys.map((k) => r[k]));
        };
        ins("players", playersData);
        ins("offers", offersData);
        ins("events", eventsData);
        db.exec(`
          DROP TABLE teams_v3;
          CREATE INDEX IF NOT EXISTS idx_teams_league ON teams(league_id);
          CREATE INDEX IF NOT EXISTS idx_offers_player ON offers(player_id);
          CREATE INDEX IF NOT EXISTS idx_offers_team ON offers(team_id);
          CREATE INDEX IF NOT EXISTS idx_events_date ON events(date);
          CREATE INDEX IF NOT EXISTS idx_players_league ON players(looking_league);
        `);
      });
    } finally {
      if (fkWas) db.exec("PRAGMA foreign_keys = ON");
    }
  }
  db.exec("PRAGMA user_version = 4");
}

// Если база была от старой версии — переносим данные в новую схему (файл резервируется рядом)
function migrateLegacyLeagues() {
  const backup = DB_PATH + ".legacy-backup-" + Date.now();
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  fs.copyFileSync(DB_PATH, backup);
  console.log("Миграция старой базы: резервная копия →", backup);
  db.exec("PRAGMA foreign_keys = OFF");
  runInTransaction(() => {
    // старое: teams.league TEXT ('vysshaya' и т.п.) → создаём лиги из значений
    const oldLeagues = db.prepare("SELECT DISTINCT league FROM teams").all().map((r) => r.league);
    const oldLooking = db.prepare("SELECT DISTINCT looking_league FROM players WHERE looking_league IS NOT NULL").all().map((r) => r.looking_league);
    const legacyNames = { vysshaya: "Высшая лига (старое)", premier: "Премьер-лига (старое)", first: "Первая лига (старое)", moscow: "Московская лига (старое)", online: "Онлайн-лига (старое)" };
    db.exec("ALTER TABLE teams RENAME TO teams_old");
    db.exec("ALTER TABLE players RENAME TO players_old");
    db.exec("DROP TABLE IF EXISTS teams");
    db.exec("DROP TABLE IF EXISTS players");
    // пересоздаём по новой схеме (тот же DDL, что выше, — выполняем через повторный exec)
    db.exec(`
      CREATE TABLE teams (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        league_id INTEGER NOT NULL REFERENCES leagues(id) ON DELETE RESTRICT,
        kind TEXT NOT NULL DEFAULT 'команда', city TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#e0234e', slogan TEXT NOT NULL DEFAULT '',
        captain_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL);
      CREATE TABLE players (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL, position TEXT NOT NULL, city TEXT NOT NULL, age INTEGER NOT NULL,
        bio TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'looking',
        team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
        looking_league INTEGER REFERENCES leagues(id) ON DELETE SET NULL,
        value INTEGER, open_to_offers INTEGER NOT NULL DEFAULT 1,
        skills_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    `);
    const slugToId = {};
    for (const slug of new Set([...oldLeagues, ...oldLooking])) {
      let row = leagueBySlug.get(slug);
      if (!row) {
        const name = legacyNames[slug] || slug;
        insertLeagueStmt.run(slug, name, "", "", null, now());
        row = leagueBySlug.get(slug);
      }
      slugToId[slug] = row.id;
    }
    for (const t of db.prepare("SELECT * FROM teams_old").all()) {
      db.prepare(`INSERT INTO teams (id, name, league_id, kind, city, color, slogan, captain_user_id, created_at)
                  VALUES (?, ?, ?, 'команда', ?, ?, ?, ?, ?)`)
        .run(t.id, t.name, slugToId[t.league] ?? Object.values(slugToId)[0], t.city, t.color, t.slogan, t.captain_user_id, t.created_at);
    }
    for (const p of db.prepare("SELECT * FROM players_old").all()) {
      db.prepare(`INSERT INTO players (id, user_id, name, position, city, age, bio, status, team_id, looking_league, value, open_to_offers, skills_json, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(p.id, p.user_id, p.name, p.position, p.city, p.age, p.bio, p.status, p.team_id,
          p.looking_league ? slugToId[p.looking_league] ?? null : null, p.value, p.open_to_offers, p.skills_json, p.created_at, p.updated_at);
    }
    db.exec("DROP TABLE teams_old; DROP TABLE players_old;");
  });
  db.exec("PRAGMA foreign_keys = ON");
}

/* ── Стартовое наполнение команд из открытых источников ───── */
runInTransaction(() => {
  const existsTeam = db.prepare("SELECT 1 FROM teams WHERE name = ?");
  const insertSeed = db.prepare(`INSERT INTO teams (name, league_id, kind, city, color, slogan, info, captain_user_id, captain_name, created_at)
    VALUES (?, ?, 'команда', ?, ?, '', ?, NULL, ?, ?)`);
  for (const t of SEED_TEAMS) {
    if (existsTeam.get(t.name)) continue;
    const league = leagueBySlug.get(t.league);
    if (!league) continue;
    insertSeed.run(t.name, league.id, t.city, t.color, t.info, t.captain || "", now());
  }
});

/* ── Хелперы запросов ─────────────────────────────────────── */
const q = {
  userByEmail: db.prepare("SELECT * FROM users WHERE email = ?"),
  userById: db.prepare("SELECT id, email, name, is_admin, is_editor, created_at FROM users WHERE id = ?"),
  insertUser: db.prepare("INSERT INTO users (email, password_hash, name, is_admin, is_editor, created_at) VALUES (?, ?, ?, ?, ?, ?)"),
  insertSession: db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"),
  session: db.prepare(`SELECT u.id, u.email, u.name, u.is_admin, u.is_editor, u.created_at FROM sessions s
                       JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`),
  deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
  playerByUser: db.prepare("SELECT * FROM players WHERE user_id = ?"),
  playerById: db.prepare("SELECT * FROM players WHERE id = ?"),
  insertPlayer: db.prepare(`INSERT INTO players
    (user_id, name, position, city, age, bio, status, team_id, looking_league, value, open_to_offers, skills_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  updatePlayer: db.prepare(`UPDATE players SET name=?, position=?, city=?, age=?, bio=?, status=?, team_id=?,
    looking_league=?, value=?, open_to_offers=?, skills_json=?, updated_at=? WHERE id=?`),
  leagueById: db.prepare("SELECT * FROM leagues WHERE id = ?"),
  leagueByName: db.prepare("SELECT * FROM leagues WHERE name = ?"),
  allLeagueNames: db.prepare("SELECT id, name FROM leagues"),
  insertLeague: db.prepare("INSERT INTO leagues (slug, name, city, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)"),
  updateLeague: db.prepare("UPDATE leagues SET name=?, city=?, description=? WHERE id=?"),
  deleteLeague: db.prepare("DELETE FROM leagues WHERE id = ?"),
  editorsOfLeague: db.prepare(`SELECT u.id, u.name, u.email FROM league_editors le JOIN users u ON u.id = le.user_id WHERE le.league_id = ?`),
  userEditorOfLeague: db.prepare("SELECT 1 FROM league_editors WHERE league_id = ? AND user_id = ?"),
  addEditor: db.prepare("INSERT OR IGNORE INTO league_editors (league_id, user_id, added_by, created_at) VALUES (?, ?, ?, ?)"),
  removeEditor: db.prepare("DELETE FROM league_editors WHERE league_id = ? AND user_id = ?"),
  userIsEditorAny: db.prepare("SELECT 1 FROM league_editors WHERE user_id = ? LIMIT 1"),
  teamById: db.prepare("SELECT * FROM teams WHERE id = ?"),
  allTeamNames: db.prepare("SELECT id, name FROM teams"),
  insertTeam: db.prepare(`INSERT INTO teams (name, league_id, kind, city, color, slogan, captain_user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
  updateTeam: db.prepare("UPDATE teams SET name=?, league_id=?, kind=?, city=?, color=?, slogan=? WHERE id=?"),
  teamByCaptain: db.prepare("SELECT * FROM teams WHERE captain_user_id = ?"),
  deleteTeam: db.prepare("DELETE FROM teams WHERE id = ?"),
  insertOffer: db.prepare(`INSERT INTO offers (player_id, team_id, from_user_id, fee, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`),
  offerById: db.prepare("SELECT * FROM offers WHERE id = ?"),
  offersForPlayer: db.prepare("SELECT * FROM offers WHERE player_id = ? AND status = 'pending' ORDER BY created_at DESC"),
  offersForTeam: db.prepare("SELECT * FROM offers WHERE team_id = ? ORDER BY created_at DESC"),
  offerExists: db.prepare("SELECT 1 FROM offers WHERE player_id = ? AND team_id = ? AND status = 'pending'"),
  setOfferStatus: db.prepare("UPDATE offers SET status = ?, resolved_at = ? WHERE id = ?"),
  acceptOtherOffers: db.prepare(`UPDATE offers SET status = 'declined', resolved_at = ?
                                 WHERE player_id = ? AND status = 'pending' AND id != ?`),
  insertEvent: db.prepare(`INSERT INTO events (date, type, player_id, player_name, from_team_id, from_team_name,
                            to_team_id, to_team_name, fee, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  teamEvents: db.prepare(`SELECT * FROM events WHERE from_team_id = ? OR to_team_id = ?
                          ORDER BY date DESC, id DESC LIMIT 30`),
  playerEvents: db.prepare("SELECT * FROM events WHERE player_id = ? ORDER BY date DESC, id DESC")
};

/* ── Авторизация ──────────────────────────────────────────── */
const SESSION_DAYS = 30;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return salt.toString("hex") + ":" + hash.toString("hex");
}

function verifyPassword(password, stored) {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function currentUser(req) {
  const token = parseCookies(req).kvn_sid;
  if (!token) return null;
  return q.session.get(sha256(token), Date.now()) || null;
}

function cookieHeader(token, maxAgeSec) {
  return `kvn_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function startSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const maxAge = SESSION_DAYS * 24 * 3600;
  q.insertSession.run(sha256(token), userId, Date.now() + maxAge * 1000);
  return { token, maxAge };
}

// Администратор: e-mail из KVN_ADMIN_EMAIL (при входе/регистрации получает флаг is_admin)
function maybeBootstrapAdmin(email, userId) {
  if (!ADMIN_EMAIL || email !== ADMIN_EMAIL) return false;
  const row = db.prepare("SELECT is_admin FROM users WHERE id = ?").get(userId);
  if (!row || row.is_admin) return false;
  db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(userId);
  return true;
}

// При старте: если заданы KVN_ADMIN_EMAIL + KVN_ADMIN_PASSWORD и такого пользователя нет — создаём
if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  if (!q.userByEmail.get(ADMIN_EMAIL)) {
    q.insertUser.run(ADMIN_EMAIL, hashPassword(ADMIN_PASSWORD), "Администратор", 1, 0, now());
    console.log("Создан администратор:", ADMIN_EMAIL);
  } else {
    maybeBootstrapAdmin(ADMIN_EMAIL, q.userByEmail.get(ADMIN_EMAIL).id);
  }
}

/* ── Права ────────────────────────────────────────────────── */
const isAdmin = (user) => !!user && !!user.is_admin;
const canManageLeagues = (user) => isAdmin(user) || (!!user && !!user.is_editor);
function canManageLeague(user, leagueId) {
  if (!user) return false;
  if (user.is_admin) return true;
  return !!q.userEditorOfLeague.get(leagueId, user.id);
}

/* ── Санитизация и сериализация ───────────────────────────── */
const str = (v, max) => String(v ?? "").trim().slice(0, max);
const intOrNull = (v, min, max) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.round(n)));
};

function parseSkills(json) {
  let raw = {};
  try { raw = JSON.parse(json || "{}"); } catch { /* повреждённый json — считаем пустым */ }
  const out = {};
  for (const k of SKILL_KEYS) {
    const v = Number(raw[k]);
    out[k] = Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;
  }
  return out;
}

function ratingOf(skills) {
  const vals = SKILL_KEYS.map((k) => skills[k] || 0);
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) / 10 * 10) / 10;
}

function leagueOut(row) {
  if (!row) return null;
  return { id: row.id, slug: row.slug, name: row.name, city: row.city, description: row.description };
}

function teamOut(row) {
  if (!row) return null;
  const league = row.league_id ? leagueOut(q.leagueById.get(row.league_id)) : null;
  return {
    id: row.id, name: row.name, kind: row.kind, league, city: row.city,
    color: row.color, slogan: row.slogan, info: row.info || "", captainName: row.captain_name || "",
    captainId: row.captain_user_id
  };
}

function playerOut(row) {
  if (!row) return null;
  const team = row.team_id ? teamOut(q.teamById.get(row.team_id)) : null;
  const skills = parseSkills(row.skills_json);
  const pendingOffers = q.offersForPlayer.all(row.id).length;
  const looking = row.looking_league ? leagueOut(q.leagueById.get(row.looking_league)) : null;
  return {
    id: row.id, userId: row.user_id, name: row.name, position: row.position, city: row.city,
    age: row.age, bio: row.bio, status: row.status,
    team, league: team ? team.league : null,
    lookingLeague: looking, value: row.value, openToOffers: !!row.open_to_offers,
    skills, rating: ratingOf(skills), pendingOffers,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

function eventOut(row) {
  return {
    id: row.id, date: row.date, type: row.type, playerId: row.player_id, playerName: row.player_name,
    from: row.from_team_name ? { id: row.from_team_id, name: row.from_team_name } : null,
    to: row.to_team_name ? { id: row.to_team_id, name: row.to_team_name } : null,
    fee: row.fee, note: row.note
  };
}

function offerOut(row) {
  const team = teamOut(q.teamById.get(row.team_id));
  const player = playerOut(q.playerById.get(row.player_id));
  const fromUser = q.userById.get(row.from_user_id);
  return {
    id: row.id, playerId: row.player_id, teamId: row.team_id,
    player: player && { id: player.id, name: player.name, position: player.position, team: player.team, rating: player.rating },
    team,
    fromUser: fromUser && { id: fromUser.id, name: fromUser.name },
    fee: row.fee, message: row.message, status: row.status,
    createdAt: row.created_at, resolvedAt: row.resolved_at
  };
}

/* ── HTTP-утилиты ─────────────────────────────────────────── */
function send(res, status, body, headers = {}) {
  const data = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers
  });
  res.end(data);
}

const ok = (res, data, headers) => send(res, 200, data, headers);
const created = (res, data, headers) => send(res, 201, data, headers);
const fail = (res, status, error, extra = {}) => send(res, status, { error, ...extra });

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error("Слишком большой запрос"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(Object.assign(new Error("Некорректный JSON"), { status: 400 })); }
    });
    req.on("error", reject);
  });
}

/* ── Валидация ────────────────────────────────────────────── */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validatePlayer(body, { requireName = true } = {}) {
  const errors = {};
  const name = str(body.name, 80);
  if (requireName && name.length < 2) errors.name = "Укажите имя (минимум 2 символа)";
  if (!POSITIONS.includes(body.position)) errors.position = "Выберите позицию";
  const city = str(body.city, 60);
  if (city.length < 2) errors.city = "Укажите город";
  const age = intOrNull(body.age, 0, 99);
  if (age === null || age < 14 || age > 80) errors.age = "Возраст от 14 до 80";
  if (!STATUSES.includes(body.status)) errors.status = "Выберите статус";
  else if (!requireName && body.status === "contract") {
    errors.status = "При создании анкеты выберите «Ищу команду» или «Свободный агент»";
  }
  let lookingLeague = null;
  if (body.lookingLeague !== null && body.lookingLeague !== undefined && body.lookingLeague !== "") {
    const id = Number(body.lookingLeague);
    if (!Number.isInteger(id) || !q.leagueById.get(id)) errors.lookingLeague = "Выберите лигу из списка";
    else lookingLeague = id;
  }
  const value = intOrNull(body.value, 0, 100_000_000);
  const skills = parseSkills(JSON.stringify(body.skills || {}));
  const bio = str(body.bio, 600);
  return {
    errors,
    data: { name, position: body.position, city, age, bio, status: body.status, lookingLeague, value, skills }
  };
}

function validateTeam(body, { partial = false, current = null } = {}) {
  const errors = {};
  const name = partial && body.name === undefined ? current.name : str(body.name, 60);
  const city = partial && body.city === undefined ? current.city : str(body.city, 60);
  const kind = partial && body.kind === undefined ? current.kind : (body.kind || "команда");
  const color = /^#[0-9a-fA-F]{6}$/.test(body.color || "") ? body.color : (current?.color || "#e0234e");
  const slogan = partial && body.slogan === undefined ? current.slogan : str(body.slogan, 140);
  let leagueId = partial && body.leagueId === undefined ? current.league_id : Number(body.leagueId);
  if (name.length < 2) errors.name = "Название от 2 символов";
  if (city.length < 2) errors.city = "Укажите город";
  if (!TEAM_KINDS.includes(kind)) errors.kind = "Выберите тип";
  if (!Number.isInteger(leagueId) || !q.leagueById.get(leagueId)) errors.leagueId = "Выберите лигу";
  return { errors, data: { name, city, kind, color, slogan, leagueId } };
}

function validateLeague(body, { partial = false, current = null } = {}) {
  const errors = {};
  const name = partial && body.name === undefined ? current.name : str(body.name, 80);
  const city = partial && body.city === undefined ? current.city : str(body.city, 60);
  const description = partial && body.description === undefined ? current.description : str(body.description, 400);
  if (name.length < 3) errors.name = "Название лиги от 3 символов";
  if (city.length < 2) errors.city = "Укажите город";
  return { errors, data: { name, city, description } };
}

function hasErrors(errors) { return Object.keys(errors).length > 0; }

// Названия сравниваем в JS: SQLite COLLATE NOCASE не понимает кириллицу
function findLeagueByName(name, exceptId = null) {
  const key = name.trim().toLocaleLowerCase("ru");
  return q.allLeagueNames.all().find((l) => l.id !== exceptId && l.name.toLocaleLowerCase("ru") === key) || null;
}
function findTeamByName(name, exceptId = null) {
  const key = name.trim().toLocaleLowerCase("ru");
  return q.allTeamNames.all().find((t) => t.id !== exceptId && t.name.toLocaleLowerCase("ru") === key) || null;
}

/* ── API ──────────────────────────────────────────────────── */
async function handleApi(req, res, url) {
  const method = req.method;
  const seg = url.pathname.split("/").filter(Boolean).slice(1); // ["api", ...] → без "api"
  const user = currentUser(req);

  /* /api/meta */
  if (seg[0] === "meta" && method === "GET") {
    const leagues = db.prepare("SELECT * FROM leagues ORDER BY name COLLATE NOCASE").all().map(leagueOut);
    return ok(res, { leagues, positions: POSITIONS, statuses: STATUSES, skillKeys: SKILL_KEYS, cities: CITIES, teamKinds: TEAM_KINDS });
  }

  /* /api/register */
  if (seg[0] === "register" && method === "POST") {
    const b = await readJson(req);
    const email = str(b.email, 120).toLowerCase();
    const password = String(b.password || "");
    const name = str(b.name, 80);
    const errors = {};
    if (!EMAIL_RE.test(email)) errors.email = "Некорректный e-mail";
    if (password.length < 8) errors.password = "Пароль от 8 символов";
    if (name.length < 2) errors.name = "Укажите имя";
    if (hasErrors(errors)) return fail(res, 400, "Проверьте поля", { fields: errors });
    if (q.userByEmail.get(email)) return fail(res, 409, "Такой e-mail уже зарегистрирован", { fields: { email: "Уже занят" } });
    let userId;
    try {
      const admin = ADMIN_EMAIL && email === ADMIN_EMAIL ? 1 : 0;
      const info = q.insertUser.run(email, hashPassword(password), name, admin, 0, now());
      userId = Number(info.lastInsertRowid);
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) return fail(res, 409, "Такой e-mail уже зарегистрирован", { fields: { email: "Уже занят" } });
      throw e;
    }
    const { token, maxAge } = startSession(userId);
    return created(res, { user: q.userById.get(userId) }, { "Set-Cookie": cookieHeader(token, maxAge) });
  }

  /* /api/login */
  if (seg[0] === "login" && method === "POST") {
    const b = await readJson(req);
    const email = str(b.email, 120).toLowerCase();
    const row = q.userByEmail.get(email);
    if (!row || !verifyPassword(String(b.password || ""), row.password_hash)) {
      return fail(res, 401, "Неверный e-mail или пароль");
    }
    maybeBootstrapAdmin(email, row.id);
    const { token, maxAge } = startSession(row.id);
    return ok(res, { user: q.userById.get(row.id) }, { "Set-Cookie": cookieHeader(token, maxAge) });
  }

  /* /api/logout */
  if (seg[0] === "logout" && method === "POST") {
    const token = parseCookies(req).kvn_sid;
    if (token) q.deleteSession.run(sha256(token));
    return ok(res, { ok: true }, { "Set-Cookie": "kvn_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
  }

  /* /api/me */
  if (seg[0] === "me" && method === "GET") {
    if (!user) return ok(res, { user: null, player: null, team: null, offersIn: [], offersOut: [] });
    const player = playerOut(q.playerByUser.get(user.id)) || null;
    const teamRow = q.teamByCaptain.get(user.id);
    const team = teamOut(teamRow) || null;
    const offersIn = player ? q.offersForPlayer.all(player.id).map(offerOut) : [];
    const offersOut = team ? q.offersForTeam.all(team.id).map(offerOut) : [];
    // лиги, которыми пользователь может управлять
    const manageable = user.is_admin
      ? db.prepare("SELECT * FROM leagues ORDER BY name COLLATE NOCASE").all().map(leagueOut)
      : db.prepare(`SELECT l.* FROM leagues l JOIN league_editors le ON le.league_id = l.id WHERE le.user_id = ? ORDER BY l.name COLLATE NOCASE`).all(user.id).map(leagueOut);
    return ok(res, { user, player, team, offersIn, offersOut, manageableLeagues: manageable });
  }

  /* ── Лиги ───────────────────────────────────────────────── */

  /* GET /api/leagues — список лиг с числом команд */
  if (seg[0] === "leagues" && seg.length === 1 && method === "GET") {
    const rows = db.prepare("SELECT * FROM leagues ORDER BY name COLLATE NOCASE").all();
    const list = rows.map((l) => ({
      ...leagueOut(l),
      teamsCount: db.prepare("SELECT COUNT(*) c FROM teams WHERE league_id = ?").get(l.id).c
    }));
    return ok(res, { leagues: list, canManage: canManageLeagues(user) });
  }

  /* POST /api/leagues — редактор лиги или админ добавляет лигу */
  if (seg[0] === "leagues" && seg.length === 1 && method === "POST") {
    if (!user) return fail(res, 401, "Нужно войти в аккаунт");
    if (!canManageLeagues(user)) return fail(res, 403, "Добавлять лиги могут только редакторы и администратор");
    const b = await readJson(req);
    const { errors, data } = validateLeague(b);
    if (hasErrors(errors)) return fail(res, 400, "Проверьте поля", { fields: errors });
    if (findLeagueByName(data.name)) return fail(res, 409, "Лига с таким названием уже есть", { fields: { name: "Уже есть" } });
    const info = q.insertLeague.run(null, data.name, data.city, data.description, user.id, now());
    const id = Number(info.lastInsertRowid);
    if (!user.is_admin) q.addEditor.run(id, user.id, user.id, now());
    return created(res, { league: leagueOut(q.leagueById.get(id)) });
  }

  /* GET /api/leagues/:id — лига, редакторы и команды */
  if (seg[0] === "leagues" && seg[1] && /^\d+$/.test(seg[1]) && seg.length === 2 && method === "GET") {
    const league = q.leagueById.get(Number(seg[1]));
    if (!league) return fail(res, 404, "Лига не найдена");
    const editors = q.editorsOfLeague.all(league.id);
    const teamsCount = db.prepare("SELECT COUNT(*) c FROM teams WHERE league_id = ?").get(league.id).c;
    return ok(res, { league: { ...leagueOut(league), teamsCount }, editors });
  }

  /* /api/leagues/:id (PATCH, DELETE), /api/leagues/:id/editors (GET, POST, DELETE) */
  if (seg[0] === "leagues" && seg[1] && /^\d+$/.test(seg[1])) {
    const league = q.leagueById.get(Number(seg[1]));
    if (!league) return fail(res, 404, "Лига не найдена");

    if (seg.length === 2 && method === "PATCH") {
      if (!user) return fail(res, 401, "Нужно войти");
      if (!canManageLeague(user, league.id)) return fail(res, 403, "Управлять лигой могут только её редакторы и администратор");
      const b = await readJson(req);
      const { errors, data } = validateLeague(b, { partial: true, current: league });
      if (hasErrors(errors)) return fail(res, 400, "Проверьте поля", { fields: errors });
      if (findLeagueByName(data.name, league.id)) return fail(res, 409, "Лига с таким названием уже есть", { fields: { name: "Уже есть" } });
      q.updateLeague.run(data.name, data.city, data.description, league.id);
      return ok(res, { league: leagueOut(q.leagueById.get(league.id)) });
    }

    if (seg.length === 2 && method === "DELETE") {
      if (!user) return fail(res, 401, "Нужно войти");
      if (!isAdmin(user)) return fail(res, 403, "Удалять лиги может только администратор");
      const teamsCount = db.prepare("SELECT COUNT(*) c FROM teams WHERE league_id = ?").get(league.id).c;
      if (teamsCount > 0) return fail(res, 409, `В лиге есть команды (${teamsCount}). Сначала переведите или распустите их.`);
      q.deleteLeague.run(league.id);
      return ok(res, { ok: true });
    }

    if (seg[2] === "editors") {
      if (seg.length === 3 && method === "GET") {
        return ok(res, { editors: q.editorsOfLeague.all(league.id) });
      }
      if (seg.length === 3 && method === "POST") {
        if (!user) return fail(res, 401, "Нужно войти");
        if (!canManageLeague(user, league.id)) return fail(res, 403, "Назначать редакторов могут только редакторы лиги и администратор");
        const b = await readJson(req);
        const target = q.userByEmail.get(str(b.email, 120).toLowerCase());
        if (!target) return fail(res, 404, "Пользователь с таким e-mail не найден — пусть сначала зарегистрируется");
        if (q.userEditorOfLeague.get(league.id, target.id)) return fail(res, 409, "Этот пользователь уже редактор лиги");
        q.addEditor.run(league.id, target.id, user.id, now());
        db.prepare("UPDATE users SET is_editor = 1 WHERE id = ?").run(target.id);
        return created(res, { ok: true, editors: q.editorsOfLeague.all(league.id) });
      }
      if (seg.length === 4 && /^\d+$/.test(seg[3]) && method === "DELETE") {
        if (!user) return fail(res, 401, "Нужно войти");
        if (!canManageLeague(user, league.id)) return fail(res, 403, "Снимать редакторов могут только редакторы лиги и администратор");
        const targetId = Number(seg[3]);
        q.removeEditor.run(league.id, targetId);
        if (!q.userIsEditorAny.get(targetId)) db.prepare("UPDATE users SET is_editor = 0 WHERE id = ?").run(targetId);
        return ok(res, { ok: true, editors: q.editorsOfLeague.all(league.id) });
      }
    }
  }

  /* ── Команды ────────────────────────────────────────────── */

  /* GET /api/teams — список команд с составом; ?league=ID, ?q=... */
  if (seg[0] === "teams" && seg.length === 1 && method === "GET") {
    const where = [];
    const args = [];
    if (url.searchParams.get("league") && /^\d+$/.test(url.searchParams.get("league"))) {
      where.push("league_id = ?"); args.push(Number(url.searchParams.get("league")));
    }
    if (url.searchParams.get("q")) {
      where.push("(name LIKE ? OR city LIKE ? OR slogan LIKE ? OR info LIKE ? OR captain_name LIKE ?)");
      const like = "%" + url.searchParams.get("q").replace(/[%_]/g, "") + "%";
      args.push(like, like, like, like, like);
    }
    const rows = db.prepare("SELECT * FROM teams" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY name COLLATE NOCASE").all(...args);
    const list = rows.map((t) => {
      const squad = db.prepare("SELECT * FROM players WHERE team_id = ?").all(t.id).map(playerOut);
      const avg = squad.length ? squad.reduce((s, p) => s + p.rating, 0) / squad.length : 0;
      return {
        ...teamOut(t), squadCount: squad.length,
        avgRating: Math.round(avg * 10) / 10,
        squadValue: squad.reduce((s, p) => s + (p.value || 0), 0),
        squad: squad.map((p) => ({ id: p.id, name: p.name, position: p.position, rating: p.rating, status: p.status }))
      };
    });
    return ok(res, { teams: list });
  }

  /* POST /api/teams — создать команду */
  if (seg[0] === "teams" && seg.length === 1 && method === "POST") {
    if (!user) return fail(res, 401, "Нужно войти в аккаунт");
    const b = await readJson(req);
    const { errors, data } = validateTeam(b);
    if (hasErrors(errors)) return fail(res, 400, "Проверьте поля", { fields: errors });
    if (findTeamByName(data.name)) return fail(res, 409, "Команда с таким названием уже есть", { fields: { name: "Уже занято" } });
    if (q.teamByCaptain.get(user.id)) {
      return fail(res, 409, "Вы уже капитан команды — можно редактировать только её");
    }
    const info = q.insertTeam.run(data.name, data.leagueId, data.kind, data.city, data.color, data.slogan, user.id, now());
    return created(res, { team: teamOut(q.teamById.get(Number(info.lastInsertRowid))) });
  }

  /* /api/teams/:id (GET, PATCH, DELETE), /api/teams/:id/events */
  if (seg[0] === "teams" && seg[1] && /^\d+$/.test(seg[1])) {
    const team = q.teamById.get(Number(seg[1]));
    if (!team) return fail(res, 404, "Команда не найдена");

    if (seg.length === 2 && method === "GET") {
      const squad = db.prepare("SELECT * FROM players WHERE team_id = ?").all(team.id).map(playerOut);
      const avg = squad.length ? squad.reduce((s, p) => s + p.rating, 0) / squad.length : 0;
      return ok(res, {
        team: {
          ...teamOut(team), squadCount: squad.length, avgRating: Math.round(avg * 10) / 10,
          squadValue: squad.reduce((s, p) => s + (p.value || 0), 0),
          squad: squad.map((p) => ({ id: p.id, name: p.name, position: p.position, rating: p.rating, status: p.status }))
        }
      });
    }
    if (seg[2] === "events" && method === "GET") {
      return ok(res, { team: teamOut(team), events: q.teamEvents.all(team.id, team.id).map(eventOut) });
    }
    if (seg.length === 2 && method === "PATCH") {
      if (!user) return fail(res, 401, "Нужно войти");
      if (team.captain_user_id == null) {
        if (!isAdmin(user)) return fail(res, 403, "Это команда из открытого источника — её может править только администратор");
      } else if (team.captain_user_id !== user.id) {
        return fail(res, 403, "Редактировать команду может только её капитан");
      }
      const b = await readJson(req);
      const { errors, data } = validateTeam(b, { partial: true, current: team });
      if (hasErrors(errors)) return fail(res, 400, "Проверьте поля", { fields: errors });
      if (findTeamByName(data.name, team.id)) return fail(res, 409, "Команда с таким названием уже есть", { fields: { name: "Уже занято" } });
      q.updateTeam.run(data.name, data.leagueId, data.kind, data.city, data.color, data.slogan, team.id);
      // справка из открытого источника и имя капитана — только для команд без аккаунта капитана, меняет админ
      if (team.captain_user_id == null && isAdmin(user)) {
        db.prepare("UPDATE teams SET info = ?, captain_name = ? WHERE id = ?")
          .run(b.info === undefined ? team.info : str(b.info, 600), b.captainName === undefined ? team.captain_name : str(b.captainName, 80), team.id);
      }
      return ok(res, { team: teamOut(q.teamById.get(team.id)) });
    }
    if (seg.length === 2 && method === "DELETE") {
      if (!user) return fail(res, 401, "Нужно войти");
      if (team.captain_user_id == null) return fail(res, 403, "Это команда из открытого источника — распустить её может только администратор");
      if (team.captain_user_id !== user.id) return fail(res, 403, "Распустить команду может только её капитан");
      runInTransaction(() => {
        const members = db.prepare("SELECT id, name FROM players WHERE team_id = ?").all(team.id);
        for (const m of members) {
          db.prepare("UPDATE players SET team_id = NULL, status = 'free', updated_at = ? WHERE id = ?").run(now(), m.id);
          q.insertEvent.run(today(), "free", m.id, m.name, team.id, team.name, null, null, null, "Команда распущена");
        }
        db.prepare("UPDATE players SET team_id = NULL, status = 'free', updated_at = ? WHERE team_id = ?").run(now(), team.id);
        q.deleteTeam.run(team.id);
      });
      return ok(res, { ok: true });
    }
  }

  /* ── Игроки ─────────────────────────────────────────────── */

  /* GET /api/players — список с фильтрами */
  if (seg[0] === "players" && seg.length === 1 && method === "GET") {
    const p = url.searchParams;
    const where = [];
    const args = [];
    const status = p.get("status");
    if (status === "open") where.push("status IN ('free','looking')");
    else if (status && STATUSES.includes(status)) { where.push("status = ?"); args.push(status); }
    if (p.get("position") && POSITIONS.includes(p.get("position"))) { where.push("position = ?"); args.push(p.get("position")); }
    if (p.get("league") && /^\d+$/.test(p.get("league"))) { where.push("looking_league = ?"); args.push(Number(p.get("league"))); }
    if (p.get("team") && /^\d+$/.test(p.get("team"))) { where.push("team_id = ?"); args.push(Number(p.get("team"))); }
    if (p.get("city")) { where.push("city = ?"); args.push(p.get("city")); }
    if (p.get("q")) {
      where.push("(name LIKE ? OR city LIKE ? OR bio LIKE ?)");
      const like = "%" + p.get("q").replace(/[%_]/g, "") + "%";
      args.push(like, like, like);
    }
    const sql = "SELECT * FROM players" + (where.length ? " WHERE " + where.join(" AND ") : "");
    const list = db.prepare(sql).all(...args).map(playerOut);
    const sort = p.get("sort") || "rating";
    list.sort((a, b) => {
      if (sort === "value") return (b.value || 0) - (a.value || 0);
      if (sort === "age") return a.age - b.age;
      if (sort === "name") return a.name.localeCompare(b.name, "ru");
      if (sort === "new") return b.createdAt.localeCompare(a.createdAt);
      return b.rating - a.rating;
    });
    return ok(res, { players: list });
  }

  /* POST /api/players — создать анкету */
  if (seg[0] === "players" && seg.length === 1 && method === "POST") {
    if (!user) return fail(res, 401, "Нужно войти в аккаунт");
    if (q.playerByUser.get(user.id)) return fail(res, 409, "У вас уже есть анкета — отредактируйте её");
    const b = await readJson(req);
    const { errors, data } = validatePlayer({ ...b, name: b.name || user.name, status: b.status || "looking" }, { requireName: false });
    if (hasErrors(errors)) return fail(res, 400, "Проверьте поля", { fields: errors });
    const info = q.insertPlayer.run(
      user.id, data.name, data.position, data.city, data.age, data.bio, data.status,
      null, data.lookingLeague, data.value, 1, JSON.stringify(data.skills), now(), now()
    );
    const player = playerOut(q.playerById.get(Number(info.lastInsertRowid)));
    if (data.status === "free") {
      q.insertEvent.run(today(), "free", player.id, player.name, null, null, null, null, null, "Присоединился как свободный агент");
    }
    return created(res, { player });
  }

  /* /api/players/:id (GET, PATCH) */
  if (seg[0] === "players" && seg[1] && /^\d+$/.test(seg[1])) {
    const row = q.playerById.get(Number(seg[1]));
    if (!row) return fail(res, 404, "Игрок не найден");

    if (seg.length === 2 && method === "GET") {
      return ok(res, { player: playerOut(row), events: q.playerEvents.all(row.id).map(eventOut) });
    }
    if (seg.length === 2 && method === "PATCH") {
      if (!user) return fail(res, 401, "Нужно войти");
      if (row.user_id !== user.id) return fail(res, 403, "Это не ваша анкета");
      const b = await readJson(req);
      const openToOffers = b.openToOffers !== undefined ? (b.openToOffers ? 1 : 0) : row.open_to_offers;
      const wasOpen = !!row.open_to_offers;

      // Допустимые переходы статуса:
      //   без команды: free ↔ looking; contract — только после принятия оффера
      //   в команде:   contract (открыт к предложениям) ↔ looking (ищет другую команду)
      let nextStatus = row.status;
      if (!row.team_id) {
        if (b.status === "free" || b.status === "looking") nextStatus = b.status;
        else if (b.status === "contract") {
          return fail(res, 400, "Проверьте поля", {
            fields: { status: "Статус «В команде» устанавливается автоматически, когда вы принимаете предложение" }
          });
        }
      } else {
        nextStatus = (b.status === "looking" || !openToOffers) ? "looking" : "contract";
      }
      const merged = {
        name: b.name !== undefined ? b.name : row.name,
        position: b.position !== undefined ? b.position : row.position,
        city: b.city !== undefined ? b.city : row.city,
        age: b.age !== undefined ? b.age : row.age,
        bio: b.bio !== undefined ? b.bio : row.bio,
        status: nextStatus,
        lookingLeague: b.lookingLeague !== undefined ? b.lookingLeague : row.looking_league,
        value: b.value !== undefined ? b.value : row.value,
        skills: b.skills !== undefined ? b.skills : parseSkills(row.skills_json)
      };
      const { errors, data } = validatePlayer(merged);
      if (hasErrors(errors)) return fail(res, 400, "Проверьте поля", { fields: errors });

      q.updatePlayer.run(
        data.name, data.position, data.city, data.age, data.bio,
        data.status, row.team_id, data.lookingLeague, data.value, openToOffers,
        JSON.stringify(data.skills), now(), row.id
      );
      if (!wasOpen && openToOffers) {
        q.insertEvent.run(today(), "free", row.id, data.name, row.team_id,
          row.team_id ? q.teamById.get(row.team_id)?.name : null, null, null, null, "Открыт к предложениям");
      }
      return ok(res, { player: playerOut(q.playerById.get(row.id)) });
    }
  }

  /* GET /api/events — лента */
  if (seg[0] === "events" && seg.length === 1 && method === "GET") {
    const type = url.searchParams.get("type");
    const rows = (type && ["transfer", "free", "rumor"].includes(type))
      ? db.prepare("SELECT * FROM events WHERE type = ? ORDER BY date DESC, id DESC").all(type)
      : db.prepare("SELECT * FROM events ORDER BY date DESC, id DESC").all();
    return ok(res, { events: rows.map(eventOut) });
  }

  /* ── Офферы ─────────────────────────────────────────────── */

  /* POST /api/offers — предложение игроку от команды капитана */
  if (seg[0] === "offers" && seg.length === 1 && method === "POST") {
    if (!user) return fail(res, 401, "Нужно войти в аккаунт");
    const team = q.teamByCaptain.get(user.id);
    if (!team) return fail(res, 403, "Предлагать переход могут только капитаны команд. Создайте команду или войдите как её капитан.");
    const b = await readJson(req);
    const playerRow = q.playerById.get(Number(b.playerId));
    if (!playerRow) return fail(res, 404, "Игрок не найден");
    if (playerRow.user_id === user.id) return fail(res, 400, "Нельзя предложить контракт самому себе");
    if (playerRow.team_id === team.id) return fail(res, 400, "Игрок уже в вашей команде");
    if (!playerRow.open_to_offers) return fail(res, 400, "Игрок сейчас не рассматривает предложения");
    if (q.offerExists.get(playerRow.id, team.id)) return fail(res, 409, "Вы уже отправили предложение этому игроку");
    const fee = intOrNull(b.fee, 0, 100_000_000);
    const message = str(b.message, 400);
    q.insertOffer.run(playerRow.id, team.id, user.id, fee, message, now());
    return created(res, { ok: true });
  }

  /* POST /api/offers/:id/accept */
  if (seg[0] === "offers" && seg[1] && /^\d+$/.test(seg[1]) && seg[2] === "accept" && method === "POST") {
    if (!user) return fail(res, 401, "Нужно войти");
    const offer = q.offerById.get(Number(seg[1]));
    if (!offer) return fail(res, 404, "Предложение не найдено");
    const playerRow = q.playerById.get(offer.player_id);
    if (!playerRow || playerRow.user_id !== user.id) return fail(res, 403, "Принять предложение может только сам игрок");
    if (offer.status !== "pending") return fail(res, 409, "Предложение уже обработано");
    const team = q.teamById.get(offer.team_id);
    if (!team) return fail(res, 404, "Команда не найдена");
    const fromTeam = playerRow.team_id ? q.teamById.get(playerRow.team_id) : null;
    runInTransaction(() => {
      db.prepare("UPDATE players SET team_id = ?, status = 'contract', updated_at = ? WHERE id = ?").run(team.id, now(), playerRow.id);
      q.setOfferStatus.run("accepted", now(), offer.id);
      q.acceptOtherOffers.run(now(), playerRow.id, offer.id);
      q.insertEvent.run(
        today(), "transfer", playerRow.id, playerRow.name,
        fromTeam ? fromTeam.id : null, fromTeam ? fromTeam.name : null,
        team.id, team.name, offer.fee ?? null,
        fromTeam ? `Переход из «${fromTeam.name}»` : "Переход свободного агента"
      );
    });
    return ok(res, { ok: true, player: playerOut(q.playerById.get(playerRow.id)) });
  }

  /* POST /api/offers/:id/decline — отклоняет игрок или отзывает капитан */
  if (seg[0] === "offers" && seg[1] && /^\d+$/.test(seg[1]) && seg[2] === "decline" && method === "POST") {
    if (!user) return fail(res, 401, "Нужно войти");
    const offer = q.offerById.get(Number(seg[1]));
    if (!offer) return fail(res, 404, "Предложение не найдено");
    const playerRow = q.playerById.get(offer.player_id);
    const team = q.teamById.get(offer.team_id);
    const isPlayer = playerRow && playerRow.user_id === user.id;
    const isCaptain = team && team.captain_user_id === user.id;
    if (!isPlayer && !isCaptain) return fail(res, 403, "Недостаточно прав");
    if (offer.status !== "pending") return fail(res, 409, "Предложение уже обработано");
    q.setOfferStatus.run("declined", now(), offer.id);
    return ok(res, { ok: true });
  }

  return fail(res, 404, "Не найдено");
}

/* ── Статика ──────────────────────────────────────────────── */
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon"
};

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, "Forbidden");
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // SPA: неизвестные пути отдаём index.html
      res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache" });
      fs.createReadStream(path.join(PUBLIC_DIR, "index.html")).pipe(res);
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": file.endsWith("index.html") ? "no-cache" : "public, max-age=300"
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) await handleApi(req, res, url);
    else serveStatic(req, res, url);
  } catch (err) {
    if (!err.status) console.error(err);
    if (!res.headersSent) fail(res, err.status || 500, err.status ? err.message : "Внутренняя ошибка сервера");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`КВН Трансферы (Саратовская область) запущены: http://localhost:${PORT}`);
});

module.exports = server;
