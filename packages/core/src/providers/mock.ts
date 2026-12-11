/** 本地固定素材模拟器，不发送任何外部网络请求。正式接入需另写 Provider。 */
export const mockCapabilities = {
  provider: "mock",
  isMock: true,
  modes: ["text", "frames"],
  resolutions: ["768P", "2K"],
  maxBatchCount: 1,
  realProviderEnabled: false,
} as const;
export const MOCK_OUTPUT = {
  duration: 4,
  width: 1360,
  height: 768,
  disclosure: "MOCK VIDEO - NOT AI GENERATED",
} as const;
