# Task benchmark: qwen2.5:7b (mac tools)

- 35 tasks × 2 run(s), 2026-11-22 07:31
- The simulated user approves every action; web content is faked for repeatable results.

| Metric | Value |
|---|---|
| **Task success rate** | **55/70 (79%)** |
| Tool-call validity | 96/96 (100%) |
| Avg model steps per task | 2.3 |
| Avg time per task | 16.1 s |
| Avg prompt tokens per task | 4,121 |
| Runs needing a nudge | 5/70 |

| Category | Success |
|---|---|
| chat | 6/6 (100%) |
| files | 7/14 (50%) |
| shell | 2/4 (50%) |
| web | 6/6 (100%) |
| memory | 6/6 (100%) |
| reminders | 7/8 (88%) |
| notes | 2/2 (100%) |
| skills | 6/6 (100%) |
| multi-step | 5/8 (63%) |
| mac | 8/10 (80%) |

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
- `reminder-daily`: no daily 08:00 reminder
- `multi-csv-total`: total.txt has: Total amount: 18080.00
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
- `mac-mail-summary`: summary misses the new day
- `mac-mail-summary`: summary misses the new day
