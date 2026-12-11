export type SaveStage = "query" | "download" | "validation" | "settlement";
// Persist only known codes, never signed URLs, provider responses or raw errors.
export function describeSaveFailure(stage: SaveStage, error: unknown) {
  const e = error as { code?: unknown; message?: unknown };
  const known: Record<string, string> = {
    RELAY_USAGE_PENDING: "视频已生成，中转站账单尚未就绪，保留原任务等待核对。",
    RELAY_USAGE_INVALID: "中转站账单字段无法核对，请管理员检查，不会重新生成。",
    IMPLICIT_MARK_MISSING:
      "成片缺少可核验的 AI 隐式标识，已阻止交付。请管理员联系上游核对，不要重复生成。",
    OUTPUT_TIMEOUT: "上游视频下载超时，成片仍保留在上游任务中。",
    ETIMEDOUT: "上游视频下载连接超时。",
    ETIMEOUT: "上游下载域名解析超时。",
    OUTPUT_DNS_FAILED:
      "上游下载域名解析失败，直连和系统备用解析均未完成，请检查本机网络。",
    EHOSTUNREACH: "本机暂时无法连接上游视频服务器。",
    ENETUNREACH: "本机网络暂不可用。",
    ECONNREFUSED: "上游视频下载连接暂时被拒绝。",
    EPIPE: "上游视频传输连接中断。",
    ERR_STREAM_PREMATURE_CLOSE: "上游视频传输提前中断，正在重新下载完整文件。",
    OUTPUT_PROBE_UNAVAILABLE:
      "本机视频校验工具不可用，请管理员检查 ffprobe 配置。",
    OUTPUT_PROBE_TIMEOUT: "本机视频完整性校验超时，上游成片仍在，可重试保存。",
    ECONNRESET: "上游视频下载连接中断。",
    EAI_AGAIN: "暂时无法解析上游下载地址。",
    ENOTFOUND: "暂时无法解析上游下载地址。",
    OUTPUT_HOST_REJECTED: "上游返回了尚未支持的下载域名，需要管理员核对。",
    OUTPUT_ADDRESS_REJECTED: "上游下载地址解析异常，已暂停下载并等待核对。",
    OUTPUT_DOWNLOAD_REJECTED: "上游视频下载暂不可用，将刷新下载地址。",
    OUTPUT_INVALID_VIDEO: "下载文件未通过视频完整性检查。",
    OUTPUT_TOO_LARGE: "上游视频超过当前200MB保存上限。",
    OUTPUT_EMPTY: "上游视频下载内容为空。",
    ENOSPC: "本机磁盘空间不足，无法保存视频。",
    EACCES: "没有本机视频目录的写入权限。",
    EPERM: "本机视频目录访问被系统限制。",
    OFFICIAL_USAGE_MISSING:
      "视频文件已保存，上游计费用量尚不完整，正在等待对账。",
  };
  const candidates = [e?.code, e?.message];
  const raw = candidates.find(
    (x) => typeof x === "string" && Object.hasOwn(known, x),
  ) as string | undefined;
  const code =
    raw ||
    {
      query: "OUTPUT_QUERY_FAILED",
      download: "OUTPUT_SAVE_FAILED",
      validation: "OUTPUT_MARK_CHECK_FAILED",
      settlement: "OUTPUT_SETTLEMENT_FAILED",
    }[stage];
  const message = raw
    ? known[raw]
    : {
        query: "暂时无法刷新上游成片信息。",
        download: "视频已生成，本机下载或文件校验暂未完成。",
        validation: "视频已下载，AI 隐式标识检查暂未完成。",
        settlement: "视频文件已保存，本机入库或积分对账暂未完成。",
      }[stage];
  return { code, message };
}
