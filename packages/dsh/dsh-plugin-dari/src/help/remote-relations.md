# 沿关系查询与关联筛选

query_remote! 通过 from 引入模型源，用 `from(公开Dataset符号).as!(a) |> connect(公开Relation符号).as!(b)` 遍历关联。as! 绑定当前节点并保留整个计划，connect 从当前节点推导对端 Dataset，连续连接从最新节点继续。Relation 决定连接方向、基数和可选关联。显式保留未匹配行时，对端维度可空。自关联使用 `connect(Relation, from_node, to_node)`：先分别 `let parent = from(Dataset); let child = from(Dataset);`，端点顺序对应 Relation 发布的 `from` 和 `to`，管道输入可以是任一端。先用 dari_kg_info 读取涉及 Dataset 的 Relation 符号及端点。维度筛选作用于聚合前原始行，独立的度量 filter 作用于聚合后；支持多个度量 filter。维度比较采用 `成员 比较符 参数`，可连续 filter 或嵌套 `&&` 或 `||`；文本筛选使用 `contains`、`not_contains`、`starts_with` 或 `ends_with`，参数为成员和 String 值，不区分 ASCII 大小写。参数用声明的逻辑类型，例如 EpochMillis(...)、模型 newtype 或 Type::Variant。模型检查字段是否允许对应算子。排序可引用未投影成员；聚合后只能按已有分组键、已按身份分组的节点维度或聚合度量排序，模型拒绝会改变分组口径的隐藏排序。

远端筛选支持 `列 in [值, ...]`、`列 not_in [值, ...]` 和 `!(条件)`。列表值使用与列相同的业务类型。可空比较取反后仍可能为空，按业务口径用 `unwrap_or(False)` 或 `unwrap_or(True)` 指定空值行为。

`connect(deny_none(Relation)).as!(peer)` 只保留成功关联到对端的行。对端身份键在后续查询中为非空类型，可以用 `group_by_identity(peer)` 分组。对端字段自身声明的可空性保留。 `connect(allow_none(Relation)).as!(peer)` 保留未匹配的输入行，对端身份键为 `Option(Id)`。只有当前方向和上游节点能保证匹配时，才可直接使用 `connect(Relation)`。

关联只用于筛选时，用 `exists(Relation, from_node, to_node, peer_predicate)`。 端点按已发布关系的 `from` 和 `to` 顺序传入，谓词使用对端维度。可以从根节点或已通过 `connect` 引入的节点筛选，结果保留当前计划的行粒度。对端有多条匹配时，根节点的每行仍只计一次。遇到联接可能放大度量的诊断时，可以用此写法先筛选再聚合。

`not_exists(Relation, from_node, to_node, peer_predicate)` 保留没有匹配对端行的输入行。对端谓词和端点作用域与 `exists` 一致。

`left |> semi_join(right, left.id == right.id)` 保留在右侧有匹配的左行，`anti_join` 保留无匹配的左行。两个输入都先具名投影，连接键须非空且业务类型相同，复合键用 `&&` 连接各项等值条件。远端 `left_join` 还要求右侧结果已证明在连接键上唯一，例如先分组并投影完整组键。左右投影列名须互异，右列在输出中是可空类型。绑定连接结果后，用该绑定引用列。

虚拟子集继承父 Dataset 的成员、分组维度和关系。用子集公开符号作为源时，模型自动应用子集的行条件。通过父关系指向某个子集时，先用 `from(子集)` 声明目标，并按关系发布的顺序显式传入两个端点。目标子集可能缩小匹配范围，可用 `allow_none` 保留未匹配行，或用 `deny_none` 排除。

直接关系的 `exists(Relation, from_node, to_node, peer_predicate, 2)` 要求对端至少有两条满足谓词的记录。第五个参数为正整数字面量，日期和状态等条件写在对端谓词中。

```dari
data matched = query_remote! {
    let item = from(demo::Item);
    let group = from(demo::Group);
    item |> exists(demo::relations::item_of_group, item, group, group.name == "A")
         |> group_by({}) |> project({total: count()})
};
```

```dari
data rows = query_remote! {
    let linked = from(demo::Items).as!(a)
        |> connect(deny_none(demo::relations::item_of_group)).as!(b);
    let output = linked |> project({item:a.name,group:b.name});
    output |> order_by(asc(output.item)) |> top(10)
};
```

关联依赖完整范围时，先在远端按目标身份收窄范围，再查该身份的采样极值。若用最新采样判数值阈值，应先用 `top_per` 选每个实体的最新行，再比较投影出来的数值列，最后排序和限行。可空比较用 `(比较式) |> unwrap_or(False)` 排除无有效值的行。提前截断关联输入会漏匹配，左连接补出的空值也可能只是该行没有取回。
