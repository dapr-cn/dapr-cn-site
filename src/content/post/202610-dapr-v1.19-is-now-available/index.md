---
title: "[译] Dapr v1.19 现已发布"
date: "2026-10-22"
authors:
  - "ai-translation"
tags:
  - "博客翻译"
  - "Dapr"
---
> 原文：[Dapr v1.19 is now available](https://blog.dapr.io/posts/2026/10/22/dapr-v1.19-is-now-available/)

![Dapr 1.19 发布亮点](https://blog.dapr.io/posts/2026/10/22/dapr-v1.19-is-now-available/dapr-release-1.19-v3.png)

我们很高兴地宣布 Dapr 1.19 发布！本版本让 Scheduler 能够提供 Actor placement，新增 Binary Store building block 以及 alpha 阶段的搜索和向量 API，并且只把每个轮次的新 history event 发送给 workflow 工作进程。此外，它还新增了跨应用的 workflow 操作和 Kafka 事务，改动涉及运行时、control plane、Actor、组件以及各 SDK。完整的 issue 与 pull request 列表请参阅[发行说明](https://github.com/dapr/dapr/releases/tag/v1.19.0)。

本版本的主要变更如下：
- [Workflow 性能](#workflow-85e91c09)：为工作进程提供历史增量，并附带 `WorkflowsFastPath` 预览功能。
- [跨应用 workflow 操作](#workflow-6aca3ca0)。
- [workflow access policy `requires`、detached workflow 与 `AlreadyExists`](#workflow-access-policy-requires-detached-13aa6032)。
- [由 Scheduler 提供的 Placement](#scheduler-placement-6375d3f3)，可选启用。
- [Binary Store building block](#binary-store-building-block-alpha-88f3a1fd)，alpha 阶段。
- [搜索和向量 API](#api-alpha-d56491e8)，alpha 阶段。
- [Dapr MCP 服务器](#dapr-mcp-alpha-a09570b3)，alpha 阶段，单独发布。
- [Actor timer 与 reminder API](#actor-timer-reminder-api-timer-id-2a40419b)。
- [工作负载身份证书中的镜像引用](#svid-92def6fe)。
- [Kubernetes Service 上的 `appProtocol`](#kubernetes-service-appprotocol-338be975)。
- [Kafka pub/sub 事务](#kafka-pub-sub-579fbe40)。
- [结构化日志](#s-7d0606ae)。
- [安全修复](#s-bfd4f419)。
- [Scheduler 与指标行为变更](#scheduler-b39154b3)。

升级前请先阅读[重大变更](#s-0e27db52)和[弃用通知](#s-6aec93cf)。

如果你是 Dapr 新手，可以先访问[入门指南](https://docs.dapr.io/getting-started/)页面，熟悉 Dapr。文档已更新，涵盖本版本的所有新功能和变更。要开始使用新能力，请前往[核心概念](https://docs.dapr.io/concepts/)和[开发应用](https://docs.dapr.io/developing-applications/)部分。

升级到 1.19 的步骤请参阅[升级 Dapr](#dapr-1-19-b578f3d8) 部分。

## 致谢

感谢所有为本次发布做出贡献的人！

@acroca, @adam6878, @Advait2912, @anneheartrecord, @anxkhn, @arturotrenard, @baltasarblanco, @CasperGN, @cicoyle, @DamienCassou, @famarting, @gargsajal9, @GHX5T-SOL, @icmp0x8, @ihopenre-eng, @javier-aliaga, @jjcollinge, @jongep86, @JoshVanL, @jslatten, @kayvonkhosrowpour, @kshitizj03, @LiBaoxuan-Neil, @LilDojd, @LindseyZ1205, @lrascao, @m3nax, @magic-peach, @manduinca, @marcduiker, @matheusandre1, @mikeee, @MrMint, @MsfPablo, @mtaghavi2005, @Mukuwul, @MyMirelHub, @nelson-parente, @olitomlinson, @pablochacin, @passuied, @Psingle20, @pujitha24, @RakeshCodeLab, @Rishabh-git10, @SaiPisey2, @SarthakB11, @seherv, @sicoyle, @siri-varma, @somaz94, @stywzn, @tezizzm, @vip892766gma, @WhitWaldo, @yaron2, @Yash121l

## 亮点

### Workflow

#### stateful workflow 工作进程流（历史增量）

在 1.19 之前，workflow 工作进程在每个轮次都会收到某个实例的完整历史。对于长时间运行的实例，发送和解析这份历史占用了每个轮次的大部分时间。

[工作进程](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-stateful-client/)现在可以在其工作项流上声明 `WORKER_CAPABILITY_STATEFUL_HISTORY` 能力。之后，工作进程会在缓存中保留每个实例的历史。如果工作进程在同一条流上已经拥有更早轮次的历史，sidecar 只发送新事件，工作进程再结合缓存与新事件重建完整历史。重新连接时，sidecar 会发送完整历史。如果工作进程已将该实例从缓存中逐出，则会从 sidecar 获取完整历史。两种情况都会增加延迟，但不会改变结果。

在空闲的工作项流上，对于声明了 `WORKER_CAPABILITY_HEALTH_PING` 能力的工作进程，sidecar 现在每 30 秒发送一次健康 ping。AWS ALB 和 nginx 等负载均衡器会在 60 秒后关闭空闲流；在 1.19 之前，这会使工作进程需要重新连接并重新接收完整历史。1.19 版本的 Python、Java 和 .NET SDK、Go SDK 1.16 以及 JavaScript SDK 3.19 都声明了该能力。如需修改间隔，可在 daprd 上设置 `DAPR_WORKFLOW_HEALTH_PING_INTERVAL`。

支持有状态历史记录的 SDK 默认开启该功能：
- Python：默认开启。在 `WorkflowRuntime` 上设置 `disable_stateful_history=True` 即可关闭。
- Java：默认开启。调用 `WorkflowRuntimeBuilder.withStatefulHistoryDisabled(true)` 即可关闭。
- .NET：默认开启。设置 `WorkflowRuntimeOptions.DisableStatefulHistory` 即可关闭。
- Go：从 Go SDK 1.16.0（durabletask-go v0.15.0）起默认开启。Go SDK 没有关闭开关，但 durabletask-go 中的 `client.WithStatefulHistoryDisabled()` 可以关闭。
- JavaScript：不支持。新的 JavaScript workflow 引擎不使用共享的 DurableTask 客户端库。

由于工作进程会把每个实例的历史保存在内存中，如果工作进程的内存有限，可以关闭该缓存。

#### Workflow 与运行时性能

与已发布的 v1.18.0 测试结果相比，main 分支上的每夜[性能测试](https://docs.dapr.io/operations/performance-and-scalability/)显示：
- Workflow：`TestWorkflowWithConstantVUs` 的吞吐量提高 40%，`TestSeriesWorkflowWithMaxVUs` 的吞吐量提高 32%。
- Jobs 调度：p99 延迟降低 33%（从 39.5 毫秒降至 26.3 毫秒），测试现在可以稳定维持请求的全部 1000 QPS（1.18.0 上为 921 QPS）。
- Actor reminder 注册：p99 延迟降低 71%（从 148 毫秒降至 43 毫秒），每秒注册数提高 43%。
- 配置订阅：通过 HTTP 时吞吐量提高 67%，通过 gRPC 时约为原来的 2.8 倍。该测试在不同运行之间的波动最高可达 3 倍，因此 gRPC 的数字仅供参考。

service invocation、状态以及 pub/sub 发布的结果都在运行间的正常波动范围内，没有变化。上述数据是 2026 年 9 月 23 日至 10 月 2 日期间 8 次运行的中位数，运行所在的集群与 v1.18.0 的测试相同。1.19 的图表发布在[性能结果](https://docs.dapr.io/operations/performance-and-scalability/perf-results/)页面。

这一领域的变更包括：工作项改由事件驱动完成、在热路径上缓存指标的标签映射、减少每个 workflow 轮次中的状态复制与事件序列化次数，以及为每个计量器分别聚合大小和负载比率。大规模扇出也变快了：收件箱为空时的唤醒只有在缓存过期时才会重新加载 workflow 状态；已完成的 workflow 也不再为重复的迟到结果重新设置唤醒。在此之前，每次这样的唤醒都会重新读取整个历史。

对于运行数分钟或数小时的 workflow，`Configuration` 中指标设置的 `workflow` 块现在可以设置自己的 `latencyDistributionBuckets`，并通过 `latencyDistributionUnits`（例如 `1s`）指定单位。这样，workflow 与 activity 执行延迟直方图就会使用适合这些时长的分桶，而不再使用共享的毫秒分桶（在那里，所有长时间运行的 workflow 都落在最高的分桶中）。dapr/dapr 仓库也在其[`grafana/`](https://github.com/dapr/dapr/tree/release-1.19/grafana)目录中提供了 workflow 和 Scheduler 的 Grafana Dashboard。它们展示执行与 activity 速率、延迟百分位、失败、客户端操作，以及与上限相比的负载大小。Scheduler Dashboard 中的 etcd 面板需要设置 `--etcd-metrics=extensive`。

#### WorkflowsFastPath 预览功能

新的[`WorkflowsFastPath`](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-fast-path/)[预览功能](https://docs.dapr.io/operations/support/support-preview-features/)默认关闭。开启后，workflow 的唤醒会在设置该唤醒的主机上运行，而不是为每个事件都经过一次 Scheduler reminder。每个实例的周期性 janitor reminder 则保证工作的持久性。

如需试用，请在你的 Dapr Configuration 中启用该功能：

```yaml
spec:
  features:
    - name: WorkflowsFastPath
      enabled: true
```

当配置了由 Scheduler 强制执行的[workflow 或 activity 并发限制](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-concurrency/)时，快速路径保持关闭，并且 daprd 会记录原因。快速路径的驱动（drive）会直接在 sidecar 上运行工作项，因此会绕过 Scheduler 的并发限制。

#### 跨应用的 Workflow 操作

在 1.19 之前，workflow 可以在另一个应用中启动 child workflow 和 activity，但客户端操作只对调用方应用自身的 workflow 有效。现在，workflow 客户端可以对[同一 namespace 中另一个应用](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-multi-app/)所拥有的 workflow 执行以下操作：start、get、raise event、pause、resume、terminate、purge 和 rerun。列出实例 ID 与读取历史仍然只在本地进行。当一个应用需要管理另一个应用所拥有的 workflow 时可以使用此功能。例如，一个 API 或运维服务可以启动并查看由 orders 应用拥有的订单 workflow，而无需自己注册这些 workflow。

目标应用的 `WorkflowAccessPolicy` 决定调用方可以执行哪些操作，并按操作和 workflow 名称分别控制。workflow 请求的 proto 定义新增了可选字段 `app_id`，HTTP 端点则接受 `appID` 查询参数。rerun 仅可通过 SDK workflow 客户端使用。当目标应用没有连接的 workflow 工作进程（无论本地还是远程）时，这些操作现在会立即失败并返回清晰的错误，而不再经历 20 秒的重试和 Actor routing 错误（参见[重大变更](#s-0e27db52)）。

#### workflow access policy `requires`、detached workflow、重复实例 ID 与 child workflow 重试
- [`WorkflowAccessPolicy`](https://docs.dapr.io/operations/security/workflow-access-policy/) 规则现在可以包含 `requires` 块。只有当调用方的[传播的 workflow 历史](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-history-propagation/)包含所列事件时，该操作才会被允许。规则可以要求调用方确实看到过某个特定的上游事件，而不是无条件放行。例如，计费应用可以只允许那些历史中包含来自 orders 应用、名为 `order.validated` 的 `event.raised` 的调用方执行其 `charge` activity，从而使调用方无法跳过验证步骤。`requires` 是一个有序列表，最多 20 项，每项包含 `appID`、`eventType`（`activity.started`、`activity.completed`、`workflow.started`、`workflow.completed` 或 `event.raised`）和 `name`。它只作用于调度：即 activity 规则，或唯一操作为 `schedule` 的 workflow 规则。
- workflow 现在可以启动 [detached workflow](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-detached/)。detached workflow 是一个独立的实例，与其父 workflow 没有关联，也不会把结果返回给父 workflow。当 workflow 需要启动一项应当比自己存活更久的工作（例如清理或报告任务），且不需要等待结果时，可以使用它。在 1.19 之前，变通办法是在 activity 中调用客户端。.NET 和 JavaScript SDK 在 1.19 中支持 detached workflow；在 Go SDK 1.16 所使用的 durabletask-go 中，对应方法是 `WorkflowContext.ScheduleNewDetachedWorkflow`。
- [通过 SDK workflow 客户端进行调度](https://docs.dapr.io/developing-applications/building-blocks/workflow/howto-manage-workflow/)时，如果实例 ID 属于一个仍处于活动（未完成）状态的实例，则会以 gRPC `AlreadyExists` 状态码失败。sidecar 自 1.18.2 起已如此处理。错误消息没有变化，因此 SDK 无需解析消息即可识别冲突；客户端也可以使用固定的实例 ID 启动 workflow，把它当作幂等调用，并将 `AlreadyExists` 视为已在运行。已完成的实例 ID 默认可以复用。当客户端设置了 `WithEnforceUniqueInstanceID`，或旧实例的 child workflow 尚未结束时，同样会返回 `AlreadyExists`。Dapr runtime 的 workflow API（HTTP 以及 gRPC 的 `StartWorkflowBeta1`）保持原有的错误响应。
- 作为重试尝试运行的 child workflow，现在会在父 workflow 的历史中记录第一次尝试的实例 ID。child workflow 的每次重试都是一个拥有自己 ID 的独立实例，因此读取父 workflow 历史的工具现在可以把同一次调用的各次尝试归为一组，而无需逐个遍历其间的重试 timer。

#### SDK 中的 Workflow Client 操作

SDK 的 workflow 客户端已支持新的运行时能力：
- Go、Java、Python 和 JavaScript 的 workflow 客户端可以列出 workflow 实例、读取实例的历史，并从某个事件开始重新运行 workflow。
- Java 和 Python 的 workflow 客户端可以对其他应用中的 workflow 执行客户端操作。JavaScript SDK 可以将 activity 和 child workflow 路由到其他应用。

各语言的完整列表请参阅 [SDK 改进](#sdk-c7c073da)，其中包括 .NET 中的 detached workflow、Java 的 `WorkflowInstanceAlreadyExistsException`，以及客户端健康 ping。影响 workflow 代码的 SDK 行为变更请参阅[重大变更](#s-0e27db52)。

### 由 Scheduler 提供的 Placement（可选启用）

[Scheduler service](https://docs.dapr.io/concepts/dapr-services/scheduler/)现在可以提供 Actor placement。启用此功能后，Scheduler 自行负责 Actor 的放置，并将每个 Actor reminder 直接发送到运行该 Actor 的主机。使用独立的[Placement service](https://docs.dapr.io/concepts/dapr-services/placement/)时，reminder 会发送到应用的任意实例，再由该实例转发给所有者。集群也不再需要 Placement service。该功能默认关闭，应用和 sidecar 无需修改配置。

开启之前，请先将所有 sidecar 升级到 1.19 或更高版本。较旧的 sidecar 只能使用 Placement service。一旦不再有 Placement service，较旧 sidecar 的 Actor 与 workflow API 就会停滞，直到你升级其 Pod，同时 Scheduler 会记录警告。较旧的 sidecar 并不会阻止 Scheduler 为已升级的 sidecar 提供服务。

如需开启，请设置以下 Helm 值，并在之后每次执行 `helm upgrade` 时都传入该值，因为 Helm 会重置你未传入的值：

```yaml
global:
  scheduler:
    placement:
      enabled: true # default: false
```

工作原理如下：
- Helm chart 不会部署 Placement StatefulSet、Service 或 RBAC。它会以 `--placement-enabled=true` 启动 Scheduler。除非设置了 `global.scheduler.enabled`、`global.actors.enabled` 和 `global.actors.serviceName=placement`，否则 chart 不会渲染。
- 只要 Placement service 仍然部署着，它就仍是 placement 的权威方，Scheduler 不提供 placement 服务。当 Placement Pod 全部消失后，Scheduler 会检测到并在几秒内接管。同一次升级中，Scheduler 也会重启以读取新的参数，因此在 Scheduler 恢复期间，Actor 与 workflow 活动可能暂停的时间会比这更长，请预先做好准备。
- 无需重启 sidecar 即可开启或关闭该功能。关闭时，Placement service 会重新部署，sidecar 会切换回它。只要 Placement Pod 存在，sidecar 就会切换过去，因此在它就绪之前可能会有短暂停顿。
- Actor 状态不会丢失。两种服务放置 Actor 的方式不同，因此每次切换（无论哪个方向）时，Actor 都会被停用，并在其新主机上重新激活一次。
- Scheduler 需要在 Dapr namespace 中对 `pods` 拥有 `get`、`list` 和 `watch` 权限，才能检测 Placement service。chart 会将其添加为 `dapr-scheduler-pods` Role。如果你使用自定义 RBAC，请在任何 1.19 升级之前添加该权限。

要确认 sidecar 使用的是哪个 placement 权威，请在其日志中查找 `Connected to scheduler placement leader <address>`。另一种权威会记录 `Connected to placement <address>`。在 Scheduler 中，指标 `dapr_scheduler_placement_leader` 和 `dapr_scheduler_placement_streams_connected` 分别显示 leader 与已连接的 sidecar，`dapr_scheduler_placement_incapable_sidecars` 统计版本低于 1.19 的 sidecar 数量。

此功能新增了若干参数。daprd 新增 `--actors-placement-startup-timeout`（默认 30s，对应注解 `dapr.io/actors-placement-startup-timeout`）。Scheduler 新增 `--placement-enabled`、`--placement-disseminate-timeout`（默认 8s）和 `--placement-disseminate-coalesce-window`（默认 0）。两个 `--placement-disseminate-*` 参数没有对应的 Helm 值。

在自托管模式下，请使用 [`dapr init --scheduler-placement`](https://docs.dapr.io/reference/cli/dapr-init/)。它不能与 `-k` 或 `--slim` 一起使用。它不会启动 `dapr_placement` 容器，并会以 `--placement-enabled=true` 启动 `dapr_scheduler`。

在 1.19 中，由 Scheduler 提供的 placement 仍然是可选启用的。关于拟议的方向，请参阅[弃用通知](#s-6aec93cf)。

### Binary Store building block（alpha）

新的[building block](https://docs.dapr.io/developing-applications/building-blocks/binarystore/)通过统一的 API 存储文件，适用于过大而不适合 state store 的内容。你需要创建一个 `binarystore.*` 类型的组件，并调用 [alpha API](https://docs.dapr.io/reference/api/binary_store_api/)：
- HTTP：`/v1.0-alpha1/binarystore/{name}/{fileName}`。使用 PUT 或 POST 写入文件，GET 读取文件，DELETE 删除文件。
- gRPC：`SetBinaryFileAlpha1` 以流的方式写入文件，`GetBinaryFileAlpha1` 以流的方式读取文件，`DeleteBinaryFileAlpha1` 删除文件。

可用的组件包括：
- [`binarystore.aws.s3`](https://docs.dapr.io/reference/components-reference/supported-binarystores/binarystore-s3/)，用于 Amazon S3 及兼容 S3 的存储
- [`binarystore.azure.blobstorage`](https://docs.dapr.io/reference/components-reference/supported-binarystores/binarystore-azure-blobstorage/)
- [`binarystore.azure.datalake`](https://docs.dapr.io/reference/components-reference/supported-binarystores/binarystore-azure-datalake/)
- [`binarystore.gcp.bucket`](https://docs.dapr.io/reference/components-reference/supported-binarystores/binarystore-gcp-bucket/)
- [`binarystore.oci.objectstorage`](https://docs.dapr.io/reference/components-reference/supported-binarystores/binarystore-oci-objectstorage/)
- [`binarystore.in-memory`](https://docs.dapr.io/reference/components-reference/supported-binarystores/binarystore-in-memory/)，用于测试

.NET SDK 通过 `Dapr.BinaryStore` 包支持该功能，JavaScript SDK 通过 `@dapr/dapr` 支持，并支持流式上传和下载。Go、Python 和 Java SDK 在 1.19 中不支持该功能，因此请直接调用 HTTP 或 gRPC API。请参阅 [Binary Store 文档](https://docs.dapr.io/developing-applications/building-blocks/binarystore/)、[.NET SDK 文档](https://docs.dapr.io/developing-applications/sdks/dotnet/dotnet-binarystore/)和 [JavaScript SDK 文档](https://docs.dapr.io/developing-applications/sdks/js/js-binarystore/)。

### 搜索和向量 API（alpha）

两个新的 alpha building block 为全文搜索和相似度搜索提供了可移植的 API。[Search API](https://docs.dapr.io/developing-applications/building-blocks/search/search-overview/)在全文搜索引擎中为 JSON 文档建立索引并对其进行查询。[向量 API](https://docs.dapr.io/developing-applications/building-blocks/vector/vector-overview/)存储稠密向量（嵌入向量，embeddings）并执行相似度查询。它是检索增强生成（RAG）、语义搜索和推荐等模式的存储与检索层。只需更改组件即可替换底层引擎。

两个 API 都只存储和查询已经可以直接使用的数据。应用需要在调用之前完成文本提取、切分为块（chunk）以及嵌入向量生成。对于 RAG，你可以将向量 API 与 [conversation API](https://docs.dapr.io/developing-applications/building-blocks/conversation/conversation-overview/) 搭配使用，把检索到的上下文发送给大型语言模型 (LLM)。

Search API 作用于文档索引。每个文档包含调用方提供的 `id`、一个会被建立索引的 `content` JSON 对象，以及字符串类型的 `metadata`；`metadata` 会被原样存储和返回，但从不建立索引，也不能用于过滤。如果要创建的索引已经存在，则返回 `ALREADY_EXISTS`，并且 Dapr 从不修改已有索引的设置。文档通过带键的 upsert 写入，因此重试请求是幂等的；内容不是 JSON 对象的文档会被列在 `failedItems` 中，同一批次中的其余文档仍会被建立索引。查询可以是可移植的全文查询（`text`，可选择限定在 `searchFields` 内），也可以是面向特定引擎功能的提供方原生查询（`native`）。两种查询都可以与过滤、排序、高亮、字段投影和分页组合使用，分页通过不透明的延续令牌（continuation token）实现。命中分数未经归一化且因提供方而异，因此只能在同一个结果集内进行比较。`totalHits` 附带 `totalHitsRelation`，其取值为 `EXACT`、`LOWER_BOUND` 或 `ESTIMATE`。

向量 API 作用于具有固定 `dimensions`（维度）和距离度量的集合：余弦相似度（取值范围 -1 到 1，越高越接近）、点积（越高越接近）或欧氏距离（越低越接近）。创建集合时必须指定 `dimensions`。如果省略 `metric`，则使用组件的默认值。记录包含 `id`、向量的浮点数 `values`、可用于过滤的 `metadata`，以及一个原样返回、从不可过滤的不透明 `payload`。查询会找出与查询向量，或与某条已有记录（`byId`）所存储向量最接近的 `topK` 条记录，并可以在该度量自身的刻度上设置包含边界的 `scoreThreshold`。批量查询可在一次调用中对同一集合运行多个查询。每个查询各自独立成功或失败，响应中每个查询对应一个结果，顺序与请求一致。

两个 API 在过滤语言、写入行为、错误处理和可观测性方面保持一致：
- 过滤器支持比较运算符（`$eq`、`$ne`、`$gt`、`$gte`、`$lt`、`$lte`）、集合运算符（`$in`、`$nin`）、存在性运算符（`$exists`）和逻辑运算符（`$and`、`$or`、`$not`），嵌套键可使用点分路径，例如 `customer.region`。搜索过滤器作用于文档的 `content`，向量过滤器作用于记录的 `metadata`。
- 许多引擎采用异步建立索引，因此写入会在引擎接受后立即返回（`INDEXING_MODE_RETURN_ON_ACCEPTANCE`，默认值），或者等待最长 `waitTimeout` 以获取最终结果（`INDEXING_MODE_WAIT_FOR_COMPLETION`）。选择等待时，你可以决定超时后写入是继续异步进行，还是以 `DEADLINE_EXCEEDED` 失败。等待超时必须短于调用剩余的截止时间，也必须短于组件的 resiliency 超时。
- 来自引擎的错误会保留其 gRPC 状态码和详细信息，即使通过 HTTP 也是如此。Dapr 在调用引擎之前检测到的错误使用 `ERR_SEARCH_*` 和 `ERR_VECTOR_*` 错误码。resiliency 策略适用于对引擎的调用；重试的索引或集合删除操作若返回 `NOT_FOUND`，会被报告为成功。
- 指标 `dapr_component_search_count`、`dapr_component_search_latencies`、`dapr_component_vector_count` 和 `dapr_component_vector_latencies` 均以 `operation` 作为标签，并且调用会被追踪。

在 1.19 中，Meilisearch 是唯一可用于生产环境的引擎，`search.in-memory` 和 `vector.in-memory` 组件则供测试使用。[`search.meilisearch`](https://docs.dapr.io/reference/components-reference/supported-search/meilisearch/) 组件支持全文搜索、过滤、排序、高亮、基于偏移量的分页以及原生查询。过滤和排序只能使用你在创建索引时声明为可过滤或可排序的属性。[`vector.meilisearch`](https://docs.dapr.io/reference/components-reference/supported-vector/meilisearch/) 组件存储用户提供的嵌入向量，且仅支持余弦相似度。搜索索引和向量集合共享同一个 Meilisearch 实例，因此向量 API 只能用于具有 `default` 用户提供嵌入器（embedder）的集合。

这些 API 可通过 HTTP（`/v1.0-alpha1/search` 和 `/v1.0-alpha1/vector`）和 gRPC 使用。.NET SDK 通过 [`Dapr.Search`](https://www.nuget.org/packages/Dapr.Search) 和 [`Dapr.Vector`](https://www.nuget.org/packages/Dapr.Vector) 包支持它们，JavaScript SDK 通过 `@dapr/dapr` 支持。Go、Python 和 Java SDK 在 1.19 中不支持，因此请直接调用 API。请参阅[Search API 参考](https://docs.dapr.io/reference/api/search_api/)、[向量 API 参考](https://docs.dapr.io/reference/api/vector_api/)，以及有关[搜索](https://docs.dapr.io/developing-applications/building-blocks/search/howto-search/)和[存储与查询向量](https://docs.dapr.io/developing-applications/building-blocks/vector/howto-vector/)的操作指南。

### Dapr MCP 服务器（alpha，单独发布）

[Dapr MCP 服务器](https://docs.dapr.io/developing-ai/mcp/dapr-mcp-server/)（[`dapr/dapr-mcp-server`](https://github.com/dapr/dapr-mcp-server)）是一个独立的[模型上下文协议](https://modelcontextprotocol.io/)（MCP）服务器，使用 Go 编写，与 Dapr sidecar 一同运行，并把其 building block 转换为 MCP 工具。任何 MCP 客户端都可以调用这些工具，例如 Claude Desktop、Cursor、Claude Code、VS Code、[Dapr Agents](https://docs.dapr.io/developing-ai/dapr-agents/)，或你自己的代理。

它不属于 Dapr runtime，也不与本次发布绑定。它是位于独立仓库中的单独二进制文件，拥有自己的版本号和发布周期，目前处于 alpha 阶段，因此工具名称、输入和配置仍可能发生变化。之所以在此介绍，是因为它的文档随 1.19 文档一并发布。

工作方式如下：
- 服务器使用常用设置 `DAPR_GRPC_PORT` 和 `DAPR_GRPC_ENDPOINT` 通过 gRPC 连接 sidecar。它会重试五次，然后退出。
- 它读取 sidecar 的 metadata，并为每个至少加载了一个组件的 building block 注册工具。`get_components`、`invoke_service` 和 `invoke_actor_method` 这几个工具始终会被注册。
- 默认通过 stdio 提供 MCP 服务，供由客户端自行启动它的场景使用；也可以使用 `--http` 通过 Streamable HTTP 提供服务。身份验证、健康端点和 CORS 仅适用于 HTTP 传输。
- 工具会跟随组件的热重载（hot reloading）变化。添加某种类型的第一个组件会注册该类型的工具，移除最后一个组件则会将其撤销，并且会通知已连接的客户端工具列表已变更。只读取一次工具列表的客户端必须重新连接才能看到变化。

这些工具涵盖状态（包括事务）、pub/sub、输出绑定、secrets、service invocation、Actor、分布式锁、加密和对话。每个工具都带有 MCP 安全注解 `readOnlyHint`、`destructiveHint` 和 `idempotentHint`。

在设置 `AUTH_MODE` 之前，身份验证处于关闭状态。`AUTH_MODE` 可取 `oidc`、`spiffe`、`dapr-sentry` 或 `hybrid`。只要你通过 HTTP 对本机（localhost）以外的对象提供服务，就应开启身份验证。服务器能够访问其 sidecar 可以访问的任何资源，并且会把工具结果返回给模型，包括来自 `get_secret` 和 `get_bulk_secrets` 的值。请把其组件和 secrets 限定在代理所需的范围之内。

在设置 OTLP 端点之前，遥测处于关闭状态。通过 HTTP 时，服务器还会提供 `/livez`、`/startupz` 和 `/readyz` 健康端点。

### Actor timer 与 reminder API、timer 归属与激活 ID

Actor 新增了用于读取其[timer 与 reminder](https://docs.dapr.io/developing-applications/building-blocks/actors/actors-timers-reminders/)的 API：
- gRPC：[`ListActorTimers` 和 `GetActorTimer`](https://docs.dapr.io/reference/api/actors_api/)。
- HTTP：`GET /v1.0/actors/{actorType}/{actorId}/timers` 和 `GET /v1.0/actors/{actorType}/{actorId}/timers/{name}`。
- HTTP：`GET /v1.0/actors/{actorType}/{actorId}/reminders`，与 gRPC 的 `ListActorReminders` API 保持一致。

在 1.19 之前，timer 根本无法被读回，reminder 只能通过 gRPC 列出。使用这些新 API 可以检查某个 timer 为何没有触发，也可以构建用于展示 Actor 已调度内容的工具。

当 Actor 迁移到另一台主机时，旧主机上该 Actor 的内存中 timer 现在会被删除。在 1.19 之前，旧主机会继续触发这些 timer，并且当 timer 在新主机上被重新注册时，Actor 会运行两次。发送到不拥有该 Actor 的主机的 timer 操作现在会以 `ERR_ACTOR_TIMER_NOT_OWNED` 失败（HTTP 403，gRPC `PermissionDenied`）。在 placement 变更期间被暂存、且其 timer 已被归属清理（sweep）删除的 timer 触发会被丢弃，并计入 `timers_dropped_total`。

daprd 现在会在调用、reminder 和 timer 回调中向应用发送 `Dapr-Actor-Activation-Id` 请求头；在 gRPC Actor 回调流上，同名键则作为 metadata 发送。每次 daprd 激活该 Actor 时都会生成新的 ID，因此 SDK 可以丢弃其在更早激活时保留的 Actor 对象，而不是复用其缓存的状态。例如，当 daprd 因空闲超时停用该 Actor，并在同一主机上再次激活它时，就会发生这种情况。1.19 中没有任何 SDK 使用该请求头。

### 工作负载 SVID 中的镜像引用

工作负载身份证书现在会记录 Pod 中运行的镜像。使用方可以利用这一点，将 mTLS 身份或证明记录与实际运行的镜像精确关联。例如，它可以找出运行某个已知 CVE 镜像的工作负载。

在 Kubernetes 上，[Sentry](https://docs.dapr.io/concepts/dapr-services/sentry/) 现在会将发起请求的 Pod 中各容器（应用容器和 daprd）的镜像引用添加到[工作负载身份证书](https://docs.dapr.io/operations/security/mtls/)中。Sentry 将其存储在一个非关键的 X.509 扩展中，形式为列表，每个容器一项：包含 Pod 规范中写明的镜像，以及在容器已启动的情况下的摘要（digest）。Sentry 的镜像数据来自 Kubernetes 验证器已经读取的 Pod 对象，通过其 Pod 缓存或 API 服务器获取，而不是来自请求本身。Pod 缓存现在只保存带有 `dapr.io/sidecar-injected` 标签的 Pod。

### Kubernetes Service 上的 `appProtocol`

Dapr 创建的每个 [Kubernetes Service](https://docs.dapr.io/operations/hosting/kubernetes/) 现在都会为每个端口设置 `appProtocol`。这包括 Helm chart 中的 control plane Service，以及 operator 为每个应用创建的 sidecar Service。Istio 等服务网格随后可以根据该字段选择协议，而无需进行协议嗅探。在 Dapr mTLS 中承载 gRPC 的端口声明为 `tls` 而非 `grpc`，这样服务网格就不会把加密字节当作明文 HTTP/2 来读取。

### `--healthz-listen-address` 和 `--metrics-listen-address` 现已生效

[control plane 二进制文件](https://docs.dapr.io/concepts/dapr-services/)（Placement、Scheduler、Sentry、injector 和 operator）都有 `--healthz-listen-address` 参数，但共享的 healthz 服务器忽略了该参数，始终绑定到所有网络接口。现在该参数生效了。Sentry、injector 和 operator 的指标服务器也会遵循 `--metrics-listen-address`。默认值保持不变。在主机上，如果通配绑定与同一端口上的其他进程或网络接口冲突，可将参数设置为特定地址，以避免启动失败。

### 安全修复

针对 service invocation、Scheduler 和 workflow 的四项安全修复也已在 1.18.6 中发布。其中三项会改变行为，[重大变更](#s-0e27db52)中对此有所描述：调用方身份请求头现在来自 sidecar，部分经过编码的 service invocation 方法现在会失败，Actor 调用 API 会拒绝保留的 Actor 类型。第四项修复不改变行为。

### Kafka pub/sub 事务

[Kafka pub/sub](https://docs.dapr.io/reference/components-reference/supported-pubsub/setup-apache-kafka/) 新增了事务支持。三种模式默认均关闭：
- `producerTransactionsEnabled`：每次发布（无论单条还是批量）都在幂等 producer 的 Kafka 事务中运行。Bulk Publish 因此具有原子性：要么所有条目全部提交，要么全部不提交。该保证是按每次发布的原子性，组件重启后并不存在事务恢复或隔离（fencing）机制。此模式需要 `producerRequiredAcks: "all"`、`producerRetryMax` 不小于 1，以及 Kafka 0.11 或更高版本。它会降低发布吞吐量。
- `consumerIsolationLevel: "read_committed"`：订阅只读取已提交的记录，永远不会看到来自未提交或已中止事务的记录。
- `consumerTransactionsEnabled`：每次投递都在一个事务（消费-转换-生产，consume-transform-produce）中运行。投递产生的输出与其偏移量会一同提交，失败的尝试对 `read_committed` 消费者不可见。Kafka 之外的副作用（例如数据库写入）不在保障范围之内。此模式需要消费者组、相同的 `producerRequiredAcks` 和 `producerRetryMax` 设置，以及 Kafka 2.5 或更高版本。

### 组件

Pub/sub：
- RabbitMQ 支持外部管理的交换机和一致性哈希交换机。两个新的 metadata 选项 [`exchangeDeclareMode` 和 `queueDeclareMode`](https://docs.dapr.io/reference/components-reference/supported-pubsub/setup-rabbitmq/) 各自可取 `declare`（默认值）或 `passive`。在 `passive` 模式下，组件要求交换机或队列已经存在，而不会创建它们。组件还接受 `x-consistent-hash` 交换机类型，用于在多个队列之间进行基于哈希的分区。
- [AMQP 1.0 组件](https://docs.dapr.io/reference/components-reference/supported-pubsub/setup-amqp/)现在还可以注册为 `pubsub.amqp`，这是一种不带厂商特定地址前缀的通用形式，因此可用于任何 AMQP 1.0 broker。`pubsub.solace.amqp` 保留了原有的 `topic://` 和 `queue://` 前缀，现有的 Solace 组件无需改动即可继续工作。在同一项变更中，`amqps://` 现在也会遵循 `anonymous` 设置，因此客户端证书可以作为唯一凭据（无需用户名和密码的双向 TLS）。使用 `ttlInSeconds` 发布不再使 sidecar 崩溃，连接断开后会以退避方式重新连接，链路失败也不再关闭共享连接。订阅可以设置 `subscriptionName`、`durable`、`shared` 和 `selector`，因此命名订阅可以是持久的、可在副本之间共享，并可由 broker 进行过滤。新的组件设置包括 `containerID`、`durableMessages` 和 `applicationPropertiesFromMetadata`。
- Kafka pub/sub 和 Kafka binding 新增了连接超时与 producer 设置。新的 metadata 选项包括[`dialTimeout`、`readTimeout` 和 `writeTimeout`](https://docs.dapr.io/reference/components-reference/supported-pubsub/setup-apache-kafka/)（各为 30 秒）、`metadataTimeout`（0，即关闭）、`producerRequiredAcks`（`all`、`local` 或 `none`，默认 `all`）和 `producerRetryMax`（默认 5）。这些默认值与组件此前使用的值相同，因此现有配置不会改变。同样的选项也适用于 [Kafka binding](https://docs.dapr.io/reference/components-reference/supported-bindings/kafka/)。

Secret store：
- HashiCorp Vault 支持原生的 Kubernetes 身份验证。设置 [`vaultAuthMethod: kubernetes`](https://docs.dapr.io/reference/components-reference/supported-secret-stores/hashicorp-vault/) 后，组件会使用 Pod 的 service account token 登录 Vault。它不再需要 Vault Agent Injector sidecar 来获取令牌。`vaultAuthMethod: token` 的行为与之前一致。

Conversation：
- [Conversation API](https://docs.dapr.io/reference/api/conversation_api/) 请求现在可以限制单次调用生成的 token 数量。可在请求中设置 `max_tokens`，或在组件 metadata 中设置 `maxTokens` 作为默认值。大于零的请求值会覆盖 metadata 中的默认值。
- [OpenAI 组件](https://docs.dapr.io/reference/components-reference/supported-conversation/openai/)可以使用 Responses API。在组件 metadata 中设置 `useResponsesAPI: "true"`，组件即会调用 `/v1/responses`，而不是 Chat Completions。原本在 Chat Completions 上拒绝函数工具的推理模型此时便可调用工具。该设置默认关闭，且不适用于 `apiType: azure`。

### 结构化日志：更多输出目标与文件轮转

control plane 二进制文件和 daprd 新增了六个[日志](https://docs.dapr.io/operations/observability/logging/)参数：
- `--log-outputs`：以逗号分隔的日志输出目标列表（`stdout`、`stderr` 或文件路径）。它会与 `--log-file` 合并，因此现有的 `--log-file` 配置保持不变。
- `--log-file-max-size`、`--log-file-max-backups`、`--log-file-max-age` 和 `--log-file-compression`：用于文件输出目标的轮转设置。若未设置，文件输出目标就是一个普通文件，会无限增长。
- `--log-timestamp-format`：日志时间戳所使用的 Go 时间布局。除非设置此参数，否则默认值（带纳秒的 RFC3339）保持不变。

这六个参数的默认值均为关闭或空，因此未设置任何参数的二进制文件行为与之前一致。开启轮转但未设置大小时，文件会在 100 MB 时轮转。sidecar injector 没有对应这些参数的注解。

### Scheduler 与指标行为变更
- [指标服务器](https://docs.dapr.io/operations/observability/metrics/)只响应 GET 和 HEAD 请求，其他方法返回 405。Prometheus 抓取不受影响。
- [Scheduler](https://docs.dapr.io/concepts/dapr-services/scheduler/) 保留 10,000 个 etcd revision，而不再是 1,000,000 个。每个 revision 都会保留其所写 job 的负载，在一次 15 小时的混沌测试中，旧的取值在仅有 19 MB 活跃 job 的情况下，产生了 2.7 GB 的数据库和 3.4 GB 的内存占用。你自行设置的值不会被更改，且 `helm upgrade --reuse-values` 会保留旧值。
- 当嵌入式存储短暂不可用时，Scheduler 现在会在进程内重试，而不再退出。端口绑定失败是例外，进程仍会退出。

[重大变更](#s-0e27db52)中对这三项均有详细说明。

## SDK 改进

### Go SDK

[Go SDK](https://docs.dapr.io/developing-applications/sdks/) 现在可以通过 gRPC 承载 Actor。应用通过一条双向流（`SubscribeActorEventsAlpha1`）接收 Actor 调用、reminder、timer 和停用回调，因此无需 HTTP 回调服务器。这使用了 1.18 中已发布的运行时功能。

在 workflow 方面，workflow 客户端可以列出实例、读取实例的历史，并从某个事件开始重新运行 workflow（`ListInstanceIDs`、`GetInstanceHistory` 和 `RerunWorkflowFromEvent`）。新的示例以及客户端指南中的一个新章节介绍了它们的用法。

`WorkflowContext.Select` 会等待多个任务中第一个完成的任务，并返回其索引。它相当于其他 SDK 已经具备的 `WhenAny`，来自 Go SDK 1.16 所固定的 durabletask-go v0.15.0。可用于审批关卡：等待 `Approve`、`Reject` 或超时 timer，以先到者为准。在此之前，唯一的办法是使用较短的 `WaitForSingleEvent` 超时逐个轮询事件，而每次轮询都会增加一个 timer 和一条历史记录，因此停在关卡处的 workflow 历史会无限增长。`Select` 不会增加 timer 或历史记录，未胜出的任务则保持等待状态，可以稍后再等待或选择。

workflow 工作进程支持有状态历史记录，并默认开启。关闭方法请参阅[stateful workflow 工作进程流](#stateful-workflow-1c0f481c)。

### .NET SDK

1.19 版本的[.NET SDK](https://docs.dapr.io/developing-applications/sdks/dotnet/)继续推进为每个 building block 提供独立的专用包。每个新客户端都包含用于生成强类型客户端的源生成器。
- 新的 building block 客户端（alpha）：`Dapr.BinaryStore` 用于流式二进制上传和下载，`Dapr.Search` 提供由源生成器生成的强类型索引，`Dapr.Vector` 提供由源生成器生成的强类型集合。每个客户端都附带示例。
- Workflow：可选择将大负载卸载到 Binary Store，相关实现位于新的 `Dapr.Workflow.BinaryStore` 项目中。在仓库中的一项基准测试里，处理 2 MB 文档时，与内联负载相比，数据引用使 workflow 的总完成时间大约减半，托管内存分配减少了 66%（历史缓存已开启）。
- Workflow：工作进程支持有状态历史记录，默认开启，并采用常数时间的 LRU 缓存逐出。关闭方法请参阅[stateful workflow 工作进程流](#stateful-workflow-1c0f481c)。
- Workflow：detached workflow、客户端流上的健康 ping、从泛型基类派生的 workflow、便于模拟（mock）的 `WorkflowState` 接口，以及对追踪、版本管理和连接可靠性的修复。
- `Dapr.Actors.Next` 是与 `Dapr.Actors` 并列的新 Actor 编程模型，新增了获取和列出 Actor timer 的 API、缺失状态缓存，并修复了并发、重入（reentrancy）、取消、流恢复和注册方面的问题。它提供生成的代理与注册、构造函数注入、状态结构迁移、内置状态机以及确定性测试。在 .NET 10 的进程内基准测试中（测量的是客户端开销，而非端到端的 Actor 执行），与 `Dapr.Actors` 相比，代理创建快约 38 倍，仅 SDK 部分的调用快 10 倍，分配的字节数分别减少了 99% 和 97%。
- `Dapr.Actors`：只有在保存成功后，状态变更才会被标记为已清理（clean），因此失败或被取消的保存在重试时不再丢失写入；被取消的调用会保留 Actor 基于轮次的并发控制。
- `Dapr.Messaging` 提供与 Native AOT 兼容、强类型的 pub/sub，包含生成的消息 handler、streaming subscription、HTTP 和 gRPC 推送投递、批量消息、基于内容的路由以及死信主题。
- 状态：用于 Dapr 事务性 outbox 的辅助工具，其中包括将状态变更与已发布事件配对的 `OutboxTransactionBuilder`。
- Jobs：在 HTTP 之外新增 gRPC 传输方式，支持感知时区的调度，以及列出和 purge job。
- 通用：支持 .NET 11（预览版），gRPC 调用上的跟踪上下文传播，以及改进的 gRPC 方法发现，并支持 API 版本故障转移。
- 已在 1.18.x 中发布：.NET SDK 从其 main 分支发布，因此其 1.19 的部分工作已在 1.18.x 补丁版本中发布。`Dapr.Actors.Next` 包系列及其 reminder 失败策略已在 1.18.5 中发布。带时区的 job、gRPC 传输、purge 和列表功能，以及 Actors.Next 的按 Actor 类型配置覆盖，已在 1.18.6 中发布。Dapr.Messaging 的实现已在 1.18.8 中发布。Actor 重入修复和更快的状态写入已在 1.18.9 和 1.18.10 中发布。它们并非 1.19 的新增内容。

### Python SDK
- Workflow：工作进程支持有状态历史记录，默认开启。关闭方法请参阅[stateful workflow 工作进程流](#stateful-workflow-1c0f481c)。如需调整缓存，请使用 `history_cache_ttl`、`history_cache_max_instances` 和 `history_cache_max_bytes`。
- Workflow：对其他应用中的 workflow 执行客户端操作，workflow 客户端上的列出、历史和 rerun 操作，以及客户端流上的健康 ping。
- Workflow：编排器（orchestrator）的工作项在各自独立的线程池中运行。在此之前，同步的、用于调度 workflow 的 activity 可能占满所有线程，导致工作进程死锁。
- Workflow：当主机休眠或网络变化使其 sidecar 连接处于半开状态时，工作进程会恢复。跨越重新连接的工作项结果会通过新连接发送，因此 sidecar 不再重新运行这些 activity。
- Workflow：`when_all` 会等待所有任务完成后才报告第一个失败。
- Workflow：workflow 的 gRPC 通道在发送和接收时遵循 `DAPR_GRPC_MAX_INBOUND_MESSAGE_SIZE_BYTES`，因此超过 4 MiB 的负载不再以 `RESOURCE_EXHAUSTED` 失败。你也可以向 `WorkflowRuntime` 以及同步和异步的 `DaprWorkflowClient` 传递 `max_grpc_message_length`。
- Actor：开启重入后，在重入调用保存状态之后，reminder、timer 和激活不再读取过期状态。Actor 状态所需的 state store 读取次数也更少，因为缺失的键会被缓存，并且设置状态时会跳过存在性检查。
- Pub/sub：通过新的 `BulkPublishEntry` 类型在 Bulk Publish（`publish_events`）中设置逐条消息的 metadata，该类型从 `dapr.clients` 导出。
- Pub/sub：streaming subscription 在重新连接后会返回下一条消息，而不再返回 `None`。在连续五次重新连接失败后，`next_message()` 和迭代操作现在会抛出新的 `StreamReconnectError`。请参阅[重大变更](#s-0e27db52)。
- Pub/sub：禁用主题校验时，可以注册多个通配符订阅。
- 配置：`DAPR_*` 环境变量在使用某项设置时读取，而不是在导入 `dapr` 时读取，因此之后设置的变量（例如由 python-dotenv 设置的变量）也会生效。
- 客户端：每次 sidecar 健康检查尝试都在 `DAPR_HEALTH_TIMEOUT` 之内拥有各自的超时时间。接受连接但从不回复的端口不再阻塞客户端的创建。
- 客户端：绝对路径的 Unix 域套接字端点（例如 `unix:///tmp/dapr.sock`）可用于 `DaprClient`、`WorkflowRuntime` 和 `DaprWorkflowClient`。
- 客户端：在 macOS 上，如果你未设置 `GRPC_DNS_RESOLVER=native`，SDK 会自动设置它，从而修复 “DNS query cancelled” 错误。
- 旧式 `http://` 和 `https://` gRPC 端点现在会输出 `DeprecationWarning`。请参阅[弃用通知](#s-6aec93cf)。
- 新增扩展：持久化的 RAG，以及面向 Databricks Lakeflow 的持久性支持。
- 这些扩展现在是核心 `dapr` 包的 extras。请参阅[重大变更](#s-0e27db52)。

### Java SDK
- Workflow：工作进程支持有状态历史记录，默认开启。关闭方法请参阅[stateful workflow 工作进程流](#stateful-workflow-1c0f481c)。
- Workflow：对其他应用中的 workflow 执行客户端操作，列出、历史和 rerun 操作，以及客户端流上的健康 ping。
- Workflow：当使用活动实例的实例 ID 调度 workflow 时，会抛出 `WorkflowInstanceAlreadyExistsException`。
- `WorkflowRuntime.close()` 不再因为一个未关闭的工作项流而阻塞。
- Workflow：工作进程每 30 秒调用一次 sidecar 的 `Hello` RPC，因此即使负载均衡器（例如 AWS ALB）忽略 HTTP/2 PING 帧，也不会关闭空闲的工作项流。该功能默认开启。将 `dapr.workflows.runtime.app.keep.alive.enabled` 设为 `false` 可将其关闭，或使用 `dapr.workflows.app.keep.alive.interval.seconds` 修改间隔。
- Actor：timer 和 reminder 可以设置重复次数和 TTL（生存时间）。批量订阅会对每个条目进行追踪。
- 支持 Spring Boot 4.0。请参阅[重大变更](#s-0e27db52)。
- Testcontainers：以代码方式构建 Dapr `Configuration` 资源，其中包括 mTLS、日志、指标、name resolution、组件、secrets 和 HTTP 流水线。`Subscription` 可接受 `scopes`，`DaprContainer` 则为 Spring Boot 应用提供默认设置。

### JavaScript SDK

[JavaScript SDK](https://docs.dapr.io/developing-applications/sdks/js/) 的 v3.19 版本重写了 workflow 支持，并为新的 alpha building block 添加了客户端。
- Workflow：全新的 workflow 引擎。SDK 不再依赖 `@dapr/durabletask-js`，因此本版本不支持有状态历史记录。请参阅[重大变更](#s-0e27db52)。
- Workflow：可配置 activity 和 child workflow 的 retry policy，通过 `isPatched` 实现基于补丁（patch）的版本管理，activity 和 child workflow 的 cross-app routing，以及 detached workflow。
- Workflow：列出实例、读取执行历史、从特定 history event 开始重新运行 workflow，以及对传播的 workflow 历史进行强类型访问，并可按 workflow 名称、App ID 和实例 ID 进行查询。
- Workflow：可安全重放的日志记录、带跟踪上下文传播的 OpenTelemetry 追踪、工作进程就绪信号、工作进程流上的健康 ping，以及更好的工作进程恢复能力。工作项不再因超过固定并发上限而被丢弃，被阻塞的 activity 也不再使 workflow 工作项处于饥饿状态。
- Workflow：由 Binary Store 支持的负载引用，并可选择将大负载卸载。
- Binary Store、搜索和向量（alpha）：通过 HTTP 和 gRPC 的客户端，包括 Binary Store 的流式上传和下载。
- Conversation：通过 HTTP 和 gRPC 支持 Alpha2，包括工具调用、结构化输出、token 限制和用量 metadata。
- Pub/sub：alpha 版 gRPC streaming subscription，无需应用端的回调服务器。Bulk Publish 现在使用稳定版 API，并保持与较旧运行时的兼容。
- Jobs：稳定版 Jobs API，并为较旧的运行时保留 Alpha1 兼容性，支持 job 回调，以及流式 cron 构建器（cron builder）。
- Actor：获取单个 reminder，按 Actor 类型列出 reminder（可选按 Actor ID 过滤），以及批量取消注册 reminder。
- 状态与加密：批量删除状态，以及通过 HTTP 进行加密和解密。
- 通用：通过 `IDaprSerializer` 支持可插拔的序列化，默认使用 JSON；并在对外的 HTTP 和 gRPC 调用上传播 OpenTelemetry baggage。

## 升级到 Dapr 1.19

要升级到本版本的 Dapr，请按照以下步骤操作，以确保升级顺利。完整的 issue 和 pull request 列表请参阅[发行说明](https://github.com/dapr/dapr/releases/tag/v1.19.0)。

### 本地机器 / 自托管
1. 使用你当前安装的 CLI 执行 `dapr uninstall --all` 卸载 Dapr。这会删除默认的 `$HOME/.dapr` 目录、二进制文件、所有 `dapr_redis`、`dapr_placement`、`dapr_scheduler` 和 `dapr_zipkin` 容器以及 `dapr_scheduler` 卷。如果 `docker` 命令需要权限，Linux 用户需要使用 `sudo` 运行。
2. 从 [CLI 发布页](https://github.com/dapr/cli/releases)下载最新版本，并将 `dapr` 二进制文件放入你的 `PATH` 中。
3. 运行 `dapr init --runtime-version=1.19.0`。请使用完整版本号，因为 CLI 会将版本字符串放入下载 URL 中，因此 `1.19` 这样的简写形式无法解析。不带 `--runtime-version` 的 [`dapr init`](https://docs.dapr.io/reference/cli/dapr-init/) 会安装最新的 GA 运行时，绝不会安装候选发布版本（release candidate）。
4. 使用 `dapr --version` 检查两个版本是否均为 1.19.0。

要在[自托管机器](https://docs.dapr.io/operations/hosting/self-hosted/self-hosted-upgrade/)上由 Scheduler 提供 Actor placement，请运行 `dapr init --scheduler-placement`。该参数仅适用于自托管模式，且需要 1.19 或更高版本的运行时。`dapr run` 无需任何改动。

### Kubernetes

你可以使用 Helm 3 和 Dapr CLI 进行[零停机升级](https://docs.dapr.io/operations/hosting/kubernetes/kubernetes-upgrade/)。

#### 使用 CLI 升级

下载最新的 CLI 版本，并运行 `dapr upgrade --runtime-version 1.19.0 -k`。[`dapr upgrade`](https://docs.dapr.io/reference/cli/dapr-upgrade/) 仅适用于 Kubernetes，且 `-k` 和 `--runtime-version` 均为必需参数。传入完整版本号时，它还会应用更新后的 CRD；但在降级时会跳过这些 CRD。

当 CLI 发现某个 control plane 服务有多个副本时，会保留高可用（HA）模式。要在升级期间开启 HA 模式，请通过 `--set global.ha.enabled=true` 传入 chart 值，因为 `dapr upgrade` 没有 `--enable-ha` 参数（只有 `dapr init` 有）。你之前设置的其他 chart 值会被重置为默认值，因此请使用 `--set` 重新传入。等待操作完成后，使用 [`dapr status -k`](https://docs.dapr.io/reference/cli/dapr-status/) 检查状态。

#### 使用 Helm 升级

Dapr 1.19 更新了两个 CRD：`Configuration`（指标设置中新增的 workflow 延迟分桶字段）和 `WorkflowAccessPolicy`（新增的 `requires` 字段）。`helm upgrade` 不会更新 CRD，因此请先应用它们，使用 dapr/dapr 仓库中 v1.19.0 标签下 `charts/dapr/crds` 目录中的 `configuration.yaml` 和 `workflowaccesspolicy.yaml` 文件。如果你之前使用 Helm 从 1.17 升级，且未应用 1.18 的 CRD，还需应用同一目录中的 `mcpservers.yaml`。

然后更新你的 Helm 仓库，并运行 `helm upgrade dapr dapr/dapr --version 1.19.0 --namespace=dapr-system --wait`。如需以高可用模式升级，请添加 `--set global.ha.enabled=true`。等待操作完成后，使用 `dapr status -k` 检查状态。

无论采用哪种方式，都请确保重启你的 Deployment，以获取最新版本的 Dapr sidecar。

如果你在 Helm chart 之外管理 Dapr control plane 的 RBAC，请在 Dapr namespace 中为 Scheduler 授予 `pods` 上的 `get`、`list` 和 `watch` 权限（即 chart 中的 `dapr-scheduler-pods` Role），此外还需保留其 `namespaces` 权限。Scheduler 利用该权限检测是否部署了 Placement service。无论是否开启由 Scheduler 提供的 Placement，每次升级到 1.19 时都需要该权限。Helm chart 和 `dapr upgrade -k` 会为你应用此权限。

#### 全新安装

完整指南请参阅[如何在 Kubernetes 集群上部署 Dapr](https://docs.dapr.io/operations/hosting/kubernetes/kubernetes-deploy/)。你可以使用 Helm 3 安装（在创建 `dapr-system` namespace 之后执行 `helm install dapr dapr/dapr --version 1.19.0 --namespace dapr-system --wait`），也可以使用 CLI 安装（`dapr init --runtime-version=1.19.0 -k`）。安装完成后，使用 `dapr status -k` 检查 control plane Pod 是否正在运行且健康，并对你的 Deployment 执行滚动重启（`kubectl rollout restart deploy/<deployment-name>`），以获取新版本的 sidecar。

#### 选择启用由 Scheduler 提供的 Placement

可选启用的 Helm 值 `global.scheduler.placement.enabled`（默认为 `false`）会让 Scheduler 提供 Actor placement，而不是由独立的 Placement service 提供。请按以下步骤操作：
1. 前提条件。先将所有 sidecar 升级到 1.19 或更高版本，并在 control plane 升级后重启你的应用。如果你使用自定义 RBAC，请确保 Scheduler 可以在 Dapr namespace 中对 `pods` 执行 get、list 和 watch。保持 `global.scheduler.enabled`、`global.actors.enabled` 和 `global.actors.serviceName=placement` 的现有设置不变，因为缺少它们 chart 将无法渲染。
2. 启用。使用你平常的值运行 `helm upgrade`，并附加 `--set global.scheduler.placement.enabled=true`。之后每次执行 `helm upgrade` 时都要传入该值，因为 Helm 会重置你未传入的值。使用 CLI 时，`dapr upgrade -k --runtime-version 1.19.0 --set global.scheduler.placement.enabled=true` 会传入相同的值。`dapr upgrade -k` 同样会重置你未传入的值，因此之后每次 CLI 升级也都要带上它。升级会移除 Placement StatefulSet，并且在最后一个 Placement Pod 消失数秒后，Scheduler 开始提供 placement 服务。在同一次升级中，Scheduler 也会重启以读取新的参数，因此在它们恢复期间，Actor 与 workflow 活动可能暂停的时间会比这更长。无需重启 sidecar。Actor 会被重新放置一次，且其状态会被保留。
3. 验证。sidecar 会记录 `Connected to scheduler placement leader <address>`，并且恰好有一个 Scheduler 报告 `dapr_scheduler_placement_leader` = 1。如果 `dapr_scheduler_placement_incapable_sidecars` 大于 0，或某个 Scheduler 记录了“A sidecar running an older Dapr version is connected”，请升级这些 Pod，因为它们的 Actor 与 workflow API 会停滞。
4. 回滚。将该值设为 `false` 进行升级。Placement StatefulSet 会被重新部署，Scheduler 停止提供服务，sidecar 无需重启即可切换回 Placement service。Actor 会再被重新放置一次，并且在 Placement Pod 就绪之前会有短暂停顿。

所有 Scheduler 副本必须使用相同的设置，chart 会确保这一点。关于较旧的 sidecar 会如何表现，请参阅[由 Scheduler 提供的 Placement](#scheduler-placement-6375d3f3)。

## 降级到早期版本

请勿从 1.19 直接回滚到 1.17.6 或更早版本。安全的回滚目标是 1.18.x。

Dapr 1.19 仍会签发 Dapr 1.18 引入的 Ed25519 工作负载身份密钥，并且 [Sentry](https://docs.dapr.io/concepts/dapr-services/sentry/) 会将采用 Ed25519 密钥的 CA 保存到 `dapr-trust-bundle` secret 中。1.17.7 之前的 Sentry 版本无法解析该 bundle，并在启动时以 `unsupported key type ed25519.PrivateKey` 崩溃。当 Sentry 不可用时，无法签发新的[工作负载证书](https://docs.dapr.io/operations/security/mtls/)。证书未过期的现有 sidecar 仍可继续工作，但任何 sidecar 重启或证书过期后，都将无法获取新的身份。Dapr 1.19 没有改变相对于 1.18 的这一最低版本要求。

| 从 | 到 | 结果 |
| --- | --- | --- |
| 1.19 | 1.18.x | 安全。1.18 和 1.19 写入相同格式的 trust bundle。 |
| 1.19 | 1.17.7 或更高版本 | 安全。1.17.7 回移植了 Ed25519 PEM 解码器的修复，使 Sentry 能够直接读取 trust bundle。 |
| 1.19 | 1.17.6 或更早版本 | Sentry 启动时会陷入崩溃循环。请勿尝试此回滚。 |
| 1.17.6 或更早版本 | 1.19 | 安全。Sentry 接受任何算法的 CSR，现有的 ECDSA P-256 bundle 会被透明读取，与 1.18 相同。 |

如果必须降级到 1.17.7 以下，请先经过 1.17.7：
1. 将 control plane 回滚到 1.17.7。它包含 Ed25519 解析修复，是最早能够读取由 1.18 或 1.19 写入的 trust bundle 的版本。
2. 等待 Sentry 稳定，并确认 `dapr status -k` 状态健康。
3. 从 1.17.7 降级到你的目标版本。你可能需要先将 CA 轮换为目标版本原生生成的算法。请参阅你的 Sentry CA 轮换运行手册。

要回滚 control plane，请使用 Helm rollback（推荐，可先用 `helm history` 列出版本修订记录），或重新安装为目标版本。control plane 恢复后，对应用的 Deployment 执行滚动重启，使 sidecar 获取较旧的 injector 镜像，并针对回滚后的 Sentry 重新签发其身份。

从 1.19 降级到 1.18.x 或 1.17.7 不需要手动轮换 CA。采用 Ed25519 密钥的 bundle 仍然有效，1.17.7 能够读取它，并会继续基于现有的信任锚点签发新的 CSR。只有当降级目标低于 1.17.7，或你的安全策略要求时，才需要再次轮换 CA。

### 如果你已开启由 Scheduler 提供的 Placement

如果你开启了 `global.scheduler.placement.enabled`，请在降级之前按以下顺序将其关闭：
1. 使用 `helm upgrade` 将该值设为 `false`，并等待 Placement Pod 就绪。随后，sidecar 会使用重新部署的 Placement service，无需重启。
2. 确认你的 sidecar 已重新连接到 Placement service，它们会记录 `Connected to placement <address>`。
3. 降级 control plane。
4. 降级 sidecar，并对你的应用执行滚动重启。

先关闭该值是安全且足够的。在没有部署 Placement service 时启动的 1.18 sidecar 将没有 placement，其 Actor 与 workflow API 会停滞。回滚到开启该值之前的修订版本（`helm rollback`）会在同一操作中恢复 Placement StatefulSet。

### 如果你创建了使用 `requires` 的 `WorkflowAccessPolicy` 规则

1.18 的 control plane 和 sidecar 不认识 `requires` 字段，会在没有该限制条件的情况下应用这些规则。降级之前，请删除或收窄这些规则。

## 重大变更

升级之前请仔细查阅以下内容。当你从 1.18 升级到 1.19 时，以下变更可能需要你采取行动。1.19 中的 Dapr runtime API 变更均为新增，因此大多数条目属于行为变更或 SDK 变更。

### Dapr runtime 与 Kubernetes
- Helm 升级：请先应用 1.19 的 CRD。`helm upgrade` 不会更新 CRD。在应用 1.19 的 `WorkflowAccessPolicy` CRD 之前，API 服务器会丢弃新的 [`requires`](https://docs.dapr.io/operations/security/workflow-access-policy/) 字段，因此使用 `requires` 编写的规则会在没有该限制条件的情况下生效。
- Scheduler 获得了对 Dapr namespace 中 Pod 的读取权限。chart 会在 Dapr namespace 中添加 `dapr-scheduler-pods` Role 和 RoleBinding，授予 [Scheduler](https://docs.dapr.io/concepts/dapr-services/scheduler/) 对 `pods` 的 `get`、`list` 和 `watch` 权限。Scheduler 通过监视其所在 namespace 中的 Placement Pod 来检测是否部署了 Placement service，无论是否开启由 Scheduler 提供的 Placement，它都需要此权限。`dapr-scheduler` ClusterRole（在命名空间级 RBAC 模式下为 Role）现在仅保留 `namespaces` 权限。Helm chart 会在升级时应用此变更。如果你在 chart 之外管理 RBAC，或使用最小 RBAC 范围进行策略检查，请考虑这个新的 Role。
- Dapr 创建的 Kubernetes Service 会设置 `appProtocol`。Dapr 创建的每个 [Service](https://docs.dapr.io/operations/hosting/kubernetes/) 的每个端口现在都会声明 `appProtocol`（`http`、`grpc`、`tls`、`https` 或 `tcp`）。根据该字段选择代理行为的服务网格，现在可以对这些端口进行不同的处理。在 Dapr mTLS 中承载 gRPC 的端口声明为 `tls`。
- Workflow：失败的 workflow 不再有 `output`。对于处于 `FAILED` 状态的 workflow，[workflow Get API](https://docs.dapr.io/reference/api/workflow_api/) 不再将失败消息复制到 `dapr.workflow.output` 中。请改为读取 `dapr.workflow.failure.error_message` 和 `dapr.workflow.failure.error_type`。
- Scheduler 改为重试而非退出。当 Scheduler service 因运行时错误停止时（例如其嵌入式存储短暂不可用），Scheduler 现在会在进程内以带抖动（jitter）的退避方式（从 500 毫秒到 10 秒）重新创建它，并且在此期间其 healthz 端点会报告未就绪。对于这些错误，它不再退出和重启，因此统计 Scheduler Pod 重启次数的告警将无法再捕获这种情况。请改用就绪状态或日志来监控。
- 当 Scheduler 无法绑定其端口时，它会退出。上一条中的重试不适用于端口绑定失败。与 1.18 一样，Scheduler 进程会退出，并由 Kubernetes 重新启动，因此统计 Scheduler Pod 重启次数的告警仍能发现这种情况。Scheduler 端口 50006 位于 Linux 默认的临时端口范围之内，因此进程自身的某个出站连接可能会占用该端口。daprd 现在会在连接 Sentry、operator 和 Scheduler 之前，仅绑定一次其内部 gRPC 端口（默认 50002），并在 SIGHUP 重新加载时保持该绑定。
- Scheduler 保留 10,000 个 etcd revision，而不再是 1,000,000 个。Scheduler 的嵌入式 etcd 按 revision 数量进行压缩。默认保留值从 `1000000` 降为 `10000`，无论是参数 `--etcd-compaction-retention` 还是 Helm 值 `dapr_scheduler.etcdCompactionRetention` 都是如此，压缩模式仍为 `revision`。已删除 job 的每个 revision 都会保留该 job 的负载，直到被压缩为止，因此旧的默认值会保留最近一百万次写入的负载。在一次 15 小时的混沌测试中，这导致了 2.7 GB 的数据库和 3.4 GB 的 Scheduler 内存占用，而活跃 job 仅为 19 MB。在 1.17.7 之前安装的集群所保留的 1Gi 卷上，数据库会占满磁盘，etcd 写入随之失败。现在数据库最多保留 10,000 个 revision，外加 5 分钟的写入。保留策略限制的是 revision 的数量，而不是其大小。你自行设置的值不会改变，并且 `helm upgrade --reuse-values` 会保留旧的 `1000000`，因此请传入新值或删除该覆盖设置。如果 Scheduler 的 watch 落后超过 10,000 个 revision（例如在写入突增期间发生领导者切换时），etcd 会取消该 watch。随后 Scheduler 会重新读取 job 列表并重新连接，而 job API 调用会等待其就绪。
- 指标端点只响应 GET 和 HEAD。[指标服务器](https://docs.dapr.io/operations/observability/metrics/)此前会以 200 响应所有 HTTP 方法，并返回指标文本。现在，POST、PUT、PATCH 和 DELETE 会返回 405 以及 `Allow: GET, HEAD`。Prometheus 使用 GET 抓取，因此抓取不受影响。请更新那些使用其他方法调用该端点的脚本或探针。
- Jobs 与 reminder：带时区的 `@every` 会被拒绝。诸如 `CRON_TZ=Europe/Rome @every 1h` 的[调度](https://docs.dapr.io/developing-applications/building-blocks/jobs/jobs-features-concepts/)现在会在解析时失败，并返回 `timezone is not supported for @every schedules`。在此之前，时区会被静默忽略，因为 `@every` 调度以固定间隔触发，没有墙钟时间。请从 `@every` 调度中删除该前缀。带时区的 cron 表达式仍可正常工作。同样的变更也包含在 1.18.3 中。
- Actor timer：只有拥有该 Actor 的主机才接受 timer 操作。[timer 操作](https://docs.dapr.io/developing-applications/building-blocks/actors/actors-timers-reminders/)现在若在不拥有该 Actor 的 sidecar 上执行，会以 `ERR_ACTOR_TIMER_NOT_OWNED` 失败（HTTP 403，gRPC `PermissionDenied`）。在 1.18 中，同样的调用会成功，并可能遗留 timer。这种情况可能在 Actor 重新平衡期间出现。
- 有界的 Actor reminder 与 timer span 名称。reminder 和 timer 的 HTTP 端点（包括新增的列表和获取端点）现在会以 `<API 名称>/<actorType>` 的形式生成 span 名称，例如 `RegisterActorReminder/OrderActor` 或 `ListActorTimers/OrderActor`。span 名称不再包含 Actor ID 或 reminder、timer 的名称。请更新与旧 span 名称匹配的 Dashboard 和告警。
- `--healthz-listen-address` 和 `--metrics-listen-address` 现已生效。Placement、Scheduler、Sentry、sidecar injector 和 operator 现在会将其 healthz 服务器绑定到 `--healthz-listen-address` 中的地址；Sentry、injector 和 operator 会将其指标服务器绑定到 `--metrics-listen-address` 中的地址。在 1.19 之前，这些参数没有任何效果，服务器始终绑定到所有网络接口。默认值保持不变。
- service invocation：调用方身份请求头来自 sidecar。开启 mTLS 后，目标应用只会从其自身的 sidecar 获取 `dapr-caller-app-id` 和 `dapr-caller-namespace`。sidecar 会根据调用方的 mTLS 身份设置这些请求头，并删除调用应用所设置的任何值。通过 gRPC 代理的调用现在也会携带 `dapr-caller-namespace`。同样的变更也包含在 1.18.6 中。
- service invocation：部分经过编码的方法会失败。包含 `%2F`、`%5C`、`%2E`（字母大小写不限）或字面量 `\` 的方法现在会在访问控制检查之前失败。这涵盖 HTTP 和 gRPC API、sidecar 之间的调用、经代理的 gRPC 调用以及 Actor 方法调用。同样的变更也包含在 1.18.6 中。
- Actor 调用 API 会拒绝保留的 Actor 类型。gRPC `InvokeActor` 和 HTTP `/v1.0/actors/{type}/{id}/method/{method}` 现在会以 `ERR_ACTOR_TYPE_RESERVED`（gRPC `PermissionDenied`，HTTP 403）拒绝所有 `dapr.internal.*` 类型的 Actor。[Actor 状态、reminder 和 timer API](https://docs.dapr.io/reference/api/actors_api/) 原本就是这样处理的。同样的变更也包含在 1.18.6 中。
- Workflow：未连接 workflow 工作进程时返回清晰的错误。workflow 的 Actor 类型仅在应用的工作进程保持其工作项流打开时存在。如果没有已连接的工作进程，workflow 操作现在会以 `no workflow worker is connected for app '<app-id>'` 失败，而不再返回 `did not find address for actor` 之类的 Actor routing 错误。这涵盖 start、raise event、terminate、pause、resume、purge、rerun 以及 wait 操作，包括本地和跨应用的情况。在这种情况下启动 workflow 不再重试，因此错误会提前约 20 秒返回。原始错误仍会被包装保留，因此现有的错误码依然能够匹配。
- Pub/sub：没有跟踪上下文的投递会开始一个根 span。当消息不携带 W3C 跟踪上下文（既没有 `traceparent`，也没有旧版 `traceid`）时，sidecar 现在会为该投递开始一个新的根 span，并且应用会收到 `traceparent` 请求头。在 1.19 之前，此类投递没有 span，`traceparent` 为空，因此在 Dapr 之外发布的消息，或从死信主题重新入队的消息，在追踪中是不可见的。对于这些消息，你会看到新的追踪记录。若 Configuration 中关闭了追踪，则不会有任何变化。
- 回滚的下限是 1.17.7。Dapr 1.19 仍会签发 1.18 的 Ed25519 密钥，并将采用 Ed25519 密钥的 CA 写入 trust bundle，而 1.17.7 之前的 Sentry 版本无法解析它。从 1.19 降级的运维人员，在进行任何进一步回滚之前，必须先降到 1.18.x，或先经过 1.17.7（或之后的 1.17.x）。请参阅[降级到早期版本](#s-e12fb7f2)。

### 组件
- Azure Event Hubs pub/sub 与 input binding：checkpoint 只会越过已成功处理的事件。在此之前，checkpoint 可能会越过失败的批次。现在，组件会使用 `backOff*` 设置重试失败的批次，直到 handler 成功为止。`backOffMaxRetries` 不再停止重试，因此一个始终失败的事件会一直占用其分区的 checkpoint。在并发模式（`enableInOrderMessageDelivery: false`）下，新的 [`maxConcurrentHandlers`](https://docs.dapr.io/reference/components-reference/supported-pubsub/setup-azure-eventhubs/) 选项（默认 `100`）会限制每个分区中等待 checkpoint 的批次数，达到该上限时，组件会暂停该分区的接收。没有已保存 checkpoint 的消费者组现在会从最早保留的事件开始，而不是从最新的事件开始。同样的变更也包含在 1.18.5 中。
- Redis pub/sub：`redeliverInterval` 现已生效。此前，`"30s"` 这类时长字符串会被忽略，并且[组件](https://docs.dapr.io/reference/components-reference/supported-pubsub/setup-redis-pubsub/)始终使用 15 秒。现在配置的值会生效。未设置该字段的组件不受影响。
- Solace AMQP pub/sub：handler 出错会使消息重新投递。`pubsub.solace.amqp` 现在会以 AMQP `modified` 结果响应 handler 错误，因此 broker 会再次投递该消息。在 1.19 之前，它以 `rejected` 响应，broker 会将消息投入死信。纯 `amqp://` URL 上的 TLS 设置（`caCert`、`clientCert`、`clientKey`）现在会在组件初始化时被拒绝。此前，组件会忽略它们并在不使用 TLS 的情况下连接。
- Azure App Configuration：`retryDelay` 现已生效。[该设置](https://docs.dapr.io/reference/components-reference/supported-configuration-stores/azure-appconfig-configuration-store/)现在会按文档所述控制初始重试延迟。在 1.19 之前，组件改用 `maxRetryDelay`，因此首次重试可能会更快。
- Pub/sub：组件取消 handler 时，入站重试会停止。入站重试现在使用 handler 自身的上下文，而在 1.19 之前，它们使用的是一个永不结束的上下文。例如，Kafka 重新平衡现在会停止重试以及正在进行中的应用调用，而接管该分区的消费者随后会再次收到该消息。[Azure Service Bus](https://docs.dapr.io/reference/components-reference/supported-pubsub/setup-azure-servicebus-topics/)（`handlerTimeoutInSec`，默认 60 秒）和 Redis Streams（`processingTimeout`，默认 60 秒）会为 handler 设置超时，该超时现在也会限制这些重试。超过超时时间的消息会被投递到[死信主题](https://docs.dapr.io/developing-applications/building-blocks/pubsub/pubsub-deadletter/)，与批量路径的行为一致。同样的变更也包含在 1.18.5 中。
- Anthropic conversation：默认模型已更新。由于之前的默认模型已退役，[默认模型](https://docs.dapr.io/reference/components-reference/supported-conversation/anthropic/)现在为 `claude-sonnet-4-6`。如需继续使用特定模型，请在组件 metadata 中设置 `model`。

### Python SDK
- 扩展包不再单独发布。请从项目中删除 `dapr-ext-fastapi`、`dapr-ext-grpc`、`dapr-ext-langgraph`、`dapr-ext-strands`、`dapr-ext-workflow` 和 `flask-dapr`，然后安装核心包对应的 extras，例如 `pip install "dapr[fastapi,workflow]"`。在重新安装 `dapr` 之前，请先卸载旧包。
- 提高了 `protobuf` 和 `grpcio` 的最低版本要求。SDK 需要 `protobuf` 6.33.5 或更高版本，以及 `grpcio` 和 `grpcio-status` 1.81.1 或更高版本。
- `when_all` 会等待所有任务。失败的 `when_all` 现在只会在所有任务结束后才报告第一个失败。
- streaming subscription 在重新连接后不再返回 `None`。发生临时性的流错误后，`next_message()` 和迭代操作会重新连接并返回下一条消息。在一次调用中连续五次重新连接失败后，它们会抛出 `StreamReconnectError`。服务器正常结束的流现在也会重新连接，而不再抛出错误；异步客户端还会重试 `INTERNAL` 错误。如果你的代码将 `None` 视为重新连接信号，请改为处理 `StreamReconnectError`。
- Workflow 工作进程的就绪状态会反映连接情况。当工作进程与 sidecar 之间的工作项流断开时，`is_worker_ready()` 和 `wait_for_worker_ready()` 现在会报告未就绪。在 1.19 之前，它们在首次连接之后会一直保持为真。基于这些方法构建的就绪探针，现在可能会在重新连接期间报告未就绪。
- 事务期间的 Actor `get_state_names`。该方法现在只排除标记为待删除的键。早期版本还会返回已删除的键，并跳过已更新的键。
- Bulk Publish 的 metadata 会作用于普通条目。`publish_events` 上的 `publish_metadata` 现在会应用于没有自身 metadata 的条目。在 1.19 之前，这些条目会丢失该 metadata。
- `DAPR_API_TIMEOUT_SECONDS` 不再限制 workflow 等待。`wait_for_workflow_start` 和 `wait_for_workflow_completion` 会忽略该设置。如果未设置它们自己的 `timeout_in_seconds`，它们将无时间限制地等待。如果你之前依赖全局设置，请传入 `timeout_in_seconds`。
- Conversation 工具调用：必需参数不再接受 `None`。当 SDK 为 [Conversation API](https://docs.dapr.io/reference/api/conversation_api/) 工具调用运行工具函数时，必需（非 Optional）参数的 `None` 曾被转换为字符串 `'None'`，或被原样传递并在之后以含义不清的错误失败。现在它会抛出 `ToolArgumentError`，因此请在运行工具调用的地方处理该错误。
- 拒绝空的时长字符串。`dapr.serializers.util.convert_from_dapr_duration` 此前会把空字符串，或不含时长部分的字符串，解析为零值 `timedelta`。现在它会抛出 `ValueError`。例如，Actor gRPC 客户端在处理重试策略的 `interval` 时使用了该辅助函数。
- 亚秒级时长现在可以被正确序列化。`dapr.serializers.util.convert_to_dapr_duration` 此前会把 0.5 秒及以上的亚秒部分进位为额外的一秒，因此 `timedelta(milliseconds=1500)` 会被发送为 2.5 秒。现在它会发送 1.5 秒。带有亚秒级到期时间或周期的 Actor reminder 和 timer 现在会在预期的时间触发。
- 相对路径的 Unix 套接字端点会快速失败。带有 authority 的 `unix://` 端点（例如 `unix://dapr.sock`），现在会在创建客户端时抛出 `ValueError`。在 1.19 之前，它会一直等待直到连接超时。gRPC 需要绝对路径，例如 `unix:///tmp/dapr.sock`。

### Java SDK
- Spring 集成需要 Spring Boot 4.0。在使用 SDK 1.19 之前请先迁移到 Spring Boot 4.0，或者继续使用 SDK 1.18.x 与 Spring Boot 3.5。这两种组合二进制不兼容，会在运行时失败。
- 已移除单独的 Spring Boot 4 构件。请将 `dapr-spring-boot-4-starter`、`dapr-spring-boot-4-starter-test` 和 `dapr-spring-boot-4-autoconfigure` 替换为名称中不含 `-4` 的构件。请将 `dapr-spring-6-data` 替换为 `dapr-spring-data`，并将 import 从 `io.dapr.spring6.data` 改为 `io.dapr.spring.data`。
- 对于重复的活动实例 ID，`scheduleNewWorkflow` 现在会抛出 `WorkflowInstanceAlreadyExistsException`，而不再抛出原始的 `StatusRuntimeException`。
- SDK 现在引入 Netty 4.2.x。如果项目直接锁定了 Netty 4.1.x，可能会出现依赖冲突。

### .NET SDK
- `DaprWorkflowClient.GetWorkflowStateAsync` 会重新抛出 NotFound 以外的错误。在 SDK 1.18.5 之前，来自运行时的任何 gRPC 错误都会被吞掉，并返回 `Exists` 设为 `false` 的 `WorkflowState`，因此 `Unavailable` 之类的临时错误看起来就像 workflow 不存在。现在只有 `NotFound` 状态会使 `Exists == false`，其他所有 gRPC 失败都会以 `RpcException` 的形式抛给你的代码。请在轮询 workflow 状态的地方处理 `RpcException`。同样的变更也包含在 1.18.5 中。

### Python、Java、.NET 和 Go SDK 中的 Workflow 历史缓存

使用 1.19 的 Python、Java 或 .NET SDK，或使用 Go SDK 1.16（durabletask-go v0.15.0 或更高版本）构建的 workflow 工作进程，会在各轮次之间将每个 workflow 的[历史保留在内存中](https://docs.dapr.io/developing-applications/building-blocks/workflow/workflow-stateful-client/)。该缓存默认开启。如果工作进程内存有限，可通过 `disable_stateful_history`（Python）、`withStatefulHistoryDisabled`（Java）或 `DisableStatefulHistory`（.NET）将其关闭。Go SDK 没有开关，因此请使用 `client.WithStatefulHistoryDisabled()` 构建 durabletask-go 客户端。

### JavaScript SDK
- 全新的 workflow 引擎。SDK 替换了其 workflow 引擎和线协议（wire-protocol）处理。`WorkflowContext`、`DaprWorkflowClient` 和 `WorkflowState` 保留了其公开的方法名，但升级之后请重新测试 workflow 代码。
- `DaprWorkflowClient` 上的 `grpcOptions`。只有消息大小相关的选项仍然生效。Keepalive、凭据、压缩以及其他 grpc-js 设置都会被忽略，且不会报错。
- Pub/sub handler 失败会请求重试。当订阅 handler 抛出异常或其 promise 被拒绝时（无论通过 HTTP 还是 gRPC），SDK 现在会回复 `RETRY` 而不是 `SUCCESS`。这同样适用于批量订阅中的各个条目。在此之前，失败的消息会被确认并丢失。现在 broker 会再次投递该消息，因此请让 handler 保持幂等，并为持续失败的消息配置死信主题。正常完成的 handler 仍会回复 `SUCCESS`。
- `continueAsNew` 默认保留未处理的事件。调用 `continueAsNew` 的 workflow 现在会像 .NET SDK 那样，将尚未处理的事件带入新的世代。在此之前，这些事件会被丢弃。请检查那些依赖该行为的 workflow。

### Dapr CLI
- Workflow activity job 名称以 `::0` 结尾。在 1.19 运行时上，[`dapr scheduler list`、`get` 和 `delete`](https://docs.dapr.io/reference/cli/dapr-scheduler/) 会将 workflow activity job 显示为 `activity/<app-id>/<instance-id>::<task-id>::0`。更早的运行时在最后一段中使用实例的世代号，例如首次运行时为 `::1`。请更新构建这些名称的脚本。
- 错误与警告输出到 stderr。`init`、`list`、`uninstall`、`version` 以及 [workflow 子命令](https://docs.dapr.io/reference/cli/dapr-workflow/) 现在会将错误和警告消息写入 stderr，因此 `-o json` 的输出仍可被解析。退出码保持不变。请更新那些从 stdout 读取这些消息的脚本。

## 弃用通知
- 独立的 Placement service。从 1.19 开始，Scheduler 可以提供 Actor placement，通过 `global.scheduler.placement.enabled=true` 启用（默认为 `false`）。在 1.19 中，独立的 Placement service 仍是默认方式。拟议的方向是在后续版本中将由 Scheduler 提供的 placement 设为默认，并在此之后的两个版本中弃用独立的 Placement service。目前尚未设定移除日期，1.19 中也无需采取任何行动。请参阅 [Placement service](https://docs.dapr.io/concepts/dapr-services/placement/)文档以及[重大变更与弃用](https://docs.dapr.io/operations/support/breaking-changes-and-deprecations/)页面。
- Python SDK：`dapr.ext.grpc` 中的 CloudEvents handler 类型。请为主题 handler 的事件参数标注 `dapr.ext.grpc.SubscriptionMessage`，这与 streaming subscription 所投递的类型相同。未加标注的 handler，或标注为 `cloudevents.sdk.event.v1.Event` 的 handler，会收到基于 CloudEvents 的事件；`subscribe()` 在注册这些 handler 时会输出 `DeprecationWarning`。时间表如下：
  - 在 1.20 中，未加标注的 handler 将收到 `SubscriptionMessage`。CloudEvents 类型仅投递给标注了它的 handler。
  - 在 1.21 中，`dapr[grpc]` extra 不再安装 `cloudevents`。
  - 在 1.22 中，基于 CloudEvents 的类型将被移除。
- Python SDK：`flask_dapr` 导入路径与旧版扩展的安装。顶层的 `flask_dapr` 包现在是一个兼容层（shim），会输出 `FutureWarning`。请改为从 `dapr.ext.flask` 导入。当 `import dapr` 发现安装了旧的 `dapr-ext-*` 或 `flask-dapr` 包时，也会输出一条 `FutureWarning`，并附带修复命令。这两种警告以及 `flask_dapr` 兼容层会保留到 1.21，并在 1.22 中移除。请参阅[重大变更](#s-0e27db52)。
- Python SDK：`schedule_new_workflow` 上的 `reuse_id_policy`。自 1.18.3 起已弃用。该参数不再产生任何效果，并会输出 `DeprecationWarning`，因为一旦现有实例进入终态，实例 ID 总是可以被复用。请移除该参数。计划于 1.21 中移除。
- Python SDK：gRPC 端点上的 `http://` 和 `https://` 前缀。使用旧式协议的 gRPC 端点（例如 `DAPR_GRPC_ENDPOINT` 中的 `https://grpc.example.com:443`）现在会输出 `DeprecationWarning`，并指出其等效形式，此处为 `grpc.example.com:443?tls=true`。请改用 `host:port?tls=true` 或 `host:port?tls=false`。在 1.19 之前，SDK 输出的是 `UserWarning`，因此针对 `UserWarning` 的警告过滤器不再匹配。在许多情况下，Python 会隐藏 `DeprecationWarning`，因此请使用 `-W default` 运行以查看它。端点解析和 TLS 行为保持不变，这些端点仍可继续使用。目前未设定移除日期。
- .NET SDK：`Dapr.Actors` 处于维护模式。`Dapr.Actors` 现在只接收安全修复，新的 Actor 开发将在 `Dapr.Actors.Next` 中进行。`Dapr.Actors` 并未被弃用：现有代码仍可继续工作，也未设定弃用或移除日期。
- .NET SDK：.NET 8 和 .NET 9 的支持将在 1.20 中结束。.NET SDK 的下一个版本将停止支持 .NET 8 和 9，因为微软将于 2026 年 11 月结束对它们的支持。请规划迁移到 .NET 10。
