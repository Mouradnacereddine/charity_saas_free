#!/usr/bin/env node
/**
 * Sauvegarde et restauration complètes de la base Neon.
 *
 *   node scripts/neon-backup.mjs backup [--out <dossier>]
 *   node scripts/neon-backup.mjs restore <dossier-ou-sauvegarde.dump> --confirm
 *   node scripts/neon-backup.mjs verify <dossier-ou-sauvegarde.dump>
 *
 * La sauvegarde contient TOUTES les tables publiques, leurs données et leurs
 * relations : dump PostgreSQL restaurable, SQL lisible, JSON, CSV et une
 * visionneuse HTML autonome qui s'ouvre directement dans le navigateur.
 *
 * La connexion utilise l'URL directe (non poolée) de Neon : DATABASE_URL si
 * elle n'est pas poolée, sinon DATABASE_URL_UNPOOLED, sinon l'URL poolée avec
 * le suffixe « -pooler » retiré. Aucun secret n'est écrit dans les fichiers.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKUP_ROOT = path.join(ROOT, 'backups', 'neon');
const DUMP_NAME = 'sauvegarde-complete.dump';
const INITIAL_DATABASE_URL = process.env.DATABASE_URL;

function loadEnv() {
  for (const file of [
    path.join(ROOT, '.env.local'),
    path.join(ROOT, 'server', '.env.local'),
    path.join(ROOT, 'server', '.env'),
    path.join(ROOT, '.env'),
  ]) {
    if (fs.existsSync(file)) dotenv.config({ path: file, quiet: true });
  }
}

function getDirectDatabaseUrl() {
  loadEnv();
  const raw = INITIAL_DATABASE_URL || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!raw) {
    throw new Error('DATABASE_URL ou DATABASE_URL_UNPOOLED manquant (vérifie .env.local ou server/.env.local).');
  }
  const url = new URL(raw);
  // Neon refuse pg_dump/pg_restore sur l'endpoint poolé.
  if (/-pooler\./.test(url.hostname)) {
    url.hostname = url.hostname.replace('-pooler.', '.');
  }
  return url;
}

function pgEnv(url) {
  const env = {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
    PGSSLMODE: url.searchParams.get('sslmode') || 'require',
    PGAPPNAME: 'charity-saas-backup',
  };
  const options = url.searchParams.get('options');
  if (options) env.PGOPTIONS = options;
  return env;
}

function redactedTarget(url) {
  return `${url.hostname}/${decodeURIComponent(url.pathname.replace(/^\//, ''))}`;
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function runCommand(command, args, url) {
  const result = spawnSync(command, args, {
    env: pgEnv(url),
    stdio: ['ignore', 'inherit', 'inherit'],
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} a échoué (code ${result.status}).`);
  }
}

function timestampSlug(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

function uniqueDir(base) {
  if (!fs.existsSync(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Impossible de créer un dossier de sauvegarde unique sous ${base}`);
}

function jsonSafe(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (Buffer.isBuffer(value)) return { type: 'Buffer', base64: value.toString('base64') };
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = jsonSafe(v);
    return out;
  }
  return value;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text;
  if (value instanceof Date) text = value.toISOString();
  else if (Buffer.isBuffer(value)) text = value.toString('base64');
  else if (typeof value === 'object') text = JSON.stringify(value);
  else text = String(value);
  // Neutralise les formules dans les tableurs (les fichiers CSV servent
  // uniquement à la consultation ; le dump/JSON conserve les valeurs exactes).
  if (/^[\t\r ]*[=+@]/.test(text) || /^[\t\r ]*-(?![\d\s])/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let read;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function listFilesRecursive(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFilesRecursive(full));
    else files.push(full);
  }
  return files.sort();
}

function chmodTree(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      fs.chmodSync(full, 0o700);
      chmodTree(full);
    } else {
      fs.chmodSync(full, 0o600);
    }
  }
}

async function fetchDatabase(url) {
  const client = new pg.Client({
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    ssl: url.searchParams.get('sslmode') === 'disable' ? false : { rejectUnauthorized: false },
    application_name: 'charity-saas-backup',
  });
  await client.connect();
  try {
    const tableRes = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    const tableNames = tableRes.rows.map((r) => r.table_name);

    const colRes = await client.query(`
      SELECT table_name, ordinal_position, column_name, data_type, udt_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position
    `);
    const columnsByTable = {};
    for (const row of colRes.rows) {
      (columnsByTable[row.table_name] ||= []).push({
        name: row.column_name,
        dataType: row.data_type,
        udtName: row.udt_name,
        nullable: row.is_nullable === 'YES',
        defaultValue: row.column_default,
      });
    }

    const fkRes = await client.query(`
      SELECT cl.relname AS table_name,
             att.attname AS column_name,
             fcl.relname AS target_table,
             fatt.attname AS target_column,
             CASE con.confdeltype
               WHEN 'a' THEN 'NO ACTION'
               WHEN 'r' THEN 'RESTRICT'
               WHEN 'c' THEN 'CASCADE'
               WHEN 'n' THEN 'SET NULL'
               WHEN 'd' THEN 'SET DEFAULT'
             END AS on_delete
      FROM pg_constraint con
      JOIN pg_class cl ON cl.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = 'public'
      JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum
      JOIN pg_class fcl ON fcl.oid = con.confrelid
      JOIN LATERAL unnest(con.confkey) WITH ORDINALITY AS fk(attnum, ord) ON fk.ord = k.ord
      JOIN pg_attribute fatt ON fatt.attrelid = con.confrelid AND fatt.attnum = fk.attnum
      WHERE con.contype = 'f'
      ORDER BY cl.relname, att.attname
    `);

    const tables = {};
    let totalRows = 0;
    for (const name of tableNames) {
      const rowsRes = await client.query(`SELECT * FROM ${quoteIdent(name)}`);
      const countRes = await client.query(`SELECT count(*)::int AS n FROM ${quoteIdent(name)}`);
      if (rowsRes.rows.length !== countRes.rows[0].n) {
        throw new Error(`Lecture incohérente de la table ${name} (${rowsRes.rows.length} lignes lues sur ${countRes.rows[0].n}).`);
      }
      tables[name] = {
        rowCount: rowsRes.rows.length,
        columns: columnsByTable[name] || [],
        rows: rowsRes.rows.map(jsonSafe),
      };
      totalRows += rowsRes.rows.length;
    }

    return {
      tables,
      relations: fkRes.rows,
      totalRows,
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    };
  } finally {
    await client.end();
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsonForHtml(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildViewerHtml(data, meta) {
  const embedded = jsonForHtml({
    meta,
    tables: data.tables,
    relations: data.relations,
  });
  const tableNames = Object.keys(data.tables);

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sauvegarde Neon — ${escapeHtml(meta.createdAt)}</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f7f9; --panel:#ffffff; --text:#172033; --muted:#62708a; --border:#d9dfeb; --accent:#2257d6; --accent-soft:#e9efff; --danger:#b42318; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0f1420; --panel:#161d2c; --text:#e8edf7; --muted:#9aa8bf; --border:#2b364b; --accent:#7ea2ff; --accent-soft:#1d2b4a; } }
  * { box-sizing: border-box; }
  body { margin:0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
  header { padding:18px 24px; background:var(--panel); border-bottom:1px solid var(--border); }
  header h1 { margin:0 0 6px; font-size:20px; }
  header p { margin:2px 0; color:var(--muted); font-size:13px; }
  main { display:grid; grid-template-columns: 280px 1fr; min-height: calc(100vh - 96px); }
  aside { border-right:1px solid var(--border); background:var(--panel); padding:14px; overflow:auto; }
  aside h2 { font-size:12px; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); margin:0 0 8px; }
  aside input, section input { width:100%; padding:8px 10px; border:1px solid var(--border); border-radius:8px; background:var(--bg); color:var(--text); font-size:13px; }
  .nav-button { display:flex; justify-content:space-between; gap:8px; width:100%; text-align:left; border:0; background:transparent; color:var(--text); padding:8px 10px; border-radius:8px; cursor:pointer; font-size:13px; margin-top:2px; }
  .nav-button:hover { background:var(--bg); }
  .nav-button.active { background:var(--accent-soft); color:var(--accent); font-weight:600; }
  .nav-count { color:var(--muted); font-variant-numeric:tabular-nums; }
  section { padding:16px 20px; min-width:0; }
  .toolbar { display:flex; flex-wrap:wrap; gap:12px; align-items:center; margin-bottom:12px; }
  .toolbar h2 { margin:0; font-size:17px; }
  .toolbar .search { flex:1; min-width:220px; max-width:420px; }
  .muted { color:var(--muted); font-size:12px; }
  .table-wrap { overflow:auto; border:1px solid var(--border); border-radius:10px; background:var(--panel); max-height:calc(100vh - 250px); }
  table { border-collapse:collapse; width:max-content; min-width:100%; font-size:12.5px; }
  th, td { border-bottom:1px solid var(--border); border-right:1px solid var(--border); padding:6px 8px; text-align:left; vertical-align:top; white-space:pre-wrap; max-width:420px; word-break:break-word; }
  th { position:sticky; top:0; background:var(--panel); z-index:1; font-weight:600; white-space:nowrap; }
  tr:last-child td { border-bottom:0; }
  td.empty { color:var(--muted); font-style:italic; }
  .pager { display:flex; align-items:center; gap:10px; margin-top:10px; }
  button.page { padding:6px 12px; border:1px solid var(--border); border-radius:8px; background:var(--panel); color:var(--text); cursor:pointer; }
  button.page:disabled { opacity:.45; cursor:default; }
  .relations { overflow:auto; border:1px solid var(--border); border-radius:10px; background:var(--panel); }
  .relations table { width:100%; }
  @media (max-width: 800px) { main { grid-template-columns:1fr; } aside { border-right:0; border-bottom:1px solid var(--border); max-height:240px; } }
</style>
</head>
<body>
<header>
  <h1>Sauvegarde complète Neon — ${escapeHtml(meta.database)}</h1>
  <p>Créée le ${escapeHtml(meta.createdAt)} · ${tableNames.length} tables · ${data.totalRows} lignes · ${data.relations.length} relations</p>
  <p>Fichier de consultation hors ligne. Les données affichées sont celles de la sauvegarde, pas de la base actuelle.</p>
</header>
<main>
  <aside>
    <h2>Tables</h2>
    <input id="table-filter" type="search" placeholder="Filtrer les tables…" aria-label="Filtrer les tables">
    <div id="table-list"></div>
    <h2 style="margin-top:16px">Structure</h2>
    <button class="nav-button" id="relations-button" type="button">Relations entre tables <span class="nav-count">${data.relations.length}</span></button>
  </aside>
  <section>
    <div class="toolbar">
      <h2 id="current-title">Choisis une table</h2>
      <div class="search"><input id="row-search" type="search" placeholder="Rechercher dans cette table…" aria-label="Rechercher dans cette table"></div>
    </div>
    <p class="muted" id="row-summary"></p>
    <div id="data-view" class="table-wrap"></div>
    <div class="pager" id="pager" hidden>
      <button class="page" id="prev-page" type="button">← Précédent</button>
      <span class="muted" id="page-info"></span>
      <button class="page" id="next-page" type="button">Suivant →</button>
    </div>
  </section>
</main>
<script type="application/json" id="backup-data">${embedded}</script>
<script>
(function () {
  var data = JSON.parse(document.getElementById('backup-data').textContent);
  var tableNames = Object.keys(data.tables).sort();
  var currentTable = '';
  var currentPage = 0;
  var pageSize = 100;
  var query = '';
  var relationsMode = false;

  var tableList = document.getElementById('table-list');
  var tableFilter = document.getElementById('table-filter');
  var currentTitle = document.getElementById('current-title');
  var rowSearch = document.getElementById('row-search');
  var rowSummary = document.getElementById('row-summary');
  var dataView = document.getElementById('data-view');
  var pager = document.getElementById('pager');
  var pageInfo = document.getElementById('page-info');
  var prevPage = document.getElementById('prev-page');
  var nextPage = document.getElementById('next-page');

  function cellText(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  function renderSidebar() {
    tableList.textContent = '';
    var filter = (tableFilter.value || '').toLowerCase();
    tableNames.forEach(function (name) {
      if (filter && name.toLowerCase().indexOf(filter) === -1) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-button' + (!relationsMode && currentTable === name ? ' active' : '');
      var label = document.createElement('span');
      label.textContent = name;
      var count = document.createElement('span');
      count.className = 'nav-count';
      count.textContent = String(data.tables[name].rowCount);
      btn.appendChild(label);
      btn.appendChild(count);
      btn.addEventListener('click', function () { selectTable(name); });
      tableList.appendChild(btn);
    });
    var relationsButton = document.getElementById('relations-button');
    relationsButton.classList.toggle('active', relationsMode);
  }

  function selectTable(name) {
    relationsMode = false;
    currentTable = name;
    currentPage = 0;
    query = '';
    rowSearch.value = '';
    rowSearch.hidden = false;
    renderSidebar();
    renderCurrent();
  }

  function showRelations() {
    relationsMode = true;
    currentTable = '';
    query = '';
    rowSearch.value = '';
    rowSearch.hidden = true;
    pager.hidden = true;
    renderSidebar();
    renderCurrent();
  }

  function filteredRows() {
    var rows = data.tables[currentTable].rows;
    if (!query) return rows;
    var q = query.toLowerCase();
    return rows.filter(function (row) {
      return JSON.stringify(row).toLowerCase().indexOf(q) !== -1;
    });
  }

  function renderRelations() {
    currentTitle.textContent = 'Relations entre tables (clés étrangères)';
    rowSummary.textContent = data.relations.length + ' relation(s) déclarée(s) dans le schéma.';
    var wrap = document.createElement('div');
    wrap.className = 'relations';
    var table = document.createElement('table');
    var thead = document.createElement('thead');
    var headRow = document.createElement('tr');
    ['Table source', 'Colonne', 'Table cible', 'Colonne cible', 'Suppression'].forEach(function (title) {
      var th = document.createElement('th');
      th.textContent = title;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = document.createElement('tbody');
    data.relations.forEach(function (rel) {
      var tr = document.createElement('tr');
      [rel.table_name, rel.column_name, rel.target_table, rel.target_column, rel.on_delete].forEach(function (val) {
        var td = document.createElement('td');
        td.textContent = val == null ? '' : String(val);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    dataView.textContent = '';
    dataView.appendChild(wrap);
  }

  function renderCurrent() {
    if (relationsMode) { renderRelations(); return; }
    if (!currentTable) return;
    var tableData = data.tables[currentTable];
    var rows = filteredRows();
    var totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    if (currentPage >= totalPages) currentPage = totalPages - 1;

    currentTitle.textContent = currentTable;
    rowSummary.textContent = rows.length + ' ligne(s) affichée(s) sur ' + tableData.rowCount + ' — ' + tableData.columns.length + ' colonne(s)';
    pager.hidden = rows.length <= pageSize;

    var columns = tableData.columns.map(function (c) { return c.name; });
    if (columns.length === 0 && rows.length > 0) columns = Object.keys(rows[0]);

    var table = document.createElement('table');
    var thead = document.createElement('thead');
    var headRow = document.createElement('tr');
    columns.forEach(function (col) {
      var th = document.createElement('th');
      th.textContent = col;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = document.createElement('tbody');
    var start = currentPage * pageSize;
    var pageRows = rows.slice(start, start + pageSize);
    if (pageRows.length === 0) {
      var emptyRow = document.createElement('tr');
      var emptyCell = document.createElement('td');
      emptyCell.colSpan = Math.max(1, columns.length);
      emptyCell.className = 'empty';
      emptyCell.textContent = tableData.rowCount === 0 ? 'Table vide' : 'Aucune ligne ne correspond à la recherche';
      emptyRow.appendChild(emptyCell);
      tbody.appendChild(emptyRow);
    } else {
      pageRows.forEach(function (row) {
        var tr = document.createElement('tr');
        columns.forEach(function (col) {
          var td = document.createElement('td');
          td.dir = 'auto';
          td.textContent = cellText(row[col]);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
    }
    table.appendChild(tbody);
    dataView.textContent = '';
    dataView.appendChild(table);

    pageInfo.textContent = 'Page ' + (currentPage + 1) + ' / ' + totalPages;
    prevPage.disabled = currentPage === 0;
    nextPage.disabled = currentPage >= totalPages - 1;
  }

  tableFilter.addEventListener('input', renderSidebar);
  rowSearch.addEventListener('input', function () {
    query = rowSearch.value.trim();
    currentPage = 0;
    renderCurrent();
  });
  prevPage.addEventListener('click', function () { if (currentPage > 0) { currentPage--; renderCurrent(); } });
  nextPage.addEventListener('click', function () { currentPage++; renderCurrent(); });
  document.getElementById('relations-button').addEventListener('click', showRelations);

  renderSidebar();
  var preferred = tableNames.indexOf('Transaction') !== -1 ? 'Transaction' : tableNames[0];
  if (preferred) selectTable(preferred);
})();
</script>
</body>
</html>
`;
}

async function backup(options) {
  const url = getDirectDatabaseUrl();
  const created = new Date();
  const slug = timestampSlug(created);
  const outDir = options.out
    ? uniqueDir(path.resolve(options.out))
    : uniqueDir(path.join(BACKUP_ROOT, `neon-${slug}`));

  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(outDir, 'csv'), { recursive: true, mode: 0o700 });

  const dumpPath = path.join(outDir, DUMP_NAME);
  const sqlPath = path.join(outDir, 'sauvegarde-complete.sql');
  const schemaPath = path.join(outDir, 'schema.sql');

  console.log(`Sauvegarde de ${redactedTarget(url)} vers ${outDir}`);
  console.log('1/4 — Dump PostgreSQL restaurable…');
  runCommand('pg_dump', [
    '--format=custom', '--compress=6', '--no-owner', '--no-privileges', '--file', dumpPath,
  ], url);

  console.log('2/4 — SQL lisible et schéma…');
  runCommand('pg_dump', [
    '--format=plain', '--clean', '--if-exists', '--no-owner', '--no-privileges', '--file', sqlPath,
  ], url);
  runCommand('pg_dump', [
    '--schema-only', '--no-owner', '--no-privileges', '--file', schemaPath,
  ], url);

  console.log('3/4 — Lecture des tables, relations, JSON et CSV…');
  const data = await fetchDatabase(url);

  const meta = {
    formatVersion: 1,
    createdAt: created.toISOString(),
    database: data.database,
    tableCount: Object.keys(data.tables).length,
    totalRows: data.totalRows,
    relationCount: data.relations.length,
    dumpFile: DUMP_NAME,
  };

  const jsonPath = path.join(outDir, 'donnees.json');
  fs.writeFileSync(jsonPath, JSON.stringify({ meta, tables: data.tables, relations: data.relations }, null, 2) + '\n', { mode: 0o600 });

  for (const [name, table] of Object.entries(data.tables)) {
    const columns = table.columns.length > 0 ? table.columns.map((c) => c.name) : Object.keys(table.rows[0] || {});
    const lines = [columns.map(csvCell).join(',')];
    for (const row of table.rows) {
      lines.push(columns.map((col) => csvCell(row[col])).join(','));
    }
    fs.writeFileSync(path.join(outDir, 'csv', `${name}.csv`), '\uFEFF' + lines.join('\r\n') + '\r\n', { mode: 0o600 });
  }

  fs.writeFileSync(path.join(outDir, 'relations.json'), JSON.stringify(data.relations, null, 2) + '\n', { mode: 0o600 });

  console.log('4/4 — Visionneuse HTML et empreintes…');
  const viewerPath = path.join(outDir, 'visualiser.html');
  fs.writeFileSync(viewerPath, buildViewerHtml(data, meta), { mode: 0o600 });

  const files = listFilesRecursive(outDir).map((file) => {
    const stat = fs.statSync(file);
    return {
      path: path.relative(outDir, file).split(path.sep).join('/'),
      bytes: stat.size,
      sha256: sha256File(file),
    };
  });
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({
    ...meta,
    files,
  }, null, 2) + '\n', { mode: 0o600 });

  chmodTree(outDir);

  const dumpBytes = fs.statSync(dumpPath).size;
  console.log('');
  console.log(`Sauvegarde terminée : ${meta.tableCount} tables, ${meta.totalRows} lignes, ${meta.relationCount} relations.`);
  console.log(`Dump restaurable : ${dumpPath} (${(dumpBytes / 1024).toFixed(1)} Ko)`);
  console.log(`À consulter dans le navigateur : ${viewerPath}`);
  console.log(`Dossier complet : ${outDir}`);
  console.log('');
  console.log('Pour restaurer plus tard (remplace TOUTES les données actuelles de Neon) :');
  console.log(`  node scripts/neon-backup.mjs restore "${outDir}" --confirm`);
}

function resolveDumpPath(target) {
  const resolved = path.resolve(target);
  if (!fs.existsSync(resolved)) throw new Error(`Sauvegarde introuvable : ${resolved}`);
  if (fs.statSync(resolved).isDirectory()) {
    const dump = path.join(resolved, DUMP_NAME);
    if (!fs.existsSync(dump)) throw new Error(`Fichier ${DUMP_NAME} introuvable dans ${resolved}`);
    return dump;
  }
  return resolved;
}

function verify(target) {
  const dump = resolveDumpPath(target);
  const result = spawnSync('pg_restore', ['--list', dump], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stderr || '');
    throw new Error('Archive illisible ou corrompue.');
  }
  const lines = result.stdout.split('\n').filter((line) => line && !line.startsWith(';'));
  console.log(`Archive valide : ${dump}`);
  console.log(`${lines.length} entrées dans l'archive (tables, données, contraintes, index).`);
}

function restore(target, options) {
  const url = getDirectDatabaseUrl();
  const dump = resolveDumpPath(target);
  verify(dump);

  if (!options.confirm) {
    console.log('');
    console.log(`ATTENTION : la restauration va remplacer TOUTES les données de ${redactedTarget(url)}.`);
    console.log('Sauvegarde d\'abord la base actuelle : node scripts/neon-backup.mjs backup');
    console.log('Puis relance avec --confirm :');
    console.log(`  node scripts/neon-backup.mjs restore "${path.resolve(target)}" --confirm`);
    process.exitCode = 1;
    return;
  }

  console.log(`Restauration de ${dump} vers ${redactedTarget(url)}…`);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  runCommand('pg_restore', [
    '--clean', '--if-exists', '--no-owner', '--no-privileges',
    '--single-transaction', '--exit-on-error',
    '--dbname', database, dump,
  ], url);
  console.log('Restauration terminée avec succès.');
}

function printHelp() {
  console.log(`Utilisation :
  node scripts/neon-backup.mjs backup [--out <dossier>]
      Exporte toutes les tables, données et relations dans backups/neon/neon-AAAA-MM-JJ_HH-MM-SS/
      (dump .dump restaurable, .sql lisible, JSON, CSV, visualiser.html, manifest.json).

  node scripts/neon-backup.mjs verify <dossier-ou-fichier.dump>
      Vérifie qu'une archive est lisible sans rien modifier.

  node scripts/neon-backup.mjs restore <dossier-ou-fichier.dump> --confirm
      Remplace TOUTES les données de la base cible par la sauvegarde.
      Sans --confirm, affiche seulement l'avertissement et la commande à relancer.`);
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    return { command: 'help' };
  }
  if (command === 'backup') {
    let out;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--out') out = rest[++i];
      else throw new Error(`Option inconnue : ${rest[i]}`);
    }
    return { command, options: { out } };
  }
  if (command === 'restore') {
    let target;
    let confirm = false;
    for (const arg of rest) {
      if (arg === '--confirm') confirm = true;
      else if (arg.startsWith('--')) throw new Error(`Option inconnue : ${arg}`);
      else if (!target) target = arg;
      else throw new Error(`Argument inattendu : ${arg}`);
    }
    if (!target) throw new Error('Indique le dossier ou le fichier .dump à restaurer.');
    return { command, options: { target, confirm } };
  }
  if (command === 'verify') {
    if (rest.length !== 1) throw new Error('Indique le dossier ou le fichier .dump à vérifier.');
    return { command, options: { target: rest[0] } };
  }
  throw new Error(`Commande inconnue : ${command}`);
}

async function main() {
  try {
    const parsed = parseArgs(process.argv.slice(2));
    if (parsed.command === 'help') return printHelp();
    if (parsed.command === 'backup') return await backup(parsed.options);
    if (parsed.command === 'restore') return restore(parsed.options.target, parsed.options);
    if (parsed.command === 'verify') return verify(parsed.options.target);
  } catch (error) {
    console.error(`Erreur : ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
