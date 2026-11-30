# DSH 考官插件

在考官 profile 中启用 `@local/dsh-plugin-exam`。用 `exam_connect` 建立具名连接，用 `kind: "local-dsh-port"` 按端口连接本机部署，或用 `kind: "dsh"` 和 `url` 直接连接。

```js
exam_connect({ ic: { kind: "local-dsh-port", port: 10924 } })
exam_create_sessions({ s1: { connection: "ic" }, s2: { connection: "ic", ws_rpath: "shared" } })
```

本机端口连接从伞仓的 `.deploy/<port>/dsh/token` 读取登录 URL，`workspace_dir` 默认为 `.deploy/<port>/exam_ws`。直接 URL 连接默认使用考官工作区下的 `.exam-ws`，`ws_rpath` 默认为会话名。同机的回环连接会创建工作区目录。跨机器连接时，路径须在目标机器上可用。会话名在当前考官会话内唯一。

`exam_list_managed_sessions({})` 列出会话、所属连接、工作区和关注状态。

`exam_decide` 的 `items` 按具名会话组织。空对象表示等待。每条返回待办的 `session` 指明来源，`id` 用作下次决策的 `item`。

```js
exam_decide({
  items: {
    s1: { kind: "ask", question: "C1-011" },
    s2: [
      { kind: "submit", item: "input-1", answers: { q1: "按自然日" } },
      { kind: "submit", item: "input-2", answers: { q2: "取前 20 条" } }
    ]
  }
})
```

决策成功后自动关注对应会话。`unfollow` 取消关注，`follow` 可单独关注已有会话。一批中的决策并行投递。同一会话可在同一批回答多条澄清，其他决策每批一项。

重新连接后，用 `exam_attach_sessions({ s1: { connection: "ic", session_id: "已有 DSH 会话 ID" } })` 接回已有考生会话，再用 `follow` 接收后续待办。映射保存在当前考官会话的内存中。
