import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "@core/auth";
import { AppError } from "@core/errors";
export const metadata = {
  title: "管理后台 · 观止云创TVC制作中心",
  robots: { index: false, follow: false },
};
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const jar = await cookies();
  try {
    await currentUser(
      new Request("http://127.0.0.1:3210/junbujian", {
        headers: { cookie: jar.toString() },
      }),
      "admin",
    );
  } catch (e) {
    if (e instanceof AppError && (e.status === 401 || e.status === 403))
      redirect("/junbujian/login");
    throw e;
  }
  return children;
}
