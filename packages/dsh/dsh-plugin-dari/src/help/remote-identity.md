# 按身份分组与查回实体

`group_by_identity` 的输入计划放在 `|>` 左侧，参数是该计划中由 `from` 或 `connect` 绑定的身份节点；身份依据模型发布的绑定，名称字段不代替身份。分组结果必须继续用于投影：

```dari
data ranked = query_remote! {
    let rows = from(demo::Items).as!(a);
    let filtered = rows |> filter(a.category == demo::Category::A);
    let grouped = filtered |> group_by_identity(a);
    let output = grouped |> project({label:a.name,value:count()});
    output |> order_by(desc(output.value)) |> top(5)
};
```

group_by_identity 也可只投影身份及其决定的属性，不必添加聚合指标；不同身份即使展示名称相同也分别保留。记录级字段仍须由模型证明，不能任取一条记录。

示例中的 demo:: 符号仅说明语法，实际使用模型发布的精确符号。let 绑定不可变：从 filtered 分组得到 grouped 后，从 grouped 继续；不单独调用 group_by_identity(a)，也不从旧计划重新投影。

已从关联目标节点取得类型化身份时，直接投影并复用该身份作为后续筛选参数，无需另查源节点的引用字段。例如 `data selected_id = map_opt(top, $.item_id);`，随后在已关联的 item 节点上使用 `filter((item.id == selected_id).unwrap_or!(False))`。源引用与目标身份由 Relation 连接，不自动获得相同的分组权限；可选关联未匹配时，多个不同源引用可能对应同一个空目标。分类、身份和记录粒度依据模型契约区分。

结果已经投影出身份和来源域时，可用 `rows |> lookup_identity(rows.id, rows.domain, "label")` 补展示名称。身份列和来源域列须符合模型发布的身份查找契约。查回的列用于展示，分组和排序应按业务身份和聚合结果表达。
