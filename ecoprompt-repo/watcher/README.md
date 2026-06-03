# Claude Code Watcher

Watches `~/.claude/projects/` for new Claude Code sessions, stores token counts in SQLite, and serves energy data to the EcoPrompt widget via `http://localhost:3748`.

## Requirements

- Python 3.8+
- Claude Code installed (creates `~/.claude/projects/`)
- No external packages — uses only Python standard library

## Usage

```bash
python claude_watcher.py
```

## API endpoints

| Endpoint | Description |
|---|---|
| `GET /stats?hours=24` | Last 24h stats (default) — used by widget |
| `GET /stats?hours=0` | All-time stats |
| `GET /export?hours=24` | CSV of last 24 hours |
| `GET /export?hours=0` | CSV of complete history |
| `GET /health` | Returns `ok` |

## CSV schema

```
timestamp, session_id, model,
tok_in, tok_out, tok_cache_create, tok_cache_read,
co2_mg, co2_mg_cumulative, trees_owed
```

## Data location

```
~/.claude/claude_energy.db     ← SQLite database
~/.claude/projects/*.jsonl     ← Claude Code transcripts (read-only)
```

## Windows startup

Create `start_ecoprompt.bat` in your Windows startup folder (`shell:startup`):

```batch
@echo off
python C:\path\to\ecoprompt\watcher\claude_watcher.py
```
