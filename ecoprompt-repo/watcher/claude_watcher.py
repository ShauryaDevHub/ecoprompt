#!/usr/bin/env python3
"""
Claude Code Energy Watcher
Watches ~/.claude/projects/ for new sessions, stores in SQLite,
serves exact token + energy data to the browser widget via localhost:3748

Run once: python claude_watcher.py
Add to Windows startup to run automatically on boot.

Methodology: Jegham et al. 2025 (arxiv 2505.09598)
  Emission factors (gCO2e per million tokens, Sonnet measured, others extrapolated):
  Haiku:  input=95,  output=570,  cache_create=95,  cache_read=9.5
  Sonnet: input=190, output=1140, cache_create=190, cache_read=19
  Opus:   input=500, output=3000, cache_create=500, cache_read=50
  AWS PUE 1.14, grid 0.287 kgCO2/kWh
  Tree absorption: 21,772 mgCO2/yr (Nowak & Crane 2002, USDA)
"""

import json
import os
import sys
import glob
import time
import sqlite3
import threading
import hashlib
from datetime import datetime
from pathlib import Path
from http.server import HTTPServer, BaseHTTPRequestHandler

# ── Config ────────────────────────────────────────────────────────────────────
PORT       = 3748
DB_NAME    = 'claude_energy.db'
POLL_SECS  = 10   # check for new sessions every 10 seconds
TREE_G     = 21_772    # gCO2/year per tree (Nowak & Crane 2002 / EPA)
TREE_MG    = 21_772_000  # mgCO2/year per tree

# ── Emission factors (gCO2e per million tokens) ───────────────────────────────
FACTORS = {
    'haiku':  {'input': 95,  'output': 570,  'cache_create': 95,  'cache_read': 9.5},
    'sonnet': {'input': 190, 'output': 1140, 'cache_create': 190, 'cache_read': 19},
    'opus':   {'input': 500, 'output': 3000, 'cache_create': 500, 'cache_read': 50},
}

def get_model_key(model_str):
    if not model_str: return 'sonnet'
    m = model_str.lower()
    if 'haiku' in m: return 'haiku'
    if 'opus'  in m: return 'opus'
    return 'sonnet'

def calc_co2_mg(tok_in, tok_out, tok_cc, tok_cr, model_key):
    f = FACTORS.get(model_key, FACTORS['sonnet'])
    g = (tok_in*f['input'] + tok_out*f['output'] +
         tok_cc*f['cache_create'] + tok_cr*f['cache_read']) / 1_000_000
    return g * 1000  # gCO2 → mgCO2

# ── Find Claude dir ───────────────────────────────────────────────────────────
def find_claude_dir():
    candidates = [
        Path.home() / '.claude',
        Path(os.environ.get('USERPROFILE', '')) / '.claude',
        Path(os.environ.get('APPDATA', '')) / 'Claude',
    ]
    for p in candidates:
        if p.exists() and (p / 'projects').exists():
            return p
    return None

# ── Database ──────────────────────────────────────────────────────────────────
def init_db(db_path):
    con = sqlite3.connect(db_path)
    cur = con.cursor()
    cur.executescript("""
        CREATE TABLE IF NOT EXISTS messages (
            id               TEXT PRIMARY KEY,
            timestamp        TEXT,
            session_id       TEXT,
            model            TEXT,
            model_key        TEXT,
            tok_in           INTEGER DEFAULT 0,
            tok_out          INTEGER DEFAULT 0,
            tok_cache_create INTEGER DEFAULT 0,
            tok_cache_read   INTEGER DEFAULT 0,
            co2_mg           REAL DEFAULT 0,
            file_path        TEXT
        );
        CREATE TABLE IF NOT EXISTS processed_files (
            file_path   TEXT PRIMARY KEY,
            file_hash   TEXT,
            last_size   INTEGER DEFAULT 0,
            processed_at TEXT
        );
    """)
    con.commit()
    con.close()

def file_hash(path):
    """Get hash of file to detect changes."""
    try:
        with open(path, 'rb') as f:
            return hashlib.md5(f.read()).hexdigest()
    except:
        return ''

def file_size(path):
    try:
        return os.path.getsize(path)
    except:
        return 0

def get_processed(db_path, file_path):
    con = sqlite3.connect(db_path)
    cur = con.cursor()
    cur.execute("SELECT file_hash, last_size FROM processed_files WHERE file_path=?",
                (str(file_path),))
    row = cur.fetchone()
    con.close()
    return row  # (hash, size) or None

def mark_processed(db_path, file_path, fhash, fsize):
    con = sqlite3.connect(db_path)
    cur = con.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO processed_files
        (file_path, file_hash, last_size, processed_at)
        VALUES (?,?,?,?)
    """, (str(file_path), fhash, fsize, datetime.utcnow().isoformat()))
    con.commit()
    con.close()

def parse_and_store(db_path, file_path):
    """Parse JSONL file, store new records in DB."""
    new_count = 0
    con = sqlite3.connect(db_path)
    cur = con.cursor()

    try:
        with open(file_path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line: continue
                try:
                    r = json.loads(line)
                    if r.get('type') != 'assistant': continue

                    msg   = r.get('message', {})
                    usage = msg.get('usage', {})
                    model = msg.get('model', '')

                    tok_in = usage.get('input_tokens', 0)
                    tok_out = usage.get('output_tokens', 0)
                    tok_cc  = usage.get('cache_creation_input_tokens', 0)
                    tok_cr  = usage.get('cache_read_input_tokens', 0)

                    if tok_in == 0 and tok_out == 0: continue

                    uid       = r.get('uuid', '') or f"{r.get('sessionId','')}-{r.get('timestamp','')}"
                    model_key = get_model_key(model)
                    co2_mg    = calc_co2_mg(tok_in, tok_out, tok_cc, tok_cr, model_key)

                    # Insert or ignore (skip already stored records)
                    cur.execute("""
                        INSERT OR IGNORE INTO messages
                        (id, timestamp, session_id, model, model_key,
                         tok_in, tok_out, tok_cache_create, tok_cache_read,
                         co2_mg, file_path)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?)
                    """, (uid, r.get('timestamp',''), r.get('sessionId',''),
                          model, model_key, tok_in, tok_out, tok_cc, tok_cr,
                          co2_mg, str(file_path)))

                    if cur.rowcount > 0:
                        new_count += 1
                except:
                    continue

        con.commit()
    except Exception as e:
        print(f"  Warning: {file_path}: {e}")
    finally:
        con.close()

    return new_count

def get_stats(db_path, hours=24):
    """Stats for widget. hours=24 for last 24h (default). AI Debt always all-time."""
    from datetime import timedelta
    con = sqlite3.connect(db_path)
    cur = con.cursor()

    # 24h window filter
    cutoff = (datetime.utcnow() - timedelta(hours=hours)).isoformat()

    # 24h window totals — shown in widget
    cur.execute("""
        SELECT COUNT(*),
               SUM(tok_in), SUM(tok_out),
               SUM(tok_cache_create), SUM(tok_cache_read),
               SUM(co2_mg)
        FROM messages WHERE timestamp >= ?
    """, (cutoff,))
    row = cur.fetchone() or (0,0,0,0,0,0)

    # All-time totals — used for AI Debt (always cumulative)
    cur.execute("SELECT COUNT(*), SUM(co2_mg) FROM messages")
    at_row = cur.fetchone() or (0,0)

    # By model (24h window)
    cur.execute("""
        SELECT model_key, COUNT(*), SUM(tok_in), SUM(tok_out), SUM(co2_mg)
        FROM messages WHERE timestamp >= ?
        GROUP BY model_key
    """, (cutoff,))
    by_model = {r[0]: {'msgs':r[1],'tok_in':r[2],'tok_out':r[3],'co2_mg':r[4]}
                for r in cur.fetchall()}

    # Recent 10 messages
    cur.execute("""
        SELECT timestamp, model, tok_in, tok_out,
               tok_cache_create, tok_cache_read, co2_mg
        FROM messages ORDER BY timestamp DESC LIMIT 10
    """)
    recent = [{'ts':r[0],'model':r[1],'tok_in':r[2],'tok_out':r[3],
               'tok_cc':r[4],'tok_cr':r[5],'co2_mg':r[6]}
              for r in cur.fetchall()]

    con.close()

    window_co2    = row[5] or 0
    alltime_co2   = at_row[1] or 0
    trees_owed    = alltime_co2 / TREE_MG
    debt_pct      = (alltime_co2 % TREE_MG) / TREE_MG * 100

    return {
        'source':       'claude_code_exact',
        'exact':        True,
        'window_hours': hours,
        'timestamp':    datetime.utcnow().isoformat(),
        # today = 24h window shown in widget
        'today': {
            'messages':       row[0] or 0,
            'tokIn':          row[1] or 0,
            'tokOut':         row[2] or 0,
            'tokCacheCreate': row[3] or 0,
            'tokCacheRead':   row[4] or 0,
            'totalMgCO2':     window_co2,
        },
        # allTime = cumulative, used for AI Debt bar only
        'allTime': {
            'messages':   at_row[0] or 0,
            'totalMgCO2': alltime_co2,
            'treesOwed':  trees_owed,
            'debtPct':    debt_pct,
        },
        'byModel': by_model,
        'recent':  recent,
        'methodology': {
            'source':     'Jegham et al. 2025',
            'pue':         1.14,
            'grid_co2':    0.287,
            'tree_mg_co2': TREE_MG,
            'factors':     FACTORS,
        }
    }

# ── File watcher ──────────────────────────────────────────────────────────────
def watch_loop(claude_dir, db_path):
    print(f"👀 Watching: {claude_dir / 'projects'}")
    print(f"💾 Database: {db_path}")
    print(f"🌐 API:      http://localhost:{PORT}/stats")
    print()

    while True:
        try:
            pattern = str(claude_dir / 'projects' / '**' / '*.jsonl')
            files   = glob.glob(pattern, recursive=True)

            for fpath in files:
                fpath = Path(fpath)
                curr_size = file_size(fpath)
                curr_hash = file_hash(fpath)
                processed = get_processed(db_path, fpath)

                # Process if new or changed
                if processed is None or processed[0] != curr_hash:
                    new = parse_and_store(db_path, fpath)
                    mark_processed(db_path, fpath, curr_hash, curr_size)
                    if new > 0:
                        print(f"  ✅ {fpath.name}: +{new} new messages")

        except Exception as e:
            print(f"  Watcher error: {e}")

        time.sleep(POLL_SECS)

# ── HTTP server ───────────────────────────────────────────────────────────────
_db_path = None

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/stats'):
            hours = 24
            if 'hours=' in self.path:
                try: hours = int(self.path.split('hours=')[1].split('&')[0])
                except: hours = 24
            stats = get_stats(_db_path, hours)
            body  = json.dumps(stats, indent=2).encode()
            self._respond(200, 'application/json', body)

        elif self.path == '/health':
            self._respond(200, 'text/plain', b'ok')

        elif self.path.startswith('/export'):
            # Export CSV — optional ?hours=N param (default 24)
            hours = 24
            if 'hours=' in self.path:
                try: hours = int(self.path.split('hours=')[1].split('&')[0])
                except: hours = 24
            csv_data = export_csv(_db_path, hours)
            self._respond(200, 'text/csv', csv_data.encode())

        elif self.path.startswith('/session'):
            # Start a named session window
            session_data = get_session_stats(_db_path)
            body = json.dumps(session_data, indent=2).encode()
            self._respond(200, 'application/json', body)

        else:
            self.send_response(404)
            self.end_headers()

    def _respond(self, code, ctype, body):
        self.send_response(code)
        self.send_header('Content-Type',   ctype)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        pass

# ── CSV export ───────────────────────────────────────────────────────────────
def export_csv(db_path, hours=24):
    """Export last N hours as CSV."""
    con = sqlite3.connect(db_path)
    cur = con.cursor()

    if hours == 0:
        # Export everything
        cur.execute("""
            SELECT timestamp, session_id, model, tok_in, tok_out,
                   tok_cache_create, tok_cache_read, co2_mg
            FROM messages ORDER BY timestamp ASC
        """)
    else:
        from datetime import timedelta
        cutoff = (datetime.utcnow() - timedelta(hours=hours)).isoformat()
        cur.execute("""
            SELECT timestamp, session_id, model, tok_in, tok_out,
                   tok_cache_create, tok_cache_read, co2_mg
            FROM messages WHERE timestamp >= ? ORDER BY timestamp ASC
        """, (cutoff,))

    rows = cur.fetchall()
    con.close()

    if not rows:
        return "timestamp,session_id,model,tok_in,tok_out,tok_cache_create,tok_cache_read,co2_mg,co2_mg_cumulative,trees_owed\n"

    lines = ["timestamp,session_id,model,tok_in,tok_out,tok_cache_create,tok_cache_read,co2_mg,co2_mg_cumulative,trees_owed"]
    cumulative = 0
    for r in rows:
        cumulative += (r[7] or 0)
        lines.append(f"{r[0]},{r[1]},{r[2]},{r[3]},{r[4]},{r[5]},{r[6]},{r[7]:.4f},{cumulative:.4f},{cumulative/TREE_MG:.8f}")

    return "\n".join(lines)

def get_session_stats(db_path):
    """Get stats broken down by session file."""
    con = sqlite3.connect(db_path)
    cur = con.cursor()
    cur.execute("""
        SELECT session_id,
               MIN(timestamp), MAX(timestamp),
               COUNT(*),
               SUM(tok_in), SUM(tok_out),
               SUM(tok_cache_create), SUM(tok_cache_read),
               SUM(co2_mg)
        FROM messages
        GROUP BY session_id
        ORDER BY MAX(timestamp) DESC
        LIMIT 20
    """)
    sessions = []
    for r in cur.fetchall():
        sessions.append({
            'session_id': r[0],
            'start':      r[1],
            'end':        r[2],
            'messages':   r[3],
            'tok_in':     r[4],
            'tok_out':    r[5],
            'tok_cc':     r[6],
            'tok_cr':     r[7],
            'co2_mg':     r[8]
        })
    con.close()
    return {'sessions': sessions}

# ── Main ──────────────────────────────────────────────────────────────────────────
def main():
    global _db_path

    claude_dir = find_claude_dir()
    if not claude_dir:
        print("❌ Could not find ~/.claude directory.")
        print("   Make sure Claude Code is installed and has run at least once.")
        sys.exit(1)

    db_path  = claude_dir / DB_NAME
    _db_path = db_path

    print()
    print("🌿 Claude Code Energy Watcher")
    print("   Methodology: Jegham et al. 2025")
    print("   Factors:     Sonnet input=190, output=1140 gCO2/Mtok")
    print("   Grid:        0.287 kgCO2/kWh (AWS US)")
    print()

    # Init DB
    init_db(db_path)

    # Do initial scan
    print("🔍 Initial scan of all transcripts...")
    pattern = str(claude_dir / 'projects' / '**' / '*.jsonl')
    files   = glob.glob(pattern, recursive=True)
    total_new = 0
    for f in files:
        new = parse_and_store(db_path, f)
        mark_processed(db_path, f, file_hash(f), file_size(f))
        total_new += new
    print(f"   Found {total_new} messages across {len(files)} session file(s)")
    print()

    # Print current stats
    stats = get_stats(db_path)
    at    = stats['allTime']
    print(f"📊 Current totals:")
    print(f"   Messages:    {at['messages']:,}")
    print(f"   Input tok:   {at['tokIn']:,}")
    print(f"   Output tok:  {at['tokOut']:,}")
    print(f"   Cache read:  {at['tokCacheRead']:,}")
    print(f"   CO2:         {at['totalMgCO2']/1000:.3f} gCO2")
    print(f"   Trees owed:  {at['treesOwed']:.4f}")
    print()

    # Start file watcher in background thread
    watcher = threading.Thread(target=watch_loop, args=(claude_dir, db_path),
                               daemon=True)
    watcher.start()

    # Start HTTP server (blocking)
    print(f"🚀 Starting server on http://localhost:{PORT}")
    print(f"   Widget will connect automatically")
    print(f"   Press Ctrl+C to stop")
    print()

    try:
        server = HTTPServer(('localhost', PORT), Handler)
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n👋 Watcher stopped.")

if __name__ == '__main__':
    main()
