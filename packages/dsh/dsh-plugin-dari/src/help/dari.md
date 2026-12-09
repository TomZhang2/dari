# DARI 快速入门

本环境使用 `.dari`，工具为 dari_check({src_path})、dari_submit({src_path})、dari_renew_context({src_path})；用宿主文件工具读写工作区文件。分析顺序见 dari://help/workflow.md，行为约束见 dari://help/rules.md。

先用宿主文件工具保存分析稿，再将工作区内的相对或绝对路径传给工具，例如 `dari_check({ "src_path": "/path/of/source.dari" })`。

本地查询是否可用由当前工作区决定。仅支持远端查询的工作区用 `query_remote!` 表达业务查询，顶层标量和时间计算、图表格式化仍可用。

## 声明与类型

这是围绕数据获取、处理和展现的流水线定义语言：声明式、强类型、有边界。query_remote! 由外部模型证明领域查询，query_local! 由本地证明关系处理，遵循有类型约束的 SQL 语义；tree! 组织展现。! 标识特殊语法或语义边界，不表示立即执行。语言提供有限算子组合，不开放手写函数、循环、递归、任意代码或物理 source。

顶层按依赖顺序声明：`type T = Schema({...});` 定义类型；`data name = expr;` 绑定可缓存的数据节点；`report name = tree! { Report [...] };` 绑定报告；唯一交付根为 `answer tree! { Answer [...] };`，不写名称或等号。节点内 let 命名不可变的计划片段，不增加缓存或物化边界。

注释使用 `#` 到行尾，字符串内保持原值。绑定、对象键、列名和函数参数采用 ASCII snake_case；类型、枚举成员与扩展组件采用 PascalCase，HTML 元素保持原标签名。对象字段用 `:`，tree! 节点属性用 `=`；布尔与空值为 `True`、`False` 和 `None`。中文写在展示文案与标签中。

Dataset、成员、类型、enum 和 Relation 使用 dari_kg_info 发布的精确 .dari 符号；知识卡片中的 JSON 查询不是源码语法。

表结果为 Table(Schema({...}))，可选单行为 Option(Schema({...}))；表字段为逻辑标量或 Option(T)。业务 newtype 保留名义类型和计算约束，相同物理存储不代表可以混算。共享概念包括 Percent、Ratio、EpochMillis、DateTimeUtc、DateTimeTz 和 TimeZone。

`data x = do { let a = ...; a };` 表达局部纯计算：let 不可变、按依赖顺序声明、仅块内可见，末尾表达式决定返回类型。do 可以嵌套并引用数据节点，不能嵌入上下文获取、查询或展示结构；data 才是缓存边界。

## 查询计划

`query_local!` 和 `query_remote!` 内 let 支持顺序 shadow：右侧使用旧绑定，后续使用新绑定，已保存的分支保留旧计划。后置 `.as!(name)` 绑定并返回当前计划，遵循相同规则；connect 后绑定新对端节点。

结果列通过实际 let 绑定访问，没有隐式 out。project 可从一个明确输入推导 Schema；引用多个输入时先 join 或 connect，再从关联计划投影。筛选、投影、聚合、排序按书写顺序组成计划。

远端计划从模型发布的 Dataset 出发，沿 Relation 关联并筛选。在关联后的计划上继续组合步骤，按业务粒度选择维度和度量。投影决定结果行的字段，排序和限行决定交付范围。启用本地查询时，可用 `query_local! { let rows = from(acquired); ... }` 组合已获取的表。独立的时间和标量计算放在顶层 `data` 或 `do` 中。

## 行投影 `$.字段`

`$.字段` 从调用位置提供的当前行选择字段，检查器按该行的 Schema 校验。例如 `Table(data = readings, spec = {columns: [$.device, $.cpu]})` 中，`$` 代表 `readings` 的一行。图表轴和系列也用同样的写法，`map_opt(highest, $.cpu)` 则从可选单行取出可选标量。查询的 `project` 通过计划绑定引用源字段，正文的 `UseValue` 通过具名数据绑定引用标量。

## 一份完整分析稿

示例使用演示模型的 `demo::DeviceKpi`，展示按 CPU 使用率排名的前五条读数。实际任务用 `dari_kg_info` 核对数据集、成员和业务类型。

```dari
data ctx = context! { now: Context::Now, tz: Context::ClientTz };
data analysis_day = date_of(ctx.now, ctx.tz);

data readings = query_remote! {
    let sample = from(demo::DeviceKpi);
    let output = sample |> project({
        device: sample.device_id,
        cpu: sample.cpu_usage
    });
    output |> order_by(desc(output.cpu), asc(output.device)) |> top(5)
};

answer tree! {
    Answer [
        h1 ["设备 CPU 使用率"],
        p ["分析日期：", UseValue(ref = analysis_day)],
        p [Lit(value = "按 CPU 使用率降序展示前 5 条读数。")],
        Table(data = readings, spec = {
            columns: [$.device, $.cpu],
            labels: {device: "设备", cpu: "CPU 使用率"}
        })
    ]
};
```

## 空值和上界

可空值用 `Option(T)` 表示。筛选条件需要 `Bool`，比如空值代表不匹配时，用 `unwrap_or!(条件, False)`。结果范围在检查期证明，远端查询至多 500 行，单个表格或图表输入至多 110 行。示例的 `top(5)` 只限制最终结果。聚合、排名、截断和可空字段的具体写法见各分册。

## 展示树与交付

树节点写 `Component(attr = value) [children]`。tree! 只组织文本、组件引用和条件；计算、映射和格式准备放在前序 `data`、`do` 或 `query_local!`。

tree! 子节点可直接写字符串，例如 p ["统计窗口：", UseValue(ref = window_label)]。直接字符串包含数字时，check 给出 warning（不单独导致检查失败）：查询结果应通过 UseValue(...) 引用；确属固定文案时，用 Lit(value = "最近 3 天") 显式确认。Lit 只接受 value 属性中的静态字符串，不对其数字发出 warning。

UseValue(ref = a.b.c) 只接受直接标量引用，字面量、调用、算术和空值默认值处理提前放在 data 中。先用 data highest_value = map_opt(highest,$.value); 准备可选标量，再用 UseValue(ref = highest_value) 展示。记录字段可先在 `data` 或 `do` 中绑定。条件写 `if condition [...] else [...]`；可选行写 `if let Some(row) = highest [...] else [...]`，行存在不代表其中字段非空，可继续解构。各分支均检查类型，执行时只渲染选中分支。

图表及 Table 直接内联在 Answer 或 Report 中，例如 `BarChart(data = rows,spec = {...})`。spec 不含 kind，组件标签决定种类。完整组件和配置见 dari://help/dari-figures.md。

报告写 `report report = tree! { Report(title = "标题") [...] };`，Answer 用 UseReport(ref = report) 交付链接。title 用于 document.title 和链接名，默认取报告绑定名；正文标题用 h1、h2、h3，图表标题用 spec.title。支持 section、h1、h2、h3、p、div、span、ul、ol、li、blockquote、pre、code、strong、em、a、br、hr、Lit、UseValue；报告归档源码和 context。

Answer 的图表为 SVG 附件与 Markdown 图片，Report 内嵌图表；Table 分别为 Markdown 表格和 HTML 表格。两处分别渲染、共享同次执行的数据。submit 回执提供本次实际展示的数据文档：图表为 CSV，表格为 Markdown，UseValue 按引用列出展示值；按 answer/reports 路径与图表编号定位。根据回执理解数据，无需读取 HTML 或 SVG 附件。Answer 和各 Report 按实际展示顺序分别编号“图 1、图 2”与“表 1、表 2”；未选中分支不占编号，title 无需手写编号。

数值默认最多两位小数并去尾零，Int 保留整数。Percent(12.0) 与 Ratio(0.12) 都显示为 12%，原值、排序和计算不变；无需手动乘以 100。UseValue 用 precision = 3 覆盖数值精度（静态整数 0..12）；图表与 Table 的类型展示、精度和数据形态见图表分册。

## 诊断

dari_check 失败时返回 CheckFailed 文本，列出行列位置、相关声明与可确定的修复建议。尽量一次收集独立错误和已发现的告警，分别列出，每类最多展示 20 条并提示剩余数量；告警不单独导致检查失败。类型及计划错误会说明期望与实际、错误原因和适用的修复方式。语法恢复以可靠的括号或声明边界为限；上游声明失败时，依赖它的内容等待修复后再检查。检查失败的稿件不会执行或发布结果。

同一稿件和契约下，check 通过而 submit 失败，默认按实现缺陷处理。SubmitFailed 应定位负责节点并说明原因。执行后才能确定的情形包括实际输入或上下文值不满足要求、查询为空而组件要求有数据、稿件或契约在两次调用间变化，以及数据库或交付服务故障。算子缺失、SQL lowering 错误或模型结果违背已证明的契约，应修复实现。保持业务条件和类型约束。
