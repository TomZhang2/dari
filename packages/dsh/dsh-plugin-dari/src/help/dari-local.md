# 本地计算能力

```dari
data top = query_local! {
    let rows = from(samples);
    let rows = rows |> filter(rows.value > 50.0);
    let rows = rows |> project({name:rows.name,value:rows.value});
    rows |> order_by(desc(rows.value)) |> top(10)
};
```

可组合 filter、group_by、project、order_by、top、truncate、into_opt、distinct()。投影前的筛选针对源数据；投影后的筛选针对已聚合或已映射的结果，编译器保留这个顺序。新投影结果用新的 let 名称绑定。紧随投影的排序也可引用该阶段未输出的源字段。group_by 后必须 project 消费分组，分组投影使用 `count`、`sum`、`avg`、`min` 或 `max`。

局部计划绑定不可变：`let g = r |> group_by({category: r.category});` 后，从 `g |> project({category: g.category, n: count()})` 消费分组结果。全表计数直接使用 `r |> project({n: count()})`。

顶层 data 是数据节点；进入本地计划先 from(data)。联接、集合运算统一以管道传入左输入，参数引用已有右关系绑定，不用对象键声明别名。按身份求两组前十的交集可写：

```dari
data overlap = query_local! {
    let a = from(left_rows);
    let b = from(right_rows);
    let kept = a |> semi_join(b, a.item_id == b.item_id);
    let output = kept |> project({item_id:a.item_id, name:a.name});
    output |> order_by(asc(output.name))
};
```

`semi_join` 用 EXISTS 保留匹配的左侧行，`anti_join` 用 NOT EXISTS 保留未匹配的左侧行，右侧重复不放大结果；上例继承 left_rows 的十行上界，无需重复限行。`join` 和 `left_join` 的写法类似，例如 `a |> join(b, a.id == b.id)`，可继续串接；最终 project 命名输出字段。`union`、`union_all`、`intersect` 和 `except` 写为 a |> intersect(b) 等，要求相同的字段名和基础业务类型。top_per({group:r.group},desc(r.value),n) 在各组内按指定顺序取前 N。

本地、远端均支持一次调用中的多键排序：`output |> order_by(desc(output.rank), asc(output.name)) |> top(10)`，按参数顺序决定优先级，不需要拼接复合数字键。显示值相同不证明底层值完全相同；确定性破除并列可追加稳定身份键。

有限算术、lookup、unwrap_or!、round(value,precision)、concat、case_when、`is_some`、`is_none`、`difference`、`ratio`、`growth_rate` 放在前序 data 或 query_local! 中。整数余数用 `%`，除零或余数除零返回空值。map_opt(optional_row,$.field) 投影可选行字段。`in_subnet(address, "192.168.1.0/24")` 或 `not_in_subnet(address, "192.168.1.0/24")` 在 query_local! 中筛选已投影 IPv4 字段，非规范地址为空，子网必须规范且主机位为零。query_remote! 也可对声明了 InSubnet 或 NotInSubnet 的 IPv4 维度使用对应函数，CIDR 使用字符串字面量。有限补充数据用 `table([{name:"目标",value:1}])`；空表必须声明 Table(Schema(...))。

映射结果参与本地计算时，使用 `value.lookup!(labels)`。它返回 `Option(T)`，其中 `T` 是映射表的统一值类型。映射表须为非空静态数组，输入为空或未命中时返回 `None`。

case_when(condition, then_value, else_value) 接受三个参数，条件为 Bool，两支类型兼容；多条件嵌套在 else_value 中。

`ratio(a,b)` 和 `growth_rate(a,b)` 返回 Option(Ratio)；输入为空、ratio 分母为零或 growth_rate 基线非正时为空。结果经投影、round、`avg`、`min` 和 `max` 保留 Ratio；difference 保留兼容输入的名义类型，包括 Percent 和 Ratio。Ratio(value) 只接受非空 Float，可空输入须先按业务处理。

时间上下文、转换和窗口见 `help::TIME`。

本地查询同样支持 `utc_bucket` 和 `calendar_bucket`。分桶签名见 `help::REMOTE_TIME`。

比较模型数值 newtype 时，用该类型构造阈值，例如 `temperature > ic::DegreesCelsius(20.0)`。本地集合运算要求同名列具有一致的基础业务类型。`union`、`union_all` 保留任一输入的可空性，`intersect` 仅在所有输入都可空时保留可空性，`except` 沿用左侧可空性。

## 上界与展示对齐

远端结果须先证明至多 500 行，本地查询可以继续处理已取得的表。无界的本地关系计划可供后续组合，实际物化前须证明至多 500 行。`is_empty` 可在本地计划上用存在性检查。

多张结果表为同一图表提供宽表时，按共同键用 `join` 对齐，再投影所需列。投影可用 `deny_none` 排除可空表达式为空的行并输出非空列。
