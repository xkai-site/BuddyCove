# Harness之大道至简
Harness本质就干这么些事：
1. 装配prompt
2. 调LLMAPI
3. 接受返回并解析
4.1 解析工具调用，同步or异步返回再调用
4.2 返回信息

因此比较重要的点：
1. Session数据结构：SystemPrompt + userPrompt装配，AssistMessage
2. 流水线下每个节点交接可能会发生的事情(Harness Events)
3. Session与Context的演进

# Why Need Visual
Harness本质是对流水线的研究观察，通过可视化观察流水线非常直觉：
1. 流水线本身，这里针对Pi。因此我们可以关注：
- 抽象的流水线组装
  - 装配prompt
  - 调LLMAPI
  - 返回并解析
    - 解析工具调用，同步or异步返回再调用
    - 返回信息
- 具体的PiEvents
  - 实际代码行为
  - 官方暴露的Events
  - 可供拓展的extension
2. 输入
交互行为，包括prompt变化，extension注入，compact指令，任务中断等等。此处user prompt变化与研究主题任务演进相关
3. 输出
Session，Artifact，Static...

因此，我们能够获取的信息来源应该是：
1. Pi官方源码与EventsAPI
2. 已有历史Session
3. 总结1和2所提炼出的统计数据

启示：先做小再做大，先做好单个Session与流水线的交互设计，再做多Session的统计
