# 空值和上界

## 结果上界

每个顶层 `data x = query_remote! { ... };` 及实际执行的远端阶段，在 check 时必须证明结果至多 500 行，包括未使用的远端节点；不能先取无界远端结果，再依赖本地 take。远端适配器执行后返回有类型的行；直接展示使用缓存结果，本地 query_local! 消费时才按 Schema 导入独立 SQLite，同次提交不重复取数或导入。远端与本地不拼接 SQL。query_local! 可保留无界 SQL 计划供后续组合，物化到 JS 前必须证明至多 500 行；单个 Table 或图表输入必须证明至多 110 行，超界先聚合或按业务排序后 take，不自动截断，也不按整份报告累计。展现还须满足组件类型及空数据规则。聚合针对完整输入，不先截取样本。is_empty(table) 对已取得的有界结果检查缓存，对无界本地计划使用 EXISTS，不物化全表。truncate(n) 的 n 为静态整数 1..500，多行取前 N 必须 order_by；已知有界输入的后处理无需重复 take。无分组聚合至多一行，可直接 take_opt()，返回 Option(Schema)。可选行可在展示树中解构，见 dari://help/dari.md。

### 空值与非空投影

`&&` 和 `||` 接受 `Bool` 和 `Option(Bool)`。两个操作数均为 `Bool` 时结果为 `Bool`，任一操作数可空时结果为 `Option(Bool)`。按 SQL 三值逻辑，`False && unknown` 为 `False`，`True || unknown` 为 `True`。`filter` 和 `if` 要求 `Bool`，可用 `unwrap_or!` 显式处理未知结果。

条件必须为 Bool。可空比较得到 Option(Bool) 时，按业务明确空值分支：空值表示不满足可用 unwrap_or!(原条件, False)，需要保留空值行则选择 True 或显式判断，不能机械补零或套默认值。空字符串仍是非 NULL。

非空投影写为 project({field:deny_none(expr)})：expr 必须是 Option(T)，该列输出为 T；任一标记列为空则排除整行，其他列保持原类型。deny_none 仅允许在投影字段最外层。query_local! 支持可推导表达式及聚合，query_remote! 支持自身可空或由可选 Relation 变为可空的直接成员；筛除在投影结果计算后、后续排序和 take 前执行，空字符串不会被排除。带内置 pair 排名的 query_remote! 请在后续 query_local! 中作非空投影。

`$.x.y` 按输入行类型逐级选择记录字段；`$.x?.y` 在 x 为 None 时整个选择器返回 None，否则继续取字段。`?` 要求 Option，返回类型为 Option(最终字段类型)，不叠加 Option。普通 `.` 不隐式穿透 Option。`$` 只在组件字段配置或 map_opt 的行上下文中使用。UseValue(ref = prepared.value) 使用具名数据引用。
