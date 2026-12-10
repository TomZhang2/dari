# 本地计算能力

```dari
data top = query_local! {
    let rows = from(samples);
    let rows = rows |> filter(rows.value > 50.0);
    let rows = rows |> project({name:rows.name,value:rows.value});
    rows |> order_by(desc(rows.value)) |> top(10)
};
```

可组合 filter、group_by、project、order_by、top、truncate、take_opt、distinct()。投影前的筛选针对源数据；投影后的筛选针对已聚合或已映射的结果，编译器保留这个顺序。新投影结果用新的 let 名称绑定。紧随投影的排序也可引用该阶段未输出的源字段。group_by 后必须 project 消费分组，分组投影使用 `count`、`sum`、`avg`、`min` 或 `max`。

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

## 时间上下文与计算

顶层 `data ctx = context! { now: Context::Now, tz: Context::ClientTz };` 选择同次执行的固定上下文快照，类型为 Schema({now:EpochMillis,tz:TimeZone})。字段名可自定，仅读声明项；ClientTz 缺失或无效即报错。

时间转换用 to_epoch_millis(t)、to_datetime_utc(t)、to_datetime_tz(t,ctx.tz)，地区参数为 TimeZone；DateTimeTz 保留偏移和 IANA 时区。EpochMillis 可加减整数毫秒偏移，两个 EpochMillis 相减得到 Int 时长。时间比较、排序按瞬时值进行，日历分桶使用远端计算分册中的 calendar_bucket，时间显示见图表分册的“时间展示”。

time_windows({epoch_millis:ctx.now,time_zone:ctx.tz},{unit:TimeUnit::Day,count:3,mode:WindowMode::Complete}) 返回从早到晚的窗口。unit 为 TimeUnit 的 Minute、Hour、Day、Week、Month、Quarter 或 Year，mode 为 WindowMode 的 Complete、Current 或 Rolling，均须检查期确定。每项含 label、zone、start 和 end；边界含 epoch_millis、date_time_utc 和 rfc3339。参数可写 windows[0].start.epoch_millis；窗口为 [start,end)。 Minute 和 Hour 使用固定经过时长。Complete 和 Current 从当前本地分钟或小时边界向前计算，Current 包含当前窗口。Rolling 以捕获的当前时刻为终点。分钟和小时标签带时区偏移，便于区分夏令时回拨时重复的本地时间。

滚动 7×24 小时是一个区间，可用 `time_range(ctx.now - 604800000, ctx.now)`。若已明确选用 `time_windows` 的多个连续窗口，整个范围取首项的 `.start` 和末项的 `.end`。单项索引只取一个窗口。

昨天按客户端当地日取值时，使用 `at_zone(calendar_period(shift_date(date_of(ctx.now, ctx.tz), CalendarUnit::Day, -1), CalendarUnit::Day), ctx.tz)`。`date_range(d, d)` 是空的半开区间。

### 日历区间

在顶层 data 或纯 do 中准备日历区间，向 `query_remote!` 或 `query_local!` 传递标量端点：

```dari
data ctx = context! { now: Context::Now, tz: Context::ClientTz };
data window = do {
    let today = date_of(ctx.now, ctx.tz);
    let dates = calendar_period(today, CalendarUnit::Week);
    at_zone(dates, ctx.tz)
};
```

LocalDate("2026-02-01") 表达日期，TimeZone("Asia/Shanghai") 表达固定时区。CalendarUnit 为 Year、Quarter、Month、Week 或 Day；Weekday 为 Monday 到 Sunday，默认 Monday；DateOverflow 为 Reject 或 Clamp，默认 Reject。使用 Type::Variant 枚举符号，不使用字符串单位。

`calendar_floor`、`calendar_ceil`、`date_of` 和 `shift_date` 返回 LocalDate；`calendar_period`、`date_range` 和 `shift_dates` 返回 DateRange；at_zone(DateRange,TimeZone) 与 time_range(instant,instant) 返回 TimeRange。`calendar_floor`、`calendar_ceil` 和 `calendar_period` 接收日期、单位及可选 Weekday；`shift_date` 和 `shift_dates` 接收日期或区间、单位、移动数量及可选 DateOverflow。date_of 接收瞬时值和 TimeZone；单参数 date_of(zoned) 要求 DateTimeTz，使用其自带地区。LocalDate 是无时刻的日期，不做时区转换。`intersection` 和 `overlaps` 接收同类区间；contains 接收区间和端点；is_empty 判断空区间。

区间端点为 `.start` 和 `.end`，DateRange 端点为 LocalDate，TimeRange 端点为 EpochMillis。统一使用半开区间，空区间有效，逆向区间报错；普通对象不能冒充区间。日期转瞬时值必须显式指定时区，月末收敛必须显式选择 Clamp。当前这些日历准备函数只在局部计算中使用，不在 SQL 行表达式中展开；地区日历分桶见 `help/remote/time`；固定时长分桶、批量分割及 input! 尚未提供。

按地区日历计算日、周、月的起止端点，再分别传入查询；跨日区间不要用固定 86400000 毫秒推算，以保留夏令时等地区规则。

本地查询同样支持 `utc_bucket` 和 `calendar_bucket`。分桶签名见 `help/remote/time`。

比较模型数值 newtype 时，用该类型构造阈值，例如 `temperature > ic::DegreesCelsius(20.0)`。本地集合运算要求同名列具有一致的基础业务类型。`union`、`union_all` 保留任一输入的可空性，`intersect` 仅在所有输入都可空时保留可空性，`except` 沿用左侧可空性。

## 上界与展示对齐

远端结果须先证明至多 500 行，本地查询可以继续处理已取得的表。无界的本地关系计划可供后续组合，实际物化前须证明至多 500 行。`is_empty` 可在本地计划上用存在性检查。

多张结果表为同一图表提供宽表时，按共同键用 `join` 对齐，再投影所需列。投影可用 `deny_none` 排除可空表达式为空的行并输出非空列。
