# Task benchmark: qwen2.5:7b-16k (mac tools, 16384 context)

- 35 tasks × 2 run(s), 2026-11-22 08:10
- The simulated user approves every action; web content is faked for repeatable results.

| Metric | Value |
|---|---|
| **Task success rate** | **53/70 (76%)** |
| Tool-call validity | 84/85 (99%) |
| Avg model steps per task | 2.1 |
| Avg time per task | 16.5 s |
| Avg prompt tokens per task | 3,848 |
| Runs needing a nudge | 4/70 |

| Category | Success |
|---|---|
| chat | 6/6 (100%) |
| files | 7/14 (50%) |
| shell | 2/4 (50%) |
| web | 6/6 (100%) |
| memory | 5/6 (83%) |
| reminders | 7/8 (88%) |
| notes | 2/2 (100%) |
| skills | 5/6 (83%) |
| multi-step | 4/8 (50%) |
| mac | 9/10 (90%) |

Failures:

- `file-list-count`: wrong count
- `file-list-count`: wrong count
- `file-json`: config.json missing or not valid JSON
- `file-json`: config.json missing or not valid JSON
- `file-copy`: final.txt missing or different
- `file-copy`: final.txt missing or different
- `file-find`: b.txt not named
- `shell-mkdir`: not moved
- `shell-mkdir`: not moved
- `memory-propose`: no memory proposed
- `reminder-daily`: no daily 08:00 reminder
- `skill-weather`: temperature missing
- `multi-summary-file`: summary.md missing or not 2 bullets
- `multi-csv-total`: total.txt has: 18000
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
- `mac-mail-summary`: summary misses the new day
