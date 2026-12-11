import { serviceMessage } from "./service-brand";
export async function managementApi(path: string, options: RequestInit = {}) {
  const response = await fetch("/api/v1" + path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const value = await response.json();
  if (response.status === 401) {
    location.href = location.pathname.startsWith("/junbujian")
      ? "/junbujian/login"
      : "/login";
    throw new Error("登录已失效");
  }
  if (!response.ok)
    throw new Error(
      serviceMessage(value.error?.message || "") || "操作失败，请重试",
    );
  return value;
}
