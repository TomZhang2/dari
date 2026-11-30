# DSH 考官插件

在考官 profile 中启用 `@local/dsh-plugin-exam`。在考官会话中用 `exam_connect({ target: "10924" })` 连接目标 DSH。需要认证时，`target` 使用 DSH 生成的登录链接。可以同时传入 `default_workspace_path` 作为创建考生会话的默认工作区。

连接、具名会话及关注列表保存在当前考官会话的内存中。重启 DSH 后重新连接并建立具名会话。插件使用随 exam 仓维护的题库和开场白。

`exam_list_sessions({})` 列出当前连接管理的具名会话、工作区和关注状态。

`exam_new_sessions({ names, cwd })` 并行创建会话。`exam_decide` 的 `items` 按具名会话组织。空对象表示等待。每条返回待办的 `session` 指明来源，`id` 用作下次决策的 `item`。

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

重新连接后，用 `exam_attach_sessions({ sessions: { s1: "已有 DSH 会话 ID" } })` 接回已有考生会话，再用 `follow` 接收后续待办。映射保存在当前考官会话的内存中。
