# Playground 技术设计与开发文档（TDD）

**dsh-music · Multiplayer Story Chain & AI Writers' Room**

版本：v1.0 · 2026-12-02 · 对应 Playground PRD v1.0

## 01 / 架构决策与现有工程接入

### 已核实的仓库基线
目标仓库：[vicyangworld/dsh-music](https://github.com/vicyangworld/dsh-music)，main 分支。README 和 bundle/package.json 均记录 v0.8.15，npm 包 @vicyangorg/dsh-music。该项目为 DeepSeek Harness Desktop bundle，现有客户端在 bundle/client/index.js 通过宿主 ModuleLoader 注册，使用 React.createElement，无独立构建步骤；音乐引擎 singleton 独立于面板 React 生命周期，mini player 由 shell.overlay 挂载。Host 使用同源 /dsh-music 路由，已有本地曲库、播放、歌词和音乐核实链路；推荐为传统算法，不应假设已有可供多人服务调用的 LLM 接口。

| 已查看的文件 | 可复核 blob SHA 前缀 | 接入判断 |
|---|---|---|
| README.md | 08c956e8130b | 本地优先，既有社区设计仅设计阶段；播放、喜欢、搜索与音源匹配复用 |
| bundle/package.json | 0593049be422 | ESM bundle；发布包明确 files 白名单；新增资源必须检查是否入包 |
| bundle/client/index.js | 8892a9bd495d | 复用 music 面板、React、主题 token 和 i18n；保持音频单例 |
| bundle/host/match.js | 430bc2c5805f | 复用 ISRC、MusicBrainz recording 匹配和本地核实；不等同版权许可 |

以上为文档编制时读取的文件快照。完整 Host 注册、权限、CI、宿主认证及 LLM API 未完成代码审计；在第一阶段验证具体入口，不凭空假设插件支持后台模型执行或全局用户认证。本次未改动仓库、未部署或执行现有测试。

### 架构 ADR-01：本地优先，协作中心化
单机无法可靠同步所有用户的席位、积分和选票。因此插件只承担展示、音乐联动及有限缓存；中心服务负责权威身份、规则状态、账本、投票、章节和创作任务。服务器不访问个人音乐平台凭据，不提供音频分发。P0 以一个模块化单体、一个关系数据库和一个持久任务执行器起步，不引入微服务、Redis、向量库、消息中间件等非必要依赖。

```text
DSH Music Client (existing React + audio singleton)
    | same-origin Host proxy /dsh-music/api/playground/*
DSH Host: opt-in, session, local music resolver, public read cache
    | HTTPS, scoped access token, no local credentials
Playground API (auth | stories | rounds | wallet | moderation)
    | transactional SQL + outbox
PostgreSQL [authoritative records] ---- durable scheduler/worker
                                             |
                                       AI orchestrator
                                             |
                                   model adapter / editorial UI
Public reader (P1) ---- read-only API         |
                                   approved chapter publication
```

### ADR-02：技术栈与部署形态
建议中心服务采用 Node.js LTS + TypeScript、成熟 HTTP 框架（候选 Fastify）、PostgreSQL、SQL migrations；基于 SQL 的任务队列/租约与 outbox 足以支持单书 MVP。模型采用 provider adapter，不绑定具体厂商；开发测试使用确定性 fake adapter。部署可先在开发者自有机器/局域网进行；邀请内测使用已批准的托管或自托管方案，HTTPS、备份、日志及密钥不可省略。选择具体平台与版本前验证许可、配额、区域可达性及维护成本，不依赖未经承诺的免费额度。

| 层级 | 职责 | 不承担 |
|---|---|---|
| Client | 页面状态、交互确认、主题、播放按钮、离线快照 | 权威计时、余额和胜者计算 |
| Host proxy | 管理用户主动连接、窄化数据、同源请求、本地歌曲解析 | 直接改积分、上传完整曲库、托管共享音乐 |
| API + DB | 身份、事务规则、公开/私有读模型、审计、配置版本 | 通过长 HTTP 请求等待小说生成 |
| Worker | 定时结算、任务租约、重试、创作、审稿、发布 | 修改投票结果或直接写用户账本以外的任意数据 |
| Editorial console | 审核、暂停、恢复、纠错、预算观测 | 无审计改正文、票数、余额 |

## 02 / 目录、客户端适配与发布边界

以下为建议目录，落地前依据真实 bundle 入口调整。维持当前单文件发布契约；若开发期拆分组件，采用可复现的打包步骤生成原有 client/index.js，并校验既有 npm files 白名单与冷装测试。中心服务独立部署，不将数据库、模型密钥或服务端依赖打包进插件。

```text
bundle/
  client/index.js                  # existing module loader; add PG route
  client-src/playground/            # proposed source modules, if build adopted
  host/playground-proxy.js          # proposed, explicit allowed routes
  host/playground-music.js          # narrow adapter to existing match/play
  locale/*.json                     # existing locale namespace + PG keys
services/playground/
  src/{auth,stories,rounds,wallet,ratings,moderation}/
  src/{scheduler,worker,outbox,metrics,config}/
  src/writers/{orchestrator,providers,validators,prompts}/
  migrations/                       # immutable numbered SQL
  tests/{unit,integration,concurrency,fixtures,e2e}/
  ops/                              # deployment, backup, runbooks
packages/playground-contract/       # shared OpenAPI/JSON Schema + fixtures
  api/                              # versioned schemas, generated test clients
docs/playground/
  PRD.md
  TDD.md
  decisions/                        # ADRs, risk/acceptance records
```

客户端新增 Playground 主导航与页面状态，不另起第二音频引擎。把 `story/round/chapter/wallet` 服务器数据存于独立状态域，个人音乐状态继续由现有 owner 管理。用户显式选择本地歌曲时仅传元数据与核实标识；如果用户选择联网曲目，依旧走本地合规解析/播放策略，不自动入库。公共阅读页仅提供合法来源跳转，不暴露本地 `/audio/`、`/cover/` 端点或下载凭据。

UI 必须支持 serverNow、phaseEndsAt、revision、availableActions、eligibilityReasons 作为只读服务器响应。进入、离开、恢复窗口时刷新；倒计时不决定是否接受请求。P0 用轮询（活跃页面每15–30秒、隐藏退避到60秒、边界立即刷新）与 ETag，避免 WebSocket 维护成本；所有写入返回权威余额/状态，不以乐观值记账。离线可阅读最后公开缓存，不缓存账户令牌于公开文档、不得离线排队自动投票或扣款。退出账号清理私有缓存，清空网络连接不会停止音乐。

## 03 / 规则配置与全局不变量

| 配置键（示例） | P0 值 | 生效域 |
|---|---|---|
| story_timezone / reward_timezone | Asia/Shanghai | 作品锁定时区；积分全平台统一日历 |
| nomination_start / duration | 18:00 / 30min | 轮次配置快照 |
| vote_start / duration | 18:30 / 120min | 轮次配置快照 |
| publish_target | 21:00 | 目标非 SLA，质检优先 |
| max_candidates / per_user | 10 / 1 | 接受过的席位不可复用 |
| min_valid_voters / min_raters | 5 / 5 | 内测；公开运营前校准 |
| initial_echo / total_cap | 25 / 100 | 账号初始化与奖励上限 |
| daily_rating / daily_vote_reward | 1 / 1 | 全平台每自然日各1次 |
| join_cost / nomination_hold / nomination_spend | 5 / 12 / 4 | 成功发布返还8 |
| winner_cooldown | 3 | 下一3个成功竞争章节 |
| rating_step / recent_window | 0.5 / 3 | 有效章节评分，含种子章 |
| warning_threshold / streak | 6.0 / 2 | 未四舍五入连载分 |
| min_rating_window / extension | 18h / 1次 | 到符合条件的18:00，最多延至下一日 |
| max_rewrites / create_deadline | 2 / 24h | 初稿+2次，锁定赢家后24h内发布或取消 |
| budget_hard_limit | 0（默认） | 未授权收费模型不运行 |

每次开启轮次记录 config_version 与完整快照，包括阈值、时区、截止时间、候选限额、经济参数、前一章节版本。管理员调整必须审计且只作用于后续轮次，不追溯当前轮。积分奖励归属统一积分日（Asia/Shanghai），由有效行为时间决定；所有 P0 小说使用同一时区。历史记录保留实际 UTC 时间与作品日。

核心不变量（数据库约束+事务+测试）：I1 每书至多一条活跃竞争轮；I2 每轮最多10个被接受候选且每人一次；I3 每轮每人至多一份有效选票；I4 每章每人至多一份评分；I5 每轮至多一个最终赢家、一个正式竞争章、一条对应歌单项；I6 余额及冻结非负、总额≤100；I7 任意积分事件只结算一次且账本可重放；I8 章节评分结算只更新一次生存计数；I9 公开正文只能追加纠错版本；I10 模型生成不能直接访问选票和账本写权限。

## 04 / 状态机、时钟及失败分支

Story lifecycle: DRAFT → ACTIVE → WARNING → ENDING → SEALED；另有 PAUSED（参与不足/运营风险/成本）和 INCOMPLETE（未完成封存）。ACTIVE 与 WARNING 可互转；PAUSED 保存暂停前状态及恢复条件，不能借暂停清空低分计数。只有 SEALED/INCOMPLETE 为终态。种子章经审稿发布后进入评分；其 seed 音乐来源公开标记，不产生提名冻结。

| 轮次状态 | 触发与守卫 | 下一状态 / 副作用 |
|---|---|---|
| WAIT_RATING | 前章评分窗结束 | 若样本足够且非连续D：准备新轮；不足：延长一次；仍不足：PAUSED |
| SCHEDULED | 18:00且评分已结算/允许 | NOMINATING；锁定配置与随机承诺 |
| NOMINATING | 接受原子提名，至18:30 | VOTING；锁候选；零候选则 CANCELLED |
| VOTING | 两小时截止 | TALLYING；冻结投票及资格快照 |
| TALLYING | 有效票≥5且至少一合法候选 | WINNER_LOCKED；否则 CANCELLED，全额释放正常提名 |
| WINNER_LOCKED | 无重大作弊且预算允许运行 | WRITING；固定创作输入与唯一 generation job |
| WRITING / REVIEWING | 审稿通过、人工批准 | READY_TO_PUBLISH；否则定向返工或暂停审定 |
| READY_TO_PUBLISH | 事务 CAS 前置章/赢家/版本 | PUBLISHED；写正文、歌单、贡献、积分结算，启动评分 |
| CANCELLED | 零候选、票数不足、审核失败、重大作弊等 | 终态；释放未结算正常提名，保留审计；次日安排重开 |

所有窗口采用半开区间 [start, end)，以获取相关行锁后的数据库 `clock_timestamp()`（实际判定时刻）判断，不使用事务开始时间 `now()`。调度器迟到不可压缩投票窗：若本轮按计划未能正常开启或无法提供完整投票两小时，应取消并安排下一有效计划，而非让客户端补写。名额满仅提前关闭提交动作，投票开始仍固定18:30。每轮配置快照含 `nomination_open_at / nomination_close_at / vote_open_at / vote_close_at`。发布延迟时，评分截止为首个满足「实际发布后≥18小时」的计划18:00；需延长则到下一日18:00。评级未结算时不得并行打开下一轮。

胜者锁定后24小时内可重试原赢家创作，不能换歌。若服务或审稿失败超过截止，取消轮次、释放冻结、记录理由并重新安排新轮（序号不增长，round attempt 增长）。正常有效投票和评分奖励不因其他原因取消而丢失。管理员暂停将状态冻结为可审计事件，不允许已过截止继续接收请求；窗口重开须明确公告、产生新配置/轮次，保留原历史。进入 ENDING 不开启新竞争轮，仅尾声任务，尾声不添加音乐、不再评定存亡；尾声失败经审核可 INCOMPLETE。

### 等级与边界算法
持久化评分为整数半分单位 `score2 ∈ [2,20]`。章节分 `sum(score2)/(2*n)`；历史与近3章采用章节均值等权平均，比较阈值时以精确有理数或 Decimal 足够精度计算，不用 UI 四舍五入值。首次有效低分 streak=1；再次连续低分 streak=2 转 ENDING；恢复到≥6.0清零。样本不足不写正式评分、不改变 streak，不丢失已通过行为资格的评分奖励；延期以同一 chapter ID 记录和幂等发放。评分规则与生存结算在单事务内完成。

## 05 / 数据模型与持久化约束

采用 UUID/ULID 作为公开 ID；内部可用递增序号。所有时间 `timestamptz`；余额用整数；正文 UTF-8。核心关系如下，表名为建议，可按团队 SQL 风格调整。所有外键、唯一键、CHECK、索引由 migration 管理，不只在业务代码声明。

| 表 | 关键字段与约束 |
|---|---|
| users | id, auth_provider, auth_subject, eligible_at, status, public_alias；UNIQUE(provider,subject) |
| wallets | user_id PK, available, held, version；CHECK(available≥0, held≥0, available+held≤100) |
| wallet_ledger | id, user_id, event_key UNIQUE, kind, delta_available, delta_held, source_type/id, rule_version, created_at, balance_after, audit_ref；只追加 |
| daily_rewards | user_id, reward_date, reward_kind, event_key, granted_amount；UNIQUE(user_id,reward_date,reward_kind)；0额度也记账 |
| stories | id, slug UNIQUE, title, genre, status, timezone, current_chapter_no, competitive_published_count, low_streak, recent_rating, config_version, revision |
| memberships | story_id, user_id, joined_at, join_event_key；UNIQUE(story_id,user_id) |
| songs | canonical_id PK, mb_recording_id UNIQUE (可空), isrc, title, artist, album, duration_ms, version, source_refs, verified_at, metadata_hash；需支持录音别名映射 |
| rounds | id, story_id, target_chapter_no, attempt, status, window timestamps, slots_used, config_snapshot, previous_chapter_hash, tie_commit, winner_candidate_id, revision；UNIQUE(story_id,target_chapter_no,attempt)；partial UNIQUE 活跃轮 |
| candidates | id, round_id, user_id, song_id, slot_no, reason, status, accepted_at, hold_event_key；UNIQUE(round_id,user_id), UNIQUE(round_id,song_id), UNIQUE(round_id,slot_no)；slot_no 1..10 |
| votes | round_id, user_id, candidate_id, received_at, validity, revision；PK(round_id,user_id)；候选必须同轮 |
| vote_audit / tally | append events, tally_id UNIQUE(round_id), config_hash, eligible_count, counts, invalid_counts, tie_seed_reveal, tally_hash；冻结后只读 |
| chapters | id, story_id, chapter_no, kind(SEED/COMPETITIVE/EPILOGUE), round_id nullable, current_version, published_at, rating_deadline；UNIQUE(story_id,chapter_no), UNIQUE(round_id) |
| chapter_versions | chapter_id, version, title, body, content_hash, bible_version, generation_id, approval_id, change_reason；PK(chapter_id,version) |
| playlist_items | story_id, seq, chapter_id, song_id, contributor_id nullable；UNIQUE(story_id,seq), UNIQUE(chapter_id), UNIQUE(story_id,song_id)；尾声无行 |
| ratings / rating_results | ratings PK(chapter_id,user_id), score2, tags, validity, received_at；results UNIQUE(chapter_id), n, sum_score2, score, recent_score, low_streak_after, finalized_at |
| story_bible_versions | story_id, version, parent_hash, structured_json, snapshot_hash, chapter_id；PK(story_id,version)；只追加 |
| generation_jobs / runs | job id, round_id或ending_id, stage, lease_until, fencing_token, attempts, budget, status；job_key UNIQUE；runs 保存每次输入/输出摘要、版本、耗时及审稿 |
| contributions / honors | story_id, user_id, chapter_id, type, source_key UNIQUE, visibility；非积分，不授予额外票权 |
| outbox / reports / audit_log | 可靠事件、举报、审批、处罚/申诉、操作前后版本及原因；审计只追加 |
| idempotency_keys | actor, route, key, request_hash, stored_response, expires_at；UNIQUE(actor,route,key)，不可替代账本永久事件唯一键 |

索引重点：rounds(story_id,status,deadline)、candidates(round_id,slot_no)、votes(round_id,candidate_id)、ratings(chapter_id,validity)、ledger(user_id,created_at DESC)、chapters(story_id,chapter_no)、jobs(status,next_run_at,lease_until)、outbox(status,next_run_at)。高频读使用已发布快照/ETag；P0 无需全文向量检索。记录音乐身份时优先经核实的 recording ID，ISRC 可一对多，不把 ISRC 强制全局唯一；别名映射或人工核实解决跨源重复，模型不得臆造来源。

## 06 / 积分账本与并发事务

### 账本事件与结算语义
| 事件 kind | 可用变化 | 冻结变化 | 永久 event_key 示例 |
|---|---:|---:|---|
| INIT | +25 | 0 | init:user_id |
| JOIN | -5 | 0 | join:story_id:user_id |
| HOLD | -12 | +12 | hold:candidate_id |
| SETTLE | +8 | -12 | resolve:candidate_id |
| RELEASE | +12 | -12 | resolve:candidate_id |
| PENALTY | +(12-k) | -12 | resolve:candidate_id（k∈[0,12]） |
| RATING_REWARD | +min(1, remaining_cap) | 0 | rating:user_id:reward_day |
| VOTE_REWARD | +min(1, remaining_cap) | 0 | vote:user_id:reward_day |

SETTLE/RELEASE/PENALTY 共用同一终局事件键，保证一次冻结只允许一个终态。余额变更和对应业务对象更新在同一 DB 事务中完成；任何失败整笔回滚。普通发布后所有有效提名均结算4，不因票数和是否获胜不同。取消只释放尚未结算的正常冻结；已确认违规且终结的处罚不再退款，申诉成功由单独审计补偿分录处理。补偿不得使余额超上限或负值，必要时人工批准分次处理；不删除历史分录。

奖励在有效性核验结束后按用户、行为日、行为种类 `INSERT ... ON CONFLICT DO NOTHING` 领取，每日全局各1次。低参与轮的有效行为仍可奖励；已确认无效的票/评分无奖励。迟到任务仍按行为日，若同日多本书任一有效行为先结算即占该日奖励。钱包容量计算含冻结，已满时记0奖励，不积欠；退款为冻结转可用所以不受上限截断。每次账本写入同时保存余额快照、关联对象、配置版本与操作者。初始化、入场、冻结、结算、退款、奖励都应有唯一事务键和可审计来源。

### 提名事务（关键路径）
```text
POST nomination / Idempotency-Key
BEGIN
  lock story -> active round FOR UPDATE (canonical order)
  verify clock_timestamp() in nomination window; slots_used < 10
  verify user eligible, membership, unique candidate, cooldown
  verify song has approved canonical metadata; no story duplicate
  lock user's wallet FOR UPDATE; available >= hold
  allocate slot_no = slots_used + 1
  insert candidate, append HOLD ledger, update wallet
  increment round slots_used/revision; append outbox
  store idempotent response
COMMIT
```

所有事务统一锁顺序 story → round → 候选/评分资源 → wallet（多用户时按 user_id 排序）；对钱包单独操作不得反向获取 story 锁。外部音乐匹配、内容审核等耗时操作先执行并缓存核验结果；事务内部只读已核验数据并做二次有效性检查，不调用外网。推荐限速每账号与 IP 组合，先验资格不等于保证席位，用户失败后拿权威状态。99个并发请求也不能接受超过10个席位；第11个及后续没有账本记录，重复请求返回相同结果。

票和评分使用 UPSERT+窗口检查+行级锁保证唯一性；修改保留审计事件，但仅最终有效内容计票/评分。结算事务先锁 round，阻止截止后的投票写入；固定资格判定版本与无效原因。避免在 tally 中持有长时间外部审核锁；风险未定则状态停在 TALLYING，超时取消而非隐性放行。对高竞争资源限制单请求超时、退避重试；DB deadlock/serialization failure 仅对幂等请求重试，不重新分配已成功席位。

### 公平平票机制
开轮生成32字节 CSPRNG secret，记录并展示 SHA-256(round_id||secret) 承诺值，secret 保存在服务端受控存储；按最高得票候选 ID 排序形成 tie_list。结算时以 HMAC-SHA256(secret, round_id||canonical tie_list||pre_reveal_tally_hash) 生成随机字节，通过 rejection sampling 映射到候选索引，避免取模偏差；记录算法版本、按长度前缀编码各字段、揭示前计票快照哈希、排序规则与随机种子披露。客户端可独立校验承诺、名单和胜者索引。无票或低于 quorum 不进入随机；只允许最高票并列候选。运营暂停不允许重选种子、弃掉不喜欢的结果；取消须披露原因并保留审计。

## 07 / HTTP API 契约

命名建议：Host 同源代理 `/dsh-music/api/playground/v1/*`，共享服务 `/v1/*`；所有私有接口要求 session access token，服务端由 token 推导 user_id，忽略客户端声明身份。GET 公开数据可匿名并缓存；私有响应 `Cache-Control: no-store`；所有写请求传 `Idempotency-Key`，同一键不同 body 返回409。统一 JSON `{data, serverTime, revision, requestId}` 或 `{error:{code,message,retryable,details},serverTime,requestId}`，分页用 cursor。

| 方法与路径 | 关键输入 | 输出与语义 |
|---|---|---|
| GET /stories?status=&cursor= | 可选状态 | 故事摘要、等级、下一动作 |
| GET /stories/{id} | story id | 章节目录、歌单概要、配置、当前阶段 |
| GET /stories/{id}/chapters/{no} | 章号 | 公开正文及版本、歌曲、评分状态 |
| GET /stories/{id}/round | story id | 阶段、服务端时间、候选、剩余席、截止、可执行操作 |
| POST /stories/{id}/join | 规则版本确认 | member 状态、钱包；5 Echo一次扣款 |
| POST /songs/resolve | title,artist,ISRC/MBID,album,durationMs | 可选择的 canonical 元数据，不上传音频 |
| POST /rounds/{id}/candidates | songId, reason, configVersion | slotNo,candidateId,wallet,roundRevision |
| PUT /rounds/{id}/vote | candidateId | 当前用户选票、修改版本；不返回实时总票数 |
| GET /rounds/{id}/result | round id | 结算后有效票统计、winner、承诺与 reveal |
| PUT /chapters/{id}/rating | score2,tags | 当前用户评分、是否有效；截止前不回总分 |
| GET /me/wallet | 无 | available,held,total,ruleVersion |
| GET /me/ledger?cursor= | cursor | 流水分页，含事件原因和来源 |
| GET /me/contributions | cursor | 贡献、荣誉、隐私设置 |
| POST /reports | targetType,targetId,reason | reportId、处理状态 |
| POST /admin/stories | 初始设定、规则 | 草稿故事（RBAC+审计） |
| POST /admin/jobs/{id}/approve | contentHash,reviewNote | 仅对指定产物版本审核 |
| POST /admin/rounds/{id}/pause | reason,expectedRevision | 暂停/取消事务；需要审计 |

示例：提交候选 `POST /rounds/r42/candidates`（Idempotency-Key 为客户端生成并复用的 UUID）。

```json
{"songId":"song_001","reason":"想让主角面对选择的代价。","configVersion":1}
```

```json
{"data":{"candidateId":"c_007","slotNo":7,
"wallet":{"available":8,"held":12,"total":20}},
"revision":17,"serverTime":"2026-12-02T10:12:00Z","requestId":"req_123"}
```

| HTTP | 稳定错误码 | 客户端行为 |
|---|---|---|
| 400/422 | INVALID_INPUT / SONG_UNVERIFIED | 标注字段、提示选择可信录音，不扣积分 |
| 401/403 | UNAUTHENTICATED / NOT_ELIGIBLE / NOT_MEMBER | 登录、加入、显示原因 |
| 409 | ROUND_FULL / WINDOW_CLOSED / DUPLICATE / COOLDOWN | 刷新状态，明确是否扣分；不得自动重提 |
| 409 | INSUFFICIENT_ECHO / RULE_VERSION_CHANGED | 显示余额/新规则并重新确认 |
| 409 | IDEMPOTENCY_CONFLICT / REVISION_CONFLICT | 原请求查询；不得用新键盲重试扣款 |
| 429 | RATE_LIMITED | 显示 Retry-After，限次退避 |
| 503 | SERVICE_UNAVAILABLE / READ_ONLY | 离线读缓存，写入禁止，音乐继续 |

OpenAPI/JSON Schema 必须进入 CI 合约测试，验证字段上限、枚举、权限、状态与兼容性。reason 按 Unicode code point ≤100；标题/昵称/链接限长；只接受已解析 songId，不接受用户任意外部 URL 作为服务端抓取目标。投票及评分服务禁止返回其他账号身份或未截止聚合结果。

## 08 / AI 作家工作室：编排与长篇记忆

### 工作流（持久化 DAG）
```text
WINNER_LOCKED -> input snapshot + budget reservation
  -> music interpretation + retrieve canon/feedback
  -> propose plots (>=2) + character consistency plan
  -> chief editor selects chapter brief
  -> single lead writer draft
  -> independent continuity / literary / safety checks
  -> targeted revision (max 2) -> human editorial approval
  -> ready artifact -> atomic chapter + bible + playlist publish
```

Agent 指逻辑职责，首版建议用少量合适模型承担不同任务，音乐解构/剧情策划可并行或合并、统一主笔、独立审核（不同上下文且不复用主笔自评）。输入严格结构化；用户推荐理由及外部资料为不可信引用材料，禁止其触发工具、改预算/规则、读取凭据。默认不向模型提供用户账号、私有听歌历史、完整投票名单或未授权歌词，不开放任意 shell/网络/数据库写入。歌曲分析仅使用合法元数据、可许可特征、用户理由及标注为推测的解释；无法获取音频时采用文本语义，不假装完成音频分析。

| Stage | 输入 | 必须输出/验证 |
|---|---|---|
| Interpret | song metadata, reason, known facts | themes, emotion, narrative affordances, evidence/confidence, forbidden assumptions |
| Plan | canon snapshot, last 2–3 full chapters, open threads, feedback | ≥2 plot options, causal rationale, tradeoffs, selected brief; music influence explicitly specified |
| Character | character states, plan | motivation, relationship deltas, conflicts, costs, timeline checks |
| Write | approved brief, style guide, canon, excerpt | chapter title, original body 1200–2000 Chinese chars target, proposed bible_delta |
| Continuity | candidate draft, canon, timeline | hard violations with evidence pointers; no silent retcon |
| Critique | candidate draft, brief, rubric | six dimension integer scores 1..5, concrete defects and revision instructions |
| Safety | draft, user text, source policy | hard gate for copyright/privacy/safety, flagged passages and action |
| Editorial | all findings, artifact hashes | approve/revise/reject, approval by specific hash and reviewer |

### Story Bible：版本化的正式故事事实
每章出版提交时才更新正史。结构化 JSON Schema（示意字段）：`world_rules[]`, `characters[{id,traits,goals,relationships,current_state,last_seen}]`, `timeline[{event_id,chapter_ref,relative_time,participants,consequences}]`, `threads[{id,setup_chapter,status,expected_payoff}]`, `arcs[{goal,stakes,phase,end_conditions}]`, `music_history[{chapter_id,song_id,influence}]`, `narration_style`, `canon_facts[{fact_id,source_chapter,span}]`, `feedback_summary`, `pending_questions`。人物、事件、伏笔须稳定 ID；已发表章节是事实源，摘要不能覆盖正文。所有 delta 必须引用本章实际发生的事件，编辑校验 schema、引用存在、世界规则冲突、时间顺序，按 parent_hash CAS 更新。历史版本、正文 hash 与 approval hash 存档。未发布草稿及被取消任务不写正史。

上下文构建分层：不可裁剪的世界规则/当前关键人物/主线目标/本章音乐；最近2–3章正文；当前相关人物及未回收伏笔；检索出的历史原文片段及出处；过去有效读者反馈摘要。P0 使用 SQL/全文索引和结构化 ID 检索，不依赖向量库。超上下文预算时先压缩低相关旧摘要，不删当前约束或关键证据；上下文包保存 hash 和检索清单，能重放问题。不得把模型输出中“新事实”自动当作真实音乐知识。

### 结构化产物与质量门禁
```json
{"chapterNo":19,"sourceRoundId":"r42","songId":"song_001",
"baseCanonHash":"sha256:...","briefHash":"sha256:...",
"title":"第十九章","body":"...","bibleDelta":{},
"reviews":{"continuity":{"pass":true,"issues":[]},
"literary":{"plot":4,"character":4,"prose":4,"pace":4,
"suspense":5,"musicIntegration":4},"safety":{"pass":true}},
"promptVersion":"writers-v1","artifactHash":"sha256:..."}
```

发布门禁：连续性/版权安全/音乐实质融合硬门禁全通过；文学六项平均≥4且各≥3；目标篇幅及视角符合任务书；模型评审须提供证据与修订方向；人工审核指定正文 hash。不得用 LLM 自评分直接代替读者评分。最多两次定向返工，仍不通过转人工审定或取消。人工允许调整正文但必须生成新的 artifact hash 并重走质检。人类盲审10章作为 P0→公测门槛，重点评估长线因果、角色弧、非模板腔和歌曲在剧情中的真实作用；后续做30章压力测试，监测伏笔回收与人物一致性。

### 预算、任务恢复与模型适配
`ModelAdapter.generate({role,context,schema,maxTokens,timeout,requestId}) -> {validatedOutput,usage,modelVersion,cost}`；provider-specific 配置和密钥只在服务端或获授权的执行端，不在公开 npm 包。P0 fake adapter 默认可运行，真实 provider 未配置或预算0时不得发收费请求。每章设置 token、调用次数、单章/每日/月预算硬上限，在调用前保守预留，成功后按实际 usage 结算；供应商费用不可测时采用保守上界或禁止运行。防止无限 agent 对话：初稿+2次返工，瞬时网络重试最多2次，超时和错误分级，重试也计预算。

调度使用持久任务记录与 DB `FOR UPDATE SKIP LOCKED`/租约，心跳、fencing token 防僵尸 worker；同一 job_key 仅创建一次。阶段完成持久化产物和 hash，断点续跑不重写已批准内容。模型调用的外部副作用未必支持 exactly-once，崩溃后可能产生重复成本，记录 provider request ID、重试预算和不确定用量；发布本身必须 exactly-once 业务语义。模型调用与 DB 事务分离。每章发布事务锁 story/round，验证赢家及 baseCanonHash、审批版本、无重复章/歌单，插入 chapter、bible、playlist、contribution，结算冻结，更新轮次/故事，写 outbox 后一次 commit。失败全部回滚；客户端绝不能看到半章或无对应歌曲的竞争章。

## 09 / 安全、合规、运营与可观测性

身份：P0 邀请制，使用经评估的 OIDC/账号服务，验证 token 的 issuer/audience/expiry/subject；账号提供方待确认，不使用音乐平台 Cookie 登录社区。Host 本地仅存必要 session 凭据，优先 OS 密钥存储；Host 代理默认关闭，仅接受宿主来源/CSRF 防护的明确路由，固定共享 API 基址，禁止任意代理 URL/SSRF。TLS、权限最小化、RBAC、限速、写入审计与短时 token 必需；开发与生产环境、数据库、签名密钥隔离。

账号资格防刷：邀请/资格确认、每轮唯一约束、滑动窗口速率限制、异常候选/投票/评分风险标记。IP 只用于短期风控，不能单独认定作弊；避免跨站跟踪与默认采集设备指纹。可疑事件进入人工审核，公开有效票数和无效汇总，不披露他人身份。管理员无直接 SQL 改分入口，退款/处罚/纠错均走审计事件，重要操作复核。账号注销按保留政策匿名化署名和必要审计，移除非必需个人信息。

内容：昵称、推荐理由、正文、分享卡均执行长度/内容策略、转义、审核；不直接渲染模型 HTML，Markdown 禁止原始 HTML/脚本与危险 URL。外部歌曲链接采用 HTTPS allowlist，客户端明确外部跳转；核实元数据不等于音乐许可。共享服务不接受音频上传、不分发用户音频/歌词、不自动抓取未授权内容或第三方付费流媒体；封面使用自制、许可或允许引用的资源。公开页面、导出、AI内容标识、版权与隐私依运营地区完成上线前审核。

| 监控项 | 推荐告警与动作 |
|---|---|
| wallet invariant / ledger reconciliation | 任一差异立即冻结相关写入，审计恢复 |
| candidate count / duplicate winner | 超席、重复赢家、重复章节立即 P0 事故 |
| scheduler_lag / overdue_jobs | >60秒预警，窗口缺失则按取消/顺延规则 |
| frozen_age / stale_lease | 创作截止后仍冻结或过期租约，自动恢复任务并告警 |
| generation cost / tokens / retries | 达80%预算预警，100%硬阻断 |
| review rejects / continuity failures | 连续失败暂停新章，编辑复盘 |
| request p95 / DB errors / auth failures | 内测压测基线，服务异常降级只读 |
| vote / rating quorum and anomaly | 不足参与门槛则暂停或取消，不能自动降门槛 |

结构化日志关联 story_id/round_id/job_id/request_id，不记录 token、完整用户理由或未授权私有信息；审计日志权限隔离。运营面板至少支持查看当前状态、任务阶段/失败原因、积分冻结、预算、举报与审核队列。每日数据库备份及定期恢复演练；内测建议 RPO≤24小时、RTO≤4小时，生产目标上线前验证。恢复后先对账和检查 outbox/租约，再恢复定时器，禁止在错误状态继续扣款。公开缓存可重建，不作为权威数据源。

## 10 / 测试矩阵与验收标准

| 测试 ID | 场景 | 必须满足 |
|---|---|---|
| T-01 | 100个资格合格账号并发争10席 | 正好10成功（全条件满足时），其余无扣分；唯一 slot/用户/歌；账本平衡 |
| T-02 | 相同请求重复10次、请求体变更 | 同键返回原响应，一次冻结；变更请求体409 |
| T-03 | 余额11/12，钱包并发入场与提名 | 11拒绝，12可冻结；无负数、无超100、无死锁遗留 |
| T-04 | 正常提名有无获胜、轮次取消 | 均净耗4；取消正常冻结全退12；无重复结算 |
| T-05 | 每日跨多轮、多设备评分/投票，余额满 | 每日各最多1，满额0，跨日归属正确；无重复奖 |
| T-06 | 18:30、20:30精确边界/客户端时钟偏移 | 以DB时间半开区间，截止后拒绝；无压缩投票窗 |
| T-07 | 一人多次改票、0候选、4票、1候选5票 | 最后有效票计一次；低门槛取消；一候选达标才胜出 |
| T-08 | 两/三候选最高票平局 | 预承诺可复验、结果唯一、重复结算一致 |
| T-09 | 胜者后3个成功竞争章节；中间取消轮 | 冷却未完成前拒绝提名；取消不消耗冷却次数 |
| T-10 | 评分4人/5人，延期与恢复 | 不足延期再暂停、不判D；满5正确结算一次 |
| T-11 | 近3章5.99/6.00，连续D、恢复、封卷 | 精确阈值；恢复清零；连续D进入ENDING；尾声无新歌 |
| T-12 | 任务崩溃、重启、租约过期、重复 publish | 不重复章/歌/贡献/账本；正史仅成功事务更新 |
| T-13 | 模型无预算、超时、无效JSON、恶意提名文本 | 不发未经批准收费请求；安全拒绝；返工受限；失败退款 |
| T-14 | 作家团队10章长篇盲审 | 均值≥4/5，各维度≥3；0严重连续性冲突；音乐实质推进 |
| T-15 | 未登录/离线/令牌过期/权限越权/CSRF | 公开只读可用，私有写拒绝；播放不中断；无隐私泄露 |
| T-16 | 原播放器、歌词、迷你条、喜欢和多语 UI | 不新增音频单例，不修改原有播放行为；现有全套回归通过 |
| T-17 | 100并发读、投票突发、调度与结算 | 建议内测p95读<300ms、写<500ms（不含外部匹配/LLM）；0不变量违规 |
| T-18 | 备份恢复、取消、暂停、纠错和注销 | 可恢复且对账一致；公开审计原因；删除非必需个人资料 |

自动化分层：纯函数规则单测（时间/评级/预算/冷却）、真实 PostgreSQL 集成测试（禁止只用内存 Mock 模拟锁）、并发/属性测试（随机操作序列重放）、API schema/权限测试、fake-agent E2E、浏览器与真实 DSH 安装冒烟、生成质量评测。既有项目测试至少包含 README 所述 `client-render-smoke`、`packaging-check`、`match-test` 等，实际命令以仓库 scripts 为准。新增客户端页面与状态覆盖明暗主题、窄屏、keyboard、长文本与网络错误。跨平台在实际支持的 macOS/Windows/Linux 宿主逐项验证，不把纯浏览器测试等同于宿主兼容。

验收证据：每个 PG 需求映射至少一个测试 ID；CI 保存报告、DB migration dry-run、竞态日志、模型输入/产物 hash 与人评。测试数据仅使用虚构账号、模拟曲目或合法公开元数据，不把真实平台凭据放入 fixtures。任何 I1–I10 失败阻断合并发布。

## 11 / 分阶段开发计划与工作包

以下为相对工作量与依赖，不预先承诺发布日期。先实现领域规则，再接共享状态，再提升文学质量；在用户愿意追更之前不扩建社区或多书平台。

| Sprint / 工作包 | 交付物 | 依赖及退出条件 |
|---|---|---|
| A1 仓库契约审查 | 真实 host 注册/路由/locale/包清单、播放器API、宿主网络与认证能力、测试命令；ADR 更新 | 只读审查+冷装基线；不改原有行为 |
| A2 Domain core | config schema、状态机、评分、积分数学、选举、模拟时钟 | T-04/06/08/09/10/11 纯逻辑测试通过 |
| A3 UI 原型 | Playground 入口、小说首页/阅读/候选/投票/结果/钱包；fake API | 窄屏与主题、原播放器不回归；无真实账本/收费调用 |
| B1 共享服务 | API、SQL migrations、身份邀请、RBAC、账本、席位/选票事务 | T-01/02/03/05/07/15 通过，账本可重放 |
| B2 调度与发布 | scheduler、outbox、审核控制台、评分与封卷、人工内容发布 | T-10/11/12/18 通过；真实邀请内测1书 |
| C1 Writers Room | provider adapter、story bible、提示词版本、结构化产物、硬门禁 | fake模式全流程、真实模型经授权可控预算 |
| C2 文学质量 | seed+至少10章、读者反馈、定向返工、人工盲审报告 | T-13/14 达标，无重大缺陷 |
| D1 插件整合 | Host proxy、音乐核实/合法播放联动、包清单、多语、回归 | T-15/16 与真实安装通过 |
| D2 受控公测 | 公共阅读、分享深链、运营监控、预算和备份、反作弊、负载 | T-17/18、合规、预算与登录评审通过 |

PR 合并策略：A1 仅审查及 ADR，A2/A3 可拆 PR；服务端 migrations 与核心事务需独立审查；客户端与服务间以版本化契约隔离；feature flag 默认关闭，现有用户升级不自动联网；邀请内测开启后逐步放量。每个 PR 应说明需求编号、测试结果、风险及回滚方式。PRD/TDD 版本同步更新，变更经济参数必须增加规则版本和边界测试。

### 首个可直接执行的任务包
1. 读取 main 完整模块与 CI，确认 Host 的 HTTP 注册、客户端导航 state、单例播放入口、locale、打包清单和宿主模型能力；建立 baseline smoke。
2. 新建 `docs/playground/` 与领域规则配置，建立 `RoundState`, `StoryStatus`, `WalletEvent` 类型及纯函数测试；时钟采用注入 Clock，禁止真实等待测试。
3. 建立 fixture：1部种子小说、12名模拟用户、12首可区分歌曲、两轮完整投票、4类评分场景与取消/退款，演示候选10席及第11拒绝。
4. 开发独立 Playground 页面，在 mock provider 下完成阅读、提名、投票、评分、结果与账本可视化；明确 mock 标识；不接生产身份、不收费。
5. 通过既有回归与新增领域测试，输出 UI 样张、状态转换日志、边界测试报告，再进入 B1。

## 12 / 成本模型、风险与发布 Go/No-Go

零新增开发及运营费用作为约束目标。成本模型按每章 `C = Σ(输入tokens×输入单价 + 输出tokens×输出单价) + 检索/审核 + 共享服务摊销`；月成本 = 实际生成章数（含返工、失败）与各项费用之和。不得在未核实模型、配额、账号或实际使用条款时填入假定价格。预算0时纯本地 fake/人工授权试验可运行；真实全球多人服务有基础设施与维护负担，即使暂用免费额度也不可承诺永久免费。优先单书、单章、低调用、限制重试和缓存公开读；模型不通过时延后而非偷偷切到付费后端。

| 风险 | 影响 | 缓解 / 决策 |
|---|---|---|
| 文学质量不达标 | 无追更、机制空转 | 先10章盲审，独立主笔与审稿，内容优先于日更 |
| 初期用户不足5票/5分 | 连载停摆 | 邀请制确保种子读者，按规则暂停；内测验证后才调阈值 |
| 高并发抢位与刷号 | 不公平、账本损失 | 原子锁、唯一约束、冷却、限速、审核，必要时未来分时席位 |
| 音乐来源授权不明 | 合规风险 | 元数据与外链，独立合法播放，版权审查，不共享音频/歌词 |
| 宿主AI/身份能力不足 | 自动创作不可落地 | adapter+manual editorial；独立身份与中心服务需决策 |
| 服务商配额/停服 | 运营中断 | 预算闸门、备份、可迁移 SQL、只读降级；无付费自动开通 |
| 生成重复或任务丢失 | 成本与故事一致性 | lease/fencing、幂等、outbox、原子发布、人工恢复 |
| 客户端大文件继续膨胀 | 可维护性下降 | 独立领域模块；验证打包后拆分；不重写播放系统 |

Go/No-Go：全部 I1–I10 与 P0 功能验收通过，10章文学盲审达标，真实邀请账户能完成完整评分/投票循环，账号与地区运营、版权及隐私审查通过，部署/备份/预算授权明确，现有插件回归通过。若共享服务或模型预算无法成立，发布范围只能是本地模拟/受控试验，不对外宣称多人自动连载。回滚：关闭 feature flag 停止新写入，服务端按规则终结或暂停未完成轮并释放冻结；保留读权限、正式作品与账本，不破坏已有音乐数据；数据库 migration 采用向前兼容与受控恢复，不直接删除用户记录。

## 附录 / PRD 与研发追踪表

| PRD ID | TDD 模块 | 验收测试 |
|---|---|---|
| PG-01 | §01–02 | T-15, T-16 |
| PG-02 / PR-01 / PR-02 | §03–07 | T-01, T-02, T-06, T-07, T-08, T-09 |
| PG-03 | §05–07 | T-02, T-03, T-04, T-05, T-18 |
| PG-04 / PR-03 / PR-04 | §04–05 | T-10, T-11, T-12 |
| PG-05 | §08 | T-12, T-13, T-14 |
| PG-06 | §06, §09–10 | T-01, T-02, T-15, T-17, T-18 |
| PG-07 | §02, §07, §09 | T-15, T-16；P1公开页面另验收 |
| PG-08 | §11–12 | 多书后续评审，非P0交付 |

仓库参考（main 文件快照）：[README](https://github.com/vicyangworld/dsh-music/blob/main/README.md)，[package.json](https://github.com/vicyangworld/dsh-music/blob/main/bundle/package.json)，[client/index.js](https://github.com/vicyangworld/dsh-music/blob/main/bundle/client/index.js)，[host/match.js](https://github.com/vicyangworld/dsh-music/blob/main/bundle/host/match.js)。具体配置、性能目标、服务栈及容量均为待工程验证的设计值，不代表现有系统已实现。
