"""Uso reciente leído de quota.sqlite3, en solo lectura. Uso en el VPS:
    /opt/transcriptoryt/venv/bin/python - < uso_reciente.py
La base guarda poco: trabajos y resúmenes de las últimas ~25 h y el gasto de resúmenes por día
de los últimos 3 días. No hay datos personales: solo hashes."""
import sqlite3
import time

DB = "/var/lib/transcriptoryt/quota.sqlite3"
c = sqlite3.connect("file:" + DB + "?mode=ro", uri=True)
since = time.time() - 25 * 3600


def one(sql, *args):
    return c.execute(sql, args).fetchone()


jobs, minutes, ips = one(
    "SELECT COUNT(*), COALESCE(SUM(seconds), 0) / 60, COUNT(DISTINCT ip_hash) FROM reservations WHERE ts > ?",
    since,
)
print("Transcripciones (ultimas 25 h): %d trabajos, %.0f min, %d IP distintas" % (jobs, minutes, ips))
summaries, people = one(
    "SELECT COUNT(DISTINCT summary_id), COUNT(DISTINCT key_hash) FROM summary_usage WHERE ts > ?", since
)
print("Resumenes (ultimas 25 h): %d (claves distintas: %d)" % (summaries, people))
print("Gasto de resumenes por dia (tokens Groq / neuronas Cloudflare):")
for day, provider, units in c.execute("SELECT day, provider, units FROM summary_budget ORDER BY day, provider"):
    print("  %s %-10s %.0f" % (day, provider, units))
print("Gasto estimado de transcripcion por dia (USD):")
for day, usd in c.execute("SELECT day, usd FROM budget ORDER BY day"):
    print("  %s %.4f" % (day, usd))
