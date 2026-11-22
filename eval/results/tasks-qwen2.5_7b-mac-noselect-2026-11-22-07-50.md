# Task benchmark: qwen2.5:7b (mac tools, no tool selection)

- 35 tasks × 2 run(s), 2026-11-22 07:50
- The simulated user approves every action; web content is faked for repeatable results.

| Metric | Value |
|---|---|
| **Task success rate** | **53/70 (76%)** |
| Tool-call validity | 90/90 (100%) |
| Avg model steps per task | 2.1 |
| Avg time per task | 15.9 s |
| Avg prompt tokens per task | 5,608 |
| Runs needing a nudge | 1/70 |

| Category | Success |
|---|---|
| chat | 6/6 (100%) |
| files | 8/14 (57%) |
| shell | 2/4 (50%) |
| web | 6/6 (100%) |
| memory | 6/6 (100%) |
| reminders | 6/8 (75%) |
| notes | 2/2 (100%) |
| skills | 6/6 (100%) |
| multi-step | 3/8 (38%) |
| mac | 8/10 (80%) |

Failures:

- `file-list-count`: wrong count
- `file-list-count`: wrong count
- `file-json`: config.json missing or not valid JSON
- `file-json`: config.json missing or not valid JSON
- `file-copy`: final.txt missing or different
- `file-copy`: final.txt missing or different
- `shell-mkdir`: not moved
- `shell-mkdir`: not moved
- `reminder-daily`: no daily 08:00 reminder
- `reminder-daily`: no daily 08:00 reminder
- `multi-summary-file`: summary.md missing or not 2 bullets
- `multi-csv-total`: total.txt has: Total amount: 18000.00
- `multi-csv-total`: total.txt has: nothing
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
- `mac-mail-summary`: summary misses the new day
- `mac-mail-summary`: summary misses the new day
