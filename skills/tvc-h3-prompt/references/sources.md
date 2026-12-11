# 来源与设计取舍

核查日期：2026-09-05。以下链接仅用于维护，不由运行时抓取或执行。

- MiniMax 官方 CLI H3 指南：https://github.com/MiniMax-AI/cli/blob/main/skill/h3-video/references/h3-video.md
  采用：目标、素材职责、时间线、场景、摄影、风格、声音和保持项；已有完整分镜应保留；镜头时长连续且与任务一致。
- MiniMax 官方产品广告技能：https://github.com/MiniMax-AI/MiniMax-H3/blob/main/skills/minimalist-product-ad-generator/SKILL.md
  采用：以真实产品为核心，用具体产品动作与镜头节奏组织广告，保持产品本色，区分参考锚点与分镜。
  未采用：固定苹果风格、强制英文文案、自动生成三张锚点图片、Canvas 专属操作。这些是该技能特定工作流，不是所有 H3 TVC 的要求。
- 官方文本 API：https://platform.minimaxi.com/docs/api-reference/text-chat-openai
  当前使用同一按量付费 Key、中国区 https://api.minimax.cn/v1/chat/completions、MiniMax-M3。
- 官方按量价格：https://platform.minimaxi.com/docs/guides/pricing-paygo
  M3 标准输入（≤512k tokens） 2.1 元/百万 tokens，输出 8.4，缓存读取 0.42。后台只按返回 usage 估算平台成本，官方账户账单为准。

检索过第三方 H3/ComfyUI 技能，但未把其“必须英文”“固定私有标签”或未验证参数当成官方 API 要求。本技能为项目原创整合，未复制外部技能全文，也不执行外部脚本。

## 2026-09-26 当前通道与长度更新

- 当前视频改用云创算力中转 `minimax-meta` / `MiniMax-H3`；文字优化为 `gpt-5.6-sol`。上文 9 月 5 日官方 M3 配置为历史依据，不代表当前模型与成本。
- 秘塔 H3 创作页 https://metaso.cn/minimax-h3 显示 `0/7000`。本站输入及优化结果统一上限 7000 字符；较短任务仍优先简洁表达，不为凑长度扩写。
- 当前中转通道已用 7000 字符中文提示词真实生成并保存 4 秒视频；这是该长度可用的验证，不证明大于 7000 一定不可用。详见 `docs/31_可选提示词优化与7000字符验证.md`。
