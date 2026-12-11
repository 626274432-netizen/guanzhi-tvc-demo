# 测试计费与用量

index.ts：读取当前分辨率计费规则，以及个人/管理用量账本。pricing_versions 保存不可覆盖的规则版本；credit_adjustments 保存初始分配和管理员调整；usage_ledger 保存任务冻结、结算和退回。任务写账在 generation 和 worker/jobs/advance 中。

这些是无人民币价值的测试额度；没有支付渠道、官方成本对账或充值订单。操作与真实收费规划见 docs/14。
