# Personal model · 私有模型

Open **RSI training** below **Smart chat** in the local sidebar. Its visibility switch is off by default; turn on **Show RSI training** in Appearance & Preferences to show the entry. An RSI controller opens on training runs. Daily overview shows the latest day in a local report. Use the date selector or a bar to pick another day. Search by source, operation or field, expand a row for its breakdown and examples, or compare methods within one evaluation suite. **Esc** or the close button returns to the current conversation. Refresh rereads the file.

Without a report, SuperA groups the current unarchived, non-temporary sessions by local last activity date and agent. Session counts can move between dates as you work. They do not measure historical tool usage. No additional software is required for this view.

## Connect a data source

Any local process can generate `personal-model.json` in the SuperA state directory. This is `SUPERA_HOME` when set, otherwise `$XDG_STATE_HOME/supera` or `~/.local/state/supera`. Write a UTF-8 regular file, mode `0600`, owned by the SuperA user. Stage and atomically rename it in the same directory. Keep a single writer for each workspace. Links, shared files and snapshots larger than 4 MiB are rejected. Rotate old days in your producer if necessary. A missing or invalid file leaves the session overview available.

SuperA reads the report on demand. A report alone cannot enable training, scan histories, run tools or upload data. LAN and SSH pairing do not serve this view. Other local software with access to the workspace can read its data. **Redact at the source**. Never include prompts from real sessions, command lines, argument values, credentials, identifiers or personal paths. Use synthetic examples. SuperA selects known fields and renders them as text. It cannot detect secrets within those fields.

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

点击侧栏「智能对话」下方的「RSI 训练」。入口默认隐藏，在「设置 → 外观与偏好」勾选「显示 RSI 训练入口」后显示。此开关只控制入口，训练计划单独设置。没有汇总文件时，仅按最后活跃日期统计现有会话。接入时由任意本地程序按上面的格式生成汇总，统一日期时区、去重口径和操作名称。来源和模型名都可以自定义。请在生成端先脱敏，只保留字段名和合成示例。刷新仅重新读取文件。评测不随日期切换，同一套题可横向比较不同方法。

## Delegation and impact · 分工与收益

Two optional fields enable extra views. They carry measurements from a trusted local producer. Opening a view cannot switch a model, install a skill or run a benchmark.

- `skills` accepts up to 128 rows. Use `name` and `agent` for identity. The optional booleans `installed` and `loaded` require separate evidence. A file check supports installation only. Report an integer `calls` only for confirmed invocations in the reported period. Omit unavailable evidence or use null. Zero means an observed zero. Help text, file reads, shell discovery probes and dry runs do not count.
- `handoffs` accepts up to 32 studies with unique names. Use `simulation` for simulated tools, `replay` for offline reuse of receipts and `live` for live tasks. Set `timing` to `model` for model time alone or `endToEnd` for full elapsed time. Explain exclusions and the sample in `note`. The view hides timing comparisons for replays.
- Each study describes up to 32 steps and 64 unique task categories. A category compares the same tasks in both arms. If you include an overall group, compute its percentiles over the original tasks. Never average percentiles. On the candidate side, `local` tasks stayed local, `direct` tasks went straight to the large model, and `fallback` tasks escalated after a local attempt. These are disjoint routes and sum to `total`, regardless of correctness.
- Within each arm, count tasks correct, tasks with incorrect read proposals and tasks with actual misreads separately. Report local tokens and remote tokens including all retries, cached input and generated output. The cached input count cannot exceed input, which cannot exceed remote tokens. Use milliseconds for mean, median and 95th percentile durations.
- The estimate multiplies the matched per-task differences in remote tokens and mean time by the quantity entered. The headline uses the median for typical latency. Neither calculation uses daily operation counts. When all tasks go directly to the large model, the view suppresses projected benefits. Measured savings include routing, validation and tool changes. Isolating model contributions requires a separate control.

Example with synthetic numbers, to merge into a version 1 report:

```json
{
  "version": 1, "days": [],
  "skills": [{"name":"catalog","agent":"Example","installed":true,"loaded":null}],
  "handoffs": [{
    "name":"Lookup test", "scope":"simulation", "timing":"model",
    "baseline":"Remote", "candidate":"Local + remote",
    "note":"Synthetic data for the interface. No real network or cold starts.",
    "steps":[{"name":"Select fields","owner":"Local","detail":"Ask for missing keys."}],
    "categories":[{
      "name":"Lookup","total":10,"local":7,"direct":2,"fallback":1,
      "baseline":{"correct":9,"proposals":0,"misreads":0,"remote":1000,"input":900,"cached":500,"local":0,"meanMs":3000,"p50Ms":2400,"p95Ms":4700},
      "candidate":{"correct":9,"proposals":1,"misreads":0,"remote":350,"input":300,"cached":200,"local":780,"meanMs":1900,"p50Ms":1500,"p95Ms":3900}
    }]
  }]
}
```

「分工与收益」按同题实验展示分流、正确率、误读、缓存和时延。可调整同类任务数推算远端 Token 和累计用时差。只测推理时不代表端到端速度。「Skill 状态」将安装、运行时加载和确认调用分开显示，缺少证据时保留未知。接入本机控制器后，「Skill 管理」允许用户逐个确认注册或移除托管链接。此操作对本机该 Agent 的所有项目生效。每日概览中的命令次数可能包含帮助和试跑，样本覆盖按当日同名合成样本统计。

## 训练与采集

在侧栏点「最近训练会话」，或在对应记录点「查看会话报告」。训练时显示本机进度，结束后在对话顶部显示成绩、退化项和建议。点「带报告追问」仅填入可编辑草稿。你确认发送后，选定的助手才会收到报告。已有草稿不会被替换。

固定题中只要有一题由对变错，或换值题存在回退，就显示「有退化」，即使总分提高也会标记。有可比成绩且未发现退化时，仍需检查与参考模型的分差和误调用。缺少完整对照的轮次不能合入。

连接 RSI 控制器后，最近一轮进行中或待决定的训练排在待训练数据前面。展开工具类别可查看服务和具体操作。点击「新一轮训练」补采当日及遗漏记录，由本机程序去重、验证样本、回放旧题、保存断点并评分。历史样本只提供操作和字段名，模型学习的是已验证只读模板生成的合成数据。换值题与训练样本共用模板，衡量参数替换能力，泛化效果仍需独立评测。

「训练偏好」可选会话助手、模型和定时训练。助手只在你发送消息时收到草稿。对话中的本机进度卡直接读取任务状态。点击「换策略重训」复用相同数据和父断点。合入前查看固定题、换值题和回归情况，仅通过的候选可手动合入下轮基线。

使用旧版控制器时，「训练中心」显示训练基线、策略、训练数据、保存间隔和任务记录。可手动启动并停止任务。选择每天或每周并确认保存后，SuperA 按本机时间检查计划。电脑需要唤醒且 SuperA 服务需要在运行。错过的时段不会补跑。自动采集由本机数据源单独调度，时间显示在「数据与采集」。

手动训练默认新建独立会话，可在确认前取消勾选。定时训练另有开关，默认不建会话。会话仅包含训练编号和步数。点「带摘要追问」会将模型名、进度和评测摘要填入可编辑的草稿。先核对内容和助手，再决定是否发送。已在编辑的内容会保留。会话被改名、归档或退出后，可另建会话继续讨论。关闭会话不会停止训练。

采纳需要独立确认。候选必须来自当前基线，完成全部计划和固定评测，整题正确率最多落后参考模型 5 个百分点，误调用次数不超过参考模型，父版本做对的题没有退化。采纳只更新下一次训练的起点。可以回退一次。现用 CLI 与模型服务保持原样。拒绝候选或停止任务不会删除完整断点。采集样本和可训练数据集分开展示，由控制器校验训练数据。

## Local controller protocol

The optional controller is installed separately by the machine owner. The app does not distribute a trainer, model weights or private data. On POSIX systems, create `personal-model-control/` inside the SuperA state directory with owner-only permissions (0700). Install a trusted executable named `control` (0700) and an atomically replaced `status.json` (0600) under it. Use regular files owned by the current user. Links are refused. Installing the executable grants it local code execution under your user account, including timer callbacks when enabled. Never install a controller from an untrusted report.

See [the sample status](../test/training-fixture.mjs) and [the schema and actions](../src/workspace/training.mjs). Publish version 1, an opaque revision, a model label, checkpoint step, batch size, allowed plans, collection state and up to 32 recent runs, newest first. Each run needs a unique ID. Keep complete checkpoint identities, file hashes, evaluation evidence and parent relationships inside the controller. Step numbers alone can repeat across experiments. Only expose sanitized labels and aggregate metrics. The server derives eligibility and chat titles.

- SuperA reads state without executing the controller. The local view polls for active progress. LAN and SSH paired clients cannot access the report or controls.
- On an action the app invokes the fixed executable without arguments, sending one JSON object via stdin. Validate the revision under an exclusive lock. Return only `ok` with exit status zero after persisting the result. Start long work in a detached worker with closed stdio. Advance the revision on state transitions and configuration changes.
- Each request has an `action` and a `revision`. The `save` action carries a validated `policy`. The optional `scheduledChat` field accepts `none`, `codex` or `claude`. Manual `train` and `collect` requests use the saved policy. The internal `tick` requests a scheduled training job. Check the local clock again and deduplicate across processes and restarts. The app may create a separate empty session after a new scheduled job is accepted.
- With optional `integrations`, list manageable agents, local model versions, matched historical references and a default-off replay policy. The browser sends `skill` with an agent label and boolean, `shadow-settings` with two distinct model IDs, a reference ID and an automatic toggle, or `shadow` to use the saved selection. Validate again inside the controller, including any "latest" alias. Only change verified links after confirmation. Reject conflicts. Never accept paths, commands or remote URLs from the UI.
- Replay the same read-only cases serially, optionally after a completed training cycle. Store only matched scores in `report`, with local A, local B and the historical reference in order. Keep archived comparisons separate. Show correct answers, incorrect calls, local and remote tokens, median latency and paired gains and losses. Partial runs have no report. Replays never promote a model, modify live traffic or send new requests to reference models.
- Controllers advertising `rsi: true` accept `cycle`, `retry` with a previous job ID, and `schedule` with an enabled flag. Publish aggregate `pendingData`, per-run `data`, `dailyScore` and `assistant` as in [cycleFixture](../test/training-fixture.mjs). Pin a dataset and parent on the controller. Keep daily holdout scores separate from fixed benchmarks and require no regressions on either set. Only the chosen chat harness and catalog model are used for session creation. The controller owns training decisions and limits.
- The `stop`, `adopt` and `reject` actions carry a run `id`. The `rollback` action refers to the previous training base. The controller must enforce the same gate on immutable results, verify files before adoption or rollback, invalidate stale candidates and preserve the serving model.
- Enforce resource limits and independent collection consent in the controller. Never accept paths, shell snippets, model downloads, raw tool input or external requests from browser settings. Report failures in sanitized job status. Screen tests use synthetic reports and simulated workers.
