# 合并分支与跨源去重

同一模型的多个远端分支可以各自筛选、投影，再在一个 `query_remote!` 中用 `a |> union_all(b)` 合并。分支使用同名、同序、业务类型一致的列，可以用固定标量区分来源。合并保留重复行，任一分支可空的列在结果中也可空。合并后按结果列统一排序，再用 `top(N)` 或 `truncate(N)` 限制返回行数。`truncate(N)` 的总数覆盖所有分支的完整结果。 如需按同一业务身份统计，可直接用 `merged |> count_distinct(merged.device_id)` 结束远端查询。它跨所有分支去重，忽略空值，并返回一行 `{count: Int}`。 合并后也可以先用 `group_by({key: merged.key})` 分组，再用 `project({key: grouped.key, n: count()})` 聚合。若输入列 `merged.n` 存的是可相加的分支计数，可在投影中写 `sum(merged.n)`。此时 `truncate(N)` 的总数按聚合后的分组计算。

两支已将同一指标的逐条采样投影为 `cpu` 时，可以在合并后用空键分组，对全部非空采样等权求均值。聚合投影返回一行，直接结束远端查询。

```dari
data totals = query_remote! {
    # 在块内先定义 net 和 pon 两个分支。
    let merged = net |> union_all(pon);
    let grouped = merged |> group_by({});
    grouped |> project({avg_cpu: avg(merged.cpu), n: count()})
};
```

`n` 是合并后的总行数，均值为 `None` 表示没有有效采样。

跨源合并需要公共行类型时，可用 `cast_as` 转换处于实体身份粒度的分支。转换目标和公开列由模型发布，转换后用 `project` 选择公共列。若模型发布了可查询的 `AbstractDatasetUnion`，可用 `from` 引入集合，再在所选成员范围内使用模型声明的公共属性。用 `dari_kg_info` 查看集合成员、属性和覆盖范围。

合并后的明细需要整行去重时，用 `merged |> distinct() |> order_by(...) |> top(N)`。只统计某列的不同值时，可用下面的末尾算子。

远端查询可以在投影后用 `count_distinct(output.member)` 对完整结果中的非空成员去重计数。它是末尾算子，返回一行 `{count: Int}`，没有匹配时返回 0。例如按端口身份分组、用最新温度度量筛选后，投影宿主设备身份，再写 `output |> count_distinct(output.device_id)`。
