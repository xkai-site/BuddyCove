# 第一性公式
Result = Harness(Config, Task, InitialEnvironment, Randomness)

Quality = Evaluate(Task, Result)

# 实践经验
1. 真空环境，维护可重跑的Task，通过日常实验观察确定改进经验
2. 真实环境，在新Task中验证改进与发现新问题

# Benchmark结构图
```mermaid
flowchart LR
    subgraph Pipeline[" "]
        direction TB

        Config("Config<br/><small>model / skills / mcp / extensions...</small>")
        Task("Task")

        subgraph Harness["Harness Events"]
            direction TB
            E1("　　　　　")
            E2("　　　　　")
            E3("　　　　　")
            E4("　　　　　")

            E1 --> E2 --> E3 --> E4
        end

        Config --> Task
        Task --> E1
    end

    Environment("Environment<br/>(OS / Result / Statistic)")

    Pipeline --> Environment

    style Pipeline fill:none,stroke:none
```

# Benchmark 数据构建思路
Benchmark的来源，一个是个人使用Agent的Session记录，一个是外界已定义好的Benchmark，这里主要关注个人Session的转化。
根据第一性公式：
Result = Harness(Config, Task, InitialEnvironment, Randomness)
看到公式自然会想重放Task，通过修改Config去和历史做比较得到一些优化结果。
但我们Session的转化成果主要是Config(使用的model以及相关配置) + Task(Prompt)。问题出现在InitialEnvironment，如果之前的Session未关联代码版本，或者未记录非项目内却提供影响的文件(如一直变动的skill/个人prompt集)，都会使环境失真。直接重放历史Session这条路走不通，实际上也没必要走通。
反推最初目的：**探索更好的Config(包括HarnessEvents/Tool)使Agent效率更高，能力更强。**或许不需要完整将旧历史再跑一遍，而是如何在旧历史中观察新发现，从而获得改进经验或良好工程实践。

# Benchmark 最终闭环
```mermaid
flowchart TD
    History("Historical Sessions")
    Practice("Real-world Practice")

    Practice --> History
    History --> Analysis("Program + LLM")

    Analysis --> Observation("Observation")
    Observation --> Question("Question")
    Question --> Benchmark("Benchmark<br/>Task + InitialEnvironment + Config")

    Benchmark --> Experiment("Experiment")
    Experiment --> Improvement("Config Improvement<br/>Extensions / Skills / Settings / MCP / Harness")

    Improvement --> Practice

    Experiment -.-> Observation

    style Improvement fill:#dbeafe,stroke:#2563eb,stroke-width:3px,color:#1e3a8a
```
