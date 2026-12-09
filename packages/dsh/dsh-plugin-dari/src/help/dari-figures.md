# .dari 图表组件

组件声明、字段投影和引用语法见 dari://help/dari.md。本分册列出各组件的数据映射与配置。

| 组件 | 主要映射 |
| --- | --- |
| BarChart | category 类别，value 数值，颜色按类别 |
| GroupedBarChart | 长表：category 类别，series 分组列，value 同一指标，并列展示 |
| MultiBarChart | 宽表：category 类别，metrics 独立指标列表，各列保留业务类型 |
| StackedBarChart | 长表：category 类别，series 分组列，value 必须允许 Sum |
| LineChart 和 AreaChart | x 横轴，value 数值，按字段类型推导横轴，可选 series |
| PieChart | x 类别，value 数值，可选 donut |
| ScatterChart | x 与 value 数值，可选 size |
| Histogram | value 原始观测值，可选 bins（1..200） |
| BoxPlot | x 类别，value 原始观测值 |
| Heatmap | x 与 series 为两维类别，value 数值 |
| RadarChart | x 指标，series 比较对象，value 数值，至少三个指标 |
| Sankey | x 起点，series 终点，可选 value 权重 |
| NetworkGraph | x 起点，series 终点，可选 value 权重；额外 nodes = 节点表，节点至少含 id 和 depth |
| Gauge | x 名称，value 为 0..100 的百分数 |
| Table | 可选 columns 字段选择数组、labels 表头映射 |

## 通用配置

配置字段统一采用 snake_case，组件、类型和枚举成员采用 PascalCase。

图表共同配置：title、x_label、value_label、unit、style:{labels:True,colors:["#..."],sort:"none"}、layout:{label_font:12,title_font:16,slant_ticks:False,tick_count:8}。这些字段的适用范围仍由组件校验。柱条图的行高由字体驱动，不需手调画布高度。BarChart 不接纳 series；同一指标分组使用 GroupedBarChart，独立指标使用 MultiBarChart，按组加和使用 StackedBarChart。四者均以 category 映射类别；`orientation` 可选 `Orientation::Horizontal` 或 `Orientation::Vertical`，默认为 Vertical。

类别标签逐项显示，长名称和图例按完整文本换行；渲染层按换行数预留空间，不默认抽样、隐藏重叠类别或截断名称。单序列柱条图、折线图、面积图、饼图和散点图逐行保留数据；标签可以重复，标签不是行身份。MultiBarChart 与宽表多序列折线图也保留每个原始行的身份。

显式长表序列、Heatmap 和 RadarChart 按类别与序列坐标对齐，每个坐标须唯一；重复坐标报错，由输入计划明确聚合或补充身份。Sankey 和 NetworkGraph 逐行保留平行边，NetworkGraph 节点 id 须唯一。Histogram 的分桶计数、BoxPlot 的分布统计和显式堆叠按组件声明计算；除此之外，渲染层不自动聚合、去重、覆盖或挑选输入行。

四种柱条图的 value_min 可设置轴基线，例如 99.0；条形或柱形上的标注仍是原始数值。图表和 Table 接受空结果并显示“无数据”，Table 保留表头。表格 labels 例如 {label:"类别",value:"数值"}，columns 决定列顺序，例如 [$.label,$.value]，也接受字符串列名。SVG 内嵌最终图表输入的 CSV 和 spec，报告保留这些信息。

表格单元格、分类轴、饼图扇区和系列图例可以使用 `spec.value_labels`。例如 `value_labels: {cls: $.cls.lookup!(class_labels).unwrap_or!("其他")}`。分类和系列按原始值对齐，同名标签可以同时显示。

## 趋势图按窗口排名选线

用 `pivot` 按窗口度量选线时，可写 `rank_columns: [desc(window_measure($.rate)), asc($.key)]`。将 `rate` 和 `key` 换成投影的度量和序列键，`max_columns` 指定保留的序列数。数据库按完整窗口计算同一度量的排名，并返回入选序列各时间桶的值。

接口趋势使用接口 ID 作为 `pivot` 的序列键和排名并列键。图例可以从同口径的有界接口表读取。该表将接口 ID 投影为非空的 `value`，并投影非空文本列 `device` 和 `iface`。在图表中配置 `value_labels: {port: $.port.lookup!(picked, ["device", "iface"])}`，图例便会显示「设备 / 接口」。省略列名数组时读取 `label` 列。每个键只可出现一次，未匹配的序列默认显示原值。

使用 `rank_columns: [desc(first_last_decline($.value)), asc($.series)]` 时，按每条序列的首个有效值减末个有效值排名。只选降幅为正的序列，并列按序列键升序。入选后仍展示该序列的全部坐标，缺采点留空。

`Table(data = pivot_result)` 的列由 Pivot 生成，`spec` 支持 `title` 和行索引的时间格式。若索引为 `$.day`，表格和折线图可共用 `formats: {day: date_format}`。

## 柱条图：数据形态与可加和性

| 目标 | 数据形态 | 映射配置 | 堆叠 |
| --- | --- | --- | --- |
| 同一指标按类别比较，如两周各类别的条数 | 长表：week、category、count，每行一个周与类别组合 | GroupedBarChart 的 series:$.category | 指标允许 Sum 时选择 StackedBarChart |
| 多个独立指标并列，如每周指标甲、乙、丙 | 宽表：week、metric_a、metric_b、metric_c，每行一周 | MultiBarChart 的 metrics 列表 | 独立指标只并列展示 |

长表中所有 value 共用一个字段类型，series 列的取值决定分组。宽表中各数值列保留独立业务类型，列的身份决定序列。不能为适配长表而剥离不同指标的业务类型或强行 union_all。

### 长表：同一指标按类别分组或堆叠

输入例如：

| week | category | count |
| --- | --- | --- |
| 前一周 | 甲类 | 12 |
| 前一周 | 乙类 | 30 |
| 后一周 | 甲类 | 15 |
| 后一周 | 乙类 | 24 |

```text
StackedBarChart(data = category_counts, spec = {
  category:$.week,
  series:$.category,
  value:$.count,
  mode:StackMode::Absolute
})
```

GroupedBarChart 并列比较；StackedBarChart 的 mode 默认为 StackMode::Absolute，保留绝对规模；StackMode::Percent 展示类别内部构成比。堆叠必须允许 Sum，Percent 和 Ratio 本身不可加总；MultiBarChart 的独立指标只并列。

### 宽表：独立指标并列

输入例如：

| period | metric_a | metric_b | metric_c |
| --- | --- | --- | --- |
| 前一周 | 42.1 | 61.3 | 96.8 |
| 后一周 | 45.2 | 59.6 | 97.1 |

MultiBarChart 使用 metrics 列表，每个数值列对应一个序列，各列保留自身业务类型。共用数值轴的序列必须显式声明相同单位，只并列展示，并在输入计划中排序。

```text
answer tree! {Answer [MultiBarChart(data = weekly, spec = {
  category:$.period,
  metrics:[
    {value:$.metric_a,label:"指标甲",unit:"%"},
    {value:$.metric_b,label:"指标乙",unit:"%"},
    {value:$.metric_c,label:"指标丙",unit:"%"}
  ]
})]};
```

## 折线与面积图

LineChart 和 AreaChart 从字段类型推导横轴，可用 `x_axis` 配置 `Axis::Time`、`Axis::Category` 或 `Axis::Value` 显式选择；可选 connect_nulls。AreaChart 使用 `stack` 配置，可选 `Stack::None`、`Stack::Total` 或 `Stack::Percent`；堆叠要求指标允许 Sum。适用的图表支持 second:{value:$.other,label:"...",unit:"...",kind:"line"} 和 marks:[{value:80.0,label:"阈值"}]。

LineChart 使用 series 列表（而非 metrics），例如：

```text
LineChart(data = daily, spec = {
  x:$.day,
  series:[
    {value:$.metric_a,label:"指标甲",unit:"%"},
    {value:$.metric_b,label:"指标乙",unit:"%"}
  ]
})
```

不同业务类型可以共用展示单位一致的数值轴，无需转成长表或剥离类型。各列按自身 presentation 转换到展示尺度，例如 Ratio 与 Percent 都显示为百分比；空值默认断开折线，可用 connect_nulls:True 连线。宽表多序列共用一个数值轴，不能同时声明 second。

多张结果表先通过 query_local! 中的 join 按共同键（如周期）对齐，再 project 成宽表；不能按行位置配对。单次 query_remote! 能投影出各指标时直接使用该宽表。类别分组使用 GroupedBarChart 或 StackedBarChart 的 series:$.group、value:$.value 长表形式。

## 类型与显示精度

比例类型的显示遵循模型发布的 presentation：Percent(12) 和 Ratio(0.12) 都显示为 12%。UseValue 和表格自动附加百分号；图表将数值映射到百分比显示尺度，并在轴上声明单位。原始数据与运算尺度保持不变，不需要手写乘以 100。value_min 等坐标轴配置使用显示尺度；显式 unit 必须与类型显示单位一致。SVG 的内嵌 CSV 保留原值，spec.presentation 记录相应列的显示倍率和后缀。

数值默认最多两位小数并去尾零；Int 完整显示。图表及 Table 可设 spec.precision:3（静态整数 0..12），优先于模型发布的展示精度，模型默认优先于系统默认。轴刻度、数值标签及提示框使用同一规则，Percent 和 Ratio 自动显示百分号；几何计算、排序及 SVG 内嵌输入保留原值。百分比堆叠只在最终显示时舍入，不能用其消除业务指标之间的加总限制。

普通 Table 可用 `spec.scales` 在展示时换算数值列。例如 `scales: {rx_bytes: {factor: 0.000001, unit: "MB/s"}}` 将 byte/s 乘以 0.000001 并显示 MB/s。排序沿用输入表顺序，空值留空。可用 `spec.precision` 控制换算后的显示精度。

## 时间展示

计算值与展示解耦：EpochMillis 和 DateTimeUtc 表达确定时刻，DateTimeTz 为同一时刻附带地区时区；LocalDate 只有日历日期，不参与时区转换。显示格式不改变原值、类型、分组或排序。不要截取 UTC 字符串来获得本地日期。

```dari
data ctx = context! { now: Context::Now, tz: Context::ClientTz };
data date_format = { time_zone: ctx.tz, date_style: DateStyle::Date };
data local_now = to_datetime_tz(ctx.now, ctx.tz);
data today = date_of(local_now);
answer tree! { Answer [
    UseValue(ref = ctx.now, format = date_format),
    UseValue(ref = local_now),
    Table(data = daily, spec = { formats: { day: date_format } }),
    LineChart(data = daily, spec = {
        x: $.day, value: $.value,
        formats: { day: date_format }
    })
] };
```

示例中的 daily 是先前取得的有界表，day 为 EpochMillis、DateTimeUtc 或 DateTimeTz，value 为数值指标。`formats` 的键为输入字段名，UseValue 的 `format` 使用同一配置。time_zone 接受非空 TimeZone（如 ctx.tz 或预先构造的 TimeZone），date_style 使用 `DateStyle::Date`、`DateStyle::DateTime` 或 `DateStyle::Time`。配置结构和枚举在检查期确定；time_zone 的类型在检查期校验，实际地区值来自本次执行的缓存数据节点。

未指定格式时，EpochMillis 和 DateTimeUtc 明确按 UTC 展示；DateTimeTz 按自身地区展示。默认 DateTime 显示日期、时分秒、实际 UTC 偏移和地区名，以区分夏令时回拨的重复时刻。Date 只显示 YYYY-MM-DD；Time 只显示 HH:mm:ss。LocalDate 原样显示 YYYY-MM-DD，不接受 time_zone 或非 Date 的 date_style。空值保留为空，不伪造日期，不采用服务器默认时区。

LineChart 和 AreaChart 从字段类型推导横轴：三种时刻类型为连续时间轴，LocalDate 或 String 为类别轴，普通数值为数值轴。需要显式选择时，可将 `x_axis` 设为 `Axis::Time`、`Axis::Category` 或 `Axis::Value`；Time 要求时刻类型，Value 要求数值。轴标签、axis pointer、tooltip 与交付数据采用同一时间格式；原始输入仍保留在 SVG 元数据。DateTimeTz 连续轴包含不同地区时必须显式指定统一 time_zone。显式长表多序列的类别轴格式若把不同瞬时值压成同一标签会报错，避免坐标歧义；单序列与宽表多序列仍逐行保留重复标签。

`date_of(instant, zone)` 计算 LocalDate；单参数 `date_of(zoned)` 要求 DateTimeTz，使用其自带地区。date_of 与日期区间运算用于前序 `data` 或 `do`；行级日历聚合在 `query_local!` 或 `query_remote!` 使用 calendar_bucket。地区分桶键保持 DateTimeUtc，表格或图表通过 formats 显示对应地区的日期；无需把分组键降成 String。地区日可能为 23 或 25 小时，不能用固定 86400000 毫秒代替日历日期推进。

## 分类标签示例

远端按封闭枚举分类统计，并按数量降序展示完整分组。枚举能证明结果符合展示上界时，可省略 `take`。需要取前 N 且数量可能并列时，追加模型发布的稳定排序键。饼图直接使用查询结果。分类标签在图表的 `spec.value_labels` 中映射。

```dari
data class_rows = query_remote! {
    let a = from(demo::Items);
    let output = project({cls:a.category,total:a.count});
    output |> order_by(desc(output.total))
};

data class_labels = [
    {value: demo::Category::A, label: "甲类"},
    {value: demo::Category::B, label: "乙类"}
];

answer tree! {
    Answer [
        PieChart(data = class_rows, spec = {
            x: $.cls,
            value: $.total,
            value_labels: {cls: $.cls.lookup!(class_labels).unwrap_or!("未标注分类")}
        })
    ]
};
```

同一配置也适用于表格单元格、分类轴和系列图例，原值保留其身份与排序。键使用输入字段的业务类型并保持唯一，展示标签为静态文本。未命中时可用 `unwrap_or!` 给出文本兜底，也可沿用原值的显示。

Table 的列配置写 spec = {columns:[$.label,$.n]}，也接受字符串列名列表 ["label","n"]；裸标识 [label,n] 表示静态绑定引用。spec 的结构、字段选择和格式枚举在检查期确定；formats 中 time_zone 可引用已准备的非空 TimeZone，如 ctx.tz。字段必须存在于 data 的行 Schema。
