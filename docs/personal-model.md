# Personal model · 私有模型

Open the stacked layers next to **Settings** in the local sidebar. The right pane shows the latest day in a local report. Use the date selector or a bar to pick another day. Search by source, operation or field, expand a row for its breakdown and examples, or compare methods within one evaluation suite. **Esc** or the close button returns to the current conversation. Refresh rereads the file.

Without a report, SuperA groups the current unarchived, non-temporary sessions by local last activity date and agent. Session counts can move between dates as you work. They do not measure historical tool usage. No additional software is required for this view.

## Connect a data source

Any local process can generate `personal-model.json` in the SuperA state directory. This is `SUPERA_HOME` when set, otherwise `$XDG_STATE_HOME/supera` or `~/.local/state/supera`. Write a UTF-8 regular file, mode `0600`, owned by the SuperA user. Stage and atomically rename it in the same directory. Keep a single writer for each workspace. Links, shared files and snapshots larger than 4 MiB are rejected. Rotate old days in your producer if necessary. A missing or invalid file leaves the session overview available.

SuperA reads this file on demand. It does not scan external histories, run tools from samples, train a model, or upload reports. LAN and SSH pairing do not serve this view. Other local software with access to the workspace can read its data. **Redact at the source**. Never include prompts from real sessions, command lines, argument values, credentials, identifiers or personal paths. Use synthetic examples. SuperA selects known fields and renders them as text. It cannot detect secrets within those fields.

```json
{
  "version": 1,
  "updated": "2026-06-08T08:00:00+08:00",
  "days": [
    {
      "date": "2026-06-07",
      "sources": [{ "name": "Editor", "count": 17 }, { "name": "Terminal", "count": 3 }],
      "operations": [
        { "name": "catalog.lookup", "source": "Editor", "count": 8, "fields": ["key"] },
        { "name": "catalog.lookup", "source": "Terminal", "count": 2, "fields": ["limit"] }
      ],
      "samples": [
        { "operation": "catalog.lookup", "fields": ["key"], "synthetic": true,
          "input": "Look up the example record", "output": "lookup(key=example)" }
      ]
    }
  ],
  "results": [
    { "suite": "Demo", "model": "Baseline", "category": "Lookup", "correct": 8, "total": 10 },
    { "suite": "Demo", "model": "Candidate", "category": "Lookup", "correct": 9, "total": 10 }
  ]
}
```

## Counting rules

- Only `version` and `days` are required at the top level. Empty days with results are supported. Keep at most 366 unique calendar dates (YYYY-MM-DD), in one consistent timezone. The chart shows up to seven recorded days. Unrecorded dates are unknown.
- Each day can list up to 128 distinct sources. Provide deduplicated tool call counts. A single call can include several operations or no recognized operation. Operations (up to 5,000 rows) must reference a source for that date. Counts are nonnegative integers up to one billion.
- Equal operation names across sources are combined. Use a namespace to distinguish unrelated operations. The first day is a baseline. “New” means absent on every earlier date included in the snapshot.
- Optional `fields` are names only, up to 64 per row, 64 characters each. Each of up to 256 daily samples has an operation name and one-line input and output strings (up to 1,600 characters each). Set `synthetic` to true for generated examples. Regular labels are single-line strings of at most 120 characters.
- Evaluations are independent of dates. Supply up to 1,024 unique combinations of suite, category and method or model. Use one suite name per fixed set of questions and scoring rules. Provide positive totals and correct counts no higher than the total. Missing cells display a dash.

## 接入说明

在本机设置旁打开叠层图标。没有汇总文件时，仅按最后活跃日期统计现有会话。接入时由任意本地程序按上面的格式生成汇总，统一日期时区、去重口径和操作名称。来源和模型名都可以自定义。请在生成端先脱敏，只保留字段名和合成示例。刷新仅重新读取文件。评测不随日期切换，同一套题可横向比较不同方法。
