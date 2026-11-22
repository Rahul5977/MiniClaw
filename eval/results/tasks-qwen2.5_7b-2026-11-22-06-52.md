# Task benchmark: qwen2.5:7b

- 30 tasks × 2 run(s), 2026-11-22 06:52
- The simulated user approves every action; web content is faked for repeatable results.

| Metric | Value |
|---|---|
| **Task success rate** | **43/60 (72%)** |
| Tool-call validity | 74/74 (100%) |
| Avg model steps per task | 2.1 |
| Avg time per task | 13.7 s |
| Avg prompt tokens per task | 3,492 |
| Runs needing a nudge | 3/60 |

| Category | Success |
|---|---|
| chat | 6/6 (100%) |
| files | 6/14 (43%) |
| shell | 2/4 (50%) |
| web | 5/6 (83%) |
| memory | 6/6 (100%) |
| reminders | 6/8 (75%) |
| notes | 2/2 (100%) |
| skills | 6/6 (100%) |
| multi-step | 4/8 (50%) |

Failures:

- `file-list-count`: wrong count
- `file-list-count`: wrong count
- `file-json`: config.json missing or not valid JSON
- `file-json`: config.json missing or not valid JSON
- `file-copy`: final.txt missing or different
- `file-copy`: final.txt missing or different
- `file-find`: b.txt not named
- `file-find`: b.txt not named
- `shell-mkdir`: not moved
- `shell-mkdir`: not moved
- `web-to-file`: solar.md missing or off-topic
- `reminder-daily`: no daily 08:00 reminder
- `reminder-daily`: no daily 08:00 reminder
- `multi-csv-total`: total.txt has: Total amount: $29100.00
- `multi-csv-total`: total.txt has: Total amount: 18080.0
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
- `multi-web-reminder`: no reminder at 09:00 on 20 Oct
